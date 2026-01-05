/**
 * Media Group Processor Module
 *
 * Handles buffering and processing of media groups (albums) sent by users.
 * Includes timeout handling, group assembly, and relay orchestration.
 */

import { BotContext } from "../auth";
import { Message as TelegramMessage, Telegram } from "telegraf/types";
import { MessageType, User } from "../../../types/database";
import {
  storeMessage,
  extractFileData,
  getMessageById,
} from "../../services/mediaService";
import { getUserById, getRecipientsForRelay } from "../../services/user";
import { getRankEmoji } from "../../services/rankService";
import {
  checkUserRateLimit,
  sendMessageRateLimited,
} from "../../services/rateLimit";
import { logger, logError } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { config } from "../../../utils/config";
import { settingsManager } from "../../../utils/settingsManager";
import { withTimeout, TimeoutError } from "../../../utils/time";
import { parseRelayedMessageHeader } from "../../../utils/messageFormatting";
import {
  getOriginalMessageId,
  getRelayedMessageId,
  getRelayedMessageIdsBatch,
  storeMessageMappingBatch,
} from "./messageMapper";
import { updateUserQuota, checkUserMessagePermission } from "./quotaManager";
import { sendApprovalRequest } from "./approvalFlow";
import { relayMediaGroupToRecipient } from "./mediaHandler/index";
import {
  processBatched,
  RELAY_BATCH_SIZE,
  PARALLEL_BATCHES,
} from "./relayOrchestrator";
import {
  removeDeactivatedUsers,
  countDeactivatedRelays,
} from "./deactivatedUserHandler";
import { enqueueMediaGroupRelayJob } from "../../../queue";

/**
 * Buffer for collecting media group items before sending
 */
export interface MediaGroupBuffer {
  messages: TelegramMessage[];
  messageType: MessageType;
  userId: number;
  dbMessageIds: number[];
  timeout: NodeJS.Timeout;
  telegram: Telegram; // Store telegram instance to avoid stale context
  chatId: number; // Store chat ID for operations
  isProcessing: boolean; // Flag to prevent duplicate processing
  cancelled: boolean; // Flag to cancel timeout callback execution (prevents memory leaks)
}

/**
 * Specialized cache for media group buffers that automatically clears timeouts
 * Prevents memory leaks by using LRU eviction and TTL-based cleanup
 */
class MediaGroupBufferCache extends LRUCache<string, MediaGroupBuffer> {
  /**
   * Override delete to clear timeout and set cancellation flag before removing
   * This prevents memory leaks from timeout callback promise chains
   */
  delete(key: string): boolean {
    const entry = this.cache.get(key);
    if (entry) {
      try {
        // Set cancellation flag to prevent timeout callback execution
        entry.value.cancelled = true;
        clearTimeout(entry.value.timeout);
        logger.debug(`[MEDIA_GROUP] Cleared timeout for ${key}`);
      } catch (error) {
        logger.error(`[MEDIA_GROUP] Error clearing timeout for ${key}`, {
          error,
        });
      }
    }
    return super.delete(key);
  }

  /**
   * Override clear to clear all timeouts
   */
  clear(): void {
    for (const entry of this.cache.values()) {
      try {
        clearTimeout(entry.value.timeout);
      } catch (error) {
        logger.error("[MEDIA_GROUP] Error clearing timeout during clear", {
          error,
        });
      }
    }
    super.clear();
  }

  /**
   * Override cleanup to clear expired timers
   */
  cleanup(): number {
    try {
      const now = Date.now();
      let removed = 0;

      for (const [key, entry] of this.cache.entries()) {
        try {
          if (now - entry.timestamp > this.ttlMs) {
            clearTimeout(entry.value.timeout);
            this.cache.delete(key);
            removed++;
            logger.debug(`[MEDIA_GROUP] Cleaned up expired buffer ${key}`);
          }
        } catch (error) {
          logger.error(`[MEDIA_GROUP] Error cleaning up buffer entry ${key}`, {
            error,
          });
        }
      }

      if (removed > 0) {
        logger.info(`[MEDIA_GROUP] Cleanup removed ${removed} expired buffers`);
      }
      return removed;
    } catch (error) {
      logger.error("[MEDIA_GROUP] Error during buffer cleanup", { error });
      return 0;
    }
  }
}

/**
 * Cache for media group buffers with TTL and automatic cleanup
 * Max 1000 buffers with 30 second TTL (10x the 3 second processing window)
 * Reduced from 5 minutes to prevent memory accumulation
 */
export const mediaGroupBuffers = new MediaGroupBufferCache({
  maxSize: 1000,
  ttlMs: 30 * 1000, // 30 seconds (reduced from 5 minutes)
});

// Start automatic cleanup every 5 minutes
mediaGroupBuffers.startAutoCleanup(5 * 60 * 1000);

/**
 * Track which media groups are currently being processed to prevent duplicates
 */
export const processingMediaGroups = new Set<string>();

/**
 * Locks for media group operations to prevent race conditions
 * Maps media group ID to a Promise that completes when the operation is done
 */
const mediaGroupLocks = new Map<string, Promise<void>>();

/**
 * Track lock creation timestamps to detect and clean up stale locks
 * Maps media group ID to timestamp when lock was created
 */
const lockTimestamps = new Map<string, number>();

/**
 * Timeout for media group locks (10 seconds - reduced from 30s)
 * Locks should only exist during buffer operations (~100ms)
 * Stale locks are force-cleaned to prevent deadlocks and memory leaks
 */
const LOCK_TIMEOUT_MS = 10 * 1000; // Reduced to 10s for faster cleanup

/**
 * Cleanup interval for stale locks (check every 10 seconds)
 * More frequent checks to quickly detect and clean stale locks
 */
const LOCK_CLEANUP_INTERVAL_MS = 10 * 1000;

/**
 * Periodic cleanup for stale media group locks
 * Prevents memory leaks and deadlocks from uncompleted operations
 */
setInterval(() => {
  const now = Date.now();
  let cleanedCount = 0;

  for (const [key, timestamp] of lockTimestamps.entries()) {
    if (now - timestamp > LOCK_TIMEOUT_MS) {
      mediaGroupLocks.delete(key);
      lockTimestamps.delete(key);
      cleanedCount++;

      logger.warn(`[MEDIA_GROUP] Cleared stale lock: ${key}`, {
        age: Math.round((now - timestamp) / 1000) + "s",
        reason: "Lock exceeded timeout - possible crashed operation",
      });
    }
  }

  // Log summary if locks were cleaned
  if (cleanedCount > 0) {
    logger.warn(
      `[MEDIA_GROUP] Lock cleanup: removed ${cleanedCount} stale locks`,
      {
        remainingLocks: lockTimestamps.size,
      }
    );
  }

  // Warn if too many locks are accumulating
  if (lockTimestamps.size > 100) {
    logger.error(
      `[MEDIA_GROUP] WARNING: ${lockTimestamps.size} active locks detected`,
      {
        message:
          "High number of locks may indicate a problem with lock cleanup or high concurrency",
      }
    );
  }
}, LOCK_CLEANUP_INTERVAL_MS);

/**
 * Helper to delete messages with batched error logging
 * Reduces log spam when many deletions fail
 */
async function deleteMessagesWithBatchedLogging(
  telegram: Telegram,
  chatId: number,
  messages: TelegramMessage[]
): Promise<void> {
  const results = await Promise.allSettled(
    messages.map((msg) =>
      (telegram as any).deleteMessage(chatId, msg.message_id)
    )
  );

  // Count and batch log failures instead of individual logging
  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length > 0) {
    logger.warn(
      `[MEDIA_GROUP] Failed to delete ${failures.length}/${messages.length} messages`,
      {
        chatId,
        totalMessages: messages.length,
        failures: failures.length,
        // Only log first few errors to avoid spam
        sampleErrors: failures.slice(0, 3).map((r) => {
          if (r.status === "rejected") {
            return r.reason instanceof Error ? r.reason.message : String(r.reason);
          }
          return null;
        }),
      }
    );
  }
}

/**
 * Handle media group item - buffer items and send as group
 */
export async function handleMediaGroupItem(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType,
  mediaGroupId: string
) {
  const user = ctx.dbUser!;

  // Wait for any existing lock on this media group to prevent race conditions
  const existingLock = mediaGroupLocks.get(mediaGroupId);
  if (existingLock) {
    await existingLock;
  }

  // Create a new lock for this operation
  let resolveLock: () => void;
  const lockPromise = new Promise<void>((resolve) => {
    resolveLock = resolve;
  });
  mediaGroupLocks.set(mediaGroupId, lockPromise);
  lockTimestamps.set(mediaGroupId, Date.now()); // Track creation time for cleanup

  try {
    // Check if this is a reply to another message
    let replyToMessageId: number | undefined = undefined;
    let repliedToAlias: string | undefined = undefined;
    // NOTE: quotedMessagePrefix not used for media groups - reply info is stored in DB messages
    // and handled through relayMediaGroupToRecipient function
    // let quotedMessagePrefix: string | undefined = undefined;

    if ("reply_to_message" in msg && msg.reply_to_message) {
      // Retry logic to handle race condition with batch storage
      // (same as in singleMessageProcessor.ts)
      const maxRetries = 3;
      const retryDelays = [100, 200, 500]; // Total 800ms max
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
            `[MEDIA_GROUP] Retry ${attempt + 1}/${maxRetries} for reply mapping lookup - user ${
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
            // NOTE: Media groups don't need quotedMessagePrefix - reply info is in DB
          }
        }
      } else {
        // FALLBACK: Could not find reply mapping after retries
        logger.warn(
          `[MEDIA_GROUP] Reply mapping not found after ${maxRetries} retries, using quoted fallback ` +
            `for user ${user.id} replying to telegram_msg_id ${msg.reply_to_message.message_id}`
        );

        // Try to extract info from the reply_to_message directly
        const replyMsg = msg.reply_to_message;
        if ("text" in replyMsg || "caption" in replyMsg) {
          const content =
            ("text" in replyMsg ? replyMsg.text : replyMsg.caption) || "";

          // Parse the relayed message format to extract alias/rank
          const parsed = parseRelayedMessageHeader(content);

          // NOTE: Media groups don't use quotedMessagePrefix in relay
          // The retry logic above will help find the mapping in most cases

          logger.info(
            `[MEDIA_GROUP] Reply mapping not found - relay will proceed without reply link: alias=${parsed.alias}, emoji=${parsed.emoji}`
          );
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
        telegram: ctx.telegram as any,
        chatId: ctx.chat!.id,
        isProcessing: false,
        cancelled: false,
        timeout: setTimeout(() => {
          // Check cancellation flag to prevent memory leak from stale promise chains
          const currentBuffer = mediaGroupBuffers.get(mediaGroupId);
          if (!currentBuffer || currentBuffer.cancelled) {
            logger.debug(
              `[MEDIA_GROUP] Timeout callback cancelled for ${mediaGroupId}`
            );
            return;
          }

          // Wrap in try-catch to prevent unhandled promise rejections
          processMediaGroup(mediaGroupId).catch((error) => {
            logger.error(
              `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
              { error }
            );

            // Notify user about failure
            const failedBuffer = mediaGroupBuffers.get(mediaGroupId);
            if (failedBuffer && !failedBuffer.cancelled) {
              sendMessageRateLimited(
                failedBuffer.telegram as any,
                failedBuffer.chatId,
                "❌ Failed to process your media group. Please try sending again.",
                { parse_mode: "HTML" }
              ).catch((notifyError) =>
                logger.error(
                  "Failed to notify user about media group failure",
                  {
                    notifyError,
                  }
                )
              );
            }

            // Clean up buffer and processing flag on error
            mediaGroupBuffers.delete(mediaGroupId);
            processingMediaGroups.delete(mediaGroupId);
          });
        }, 3000), // 3 second timeout to handle large batches
      };
      mediaGroupBuffers.set(mediaGroupId, buffer);
      logger.info(
        `[MEDIA_GROUP] Created buffer for ${mediaGroupId} (user ${user.id})`
      );
    } else {
      // Validate media group ownership to prevent ID collision
      if (buffer.userId !== user.id) {
        logger.error(
          `[MEDIA_GROUP] Media group ID collision detected: ${mediaGroupId}`,
          {
            bufferUserId: buffer.userId,
            currentUserId: user.id,
            bufferUserAlias: user.alias,
          }
        );

        // Delete stale buffer and create new one
        mediaGroupBuffers.delete(mediaGroupId);

        // Create new buffer for current user
        buffer = {
          messages: [],
          messageType,
          userId: user.id,
          dbMessageIds: [],
          telegram: ctx.telegram as any,
          chatId: ctx.chat!.id,
          isProcessing: false,
          cancelled: false,
          timeout: setTimeout(() => {
            // Check cancellation flag to prevent memory leak from stale promise chains
            const currentBuffer = mediaGroupBuffers.get(mediaGroupId);
            if (!currentBuffer || currentBuffer.cancelled) {
              logger.debug(
                `[MEDIA_GROUP] Timeout callback cancelled for ${mediaGroupId}`
              );
              return;
            }

            processMediaGroup(mediaGroupId).catch((error) => {
              logger.error(
                `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
                { error }
              );

              // Notify user about failure
              const failedBuffer = mediaGroupBuffers.get(mediaGroupId);
              if (failedBuffer && !failedBuffer.cancelled) {
                sendMessageRateLimited(
                  failedBuffer.telegram as any,
                  failedBuffer.chatId,
                  "❌ Failed to process your media group. Please try sending again.",
                  { parse_mode: "HTML" }
                ).catch((notifyError) =>
                  logger.error(
                    "Failed to notify user about media group failure",
                    { notifyError }
                  )
                );
              }

              mediaGroupBuffers.delete(mediaGroupId);
              processingMediaGroups.delete(mediaGroupId);
            });
          }, 3000),
        };
        mediaGroupBuffers.set(mediaGroupId, buffer);
        logger.info(
          `[MEDIA_GROUP] Created new buffer after collision for ${mediaGroupId} (user ${user.id})`
        );
      } else {
        // Only update timeout if not already processing
        if (!buffer.isProcessing) {
          clearTimeout(buffer.timeout);
          buffer.cancelled = false; // Reset cancellation flag for new timeout
          buffer.timeout = setTimeout(() => {
            // Check cancellation flag to prevent memory leak from stale promise chains
            const currentBuffer = mediaGroupBuffers.get(mediaGroupId);
            if (!currentBuffer || currentBuffer.cancelled) {
              logger.debug(
                `[MEDIA_GROUP] Timeout callback cancelled for ${mediaGroupId}`
              );
              return;
            }

            // Wrap in try-catch to prevent unhandled promise rejections
            processMediaGroup(mediaGroupId).catch((error) => {
              logger.error(
                `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
                { error }
              );

              // Notify user about failure
              const failedBuffer = mediaGroupBuffers.get(mediaGroupId);
              if (failedBuffer && !failedBuffer.cancelled) {
                sendMessageRateLimited(
                  failedBuffer.telegram as any,
                  failedBuffer.chatId,
                  "❌ Failed to process your media group. Please try sending again.",
                  { parse_mode: "HTML" }
                ).catch((notifyError) =>
                  logger.error(
                    "Failed to notify user about media group failure",
                    { notifyError }
                  )
                );
              }

              // Clean up buffer and processing flag on error
              mediaGroupBuffers.delete(mediaGroupId);
              processingMediaGroups.delete(mediaGroupId);
            });
          }, 3000); // 3 second timeout to handle large batches
        } else {
          logger.debug(
            `[MEDIA_GROUP] Buffer ${mediaGroupId} is already processing, not resetting timeout`
          );
        }
      }
    }

    // Check media group size limit BEFORE adding to buffer
    const maxSize = config.maxMediaGroupSize;
    if (buffer!.messages.length >= maxSize) {
      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
        `⚠️ <b>Media Group Too Large</b>\n\n` +
          `This media group has reached the maximum size of ${maxSize} items. ` +
          `Additional items will be rejected. Please send media in smaller batches.`,
        { parse_mode: "HTML" }
      );
      logger.warn(
        `[MEDIA_GROUP] Group ${mediaGroupId} exceeded size limit (${
          buffer!.messages.length
        }/${maxSize}), rejecting item`
      );
      return;
    }

    // Check rate limit for EACH media item being buffered
    const rateLimitCheck = checkUserRateLimit(user.id);
    if (!rateLimitCheck.allowed) {
      let message = `⚠️ <b>Rate Limit Exceeded</b>\n\n${rateLimitCheck.reason}`;

      // Add block expiry information if auto-blocked
      if (rateLimitCheck.autoBlocked && rateLimitCheck.blockExpiresAt) {
        const timeRemaining =
          rateLimitCheck.blockExpiresAt.getTime() - Date.now();
        const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));
        message += `\n\n<i>Your messages will automatically be unblocked in ${minutesRemaining} minute${
          minutesRemaining !== 1 ? "s" : ""
        }.</i>`;
      }

      await sendMessageRateLimited(ctx.telegram, ctx.chat!.id, message, {
        parse_mode: "HTML",
      });
      logger.warn(
        `[MEDIA_GROUP] Rate limit exceeded for user ${user.id} while buffering media group item`
      );
      return;
    }

    // Add to buffer
    buffer!.messages.push(msg);
    buffer!.dbMessageIds.push(dbMessage.id);

    logger.info(
      `[MEDIA_GROUP] Buffered message ${msg.message_id} for ${mediaGroupId} (${
        buffer!.messages.length
      } items)`
    );

    // Send immediate confirmation with count for each item in group (direct, not rate limited)
    try {
      const confirmMsg = await ctx.telegram.sendMessage(
        ctx.chat!.id,
        `✅ Media ${buffer!.messages.length} received`
      );
      // Delete confirmation after 5 seconds
      setTimeout(async () => {
        try {
          await ctx.telegram.deleteMessage(ctx.chat!.id, confirmMsg.message_id);
        } catch (e) {
          // Ignore deletion errors
        }
      }, 5000);
    } catch (e) {
      logger.warn(`Failed to send media receive confirmation: ${e}`);
    }
  } finally {
    // Always release the lock
    resolveLock!();
    mediaGroupLocks.delete(mediaGroupId);
    lockTimestamps.delete(mediaGroupId); // Clean up timestamp tracking
  }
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

  // Rate limiting is now checked per-item during buffering (see handleMediaGroupItem)
  // No need to check again here

  // Check if already processing (race condition protection)
  if (buffer.isProcessing || processingMediaGroups.has(mediaGroupId)) {
    logger.warn(
      `[MEDIA_GROUP] Already processing ${mediaGroupId}, skipping duplicate`
    );
    return;
  }

  // Mark as processing
  buffer.isProcessing = true;
  processingMediaGroups.add(mediaGroupId);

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
    // Wrap the entire processing logic with timeout protection (120 seconds)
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
      120000, // 2 minute timeout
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
        await sendMessageRateLimited(
          telegram as any,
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
  } finally {
    // Always clean up processing flag
    processingMediaGroups.delete(mediaGroupId);
  }
}

/**
 * Internal media group processing logic (separated for timeout wrapping)
 */
async function processMediaGroupInternal(
  messages: TelegramMessage[],
  messageType: MessageType,
  userId: number,
  user: User,
  dbMessageIds: number[],
  telegram: Telegram,
  chatId: number,
  mediaGroupId: string
) {
  try {
    // Create minimal context object for functions that need it
    const minimalCtx = {
      telegram: telegram as any,
      chat: { id: chatId },
      dbUser: user, // Add dbUser property that quotaManager requires
      reply: async (text: string, extra?: Record<string, unknown>) => {
        return await sendMessageRateLimited(
          telegram as any,
          chatId,
          text,
          extra
        );
      },
      deleteMessage: async (messageId: number) => {
        return await (telegram as any).deleteMessage(chatId, messageId);
      },
    } as any as BotContext;

    // Update quotas
    const currentInitialCount = user.initial_media_count;
    const quotaResult = await updateUserQuota(
      minimalCtx,
      userId,
      messageType,
      currentInitialCount,
      messages.length
    );

    // Handle initial quota collection BEFORE deleting messages
    if (!quotaResult.shouldContinue) {
      // Delete original messages with batched error logging
      await deleteMessagesWithBatchedLogging(telegram as any, chatId, messages);

      if (quotaResult.rejectionReason) {
        // Media type was rejected during initial collection
        await sendMessageRateLimited(
          telegram as any,
          chatId,
          quotaResult.rejectionReason,
          { parse_mode: "HTML" }
        );
      } else if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(
          minimalCtx,
          user,
          quotaResult.allInitialMediaIds
        );
      } else if (quotaResult.newCount !== undefined) {
        await sendMessageRateLimited(
          telegram as any,
          chatId,
          `📸 Media ${
            quotaResult.newCount
          }/${settingsManager.getInitialMediaRequirement()} collected.\n` +
            `Send ${
              settingsManager.getInitialMediaRequirement() -
              quotaResult.newCount
            } more to complete initial requirement.`,
          { parse_mode: "HTML" }
        );
      }
      return;
    }

    // Check permissions BEFORE deleting messages
    const permissionError = await checkUserMessagePermission(userId);
    if (permissionError) {
      // Delete original messages with batched error logging
      await deleteMessagesWithBatchedLogging(telegram as any, chatId, messages);

      await sendMessageRateLimited(telegram as any, chatId, permissionError, {
        parse_mode: "HTML",
      });
      return;
    }

    // Delete original messages after all checks pass with batched error logging
    await deleteMessagesWithBatchedLogging(telegram as any, chatId, messages);

    // FEATURE FLAG: Queue-based relay (if enabled)
    if (config.queueEnabled) {
      logger.info(
        `[QUEUE] Enqueueing media group relay job for user ${userId}, media group ${mediaGroupId} (${messages.length} items)`
      );

      try {
        // Enqueue media group relay job
        const enqueueResult = await enqueueMediaGroupRelayJob({
          userId,
          chatId,
          mediaGroupId,
          messageIds: dbMessageIds,
          senderAlias: user.alias!,
          senderRole: user.role,
          senderIsWhitelisted: user.is_whitelisted,
          senderReputation: user.reputation,
          createdAt: Date.now(),
        });

        if (!enqueueResult.success) {
          // Rate limit exceeded
          if (enqueueResult.rateLimit && !enqueueResult.rateLimit.allowed) {
            await sendMessageRateLimited(
              telegram as any,
              chatId,
              `⚠️ <b>Slow Down</b>\n\n${enqueueResult.rateLimit.reason}`,
              { parse_mode: "HTML" }
            );
            return;
          }

          // Other enqueue error
          throw new Error(
            enqueueResult.error || "Failed to enqueue media group relay job"
          );
        }

        logger.info(
          `[QUEUE] Successfully enqueued media group job ${enqueueResult.jobId} for user ${userId}`
        );

        // Done - relay will happen in background via worker
        return;
      } catch (error) {
        logger.error(
          `[QUEUE] Failed to enqueue media group relay job for user ${userId}:`,
          error
        );

        // Fall back to direct relay on queue failure
        logger.warn(
          `[QUEUE] Falling back to direct relay for user ${userId} due to queue error`
        );
        // Continue to legacy relay logic below
      }
    }

    // LEGACY: Direct relay (if queue disabled or queue failed)
    // Get recipients and relay
    const recipients = await getRecipientsForRelay(userId);
    const rankEmoji = getRankEmoji(user.reputation);

    // For very large audiences, send immediate acknowledgment
    let statusMessageId: number | undefined = undefined;
    if (recipients.length > 200) {
      try {
        const statusMsg = await sendMessageRateLimited(
          telegram as any,
          chatId,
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

    // Get reply info from first message
    let repliedToAlias: string | undefined = undefined;
    const firstMsg = messages[0];
    if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
      const originalDbMessageId = await getOriginalMessageId(
        user.telegram_id,
        firstMsg.reply_to_message.message_id,
        user.id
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

    // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
    let replyMessageIdMap = new Map<number, number>();
    let originalReplyDbMessageId: number | undefined = undefined;
    if (repliedToAlias) {
      const firstMsg = messages[0];
      if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
        originalReplyDbMessageId = await getOriginalMessageId(
          user.telegram_id,
          firstMsg.reply_to_message.message_id,
          user.id
        );
        if (originalReplyDbMessageId) {
          replyMessageIdMap = await getRelayedMessageIdsBatch(
            originalReplyDbMessageId,
            recipients.map((r) => r.id)
          );

          const missingCount = recipients.length - replyMessageIdMap.size;
          if (missingCount > 0) {
            logger.warn(
              `[MEDIA_GROUP] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
                `they may not have received the original message (user ${userId} replying to message ${originalReplyDbMessageId}, media group ${mediaGroupId})`
            );
          } else {
            logger.debug(
              `[MEDIA_GROUP] Batch fetched ${replyMessageIdMap.size} reply message IDs for ${recipients.length} recipients`
            );
          }
        }
      }
    }

    // Relay to all recipients as media group using batched processing
    let failedRelays = 0;
    const startTime = Date.now();

    logger.info(
      `[MEDIA_GROUP] Starting relay to ${recipients.length} recipients for media group ${mediaGroupId}`
    );

    // Wrap relay operations with timeout protection (3 minutes)
    // Track deactivated users for removal
    const deactivatedUserTelegramIds: number[] = [];

    const relayResults = await withTimeout(
      processBatched(
        recipients,
        RELAY_BATCH_SIZE,
        async (recipient) => {
          try {
            // Use pre-fetched reply message ID from batch query
            const recipientReplyToMessageId = originalReplyDbMessageId
              ? replyMessageIdMap.get(recipient.id)
              : undefined;

            // Log when a recipient is missing the reply link
            if (originalReplyDbMessageId && !recipientReplyToMessageId) {
              logger.debug(
                `[MEDIA_GROUP] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${originalReplyDbMessageId}`
              );
            }

            const relayResult = await relayMediaGroupToRecipient(
              minimalCtx,
              recipient.telegram_id,
              messages as any,
              messageType,
              rankEmoji,
              user.alias!,
              1, // album number (simplified)
              repliedToAlias,
              recipientReplyToMessageId,
              undefined, // use default retries
              user.role
            );

            // Check if user is deactivated
            if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
              deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
              return { success: false, isDeactivated: true };
            }

            const relayedMessages = relayResult.message;
            if (
              relayedMessages &&
              Array.isArray(relayedMessages) &&
              relayedMessages.length > 0
            ) {
              // Collect mappings for batch insert
              const mappings = [];
              for (
                let i = 0;
                i < relayedMessages.length && i < dbMessageIds.length;
                i++
              ) {
                // Validate message_id before storing to prevent null constraint violation
                if (relayedMessages[i]?.message_id) {
                  mappings.push({
                    recipientTelegramId: recipient.telegram_id,
                    relayedMessageId: relayedMessages[i].message_id,
                    originalMessageDbId: dbMessageIds[i],
                    recipientUserId: recipient.id,
                  });
                } else {
                  logger.warn(
                    `[MEDIA_GROUP] Skipping message mapping - invalid message_id`,
                    {
                      recipientId: recipient.id,
                      index: i,
                      relayedMessage: relayedMessages[i],
                    }
                  );
                }
              }

              // Batch store all mappings for this recipient
              if (mappings.length > 0) {
                await storeMessageMappingBatch(mappings);
              }

              return { success: true, isDeactivated: false };
            } else {
              return { success: false, isDeactivated: false };
            }
          } catch (error) {
            logger.error("Failed to relay media group to recipient", {
              recipientId: recipient.id,
              error,
            });
            return { success: false, isDeactivated: false };
          }
        },
        (batchNum, totalBatches) => {
          // Log progress for large relays
          if (totalBatches > 5) {
            logger.info(
              `[MEDIA_GROUP] Progress: batch ${batchNum}/${totalBatches} completed for media group ${mediaGroupId}`
            );
          }
        },
        PARALLEL_BATCHES
      ),
      180000, // 3 minute timeout
      `Media group relay to recipients timed out for ${mediaGroupId}`
    );

    // Separate deactivated users from actual failures
    const deactivatedRelays = countDeactivatedRelays(relayResults as any);

    // Only count non-deactivated failures as actual failures
    // Note: Most "failures" are temporary network/API issues that don't need user notification
    failedRelays = relayResults.filter(
      (r) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)
    ).length;

    // Remove deactivated users from database
    await removeDeactivatedUsers(deactivatedUserTelegramIds);

    const duration = Date.now() - startTime;
    logger.info(
      `[MEDIA_GROUP] Completed relay to ${recipients.length} recipients in ${duration}ms (${failedRelays} failed, ${deactivatedRelays} deactivated) for media group ${mediaGroupId}`
    );

    // Delete status message if it was sent
    if (statusMessageId) {
      try {
        await (telegram as any).deleteMessage(chatId, statusMessageId);
      } catch (e) {
        // Ignore deletion errors
      }
    }

    // Relay back to sender
    let senderReplyToMessageId: number | undefined = undefined;
    if (repliedToAlias) {
      const firstMsg = messages[0];
      if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
        const originalDbMessageId = await getOriginalMessageId(
          user.telegram_id,
          firstMsg.reply_to_message.message_id,
          user.id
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

    const senderResult = await relayMediaGroupToRecipient(
      minimalCtx,
      user.telegram_id,
      messages as any,
      messageType,
      rankEmoji,
      user.alias!,
      1,
      repliedToAlias,
      senderReplyToMessageId,
      undefined, // use default retries
      user.role
    );

    const senderMessages = senderResult.message;
    if (
      senderMessages &&
      Array.isArray(senderMessages) &&
      senderMessages.length > 0
    ) {
      // Collect sender mappings for batch insert
      const senderMappings = [];
      for (
        let i = 0;
        i < senderMessages.length && i < dbMessageIds.length;
        i++
      ) {
        // Validate message_id before storing to prevent null constraint violation
        if (senderMessages[i]?.message_id) {
          senderMappings.push({
            recipientTelegramId: user.telegram_id,
            relayedMessageId: senderMessages[i].message_id,
            originalMessageDbId: dbMessageIds[i],
            recipientUserId: user.id,
          });
        } else {
          logger.warn(
            `[MEDIA_GROUP] Skipping sender message mapping - invalid message_id`,
            {
              userId: user.id,
              index: i,
              senderMessage: senderMessages[i],
            }
          );
        }
      }

      // Batch store all sender mappings
      if (senderMappings.length > 0) {
        await storeMessageMappingBatch(senderMappings);
      }
    }

    // Confirmation already sent as each item was received

    // Only notify about significant failures (more than 5% of recipients)
    // Most failures are temporary network/API issues that resolve themselves
    // Deactivated users are automatically removed and don't count
    const activeRecipientCount = recipients.length - deactivatedRelays;
    const failureRate =
      activeRecipientCount > 0 ? failedRelays / activeRecipientCount : 0;

    if (failedRelays > 0 && (failedRelays >= 10 || failureRate > 0.05)) {
      await sendMessageRateLimited(
        telegram as any,
        chatId,
        `⚠️ <b>Some Delivery Issues</b>\n\nYour message was sent to ${
          recipients.length - failedRelays - deactivatedRelays
        }/${activeRecipientCount} active recipients. ${failedRelays} delivery(ies) had issues (likely temporary). This has been logged for review.`,
        { parse_mode: "HTML" }
      );
    }
  } catch (error) {
    logError(error as Error, { userId, mediaGroupId });
  }
}

/**
 * Clear all media group processing state
 * Used for emergency recovery
 */
export function clearMediaGroupState(): void {
  processingMediaGroups.clear();
  mediaGroupBuffers.clear();
  logger.debug("[MEDIA_GROUP] Cleared all media group processing state");
}
