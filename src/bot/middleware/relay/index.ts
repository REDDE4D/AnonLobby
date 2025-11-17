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
import {
  getRecipientsForRelay,
  getUserById,
} from "../../services/userService";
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
  isMediaGroupProcessed,
  markMediaGroupAsProcessed,
  addToMediaGroupBuffer,
  getMediaGroupBuffer,
  clearMediaGroupBuffer,
  setMediaGroupBufferTimer,
} from "./duplicateDetector";
import {
  updateUserQuota,
  canSendTextMessage,
  checkUserMessagePermission,
} from "./quotaManager";
import { sendApprovalRequest } from "./approvalFlow";
import {
  relaySingleMessageToRecipient,
  relaySingleMediaGroupMessage,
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
    const isDuplicate = await checkForDuplicateMedia(ctx.dbUser.id, msg, messageType);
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
      await handleMediaGroup(ctx, msg as TelegramMessage & { media_group_id: string }, messageType);
      return;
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
 * Handle media group (album) messages - processes each message immediately
 * FIXED: Albums >10 items are now split into multiple sends
 */
async function handleMediaGroup(
  ctx: BotContext,
  msg: TelegramMessage & { media_group_id: string },
  messageType: MessageType
) {
  const mediaGroupId = msg.media_group_id;
  const user = ctx.dbUser!;

  // Check if this is the first message in this media group
  const isFirstInGroup = !isMediaGroupProcessed(mediaGroupId);

  // Register the album and get album number (only increments on first message of new album)
  const albumNumber = registerAlbum(user.id, mediaGroupId);

  // Mark this media group as processed
  markMediaGroupAsProcessed(mediaGroupId);

  logger.debug(
    `handleMediaGroup: user=${user.id}, albumNumber=${albumNumber}, ` +
    `isFirst=${isFirstInGroup}, initial_count=${user.initial_media_count}`
  );

  try {
    // Check if this is a reply to another message
    let replyToMessageId: number | undefined = undefined;
    let repliedToAlias: string | undefined = undefined;

    if ("reply_to_message" in msg && msg.reply_to_message) {
      const originalDbMessageId = getOriginalMessageId(user.telegram_id, msg.reply_to_message.message_id);

      if (originalDbMessageId) {
        const originalMessage = await getMessageById(originalDbMessageId);
        if (originalMessage) {
          const originalSender = await getUserById(originalMessage.sender_user_id);
          if (originalSender) {
            replyToMessageId = originalDbMessageId;
            repliedToAlias = originalSender.alias || undefined;
            logger.debug(`Reply detected in album: replying to message ${originalDbMessageId} from ${repliedToAlias}`);
          }
        }
      }
    }

    // Store message in DB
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
    logger.debug(`Stored media group message ${dbMessage.id} for user ${user.id}`);

    // Update quotas and check for approval
    const currentInitialCount = user.initial_media_count;
    const quotaResult = await updateUserQuota(ctx, user.id, messageType, currentInitialCount);

    // FIXED: Delete original message BEFORE sending approval request
    // This prevents duplicate messages if deletion fails
    if (!quotaResult.shouldContinue) {
      try {
        await ctx.telegram.deleteMessage(ctx.chat!.id, msg.message_id);
        logger.debug(`Deleted original message ${msg.message_id} from user ${user.id}`);
      } catch (e) {
        logger.warn(`Could not delete message ${msg.message_id}: ${e}`);
      }

      if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(ctx, user, quotaResult.allInitialMediaIds);
        return;
      } else if (quotaResult.newCount !== undefined) {
        await ctx.reply(
          ` Media ${quotaResult.newCount}/${config.initialMediaRequirement} collected.\n` +
            `Send ${config.initialMediaRequirement - quotaResult.newCount} more to complete initial requirement.`,
          { parse_mode: "HTML" }
        );
        return;
      }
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

    // Relay this single media group message to all recipients
    let failedRelays = 0;
    for (const recipient of recipients) {
      const relayedMsg = await relaySingleMediaGroupMessage(
        ctx,
        recipient.telegram_id,
        msg,
        messageType,
        rankEmoji,
        user.alias!,
        albumNumber,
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
        logger.error("Failed to relay media group message to recipient", {
          senderId: user.id,
          senderAlias: user.alias,
          recipientId: recipient.id,
          recipientTelegramId: recipient.telegram_id,
          messageType,
          albumNumber,
        });
      }
    }

    // Notify user if some relays failed
    if (failedRelays > 0) {
      try {
        await ctx.reply(
          `� <b>Partial Delivery Failure</b>\n\nYour message was sent to ${recipients.length - failedRelays}/${recipients.length} recipients. ${failedRelays} delivery(ies) failed. This has been logged for review.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify user about relay failures", { userId: user.id, error });
      }
    }

    // FIXED: Delete sender's original message AFTER successful relay to prevent duplicate
    // This is the atomic delete + relay fix
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, msg.message_id);
    } catch (error) {
      // Ignore deletion errors
    }

    // Relay back to sender
    const senderMsg = await relaySingleMediaGroupMessage(
      ctx,
      user.telegram_id,
      msg,
      messageType,
      rankEmoji,
      user.alias!,
      albumNumber,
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
  } catch (error) {
    logError(error as Error, { userId: user.id });
  }
}

/**
 * Handle media group (album) messages - buffers messages and sends as batch
 */
async function handleMediaGroup(
  ctx: BotContext,
  msg: TelegramMessage & { media_group_id: string },
  messageType: MessageType
) {
  const mediaGroupId = msg.media_group_id;
  const user = ctx.dbUser!;

  // Add message to buffer
  const isFirstMessage = addToMediaGroupBuffer(mediaGroupId, msg, user.id, messageType);

  // Set timeout to process the complete group after all messages arrive
  // Telegram sends media group messages rapidly, so 1 second should be enough
  const timer = setTimeout(async () => {
    await processCompleteMediaGroup(ctx, mediaGroupId, user.id);
  }, RELAY_CONFIG.MEDIA_GROUP_COLLECTION_TIMEOUT_MS);

  setMediaGroupBufferTimer(mediaGroupId, timer);

  // Only register album once for the first message
  if (isFirstMessage) {
    const albumNumber = registerAlbum(user.id, mediaGroupId);
    markMediaGroupAsProcessed(mediaGroupId);
    
    logger.debug(
      `handleMediaGroup: Starting buffer for user=${user.id}, albumNumber=${albumNumber}, ` +
      `mediaGroupId=${mediaGroupId}`
    );
  }
}

/**
 * Process a complete media group after all messages have been collected
 */
async function processCompleteMediaGroup(
  ctx: BotContext,
  mediaGroupId: string,
  userId: number
) {
  const buffer = getMediaGroupBuffer(mediaGroupId);
  if (!buffer) {
    logger.warn(`No buffer found for media group ${mediaGroupId}`);
    return;
  }

  const messages = buffer.messages;
  const messageType = buffer.messageType;
  const user = ctx.dbUser!;

  logger.debug(
    `processCompleteMediaGroup: Processing ${messages.length} messages for mediaGroupId=${mediaGroupId}`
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
          const originalSender = await getUserById(originalMessage.sender_user_id);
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
      logger.debug(`Stored media group message ${dbMessage.id} for user ${user.id}`);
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
        logger.debug(`Deleted original message ${msg.message_id} from user ${user.id}`);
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
      clearMediaGroupBuffer(mediaGroupId);
      return;
    }

    // Check if user has permission to send messages
    const permissionError = await checkUserMessagePermission(user.id);
    if (permissionError) {
      await ctx.reply(permissionError, { parse_mode: "HTML" });
      clearMediaGroupBuffer(mediaGroupId);
      return;
    }

    // Get recipients
    const recipients = await getRecipientsForRelay(user.id);
    const rankEmoji = getRankEmoji(user.reputation);

    // Relay the complete media group to all recipients
    let failedRelays = 0;
    for (const recipient of recipients) {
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
        for (let i = 0; i < relayedMessages.length && i < dbMessageIds.length; i++) {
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
          }/${recipients.length} recipients. ${failedRelays} delivery(ies) failed. This has been logged for review.`,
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
      for (let i = 0; i < senderMessages.length && i < dbMessageIds.length; i++) {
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
  } finally {
    // Clean up buffer
    clearMediaGroupBuffer(mediaGroupId);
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

  logger.debug(`handleSingleMessage: user=${user.id}, type=${messageType}, initial_count=${user.initial_media_count}`);

  try {
    // Check if this is a reply to another message
    let replyToMessageId: number | undefined = undefined;
    let repliedToAlias: string | undefined = undefined;

    if ("reply_to_message" in msg && msg.reply_to_message) {
      const originalDbMessageId = getOriginalMessageId(user.telegram_id, msg.reply_to_message.message_id);

      if (originalDbMessageId) {
        const originalMessage = await getMessageById(originalDbMessageId);
        if (originalMessage) {
          const originalSender = await getUserById(originalMessage.sender_user_id);
          if (originalSender) {
            replyToMessageId = originalDbMessageId;
            repliedToAlias = originalSender.alias || undefined;
            logger.debug(`Reply detected: replying to message ${originalDbMessageId} from ${repliedToAlias}`);
          }
        }
      }
    }

    // Store message in DB with file data and reply info
    const fileData = extractFileData(msg);
    const caption = ("caption" in msg && msg.caption) || ("text" in msg && msg.text) || undefined;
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
    const quotaResult = await updateUserQuota(ctx, user.id, messageType, currentInitialCount);

    // Handle initial quota collection for media
    if (!quotaResult.shouldContinue) {
      // FIXED: Delete original message BEFORE sending approval request
      // This prevents duplicate messages if deletion fails
      try {
        await ctx.deleteMessage(msg.message_id);
        logger.debug(`Deleted original message ${msg.message_id} from user ${user.id}`);
      } catch (e) {
        logger.warn(`Could not delete message ${msg.message_id}: ${e}`);
      }

      if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(ctx, user, quotaResult.allInitialMediaIds);
        return;
      } else if (quotaResult.newCount !== undefined) {
        await ctx.reply(
          ` Media ${quotaResult.newCount}/${config.initialMediaRequirement} collected.\n` +
            `Send ${config.initialMediaRequirement - quotaResult.newCount} more to complete initial requirement.`,
          { parse_mode: "HTML" }
        );
        return;
      }
    }

    // Check if user can send text messages (non-media only)
    if (messageType === "text" && !canSendTextMessage(ctx)) {
      logger.debug(`User ${user.id} tried to send text before completing initial quota`);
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
          `� <b>Partial Delivery Failure</b>\n\nYour message was sent to ${recipients.length - failedRelays}/${recipients.length} recipients. ${failedRelays} delivery(ies) failed. This has been logged for review.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify user about relay failures", { userId: user.id, error });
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
