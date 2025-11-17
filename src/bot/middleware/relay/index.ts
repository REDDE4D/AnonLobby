/**
 * Main Relay Middleware Module
 *
 * Orchestrates the message relay system by coordinating between
 * all specialized modules (message mapping, quota management, approval flow, etc.)
 */

import { Middleware } from "telegraf";
import { Message as TelegramMessage } from "telegraf/types";
import { BotContext } from "../auth";
import { MessageType } from "../../../types/database";
import {
  storeMessage,
  getMessageType,
  extractFileData,
  getMessageById,
} from "../../services/mediaService";
import { getRecipientsForRelay, getUserById } from "../../services/userService";
import { getRankEmoji } from "../../services/rankService";
import { checkUserRateLimit } from "../../services/rateLimitService";
import { logger, logError } from "../../../utils/logger";
import { config } from "../../../utils/config";

// Import relay modules
import { storeMessageMapping, getOriginalMessageId } from "./messageMapper";
import {
  checkForDuplicateMedia,
  isForwardedFromBot,
  registerAlbum,
  addToMediaGroupBuffer,
  getMediaGroupBuffer,
  clearMediaGroupBuffer,
  isMediaGroupProcessed,
  markMediaGroupAsProcessed,
} from "./duplicateDetector";
import {
  updateUserQuota,
  canSendTextMessage,
  checkUserMessagePermission,
} from "./quotaManager";
import { sendApprovalRequest } from "./approvalFlow";
import {
  relaySingleMessageToRecipient,
  relaySenderSingleMessage,
  sendBatchedMediaConfirmation,
  relayMediaGroupToRecipient,
} from "./mediaHandler";
import { RELAY_CONFIG } from "./types";

/**
 * Main relay middleware - handles all incoming messages and relays them to the lobby
 */
export const relayMiddleware: Middleware<BotContext> = async (ctx, next) => {
  if (!ctx.dbUser || !ctx.dbUser.alias || !ctx.message) {
    return next();
  }

  const msg = ctx.message;

  // Don't relay commands
  if ("text" in msg && msg.text && msg.text.startsWith("/")) {
    return next();
  }

  // Check user-level rate limiting (anti-spam)
  const rateLimitCheck = checkUserRateLimit(ctx.dbUser.id);
  if (!rateLimitCheck.allowed) {
    await ctx.reply(
      `� <b>Rate Limit Exceeded</b>\n\n${rateLimitCheck.reason}`,
      { parse_mode: "HTML" }
    );
    return;
  }

  try {
    const messageType = getMessageType(ctx);
    if (!messageType) {
      return next();
    }

    // Log incoming message details for debugging
    logger.info(
      `[RELAY] Incoming message: user=${ctx.dbUser.id}, type=${messageType}, ` +
        `hasMediaGroupId=${"media_group_id" in msg}, ` +
        `mediaGroupId=${(msg as any).media_group_id || "none"}, ` +
        `messageId=${msg.message_id}`
    );

    // Reject messages forwarded from the bot itself
    if (isForwardedFromBot(ctx, msg)) {
      await ctx.reply(
        "L <b>Forwarded Message Rejected</b>\n\n" +
          "You cannot forward messages from this bot back to the lobby.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check for duplicate media (only for media types, not text)
    const isDuplicate = await checkForDuplicateMedia(
      ctx.dbUser.id,
      msg,
      messageType
    );
    if (isDuplicate) {
      await ctx.reply(
        "L <b>Duplicate Media Detected</b>\n\n" +
          "You already sent this exact media within the last 30 minutes.\n" +
          "Please wait before sending it again.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check for media groups (albums)
    if ("media_group_id" in msg && msg.media_group_id) {
      logger.info(
        `[RELAY] Media group detected: mediaGroupId=${msg.media_group_id}, user=${ctx.dbUser.id}, type=${messageType}`
      );
      await handleMediaGroup(
        ctx,
        msg as TelegramMessage & { media_group_id: string },
        messageType
      );
      return;
    } else {
      logger.info(
        `[RELAY] Single message (no media_group_id): user=${ctx.dbUser.id}, type=${messageType}`
      );
    }

    // Handle single message (text or single media)
    await handleSingleMessage(ctx, msg, messageType);
  } catch (error) {
    logError(error as Error, { userId: ctx.dbUser.id });
    await ctx.reply("L An error occurred while processing your message.");
  }

  return next();
};

/**
 * Handle media group (album) messages - collects all items then processes as batch
 * Only the FIRST message sets the processing timer to avoid race conditions
 */
async function handleMediaGroup(
  ctx: BotContext,
  msg: TelegramMessage & { media_group_id: string },
  messageType: MessageType
) {
  const mediaGroupId = msg.media_group_id;
  const user = ctx.dbUser!;

  // Check if this media group was already processed (prevent late arrivals from reprocessing)
  if (isMediaGroupProcessed(mediaGroupId)) {
    logger.warn(
      `Late message arrival for already processed media group: ` +
        `user=${user.id}, mediaGroupId=${mediaGroupId}, messageId=${msg.message_id}. ` +
        `This message will be ignored.`
    );
    // Delete the late message since we can't process it
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, msg.message_id);
    } catch (e) {
      logger.warn(`Could not delete late message ${msg.message_id}: ${e}`);
    }
    return;
  }

  // Add message to buffer (store context for processing)
  const isFirstMessage = addToMediaGroupBuffer(
    mediaGroupId,
    msg,
    user.id,
    messageType,
    ctx
  );

  logger.info(
    `[MEDIA_GROUP] handleMediaGroup: user=${user.id}, mediaGroupId=${mediaGroupId}, ` +
      `isFirstMessage=${isFirstMessage}, messageType=${messageType}, messageId=${msg.message_id}`
  );

  // Only the first message should trigger processing
  if (isFirstMessage) {
    const albumNumber = registerAlbum(user.id, mediaGroupId);

    logger.info(
      `[MEDIA_GROUP] Starting collection for user=${user.id}, albumNumber=${albumNumber}, ` +
        `mediaGroupId=${mediaGroupId}, timeout=${RELAY_CONFIG.MEDIA_GROUP_COLLECTION_TIMEOUT_MS}ms`
    );

    // Wait for all messages to arrive (Telegram sends them with variable delays)
    // Using configured timeout to ensure even slow connections get all messages
    setTimeout(async () => {
      try {
        const buffer = getMediaGroupBuffer(mediaGroupId);
        if (buffer) {
          logger.info(
            `[MEDIA_GROUP] Processing after timeout: user=${user.id}, mediaGroupId=${mediaGroupId}, ` +
              `bufferedMessages=${buffer.messages.length}, messageIds=[${buffer.messages.map((m: any) => m.message_id).join(", ")}]`
          );
        } else {
          logger.warn(
            `[MEDIA_GROUP] No buffer found for ${mediaGroupId} when timeout fired (already processed?)`
          );
          return;
        }

        // Mark as processed BEFORE processing to prevent late messages from starting new buffers
        markMediaGroupAsProcessed(mediaGroupId);

        // Use stored context from buffer if available (most recent), otherwise use closure context
        const contextToUse = buffer.ctx || ctx;
        await processCompleteMediaGroup(contextToUse, mediaGroupId, user.id);
      } catch (error) {
        logger.error(`[MEDIA_GROUP] Error processing ${mediaGroupId}:`, error);
      }
    }, RELAY_CONFIG.MEDIA_GROUP_COLLECTION_TIMEOUT_MS);
  } else {
    const currentBuffer = getMediaGroupBuffer(mediaGroupId);
    logger.info(
      `[MEDIA_GROUP] Added to buffer: mediaGroupId=${mediaGroupId}, user=${user.id}, ` +
        `messageId=${msg.message_id}, bufferSize=${currentBuffer?.messages.length || 0}`
    );
  }
}

/**
 * Process a complete media group after all messages have been collected
 */
async function processCompleteMediaGroup(
  ctx: BotContext,
  mediaGroupId: string,
  _userId: number
) {
  const buffer = getMediaGroupBuffer(mediaGroupId);
  if (!buffer) {
    logger.warn(`No buffer found for media group ${mediaGroupId} (already processed or cleared)`);
    return;
  }

  // Immediately remove from buffer to prevent duplicate processing
  clearMediaGroupBuffer(mediaGroupId);

  const messages = buffer.messages;
  const messageType = buffer.messageType;
  const user = ctx.dbUser!;

  logger.info(
    `processCompleteMediaGroup: Processing ${messages.length} messages for mediaGroupId=${mediaGroupId}, user=${user.id}, alias=${user.alias}`
  );

  try {
    // Get album number from the tracker
    const albumNumber = registerAlbum(user.id, mediaGroupId);

    // Check if this is a reply to another message (use first message in group)
    let replyToMessageId: number | undefined = undefined;
    let repliedToAlias: string | undefined = undefined;

    const firstMsg = messages[0];
    if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
      const originalDbMessageId = getOriginalMessageId(
        user.telegram_id,
        firstMsg.reply_to_message.message_id
      );

      if (originalDbMessageId) {
        const originalMessage = await getMessageById(originalDbMessageId);
        if (originalMessage) {
          const originalSender = await getUserById(
            originalMessage.sender_user_id
          );
          if (originalSender) {
            replyToMessageId = originalDbMessageId;
            repliedToAlias = originalSender.alias || undefined;
            logger.debug(
              `Reply detected in album: replying to message ${originalDbMessageId} from ${repliedToAlias}`
            );
          }
        }
      }
    }

    // Store all messages in DB
    const dbMessageIds: number[] = [];
    for (const msg of messages) {
      const fileData = extractFileData(msg);
      const caption = ("caption" in msg && msg.caption) || undefined;
      const dbMessage = await storeMessage(
        user.id,
        msg.message_id,
        messageType,
        caption,
        mediaGroupId,
        replyToMessageId,
        repliedToAlias,
        fileData
      );
      dbMessageIds.push(dbMessage.id);
      logger.debug(
        `Stored media group message ${dbMessage.id} for user ${user.id}`
      );
    }

    // Update quotas and check for approval (use first message for quota check)
    const currentInitialCount = user.initial_media_count;
    const quotaResult = await updateUserQuota(
      ctx,
      user.id,
      messageType,
      currentInitialCount,
      messages.length // Pass the count of messages in the group
    );

    // Delete all original messages
    for (const msg of messages) {
      try {
        await ctx.telegram.deleteMessage(ctx.chat!.id, msg.message_id);
        logger.debug(
          `Deleted original message ${msg.message_id} from user ${user.id}`
        );
      } catch (e) {
        logger.warn(`Could not delete message ${msg.message_id}: ${e}`);
      }
    }

    // Handle initial quota collection for media
    if (!quotaResult.shouldContinue) {
      if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(ctx, user, quotaResult.allInitialMediaIds);
      } else if (quotaResult.newCount !== undefined) {
        await ctx.reply(
          ` Media ${quotaResult.newCount}/${config.initialMediaRequirement} collected.\n` +
            `Send ${
              config.initialMediaRequirement - quotaResult.newCount
            } more to complete initial requirement.`,
          { parse_mode: "HTML" }
        );
      }
      // Buffer already cleared at start of function
      return;
    }

    // Check if user has permission to send messages
    const permissionError = await checkUserMessagePermission(user.id);
    if (permissionError) {
      await ctx.reply(permissionError, { parse_mode: "HTML" });
      // Buffer already cleared at start of function
      return;
    }

    // Get recipients
    const recipients = await getRecipientsForRelay(user.id);
    const rankEmoji = getRankEmoji(user.reputation);

    // Relay the complete media group to all recipients
    logger.info(
      `[MEDIA_GROUP] Relaying to ${recipients.length} recipients: albumNumber=${albumNumber}, ` +
        `messageCount=${messages.length}, mediaGroupId=${mediaGroupId}`
    );
    let failedRelays = 0;
    for (const recipient of recipients) {
      logger.info(
        `[MEDIA_GROUP] Relaying to recipient: recipientId=${recipient.telegram_id}, ` +
          `messageCount=${messages.length}, albumNumber=${albumNumber}`
      );
      const relayedMessages = await relayMediaGroupToRecipient(
        ctx,
        recipient.telegram_id,
        messages,
        messageType,
        rankEmoji,
        user.alias!,
        albumNumber,
        repliedToAlias
      );

      // Store mappings for all relayed messages
      if (relayedMessages && relayedMessages.length > 0) {
        for (
          let i = 0;
          i < relayedMessages.length && i < dbMessageIds.length;
          i++
        ) {
          await storeMessageMapping(
            recipient.telegram_id,
            relayedMessages[i].message_id,
            dbMessageIds[i],
            recipient.id
          );
        }
      } else {
        failedRelays++;
        logger.error("Failed to relay media group to recipient", {
          senderId: user.id,
          senderAlias: user.alias,
          recipientId: recipient.id,
          recipientTelegramId: recipient.telegram_id,
          messageType,
          albumNumber,
          count: messages.length,
        });
      }
    }

    // Notify user if some relays failed
    if (failedRelays > 0) {
      try {
        await ctx.reply(
          `⚠️ <b>Partial Delivery Failure</b>\n\nYour message was sent to ${
            recipients.length - failedRelays
          }/${
            recipients.length
          } recipients. ${failedRelays} delivery(ies) failed. This has been logged for review.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify user about relay failures", {
          userId: user.id,
          error,
        });
      }
    }

    // Relay back to sender as a group
    const senderMessages = await relayMediaGroupToRecipient(
      ctx,
      user.telegram_id,
      messages,
      messageType,
      rankEmoji,
      user.alias!,
      albumNumber,
      repliedToAlias
    );

    if (senderMessages && senderMessages.length > 0) {
      for (
        let i = 0;
        i < senderMessages.length && i < dbMessageIds.length;
        i++
      ) {
        await storeMessageMapping(
          user.telegram_id,
          senderMessages[i].message_id,
          dbMessageIds[i],
          user.id
        );
      }
    }

    // Send confirmation
    await sendBatchedMediaConfirmation(ctx, messages.length);
  } catch (error) {
    logError(error as Error, { userId: user.id, mediaGroupId });
  }
}

/**
 * Handle single message (text or single media)
 */
async function handleSingleMessage(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType
) {
  const user = ctx.dbUser!;

  logger.debug(
    `handleSingleMessage: user=${user.id}, type=${messageType}, initial_count=${user.initial_media_count}`
  );

  try {
    // Check if this is a reply to another message
    let replyToMessageId: number | undefined = undefined;
    let repliedToAlias: string | undefined = undefined;

    if ("reply_to_message" in msg && msg.reply_to_message) {
      const originalDbMessageId = getOriginalMessageId(
        user.telegram_id,
        msg.reply_to_message.message_id
      );

      if (originalDbMessageId) {
        const originalMessage = await getMessageById(originalDbMessageId);
        if (originalMessage) {
          const originalSender = await getUserById(
            originalMessage.sender_user_id
          );
          if (originalSender) {
            replyToMessageId = originalDbMessageId;
            repliedToAlias = originalSender.alias || undefined;
            logger.debug(
              `Reply detected: replying to message ${originalDbMessageId} from ${repliedToAlias}`
            );
          }
        }
      }
    }

    // Store message in DB with file data and reply info
    const fileData = extractFileData(msg);
    const caption =
      ("caption" in msg && msg.caption) ||
      ("text" in msg && msg.text) ||
      undefined;
    const dbMessage = await storeMessage(
      user.id,
      msg.message_id,
      messageType,
      caption,
      undefined,
      replyToMessageId,
      repliedToAlias,
      fileData
    );
    logger.debug(`Stored message ${dbMessage.id} for user ${user.id}`);

    // Update quotas and check for approval
    const currentInitialCount = user.initial_media_count;
    const quotaResult = await updateUserQuota(
      ctx,
      user.id,
      messageType,
      currentInitialCount
    );

    // Handle initial quota collection for media
    if (!quotaResult.shouldContinue) {
      // FIXED: Delete original message BEFORE sending approval request
      // This prevents duplicate messages if deletion fails
      try {
        await ctx.deleteMessage(msg.message_id);
        logger.debug(
          `Deleted original message ${msg.message_id} from user ${user.id}`
        );
      } catch (e) {
        logger.warn(`Could not delete message ${msg.message_id}: ${e}`);
      }

      if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(ctx, user, quotaResult.allInitialMediaIds);
        return;
      } else if (quotaResult.newCount !== undefined) {
        await ctx.reply(
          ` Media ${quotaResult.newCount}/${config.initialMediaRequirement} collected.\n` +
            `Send ${
              config.initialMediaRequirement - quotaResult.newCount
            } more to complete initial requirement.`,
          { parse_mode: "HTML" }
        );
        return;
      }
    }

    // Check if user can send text messages (non-media only)
    if (messageType === "text" && !canSendTextMessage(ctx)) {
      logger.debug(
        `User ${user.id} tried to send text before completing initial quota`
      );
      await ctx.reply(
        `� <b>Initial Requirement Not Met</b>\n\n` +
          `You need to send ${config.initialMediaRequirement} media items (photos, videos, etc.) before you can send text messages.\n` +
          `Current progress: ${user.initial_media_count}/${config.initialMediaRequirement}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check if user has permission to send messages
    const permissionError = await checkUserMessagePermission(user.id);
    if (permissionError) {
      await ctx.reply(permissionError, { parse_mode: "HTML" });
      return;
    }

    // Get recipients
    const recipients = await getRecipientsForRelay(user.id);
    const rankEmoji = getRankEmoji(user.reputation);

    // Relay to all recipients
    let failedRelays = 0;
    for (const recipient of recipients) {
      const relayedMsg = await relaySingleMessageToRecipient(
        ctx,
        recipient.telegram_id,
        msg,
        messageType,
        rankEmoji,
        user.alias!,
        repliedToAlias
      );

      // Store in database and cache for reliable lookup (atomically)
      if (relayedMsg) {
        await storeMessageMapping(
          recipient.telegram_id,
          relayedMsg.message_id,
          dbMessage.id,
          recipient.id
        );
      } else {
        // Track failed relay for user notification
        failedRelays++;
        logger.error("Failed to relay message to recipient", {
          senderId: user.id,
          senderAlias: user.alias,
          recipientId: recipient.id,
          recipientTelegramId: recipient.telegram_id,
          messageType,
        });
      }
    }

    // Notify user if some relays failed
    if (failedRelays > 0) {
      try {
        await ctx.reply(
          `� <b>Partial Delivery Failure</b>\n\nYour message was sent to ${
            recipients.length - failedRelays
          }/${
            recipients.length
          } recipients. ${failedRelays} delivery(ies) failed. This has been logged for review.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify user about relay failures", {
          userId: user.id,
          error,
        });
      }
    }

    // FIXED: Delete original message AFTER successful relay to prevent duplicate
    // This is the atomic delete + relay fix
    try {
      await ctx.deleteMessage(msg.message_id);
    } catch (e) {
      // Ignore if can't delete
    }

    // Relay back to sender
    const senderMsg = await relaySenderSingleMessage(
      ctx,
      msg,
      messageType,
      rankEmoji,
      user.alias!,
      repliedToAlias
    );
    if (senderMsg) {
      await storeMessageMapping(
        user.telegram_id,
        senderMsg.message_id,
        dbMessage.id,
        user.id
      );
    }

    // Send confirmation only for media (not for text)
    if (messageType !== "text") {
      await sendBatchedMediaConfirmation(ctx, 1);
    }
  } catch (error) {
    logError(error as Error, { userId: user.id });
  }
}
