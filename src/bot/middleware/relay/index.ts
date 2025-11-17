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
} from "./mediaHandler";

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

    // Check for media groups (albums) - just log but handle like singles
    // Telegram will group them automatically when we use sendMediaGroup with same media_group_id
    if ("media_group_id" in msg && msg.media_group_id) {
      logger.info(
        `[RELAY] Media group item detected: mediaGroupId=${msg.media_group_id}, user=${ctx.dbUser.id}, type=${messageType}`
      );
      // Continue to handle as single message - will be grouped on relay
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
 * Handle single message (text or single media, including media group items)
 */
async function handleSingleMessage(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType
) {
  const user = ctx.dbUser!;
  const mediaGroupId =
    ("media_group_id" in msg && msg.media_group_id) || undefined;

  logger.debug(
    `handleSingleMessage: user=${user.id}, type=${messageType}, initial_count=${
      user.initial_media_count
    }, mediaGroupId=${mediaGroupId || "none"}`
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
      mediaGroupId,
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
