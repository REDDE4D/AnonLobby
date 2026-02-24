/**
 * Single Message Processor Module
 *
 * Handles processing and relaying of single messages (text or single media items)
 * including reply chain tracking and batch relay operations.
 */

import { BotContext } from "../auth";
import { Message as TelegramMessage } from "grammy/types";
import { MessageType } from "../../../types/database";
import {
  storeMessage,
  extractFileData,
  getMessageById,
  getMessageType,
} from "../../services/mediaService";
import { generateDedupKey } from "./dedupKey";
import { getUserById, getRecipientsForRelay } from "../../services/user";
import { getRankEmoji } from "../../services/rankService";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { logger, logError } from "../../../utils/logger";
import { logCriticalError } from "../../../utils/auditLog";
import { settingsManager } from "../../../utils/settingsManager";
import {
  formatQuotedMessage,
  parseRelayedMessageHeader,
} from "../../../utils/messageFormatting";
import {
  getOriginalMessageId,
  getRelayedMessageId,
  getRelayedMessageIdsBatch,
  storeMessageMapping,
  addMappingToCache,
  addMappingsToCacheBatch,
} from "./messageMapper";
import { enqueueMessageMappingPersistJob } from "../../../queue";
import {
  updateUserQuota,
  canSendTextMessage,
  checkUserMessagePermission,
} from "./quotaManager";
import { sendApprovalRequest } from "./approvalFlow";
import {
  relaySingleMessageToRecipient,
  relaySenderSingleMessage,
} from "./mediaHandler/index";
import {
  processBatched,
  RELAY_BATCH_SIZE,
  PARALLEL_BATCHES,
} from "./relayOrchestrator";
import {
  removeDeactivatedUsers,
  countDeactivatedRelays,
  markUserAsBlockedImmediate,
} from "./deactivatedUserHandler";
import { getBlockedUsersFromList } from "../../../utils/blockedUsersCache";
import { config } from "../../../utils/config";
import { enqueueRelayJob } from "../../../queue";
import * as topicService from "../../services/topicService";

/**
 * User progress tracker for batching rapid single media sends
 */
interface UserProgressTracker {
  progressMessageId: number;
  itemCount: number;
  lastUpdateTime: number;
  timeout: NodeJS.Timeout;
  jobIds: string[];
}

/**
 * Map of userId to their active progress tracker
 * Used to reuse progress messages when users send multiple single media items rapidly
 */
const userProgressTrackers = new Map<number, UserProgressTracker>();

/**
 * Timeout window for batching single media items (3 seconds)
 * If another media arrives within this window, it reuses the same progress message
 */
const SINGLE_MEDIA_BATCH_WINDOW_MS = 3000;

/**
 * Cleanup stale progress trackers periodically
 */
setInterval(() => {
  const now = Date.now();
  const staleThreshold = 30000; // 30 seconds
  let cleanedCount = 0;

  for (const [userId, tracker] of userProgressTrackers.entries()) {
    if (now - tracker.lastUpdateTime > staleThreshold) {
      clearTimeout(tracker.timeout);
      userProgressTrackers.delete(userId);
      cleanedCount++;
    }
  }

  if (cleanedCount > 0) {
    logger.debug(
      `[USER_PROGRESS] Cleaned up ${cleanedCount} stale progress trackers`
    );
  }
}, 30000); // Check every 30 seconds

/**
 * Finalize user progress by showing the final processing message
 */
async function finalizeUserProgress(
  userId: number,
  chatId: number,
  telegram: any
): Promise<void> {
  const tracker = userProgressTrackers.get(userId);
  if (!tracker) {
    return;
  }

  // Build final message
  const itemText =
    tracker.itemCount === 1 ? "Media" : `${tracker.itemCount} Media`;
  let queueInfo = "";
  if (tracker.jobIds.length > 0) {
    if (tracker.jobIds.length === 1) {
      queueInfo = `\nQueue: #${tracker.jobIds[0]}`;
    } else {
      // Show first and last job IDs if multiple
      queueInfo = `\nQueues: #${tracker.jobIds[0]}...#${
        tracker.jobIds[tracker.jobIds.length - 1]
      }`;
    }
  }
  const finalText = `✅ ${itemText} received - PROCESSING please wait${queueInfo}`;

  try {
    await telegram.editMessageText(
      chatId,
      tracker.progressMessageId,
      finalText
    );
  } catch (error) {
    logger.debug("Failed to finalize progress message", { error });
    // If edit fails, try sending new message
    try {
      await telegram.sendMessage(chatId, finalText);
    } catch (e2) {
      logger.error("Failed to send final progress message", { e2 });
    }
  }

  // Clean up tracker
  clearTimeout(tracker.timeout);
  userProgressTrackers.delete(userId);

  logger.debug(
    `[USER_PROGRESS] Finalized progress for user ${userId}: ${tracker.itemCount} items`
  );
}

/**
 * Handle single message (text or single media, including media group items)
 */
export async function handleSingleMessage(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType
) {
  const user = ctx.dbUser!;

  logger.info(
    `[HANDLE_SINGLE] START: user=${user.id}, type=${messageType}, initial_count=${user.initial_media_count}`
  );

  try {
    // Check if this is a reply to another message
    let replyToMessageId: number | undefined = undefined;
    let repliedToAlias: string | undefined = undefined;
    let quotedMessagePrefix: string | undefined = undefined;

    // DEBUG: Log reply_to_message detection
    const hasReplyProperty = "reply_to_message" in msg;
    const replyValue = (msg as any).reply_to_message;
    logger.info(`[REPLY_DEBUG] Checking for reply: hasProperty=${hasReplyProperty}, value=${replyValue ? 'present' : 'missing'}, msgId=${msg.message_id}`);
    if (replyValue) {
      logger.info(`[REPLY_DEBUG] reply_to_message details: message_id=${replyValue.message_id}, from=${JSON.stringify(replyValue.from)}`);
    }

    if ("reply_to_message" in msg && msg.reply_to_message) {
      // Retry logic to handle race condition with batch storage
      // When messages are relayed, mappings are batch-stored AFTER relay completes
      // This creates a timing window where fast replies might not find the mapping yet
      // CHANGED: More aggressive retry delays for large relays (can take 30-60 seconds)
      const maxRetries = 5; // Increased from 3
      const retryDelays = [200, 500, 1000, 2000, 3000]; // Total 6.7 seconds (was 800ms)
      let originalDbMessageId: number | undefined;

      for (let attempt = 0; attempt < maxRetries; attempt++) {
        originalDbMessageId = await getOriginalMessageId(
          user.telegram_id,
          msg.reply_to_message.message_id,
          user.id
        );

        if (originalDbMessageId) {
          break; // Found it!
        }

        if (attempt < maxRetries - 1) {
          // Wait before retry with exponential backoff
          await new Promise((resolve) =>
            setTimeout(resolve, retryDelays[attempt])
          );
          logger.debug(
            `Retry ${attempt + 1}/${maxRetries} for reply mapping lookup - user ${
              user.id
            } replying to telegram_msg_id ${msg.reply_to_message.message_id}`
          );
        }
      }

      if (originalDbMessageId) {
        // Found the mapping - fetch original message and sender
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

            // Always prepare fallback quote in case some recipients don't have the original
            // (e.g., they blocked the sender, or partial relay failure)
            quotedMessagePrefix = formatQuotedMessage({
              senderAlias: originalSender.alias || "Unknown",
              senderRankEmoji: getRankEmoji(originalSender.reputation),
              messageType: originalMessage.type,
              content: originalMessage.caption || undefined,
            });
          }
        }
      } else {
        // FALLBACK: Could not find reply mapping after retries
        // This happens when:
        // 1. User replied extremely fast (race condition with batch storage)
        // 2. Mapping was never stored (partial batch failure)
        // 3. Cache evicted and DB lookup failed
        logger.warn(
          `Reply mapping not found after ${maxRetries} retries, using quoted fallback ` +
            `for user ${user.id} replying to telegram_msg_id ${msg.reply_to_message.message_id}`
        );

        // Try to extract info from the reply_to_message directly
        // This is the relayed message the user is replying to
        const replyMsg = msg.reply_to_message;
        if ("text" in replyMsg || "caption" in replyMsg) {
          const content =
            ("text" in replyMsg ? replyMsg.text : replyMsg.caption) || "";

          // Parse the relayed message format to extract alias/rank
          // Format is usually: "[emoji] Alias\n\n[content]"
          const parsed = parseRelayedMessageHeader(content);

          quotedMessagePrefix = formatQuotedMessage({
            senderAlias: parsed.alias || "Unknown",
            senderRankEmoji: parsed.emoji || "",
            messageType:
              getMessageType({ message: replyMsg } as any) || "text",
            content: parsed.content,
          });

          logger.info(
            `Using fallback quote for reply: alias=${parsed.alias}, emoji=${parsed.emoji}`
          );
        }
      }
    }

    // Resolve sender's topic (if topics are enabled and message has a thread ID)
    let lobbyTopicId: number | null = null;
    if (settingsManager.getTopicsEnabled() && msg.message_thread_id) {
      const topic = await topicService.getTopicByThreadId(user.id, msg.message_thread_id);
      if (topic) {
        lobbyTopicId = topic.id;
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
      fileData,
      lobbyTopicId
    );
    logger.debug(`Stored message ${dbMessage.id} for user ${user.id}`);

    // Generate deduplication key (hybrid: file-level for media, message-level for text)
    // This key is used for Redis locking and BullMQ job ID to prevent duplicate processing
    const dedupKey = generateDedupKey(
      user.id,
      dbMessage.id,
      messageType,
      fileData?.file_unique_id
    );
    logger.info(
      `[RELAY] Generated dedup key: ${dedupKey} (type: ${messageType}, userId: ${user.id})`
    );

    // Delete original message immediately after storing to prevent duplicates
    // We have all the data we need (file_id, caption, etc.) stored in the database
    const { deleteMessageWithRetry } = await import("../../../utils/telegram");
    const deleteResult = await deleteMessageWithRetry(
      ctx.api,
      ctx.chat!.id,
      msg.message_id
    );

    if (deleteResult.success) {
      logger.debug(
        `Deleted original message ${msg.message_id} from user ${user.id} (early delete)`
      );
    } else {
      logger.warn(
        `Could not delete message ${msg.message_id} early: ${
          deleteResult.isPermanent ? "permanent error" : "temporary error"
        }`,
        { error: deleteResult.error }
      );
    }

    // Send immediate confirmation or update existing progress tracker
    let confirmationMessageId: number | undefined;
    let existingTracker = userProgressTrackers.get(user.id);

    if (messageType !== "text") {
      // For media: check if we have an active progress tracker (within 3s window)
      const now = Date.now();
      const hasActiveTracker =
        existingTracker &&
        now - existingTracker.lastUpdateTime < SINGLE_MEDIA_BATCH_WINDOW_MS;

      if (hasActiveTracker) {
        // Reuse existing progress message
        existingTracker.itemCount++;
        existingTracker.lastUpdateTime = now;
        confirmationMessageId = existingTracker.progressMessageId;

        // Update the progress message
        try {
          await ctx.api.editMessageText(
            ctx.chat!.id,
            confirmationMessageId,
            `📤 Uploading ${existingTracker.itemCount} media items...`
          );
        } catch (e) {
          logger.warn(`Failed to update progress message: ${e}`);
          // If edit fails, send new message
          try {
            const confirmMsg = await ctx.api.sendMessage(
              ctx.chat!.id,
              "📤 Uploading media..."
            );
            confirmationMessageId = confirmMsg.message_id;
          } catch (e2) {
            logger.warn(`Failed to send new progress message: ${e2}`);
          }
        }

        // Clear and reset timeout
        clearTimeout(existingTracker.timeout);
        existingTracker.timeout = setTimeout(() => {
          // Timeout fired - finalize the message
          finalizeUserProgress(user.id, ctx.chat!.id, ctx.api);
        }, SINGLE_MEDIA_BATCH_WINDOW_MS);

        logger.debug(
          `[USER_PROGRESS] Updated progress for user ${user.id}: ${existingTracker.itemCount} items`
        );
      } else {
        // No active tracker - create new progress message
        try {
          const confirmMsg = await ctx.api.sendMessage(
            ctx.chat!.id,
            "📤 Uploading media..."
          );
          confirmationMessageId = confirmMsg.message_id;

          // Clear any stale tracker
          if (existingTracker) {
            clearTimeout(existingTracker.timeout);
          }

          // Create new tracker
          const tracker: UserProgressTracker = {
            progressMessageId: confirmMsg.message_id,
            itemCount: 1,
            lastUpdateTime: now,
            jobIds: [],
            timeout: setTimeout(() => {
              finalizeUserProgress(user.id, ctx.chat!.id, ctx.api);
            }, SINGLE_MEDIA_BATCH_WINDOW_MS),
          };
          userProgressTrackers.set(user.id, tracker);

          logger.debug(
            `[USER_PROGRESS] Created new progress tracker for user ${user.id}`
          );
        } catch (e) {
          logger.warn(`Failed to send media upload confirmation: ${e}`);
        }
      }
    } else {
      // For text: brief checkmark that auto-deletes
      try {
        const confirmMsg = await ctx.api.sendMessage(ctx.chat!.id, "✓");
        setTimeout(async () => {
          try {
            await ctx.api.deleteMessage(ctx.chat!.id, confirmMsg.message_id);
          } catch (e) {
            // Ignore deletion errors
          }
        }, 2000);
      } catch (e) {
        logger.warn(`Failed to send text confirmation: ${e}`);
      }
    }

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
      // Message already deleted early, no need to delete again
      if (quotaResult.rejectionReason) {
        // Media type was rejected during initial collection
        await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
          quotaResult.rejectionReason,
          { parse_mode: "HTML" }
        );
        return;
      } else if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(ctx, user, quotaResult.allInitialMediaIds);
        return;
      } else if (quotaResult.newCount !== undefined) {
        await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
          `📸 Media ${
            quotaResult.newCount
          }/${settingsManager.getInitialMediaRequirement()} collected.\n` +
            `Send ${
              settingsManager.getInitialMediaRequirement() -
              quotaResult.newCount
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
      await sendMessageRateLimited(
        ctx.api,
        ctx.chat!.id,
        `⚠️ <b>Initial Requirement Not Met</b>\n\n` +
          `You need to send ${settingsManager.getInitialMediaRequirement()} media items (photos, videos, etc.) before you can send text messages.\n` +
          `Current progress: ${
            user.initial_media_count
          }/${settingsManager.getInitialMediaRequirement()}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check if user has permission to send messages
    const permissionError = await checkUserMessagePermission(user.id);
    if (permissionError) {
      await sendMessageRateLimited(
        ctx.api,
        ctx.chat!.id,
        permissionError,
        { parse_mode: "HTML" }
      );
      return;
    }

    // FEATURE FLAG: Queue-based relay (if enabled)
    if (config.queueEnabled) {
      logger.info(
        `[QUEUE] Enqueueing relay job for user ${user.id}, message ${dbMessage.id}`
      );

      try {
        // Extract file data for media messages
        const fileData =
          messageType !== "text" ? extractFileData(msg) || undefined : undefined;

        // Enqueue relay job
        const enqueueResult = await enqueueRelayJob({
          userId: user.id,
          chatId: ctx.chat!.id,
          dbMessageId: dbMessage.id,
          messageType,
          caption: messageType === "text" ? (msg as any).text : (msg as any).caption,
          fileData,
          replyToMessageId,
          repliedToAlias,
          quotedMessagePrefix,
          senderAlias: user.alias!,
          dedupKey, // NEW: Add dedup key for Redis locking and job ID
          senderRoleId: user.role_id,
          senderIsWhitelisted: user.is_whitelisted,
          senderReputation: user.reputation,
          effectId: (msg as any).effect_id || undefined,
          showCaptionAboveMedia: (msg as any).show_caption_above_media || undefined,
          topicId: lobbyTopicId,
          createdAt: Date.now(),
        });

        if (!enqueueResult.success) {
          // Rate limit exceeded
          if (enqueueResult.rateLimit && !enqueueResult.rateLimit.allowed) {
            await sendMessageRateLimited(
              ctx.api,
              ctx.chat!.id,
              `⚠️ <b>Slow Down</b>\n\n${enqueueResult.rateLimit.reason}`,
              { parse_mode: "HTML" }
            );
            return;
          }

          // Other enqueue error
          throw new Error(
            enqueueResult.error || "Failed to enqueue relay job"
          );
        }

        logger.info(
          `[QUEUE] Successfully enqueued job ${enqueueResult.jobId} for user ${user.id}`
        );

        // Add job ID to tracker for batch display
        if (confirmationMessageId && messageType !== "text") {
          const tracker = userProgressTrackers.get(user.id);
          if (tracker && enqueueResult.jobId) {
            tracker.jobIds.push(enqueueResult.jobId);
            logger.debug(
              `[USER_PROGRESS] Added job ${enqueueResult.jobId} to tracker for user ${user.id}`
            );
          }
        }

        // Done - relay will happen in background via worker
        // The timeout will finalize the progress message when no more items arrive
        return;
      } catch (error) {
        logger.error(
          `[QUEUE] Failed to enqueue relay job for user ${user.id}:`,
          error
        );

        // Fall back to direct relay on queue failure
        logger.warn(
          `[QUEUE] Falling back to direct relay for user ${user.id} due to queue error`
        );
        // Continue to legacy relay logic below
      }
    }

    // LEGACY: Direct relay (if queue disabled or queue failed)
    // In legacy mode, finalize progress immediately since relay is synchronous
    if (confirmationMessageId && messageType !== "text") {
      const tracker = userProgressTrackers.get(user.id);
      if (tracker) {
        // Finalize immediately for legacy relay
        clearTimeout(tracker.timeout);
        await finalizeUserProgress(user.id, ctx.chat!.id, ctx.api);
      } else {
        // Fallback if no tracker exists
        try {
          await ctx.api.editMessageText(
            ctx.chat!.id,
            confirmationMessageId,
            "✅ Media received - PROCESSING please wait"
          );
        } catch (error) {
          logger.debug("Failed to update confirmation for legacy relay", {
            error,
          });
        }
      }
    }

    // Get recipients (topic filtering applied inside when lobbyTopicId is set)
    let recipients = await getRecipientsForRelay(user.id, lobbyTopicId ?? undefined);

    // Pre-fetch recipient thread IDs for topic-scoped relay
    let recipientThreadMap: Map<number, number> | undefined;
    if (lobbyTopicId && settingsManager.getTopicsEnabled()) {
      recipientThreadMap = await topicService.getThreadIdsForRecipients(
        recipients.map((r) => r.id),
        lobbyTopicId
      );
    }

    // Filter out users who are already marked as blocked in Redis cache
    // This prevents race conditions where multiple concurrent operations try to send to blocked users
    if (recipients.length > 0) {
      const blockedUserIds = await getBlockedUsersFromList(
        recipients.map((r) => r.telegram_id)
      );
      if (blockedUserIds.size > 0) {
        const originalCount = recipients.length;
        recipients = recipients.filter(
          (r) => !blockedUserIds.has(r.telegram_id)
        );
        logger.info(
          `[RELAY] Filtered ${blockedUserIds.size} blocked users from recipient list ` +
            `(${originalCount} → ${recipients.length})`
        );
      }
    }

    const rankEmoji = getRankEmoji(user.reputation);

    // For very large audiences, send immediate acknowledgment
    let statusMessageId: number | undefined = undefined;
    if (recipients.length > 200) {
      try {
        const statusMsg = await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
          `📤 <b>Sending to ${recipients.length} users...</b>\n\nThis may take a moment.`,
          { parse_mode: "HTML" }
        );
        if (statusMsg && "message_id" in statusMsg) {
          statusMessageId = statusMsg.message_id;
        }
      } catch (e) {
        // Ignore if acknowledgment fails
      }
    }

    // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
    let replyMessageIdMap = new Map<number, number>();
    if (replyToMessageId) {
      replyMessageIdMap = await getRelayedMessageIdsBatch(
        replyToMessageId,
        recipients.map((r) => r.id)
      );

      const missingCount = recipients.length - replyMessageIdMap.size;
      if (missingCount > 0) {
        logger.warn(
          `[RELAY] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
            `they may not have received the original message (user ${user.id} replying to message ${replyToMessageId})`
        );
      } else {
        logger.debug(
          `[RELAY] Batch fetched ${replyMessageIdMap.size} reply message IDs for ${recipients.length} recipients`
        );
      }
    }

    // ===== SENDER-FIRST RELAY =====
    // Relay to sender BEFORE recipients for instant feedback
    try {
      let senderReplyToMessageId: number | undefined = undefined;
      let senderQuotedPrefix: string | undefined = undefined;
      if (replyToMessageId) {
        const relayedMsgId = await getRelayedMessageId(replyToMessageId, user.id);
        if (relayedMsgId) {
          senderReplyToMessageId = relayedMsgId;
        } else if (quotedMessagePrefix) {
          senderQuotedPrefix = quotedMessagePrefix;
          logger.debug(
            `[RELAY] Sender ${user.id} missing reply message ID for original message ${replyToMessageId} - using quoted fallback`
          );
        }
      }

      // Look up sender's thread ID for topic-scoped relay
      const senderThreadId = lobbyTopicId
        ? await topicService.getThreadIdForUser(user.id, lobbyTopicId)
        : undefined;

      const senderProtectContent = settingsManager.shouldProtectContent(undefined, user.is_whitelisted, user.role_id);
      const senderMsg = await relaySenderSingleMessage(
        ctx,
        msg,
        messageType,
        rankEmoji,
        user.alias!,
        repliedToAlias,
        senderReplyToMessageId,
        user.role_id,
        user.is_whitelisted,
        senderQuotedPrefix,
        user.reputation,
        dbMessage.id,
        senderProtectContent,
        senderThreadId ?? undefined
      );

      if (senderMsg && senderMsg.message && senderMsg.message.message_id) {
        await addMappingToCache(user.telegram_id, senderMsg.message.message_id, dbMessage.id);
        await storeMessageMapping(
          user.telegram_id,
          senderMsg.message.message_id,
          dbMessage.id,
          user.id
        );
      }

      // Delete status message now that sender has their relayed message
      if (statusMessageId) {
        try {
          await ctx.api.deleteMessage(ctx.chat!.id, statusMessageId);
          statusMessageId = undefined; // Prevent double-deletion later
        } catch (e) {
          // Ignore deletion errors
        }
      }
    } catch (senderRelayError) {
      // Log but don't fail - recipient relay should still proceed
      logger.error("Failed to relay message to sender (sender-first)", {
        userId: user.id,
        error: senderRelayError,
      });
    }

    // Relay to all recipients using batched processing for scalability
    logger.info(
      `[RELAY] Starting relay to ${recipients.length} recipients for user ${user.id}`
    );

    // Track deactivated users for removal
    const deactivatedUserTelegramIds: number[] = [];

    const relayResults = await processBatched(
      recipients,
      RELAY_BATCH_SIZE,
      async (recipient) => {
        try {
          // Use pre-fetched reply message ID from batch query
          const recipientReplyToMessageId = replyToMessageId
            ? replyMessageIdMap.get(recipient.id)
            : undefined;

          // If recipient doesn't have the original message, use quoted fallback
          // This happens when:
          // 1. Recipient blocked the original sender (never received the message)
          // 2. Partial relay failure (mapping not stored for this recipient)
          // 3. Recipient joined after the original message was sent
          let quotedPrefixForRecipient: string | undefined = undefined;
          if (replyToMessageId && !recipientReplyToMessageId && quotedMessagePrefix) {
            quotedPrefixForRecipient = quotedMessagePrefix;
            logger.debug(
              `[RELAY] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${replyToMessageId} - using quoted fallback`
            );
          } else if (replyToMessageId && !recipientReplyToMessageId) {
            logger.debug(
              `[RELAY] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${replyToMessageId}`
            );
          }

          logger.info("[RATING] About to relay message to recipient", {
            messageId: dbMessage.id,
            recipientId: recipient.id,
            recipientTelegramId: recipient.telegram_id,
            messageType,
          });

          // Look up recipient's thread ID for topic-scoped relay
          const recipientThreadId = recipientThreadMap?.get(recipient.id);

          const recipientProtectContent = settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
          const relayResult = await relaySingleMessageToRecipient(
            ctx,
            recipient.telegram_id,
            msg as any,
            messageType,
            rankEmoji,
            user.alias!,
            repliedToAlias,
            recipientReplyToMessageId,
            undefined, // use default retries
            user.role_id,
            user.is_whitelisted,
            quotedPrefixForRecipient, // Pass quoted fallback for recipients missing original
            user.reputation, // Pass reputation for cosmetic perks
            dbMessage.id, // Pass database message ID for rating buttons
            recipientProtectContent,
            recipientThreadId
          );

          // Check if user is deactivated/blocked
          if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
            // Mark as blocked in Redis IMMEDIATELY so other concurrent operations skip this user
            await markUserAsBlockedImmediate(relayResult.recipientTelegramId);
            deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
            return { success: false, isDeactivated: true, mapping: null };
          }

          const relayedMsg = relayResult.message;
          // Return mapping data for batch insert (don't store yet)
          if (relayedMsg && relayedMsg.message_id) {
            return {
              success: true,
              isDeactivated: false,
              mapping: {
                recipientTelegramId: recipient.telegram_id,
                relayedMessageId: relayedMsg.message_id,
                originalMessageDbId: dbMessage.id,
                recipientUserId: recipient.id,
              },
            };
          } else {
            // Track failed relay for user notification
            logger.error("Failed to relay message to recipient", {
              senderId: user.id,
              senderAlias: user.alias,
              recipientId: recipient.id,
              recipientTelegramId: recipient.telegram_id,
              messageType,
            });
            return { success: false, isDeactivated: false, mapping: null };
          }
        } catch (error) {
          logger.error("Failed to relay message to recipient", {
            senderId: user.id,
            recipientId: recipient.id,
            error,
          });
          return { success: false, isDeactivated: false, mapping: null };
        }
      },
      (batchNum, totalBatches) => {
        // Log progress for large relays
        if (totalBatches > 5) {
          logger.info(
            `[RELAY] Progress: batch ${batchNum}/${totalBatches} completed for user ${user.id}`
          );
        }
      },
      PARALLEL_BATCHES
    );

    // OPTIMISTIC CACHE + WRITE-BEHIND PERSISTENCE:
    // 1. Collect all successful mappings
    // 2. Write to Redis cache in batch (shared across all processes - instant availability)
    // 3. Enqueue async job for PostgreSQL persistence (write-behind pattern)
    const mappingsToCache: Array<{
      recipientTelegramId: number;
      relayedMessageId: number;
      originalMessageDbId: number;
    }> = [];
    const mappingsToPersist: Array<{
      messageId: number;
      recipientUserId: number;
      telegramMessageId: number;
    }> = [];

    for (const result of relayResults) {
      if (result.status === "fulfilled" && result.value.mapping !== null) {
        const mapping = result.value.mapping;

        // Collect for Redis cache
        mappingsToCache.push({
          recipientTelegramId: mapping.recipientTelegramId,
          relayedMessageId: mapping.relayedMessageId,
          originalMessageDbId: mapping.originalMessageDbId,
        });

        // Collect for PostgreSQL persistence
        mappingsToPersist.push({
          messageId: mapping.originalMessageDbId,
          recipientUserId: mapping.recipientUserId,
          telegramMessageId: mapping.relayedMessageId,
        });
      }
    }

    // Batch write to Redis cache (fast, shared across all processes)
    if (mappingsToCache.length > 0) {
      await addMappingsToCacheBatch(mappingsToCache);
    }

    // Enqueue async job for PostgreSQL persistence (write-behind pattern)
    if (mappingsToPersist.length > 0) {
      await enqueueMessageMappingPersistJob({
        mappings: mappingsToPersist,
        createdAt: Date.now(),
      });
    }

    logger.info(
      `[RELAY] Cached ${mappingsToCache.length} mappings to Redis, enqueued ${mappingsToPersist.length} for DB persistence`
    );

    // Remove deactivated users from database
    await removeDeactivatedUsers(deactivatedUserTelegramIds);

    const successfulRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "fulfilled" && r.value.success
    ).length;

    // Count deactivated users separately
    const deactivatedRelays = countDeactivatedRelays(relayResults as any);

    // Only count non-deactivated failures as actual failures
    const failedRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)
    ).length;

    logger.info(
      `[RELAY] Completed relay: ${successfulRelays}/${recipients.length} recipients (${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${user.id}`
    );

    // Delete status message if it wasn't already deleted after sender relay
    if (statusMessageId) {
      try {
        await ctx.api.deleteMessage(ctx.chat!.id, statusMessageId);
      } catch (e) {
        // Ignore deletion errors
      }
    }

    // Only notify about significant failures (more than 5% of recipients)
    // Most failures are temporary network/API issues that resolve themselves
    // Deactivated users are automatically removed and don't count
    const activeRecipientCount = recipients.length - deactivatedRelays;
    const failureRate =
      activeRecipientCount > 0 ? failedRelays / activeRecipientCount : 0;

    if (failedRelays > 0 && (failedRelays >= 10 || failureRate > 0.05)) {
      try {
        await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
          `⚠️ <b>Some Delivery Issues</b>\n\nYour message was sent to ${
            recipients.length - failedRelays - deactivatedRelays
          }/${activeRecipientCount} active recipients. ${failedRelays} delivery(ies) had issues (likely temporary). This has been logged for review.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify user about relay failures", {
          userId: user.id,
          error,
        });
      }
    }

    // NOTE: Sender relay already completed before recipient relay (sender-first pattern)
  } catch (error) {
    logError(error as Error, { userId: user.id });

    // Log critical error to bot log topic for admin visibility
    await logCriticalError(
      `Failed to relay message from user ${user.id} (${user.alias})`,
      {
        userId: user.id,
        userAlias: user.alias,
        messageType,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("Failed to log relay error to botlog", { logErr });
    });

    // Notify user that relay failed
    try {
      await sendMessageRateLimited(
        ctx.api,
        ctx.chat!.id,
        `❌ <b>Message Relay Failed</b>\n\n` +
          `There was an error processing your message. This has been logged for review.\n\n` +
          `Please try again in a moment.`,
        { parse_mode: "HTML" }
      );
    } catch (notifyError) {
      logger.error("Failed to notify user about relay error", { notifyError });
    }
  }
}
