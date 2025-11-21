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
  getUserByTelegramId,
  deleteUser,
} from "../../services/user";
import { getRankEmoji } from "../../services/rankService";
import {
  checkUserRateLimit,
  sendMessageRateLimited,
} from "../../services/rateLimit";
import { validateMessage } from "../../services/contentValidationService";
import { logger, logError } from "../../../utils/logger";
import { logCriticalError } from "../../../utils/auditLog";
import { LRUCache } from "../../../utils/lruCache";
import { config } from "../../../utils/config";
import { withTimeout, TimeoutError } from "../../../utils/time";

// Import relay modules
import {
  storeMessageMapping,
  storeMessageMappingBatch,
  getOriginalMessageId,
  getRelayedMessageId,
  getRelayedMessageIdsBatch,
} from "./messageMapper";

/**
 * Configuration for large-scale relay operations (1000+ users)
 * Optimized for self-hosted hardware: 32GB RAM, 8-core CPU
 *
 * PERFORMANCE: Now uses batch queries to eliminate N+1 pattern
 * - Before: 5-7 queries per recipient (500-700 queries for 100 recipients)
 * - After: 2-3 queries total regardless of recipient count
 * - This allows aggressive parallelization without overwhelming the database
 *
 * SELF-HOSTED OPTIMIZATION (2025-11-21 Performance Tuning):
 * - Database optimizations (NOT EXISTS, selective columns) reduced query time from 2-3s to 4ms
 * - Aggressive parallelism works well with self-hosted Bot API
 * - No artificial delays - let Bot API and rate limiter handle flow control
 * - 8 parallel batches to fully utilize 8-core CPU
 */
const RELAY_BATCH_SIZE = 200; // Process recipients in batches of 200
const RELAY_BATCH_DELAY_MS = 0; // No delay - self-hosted can handle it
const PARALLEL_BATCHES = 8; // Process 8 batches in parallel (1 per CPU core)

/**
 * Process an array of promises in batches to prevent overwhelming the system
 * Critical for scaling to 1000+ concurrent recipients
 * Now supports parallel batch processing for improved performance
 */
async function processBatched<T>(
  items: any[],
  batchSize: number,
  processor: (item: any) => Promise<T>,
  onBatchComplete?: (batchNumber: number, totalBatches: number) => void,
  parallelBatches: number = 1
): Promise<PromiseSettledResult<T>[]> {
  const results: PromiseSettledResult<T>[] = [];
  const totalBatches = Math.ceil(items.length / batchSize);

  // Process batches in parallel groups
  for (let i = 0; i < items.length; i += batchSize * parallelBatches) {
    const parallelPromises: Promise<PromiseSettledResult<T>[]>[] = [];

    // Create parallel batch promises
    for (let p = 0; p < parallelBatches; p++) {
      const batchStart = i + p * batchSize;
      if (batchStart >= items.length) break;

      const batch = items.slice(batchStart, batchStart + batchSize);
      const batchNumber = Math.floor(batchStart / batchSize) + 1;

      // Process this batch
      const batchPromise = Promise.allSettled(
        batch.map((item) => processor(item))
      ).then((batchResults) => {
        // Notify progress
        if (onBatchComplete) {
          onBatchComplete(batchNumber, totalBatches);
        }
        return batchResults;
      });

      parallelPromises.push(batchPromise);
    }

    // Wait for all parallel batches to complete
    const parallelResults = await Promise.all(parallelPromises);
    parallelResults.forEach((batchResults) => results.push(...batchResults));

    // Small delay between parallel batch groups to prevent rate limit spikes
    if (
      i + batchSize * parallelBatches < items.length &&
      RELAY_BATCH_DELAY_MS > 0
    ) {
      await new Promise((resolve) => setTimeout(resolve, RELAY_BATCH_DELAY_MS));
    }
  }

  return results;
}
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
  relayMediaGroupToRecipient,
} from "./mediaHandler";
import {
  queueSenderMessage,
  shouldThrottleSender,
  processSenderQueue,
  getSenderQueueStats,
} from "./senderThrottle";

/**
 * Detect if a message contains links/URLs
 * Checks common URL patterns including http(s), www, and common TLDs
 */
function containsLinks(text: string | undefined): boolean {
  if (!text) return false;

  // Match common URL patterns
  const urlPattern =
    /(?:https?:\/\/|www\.|t\.me\/)[^\s]+|(?:[a-zA-Z0-9-]+\.)+(?:com|org|net|edu|gov|io|co|info|biz|me|tv|app|dev|xyz|link|site|online|store|tech|pro|blog|news|ly|gl|gg|cc|sh|ai|to|it|us|uk|ca|de|fr|ru|cn|jp|br|au|in|es|nl|pl|se|no|dk|fi|be|at|ch|cz|gr|pt|ie|nz|za|il|tr|ar|cl|mx|sg|hk|tw|th|my|id|ph|vn|pk|bd|eg|ng|ke|gh|ug|tz|zm|zw)(?:\/[^\s]*)?/gi;

  return urlPattern.test(text);
}

/**
 * Check if user has permission to post links
 * Only mods and admins can post links
 */
function canPostLinks(user: any): boolean {
  return user.role === "mod" || user.role === "admin";
}

/**
 * Track which message IDs we're currently processing to prevent duplicates
 * Note: Entries are automatically removed in the finally block after processing
 */
const processingMessages = new Set<string>();

/**
 * Periodic cleanup for processingMessages to prevent memory leaks
 * (In case finally blocks don't execute due to crashes)
 */
setInterval(() => {
  // Clear all if Set gets too large (indicates a potential memory leak)
  if (processingMessages.size > 1000) {
    logger.warn(
      `[RELAY] processingMessages Set is large (${processingMessages.size}), clearing`
    );
    processingMessages.clear();
  }
}, 60000); // Every minute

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
  isProcessing: boolean; // Flag to prevent duplicate processing
}

/**
 * Specialized cache for media group buffers that automatically clears timeouts
 * Prevents memory leaks by using LRU eviction and TTL-based cleanup
 */
class MediaGroupBufferCache extends LRUCache<string, MediaGroupBuffer> {
  /**
   * Override delete to clear timeout before removing
   */
  delete(key: string): boolean {
    const entry = this.cache.get(key);
    if (entry) {
      try {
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
 * Max 1000 buffers with 5 minute TTL (much longer than the 3 second processing window)
 */
const mediaGroupBuffers = new MediaGroupBufferCache({
  maxSize: 1000,
  ttlMs: 5 * 60 * 1000, // 5 minutes
});

// Start automatic cleanup every 5 minutes
mediaGroupBuffers.startAutoCleanup(5 * 60 * 1000);

/**
 * Track which media groups are currently being processed to prevent duplicates
 */
const processingMediaGroups = new Set<string>();

/**
 * Main relay middleware - handles all incoming messages and relays them to the lobby
 *
 * CRITICAL: Wrapped with 150-second timeout to prevent exceeding Telegraf's 180s handler timeout.
 * This prevents "Promise timed out after 180000 milliseconds" errors when relaying to many users.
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

  // Create unique message identifier
  const messageKey = `${ctx.dbUser.telegram_id}:${msg.message_id}`;

  // Check if we're already processing this exact message (race condition protection)
  if (processingMessages.has(messageKey)) {
    logger.warn(
      `[RELAY] Already processing message ${messageKey}, skipping duplicate`
    );
    return;
  }

  // Mark message as being processed
  processingMessages.add(messageKey);

  try {
    // Wrap the entire relay process with timeout protection
    // Self-hosted Bot API: 7 minutes (needs to download/upload media)
    // Official API: 3.5 minutes (uses file_id, faster)
    const timeoutMs = config.messageRelayTimeoutMs;
    await withTimeout(
      relayMessageWithHandling(ctx, msg),
      timeoutMs,
      `Message relay timed out after ${timeoutMs / 1000} seconds for user ${
        ctx.dbUser.id
      }`
    );
  } catch (error) {
    if (error instanceof TimeoutError) {
      // Handle timeout specifically
      logger.error(
        `[RELAY] Message processing timeout for user ${ctx.dbUser.id}`,
        {
          error: error.message,
          userId: ctx.dbUser.id,
          username: ctx.dbUser.username,
          messageType: getMessageType(ctx),
        }
      );

      try {
        await sendMessageRateLimited(
          ctx.telegram,
          ctx.chat!.id,
          "⚠️ <b>Processing Timeout</b>\n\n" +
            "Your message took too long to process due to high server load. " +
            "It may have been partially delivered. Please contact support if you continue experiencing issues.",
          { parse_mode: "HTML" }
        );
      } catch (replyError) {
        logger.error("Failed to send timeout notification", {
          error: replyError,
        });
      }
    } else {
      // Handle other errors
      logError(error as Error, { userId: ctx.dbUser.id });
      try {
        await sendMessageRateLimited(
          ctx.telegram,
          ctx.chat!.id,
          "⚠ An error occurred while processing your message."
        );
      } catch (replyError) {
        logger.error("Failed to send error notification", {
          error: replyError,
        });
      }
    }
  } finally {
    // Always clean up processing flag
    processingMessages.delete(messageKey);
  }

  // Note: We don't call next() here because relay middleware is terminal
  // The message has been fully handled at this point
};

/**
 * Internal relay message handling (separated for timeout wrapping)
 */
async function relayMessageWithHandling(
  ctx: BotContext,
  msg: any
): Promise<void> {
  const messageType = getMessageType(ctx);
  if (!messageType) {
    return;
  }

  const userId = ctx.dbUser!.id;

  // Check maintenance mode - block media processing, allow text only
  if (config.maintenanceMode && messageType !== "text") {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "🔧 <b>Maintenance Mode</b>\n\n" +
        "Media processing is temporarily disabled for maintenance. " +
        "Only text messages are currently being accepted.\n\n" +
        "Please try again later.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Log incoming message details for debugging
  logger.info(
    `[RELAY] Incoming message: user=${userId}, type=${messageType}, ` +
      `hasMediaGroupId=${"media_group_id" in msg}, ` +
      `mediaGroupId=${(msg as any).media_group_id || "none"}, ` +
      `messageId=${msg.message_id}`
  );

  // Check if sender should be throttled (has pending messages in queue)
  // Skip throttling for media groups - they have their own buffering logic
  const isMediaGroup = "media_group_id" in msg && msg.media_group_id;
  if (!isMediaGroup && shouldThrottleSender(userId)) {
    logger.info(`[RELAY] Sender ${userId} is being throttled, queuing message`);

    // Queue this message for later processing
    const queued = queueSenderMessage(ctx, msg, messageType);

    if (!queued) {
      // Queue is full - notify user
      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
        "⚠️ <b>Too Many Messages</b>\n\n" +
          "You're sending messages too quickly. Please slow down and try again.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Provide immediate feedback - message is queued
    const stats = getSenderQueueStats(userId);
    if (stats && stats.queueLength > 0) {
      try {
        const feedbackMsg = await ctx.telegram.sendMessage(
          ctx.chat!.id,
          `📬 Message queued (${stats.queueLength} in queue)`
        );

        // Delete feedback after 3 seconds
        setTimeout(async () => {
          try {
            await ctx.telegram.deleteMessage(
              ctx.chat!.id,
              feedbackMsg.message_id
            );
          } catch (e) {
            // Ignore deletion errors
          }
        }, 3000);
      } catch (e) {
        logger.warn("Failed to send queue feedback", { error: e });
      }
    }

    // Start processing the queue (will process this and any other queued messages)
    // This runs in the background - don't await
    processSenderQueue(userId, handleSingleMessage).catch((error) => {
      logger.error(
        `[SENDER_THROTTLE] Error processing queue for user ${userId}`,
        { error }
      );
    });

    return;
  }

  // Check for links in message text or caption
  const messageText =
    ("text" in msg && msg.text) || ("caption" in msg && msg.caption) || "";
  if (containsLinks(messageText) && !canPostLinks(ctx.dbUser!)) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "⚠️ <b>Links Not Allowed</b>\n\n" +
        "Only moderators and administrators can post links in the lobby.\n" +
        "Please remove any URLs from your message.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Reject messages forwarded from the bot itself
  if (isForwardedFromBot(ctx, msg)) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "⚠️ <b>Forwarded Message Rejected</b>\n\n" +
        "You cannot forward messages from this bot back to the lobby.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Check for duplicate media (only for media types, not text)
  const isDuplicate = await checkForDuplicateMedia(
    ctx.dbUser!.id,
    msg,
    messageType
  );
  if (isDuplicate) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "⚠️ <b>Duplicate Media Detected</b>\n\n" +
        "You already sent this exact media within the last 30 minutes.\n" +
        "Please wait before sending it again.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Validate message content (spam detection, length limits, file validation)
  const validationResult = validateMessage(msg as TelegramMessage);
  if (!validationResult.isValid) {
    logger.warn("Message failed content validation", {
      userId: ctx.dbUser!.id,
      alias: ctx.dbUser!.alias,
      reason: validationResult.reason,
      severity: validationResult.severity,
    });

    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `⚠️ <b>Message Rejected</b>\n\n${validationResult.reason}\n\n` +
        "Please modify your message and try again.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Check for media groups (albums)
  if ("media_group_id" in msg && msg.media_group_id) {
    logger.info(
      `[RELAY] Media group item detected: mediaGroupId=${
        msg.media_group_id
      }, user=${ctx.dbUser!.id}, type=${messageType}`
    );
    // Media groups are buffered and rate limit is checked when the group is processed
    await handleMediaGroupItem(ctx, msg, messageType, msg.media_group_id);
    return;
  } else {
    logger.info(
      `[RELAY] Single message (no media_group_id): user=${
        ctx.dbUser!.id
      }, type=${messageType}`
    );
  }

  // Check user-level rate limiting (anti-spam) for single messages
  const rateLimitCheck = checkUserRateLimit(ctx.dbUser!.id);
  if (!rateLimitCheck.allowed) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `⚠ <b>Rate Limit Exceeded</b>\n\n${rateLimitCheck.reason}`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Handle single message (text or single media)
  await handleSingleMessage(ctx, msg, messageType);
}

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
    const originalDbMessageId = await getOriginalMessageId(
      user.telegram_id,
      msg.reply_to_message.message_id,
      user.id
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
      isProcessing: false,
      timeout: setTimeout(() => {
        // Wrap in try-catch to prevent unhandled promise rejections
        processMediaGroup(mediaGroupId).catch((error) => {
          logger.error(
            `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
            { error }
          );
          // Clean up buffer and processing flag on error
          mediaGroupBuffers.delete(mediaGroupId);
          processingMediaGroups.delete(mediaGroupId);
        });
      }, 3000), // 3 second timeout to handle large batches
    };
    mediaGroupBuffers.set(mediaGroupId, buffer);
    logger.info(`[MEDIA_GROUP] Created buffer for ${mediaGroupId}`);
  } else {
    // Only update timeout if not already processing
    if (!buffer.isProcessing) {
      clearTimeout(buffer.timeout);
      buffer.timeout = setTimeout(() => {
        // Wrap in try-catch to prevent unhandled promise rejections
        processMediaGroup(mediaGroupId).catch((error) => {
          logger.error(
            `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
            { error }
          );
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

  // Check media group size limit BEFORE adding to buffer
  const maxSize = config.maxMediaGroupSize;
  if (buffer.messages.length >= maxSize) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `⚠️ <b>Media Group Too Large</b>\n\n` +
        `This media group has reached the maximum size of ${maxSize} items. ` +
        `Additional items will be rejected. Please send media in smaller batches.`,
      { parse_mode: "HTML" }
    );
    logger.warn(
      `[MEDIA_GROUP] Group ${mediaGroupId} exceeded size limit (${buffer.messages.length}/${maxSize}), rejecting item`
    );
    return;
  }

  // Check rate limit for EACH media item being buffered
  const rateLimitCheck = checkUserRateLimit(user.id);
  if (!rateLimitCheck.allowed) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `⚠ <b>Rate Limit Exceeded</b>\n\n${rateLimitCheck.reason}`,
      { parse_mode: "HTML" }
    );
    logger.warn(
      `[MEDIA_GROUP] Rate limit exceeded for user ${user.id} while buffering media group item`
    );
    return;
  }

  // Add to buffer
  buffer.messages.push(msg);
  buffer.dbMessageIds.push(dbMessage.id);

  logger.info(
    `[MEDIA_GROUP] Buffered message ${msg.message_id} for ${mediaGroupId} (${buffer.messages.length} items)`
  );

  // Send immediate confirmation with count for each item in group (direct, not rate limited)
  try {
    const confirmMsg = await ctx.telegram.sendMessage(
      ctx.chat!.id,
      `✅ Media ${buffer.messages.length} received`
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
          telegram,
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
      dbUser: user, // Add dbUser property that quotaManager requires
      reply: async (text: string, extra?: any) => {
        return await sendMessageRateLimited(telegram, chatId, text, extra);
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

    // Handle initial quota collection BEFORE deleting messages
    if (!quotaResult.shouldContinue) {
      // Delete original messages
      // Delete all messages in parallel (5-10x faster)
      await Promise.allSettled(
        messages.map((msg) =>
          telegram
            .deleteMessage(chatId, msg.message_id)
            .catch((e: any) =>
              logger.warn(`Could not delete message ${msg.message_id}: ${e}`)
            )
        )
      );

      if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(
          minimalCtx,
          user,
          quotaResult.allInitialMediaIds
        );
      } else if (quotaResult.newCount !== undefined) {
        await sendMessageRateLimited(
          telegram,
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

    // Check permissions BEFORE deleting messages
    const permissionError = await checkUserMessagePermission(userId);
    if (permissionError) {
      // Delete original messages
      // Delete all messages in parallel (5-10x faster)
      await Promise.allSettled(
        messages.map((msg) =>
          telegram
            .deleteMessage(chatId, msg.message_id)
            .catch((e: any) =>
              logger.warn(`Could not delete message ${msg.message_id}: ${e}`)
            )
        )
      );

      await sendMessageRateLimited(telegram, chatId, permissionError, {
        parse_mode: "HTML",
      });
      return;
    }

    // Delete original messages after all checks pass
    // Delete all messages in parallel (5-10x faster)
    await Promise.allSettled(
      messages.map((msg) =>
        telegram
          .deleteMessage(chatId, msg.message_id)
          .catch((e: any) =>
            logger.warn(`Could not delete message ${msg.message_id}: ${e}`)
          )
      )
    );

    // Get recipients and relay
    const recipients = await getRecipientsForRelay(userId);
    const rankEmoji = getRankEmoji(user.reputation);

    // For very large audiences, send immediate acknowledgment
    if (recipients.length > 200) {
      try {
        await sendMessageRateLimited(
          telegram,
          chatId,
          `📤 <b>Sending to ${recipients.length} users...</b>\n\nThis may take a moment.`,
          { parse_mode: "HTML" }
        );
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
              messages,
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
    const deactivatedRelays = relayResults.filter(
      (r) => r.status === "fulfilled" && r.value.isDeactivated
    ).length;

    // Only count non-deactivated failures as actual failures
    // Note: Most "failures" are temporary network/API issues that don't need user notification
    failedRelays = relayResults.filter(
      (r) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)
    ).length;

    // Remove deactivated users from database
    if (deactivatedUserTelegramIds.length > 0) {
      logger.info(
        `[MEDIA_GROUP] Removing ${deactivatedUserTelegramIds.length} deactivated users from database`,
        { telegramIds: deactivatedUserTelegramIds }
      );

      for (const telegramId of deactivatedUserTelegramIds) {
        try {
          const userToDelete = await getUserByTelegramId(telegramId);
          if (userToDelete) {
            await deleteUser(userToDelete.id);
            logger.info(
              `[MEDIA_GROUP] Removed deactivated user: ${
                userToDelete.alias || "Unknown"
              } (telegram_id: ${telegramId})`,
              { userId: userToDelete.id, telegramId }
            );

            // Log to BotLog for admin visibility
            await logCriticalError(
              `User automatically removed due to account deactivation/bot blocking`,
              {
                userId: userToDelete.id,
                telegramId,
                alias: userToDelete.alias,
                reason: "User account deactivated or bot blocked",
              }
            );
          }
        } catch (error) {
          logger.error(
            `[MEDIA_GROUP] Failed to remove deactivated user ${telegramId}`,
            {
              error,
              telegramId,
            }
          );
        }
      }
    }

    const duration = Date.now() - startTime;
    logger.info(
      `[MEDIA_GROUP] Completed relay to ${recipients.length} recipients in ${duration}ms (${failedRelays} failed, ${deactivatedRelays} deactivated) for media group ${mediaGroupId}`
    );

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
      messages,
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
        telegram,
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
 * Handle single message (text or single media, including media group items)
 */
async function handleSingleMessage(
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

    if ("reply_to_message" in msg && msg.reply_to_message) {
      const originalDbMessageId = await getOriginalMessageId(
        user.telegram_id,
        msg.reply_to_message.message_id,
        user.id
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

    // Delete original message immediately after storing to prevent duplicates
    // We have all the data we need (file_id, caption, etc.) stored in the database
    try {
      await ctx.deleteMessage(msg.message_id);
      logger.debug(
        `Deleted original message ${msg.message_id} from user ${user.id} (early delete)`
      );
    } catch (e) {
      logger.warn(`Could not delete message ${msg.message_id} early: ${e}`);
    }

    // Send immediate confirmation so user knows message was received
    // For text: brief confirmation, For media: more prominent
    const confirmationText = messageType === "text" ? "✓" : "✅ Media received";
    const confirmationTimeout = messageType === "text" ? 2000 : 5000; // Text: 2s, Media: 5s

    try {
      // Send directly without rate limiting to provide instant feedback
      const confirmMsg = await ctx.telegram.sendMessage(
        ctx.chat!.id,
        confirmationText
      );
      // Delete confirmation after timeout
      setTimeout(async () => {
        try {
          await ctx.telegram.deleteMessage(ctx.chat!.id, confirmMsg.message_id);
        } catch (e) {
          // Ignore deletion errors
        }
      }, confirmationTimeout);
    } catch (e) {
      logger.warn(`Failed to send immediate confirmation: ${e}`);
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
      if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(ctx, user, quotaResult.allInitialMediaIds);
        return;
      } else if (quotaResult.newCount !== undefined) {
        await sendMessageRateLimited(
          ctx.telegram,
          ctx.chat!.id,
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
      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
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
      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
        permissionError,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Get recipients
    const recipients = await getRecipientsForRelay(user.id);
    const rankEmoji = getRankEmoji(user.reputation);

    // For very large audiences, send immediate acknowledgment
    if (recipients.length > 200) {
      try {
        await sendMessageRateLimited(
          ctx.telegram,
          ctx.chat!.id,
          `📤 <b>Sending to ${recipients.length} users...</b>\n\nThis may take a moment.`,
          { parse_mode: "HTML" }
        );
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

          // Log when a recipient is missing the reply link
          if (replyToMessageId && !recipientReplyToMessageId) {
            logger.debug(
              `[RELAY] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${replyToMessageId}`
            );
          }

          const relayResult = await relaySingleMessageToRecipient(
            ctx,
            recipient.telegram_id,
            msg,
            messageType,
            rankEmoji,
            user.alias!,
            repliedToAlias,
            recipientReplyToMessageId,
            undefined, // use default retries
            user.role
          );

          // Check if user is deactivated
          if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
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

    // Batch store all message mappings at once (50x faster than individual stores)
    const mappingsToStore = [];
    for (const result of relayResults) {
      if (result.status === "fulfilled" && result.value.mapping !== null) {
        mappingsToStore.push(result.value.mapping);
      }
    }

    if (mappingsToStore.length > 0) {
      await storeMessageMappingBatch(mappingsToStore);
      logger.debug(
        `Batch stored ${mappingsToStore.length} message mappings for single message relay`
      );
    }

    // Remove deactivated users from database
    if (deactivatedUserTelegramIds.length > 0) {
      logger.info(
        `[RELAY] Removing ${deactivatedUserTelegramIds.length} deactivated users from database`,
        { telegramIds: deactivatedUserTelegramIds }
      );

      for (const telegramId of deactivatedUserTelegramIds) {
        try {
          const userToDelete = await getUserByTelegramId(telegramId);
          if (userToDelete) {
            await deleteUser(userToDelete.id);
            logger.info(
              `[RELAY] Removed deactivated user: ${
                userToDelete.alias || "Unknown"
              } (telegram_id: ${telegramId})`,
              { userId: userToDelete.id, telegramId }
            );

            // Log to BotLog for admin visibility
            await logCriticalError(
              `User automatically removed due to account deactivation/bot blocking`,
              {
                userId: userToDelete.id,
                telegramId,
                alias: userToDelete.alias,
                reason: "User account deactivated or bot blocked",
              }
            );
          }
        } catch (error) {
          logger.error(
            `[RELAY] Failed to remove deactivated user ${telegramId}`,
            {
              error,
              telegramId,
            }
          );
        }
      }
    }

    const successfulRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "fulfilled" && r.value.success
    ).length;

    // Count deactivated users separately
    const deactivatedRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "fulfilled" && r.value.isDeactivated
    ).length;

    // Only count non-deactivated failures as actual failures
    const failedRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)
    ).length;

    logger.info(
      `[RELAY] Completed relay: ${successfulRelays}/${recipients.length} recipients (${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${user.id}`
    );

    // Only notify about significant failures (more than 5% of recipients)
    // Most failures are temporary network/API issues that resolve themselves
    // Deactivated users are automatically removed and don't count
    const activeRecipientCount = recipients.length - deactivatedRelays;
    const failureRate =
      activeRecipientCount > 0 ? failedRelays / activeRecipientCount : 0;

    if (failedRelays > 0 && (failedRelays >= 10 || failureRate > 0.05)) {
      try {
        await sendMessageRateLimited(
          ctx.telegram,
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

    // NOTE: Message already deleted early to prevent duplicates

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
      senderReplyToMessageId,
      user.role
    );
    if (senderMsg && senderMsg.message_id) {
      await storeMessageMapping(
        user.telegram_id,
        senderMsg.message_id,
        dbMessage.id,
        user.id
      );
    }

    // Confirmation already sent immediately after storing message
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
        ctx.telegram,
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

/**
 * Clear all relay state (for emergency recovery)
 * Clears processing message tracking and media group buffers
 */
export function clearAllRelayState() {
  processingMessages.clear();
  processingMediaGroups.clear();
  mediaGroupBuffers.clear();
  logger.info(
    "[RELAY] All relay state cleared (processingMessages, processingMediaGroups, mediaGroupBuffers)"
  );
}
