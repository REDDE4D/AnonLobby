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
import { withTimeout, TimeoutError } from "../../../utils/time";

// Import relay modules
import {
  storeMessageMapping,
  getOriginalMessageId,
  getRelayedMessageId,
} from "./messageMapper";
import {
  checkForDuplicateMedia,
  isForwardedFromBot,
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

/**
 * Buffer for collecting media group items before sending
 */
interface MediaGroupBuffer {
  messages: any[];
  messageType: MessageType;
  userId: number;
  dbMessageIds: number[];
  timeout: NodeJS.Timeout;
  telegram: any; // Store telegram instance to avoid stale context
  chatId: number; // Store chat ID for operations
}

const mediaGroupBuffers = new Map<string, MediaGroupBuffer>();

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
        `[RELAY] Media group item detected: mediaGroupId=${msg.media_group_id}, user=${ctx.dbUser.id}, type=${messageType}`
      );
      await handleMediaGroupItem(ctx, msg, messageType, msg.media_group_id);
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
 * Handle media group item - buffer items and send as group
 */
async function handleMediaGroupItem(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType,
  mediaGroupId: string
) {
  const user = ctx.dbUser!;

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

  // Get or create buffer for this media group
  let buffer = mediaGroupBuffers.get(mediaGroupId);

  if (!buffer) {
    // Create new buffer with telegram instance to avoid stale context
    buffer = {
      messages: [],
      messageType,
      userId: user.id,
      dbMessageIds: [],
      telegram: ctx.telegram,
      chatId: ctx.chat!.id,
      timeout: setTimeout(() => {
        // Wrap in try-catch to prevent unhandled promise rejections
        processMediaGroup(mediaGroupId).catch((error) => {
          logger.error(
            `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
            { error }
          );
          // Clean up buffer on error to prevent memory leak
          mediaGroupBuffers.delete(mediaGroupId);
        });
      }, 1000), // 1 second timeout
    };
    mediaGroupBuffers.set(mediaGroupId, buffer);
    logger.info(`[MEDIA_GROUP] Created buffer for ${mediaGroupId}`);
  } else {
    // Clear existing timeout and set new one
    clearTimeout(buffer.timeout);
    buffer.timeout = setTimeout(() => {
      // Wrap in try-catch to prevent unhandled promise rejections
      processMediaGroup(mediaGroupId).catch((error) => {
        logger.error(
          `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
          { error }
        );
        // Clean up buffer on error to prevent memory leak
        mediaGroupBuffers.delete(mediaGroupId);
      });
    }, 1000);
  }

  // Add to buffer
  buffer.messages.push(msg);
  buffer.dbMessageIds.push(dbMessage.id);

  logger.info(
    `[MEDIA_GROUP] Buffered message ${msg.message_id} for ${mediaGroupId} (${buffer.messages.length} items)`
  );
}

/**
 * Process a complete media group after timeout with timeout protection
 */
async function processMediaGroup(mediaGroupId: string) {
  const buffer = mediaGroupBuffers.get(mediaGroupId);
  if (!buffer) {
    logger.warn(`[MEDIA_GROUP] Buffer not found for ${mediaGroupId}`);
    return;
  }

  // Remove from buffers
  mediaGroupBuffers.delete(mediaGroupId);

  const { messages, messageType, userId, dbMessageIds, telegram, chatId } =
    buffer;

  // Fetch fresh user data from DB instead of using stale ctx
  const user = await getUserById(userId);
  if (!user) {
    logger.error(
      `[MEDIA_GROUP] User ${userId} not found when processing media group ${mediaGroupId}`
    );
    return;
  }

  logger.info(
    `[MEDIA_GROUP] Processing ${messages.length} items for ${mediaGroupId}`
  );

  try {
    // Wrap the entire processing logic with timeout protection (60 seconds)
    await withTimeout(
      processMediaGroupInternal(
        messages,
        messageType,
        userId,
        user,
        dbMessageIds,
        telegram,
        chatId,
        mediaGroupId
      ),
      60000, // 60 second timeout
      `Media group processing timed out for ${mediaGroupId}`
    );
  } catch (error) {
    if (error instanceof TimeoutError) {
      logger.error(
        `[MEDIA_GROUP] Timeout processing media group ${mediaGroupId}`,
        { error: error.message, userId, messageCount: messages.length }
      );
      // Notify user about timeout
      try {
        await telegram.sendMessage(
          chatId,
          "⚠️ <b>Processing Timeout</b>\n\n" +
            "Your media group took too long to process. Please try again with fewer items or contact support.",
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.error("Failed to send timeout notification", { error: e });
      }
    } else {
      logError(error as Error, { userId, mediaGroupId });
    }
  }
}

/**
 * Internal media group processing logic (separated for timeout wrapping)
 */
async function processMediaGroupInternal(
  messages: any[],
  messageType: MessageType,
  userId: number,
  user: any,
  dbMessageIds: number[],
  telegram: any,
  chatId: number,
  mediaGroupId: string
) {
  try {
    // Create minimal context object for functions that need it
    const minimalCtx = {
      telegram,
      chat: { id: chatId },
      reply: async (text: string, extra?: any) => {
        return await telegram.sendMessage(chatId, text, extra);
      },
      deleteMessage: async (messageId: number) => {
        return await telegram.deleteMessage(chatId, messageId);
      },
    } as any;

    // Update quotas
    const currentInitialCount = user.initial_media_count;
    const quotaResult = await updateUserQuota(
      minimalCtx,
      userId,
      messageType,
      currentInitialCount,
      messages.length
    );

    // Delete original messages
    for (const msg of messages) {
      try {
        await telegram.deleteMessage(chatId, msg.message_id);
      } catch (e) {
        logger.warn(`Could not delete message ${msg.message_id}: ${e}`);
      }
    }

    // Handle initial quota collection
    if (!quotaResult.shouldContinue) {
      if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(
          minimalCtx,
          user,
          quotaResult.allInitialMediaIds
        );
      } else if (quotaResult.newCount !== undefined) {
        await telegram.sendMessage(
          chatId,
          `📸 Media ${quotaResult.newCount}/${config.initialMediaRequirement} collected.\n` +
            `Send ${
              config.initialMediaRequirement - quotaResult.newCount
            } more to complete initial requirement.`,
          { parse_mode: "HTML" }
        );
      }
      return;
    }

    // Check permissions
    const permissionError = await checkUserMessagePermission(userId);
    if (permissionError) {
      await telegram.sendMessage(chatId, permissionError, {
        parse_mode: "HTML",
      });
      return;
    }

    // Get recipients and relay
    const recipients = await getRecipientsForRelay(userId);
    const rankEmoji = getRankEmoji(user.reputation);

    // Get reply info from first message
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
            repliedToAlias = originalSender.alias || undefined;
          }
        }
      }
    }

    // Relay to all recipients as media group
    let failedRelays = 0;
    const relayPromises = recipients.map(async (recipient) => {
      try {
        // Look up what message ID this recipient received for the original message being replied to
        let recipientReplyToMessageId: number | undefined = undefined;
        if (repliedToAlias) {
          // Find the original message ID from the first message's reply
          const firstMsg = messages[0];
          if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
            const originalDbMessageId = getOriginalMessageId(
              user.telegram_id,
              firstMsg.reply_to_message.message_id
            );
            if (originalDbMessageId) {
              const relayedMsgId = await getRelayedMessageId(
                originalDbMessageId,
                recipient.id
              );
              if (relayedMsgId) {
                recipientReplyToMessageId = relayedMsgId;
              }
            }
          }
        }

        const relayedMessages = await relayMediaGroupToRecipient(
          minimalCtx,
          recipient.telegram_id,
          messages,
          messageType,
          rankEmoji,
          user.alias!,
          1, // album number (simplified)
          repliedToAlias,
          recipientReplyToMessageId
        );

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
          return { success: true };
        } else {
          return { success: false };
        }
      } catch (error) {
        logger.error("Failed to relay media group to recipient", {
          recipientId: recipient.id,
          error,
        });
        return { success: false };
      }
    });

    // Wrap relay operations with timeout protection (2 minutes)
    const relayResults = await withTimeout(
      Promise.allSettled(relayPromises),
      120000, // 2 minute timeout
      `Media group relay to recipients timed out for ${mediaGroupId}`
    );
    failedRelays = relayResults.filter(
      (r) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success)
    ).length;

    // Relay back to sender
    let senderReplyToMessageId: number | undefined = undefined;
    if (repliedToAlias) {
      const firstMsg = messages[0];
      if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
        const originalDbMessageId = getOriginalMessageId(
          user.telegram_id,
          firstMsg.reply_to_message.message_id
        );
        if (originalDbMessageId) {
          const relayedMsgId = await getRelayedMessageId(
            originalDbMessageId,
            user.id
          );
          if (relayedMsgId) {
            senderReplyToMessageId = relayedMsgId;
          }
        }
      }
    }

    const senderMessages = await relayMediaGroupToRecipient(
      minimalCtx,
      user.telegram_id,
      messages,
      messageType,
      rankEmoji,
      user.alias!,
      1,
      repliedToAlias,
      senderReplyToMessageId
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
    await sendBatchedMediaConfirmation(minimalCtx, messages.length);

    if (failedRelays > 0) {
      await telegram.sendMessage(
        chatId,
        `⚠️ <b>Partial Delivery Failure</b>\n\nYour message was sent to ${
          recipients.length - failedRelays
        }/${recipients.length} recipients.`,
        { parse_mode: "HTML" }
      );
    }
  } catch (error) {
    logError(error as Error, { userId, mediaGroupId });
  }
}

/**
 * Handle single message (text or single media, including media group items)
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
    const relayPromises = recipients.map(async (recipient) => {
      try {
        // Look up what message ID this recipient received for the original message being replied to
        let recipientReplyToMessageId: number | undefined = undefined;
        if (replyToMessageId) {
          const relayedMsgId = await getRelayedMessageId(
            replyToMessageId,
            recipient.id
          );
          if (relayedMsgId) {
            recipientReplyToMessageId = relayedMsgId;
          }
        }

        const relayedMsg = await relaySingleMessageToRecipient(
          ctx,
          recipient.telegram_id,
          msg,
          messageType,
          rankEmoji,
          user.alias!,
          repliedToAlias,
          recipientReplyToMessageId
        );

        // Store in database and cache for reliable lookup (atomically)
        if (relayedMsg) {
          await storeMessageMapping(
            recipient.telegram_id,
            relayedMsg.message_id,
            dbMessage.id,
            recipient.id
          );
          return { success: true };
        } else {
          // Track failed relay for user notification
          logger.error("Failed to relay message to recipient", {
            senderId: user.id,
            senderAlias: user.alias,
            recipientId: recipient.id,
            recipientTelegramId: recipient.telegram_id,
            messageType,
          });
          return { success: false };
        }
      } catch (error) {
        logger.error("Failed to relay message to recipient", {
          senderId: user.id,
          recipientId: recipient.id,
          error,
        });
        return { success: false };
      }
    });

    // Wrap relay operations with timeout protection (2 minutes)
    const relayResults = await withTimeout(
      Promise.allSettled(relayPromises),
      120000, // 2 minute timeout
      `Single message relay to recipients timed out for user ${user.id}`
    );
    failedRelays = relayResults.filter(
      (r) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success)
    ).length;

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
    let senderReplyToMessageId: number | undefined = undefined;
    if (replyToMessageId) {
      const relayedMsgId = await getRelayedMessageId(replyToMessageId, user.id);
      if (relayedMsgId) {
        senderReplyToMessageId = relayedMsgId;
      }
    }

    const senderMsg = await relaySenderSingleMessage(
      ctx,
      msg,
      messageType,
      rankEmoji,
      user.alias!,
      repliedToAlias,
      senderReplyToMessageId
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
