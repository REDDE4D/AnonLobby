// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import {
  acquireGlobalTelegramToken,
  jitterRetryAfter,
} from "./globalTelegramRateLimit";

/**
 * Telegram API Rate Limiting and Queue Management
 *
 * Prevents hitting Telegram's API rate limits and spam detection by:
 * - Queuing outbound messages
 * - Adding random delays between sends (100-500ms)
 * - Implementing exponential backoff on 429 errors
 * - Tracking per-chat rate limits
 */

interface QueuedMessage {
  sendFunction: () => Promise<unknown>;
  chatId: number;
  retries: number;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  priority: MessagePriority;
}

/**
 * Priority levels for message queuing
 * Higher priority messages are processed first
 */
export enum MessagePriority {
  URGENT = 3, // Single messages, admin notifications
  NORMAL = 2, // Small media groups (≤3 items)
  BULK = 1, // Large media groups (>3 items)
}

/**
 * Per-user message queues to prevent one user from blocking others
 * Key: chatId, Value: array of queued messages
 */
const userQueues = new Map<number, QueuedMessage[]>();

/**
 * Set of chatIds currently being processed
 */
const processingUsers = new Set<number>();

/**
 * Max queue size per user to prevent memory exhaustion
 */
const MAX_QUEUE_SIZE_PER_USER = 200;

/**
 * Global limit across all users to prevent total memory exhaustion
 * 1000 users × 100 messages average = 100,000 messages
 */
const MAX_TOTAL_QUEUED_MESSAGES = 100000;

// Global processing state
let globalProcessingActive = false;

/**
 * Watchdog timer to detect stuck user queues
 * Cleans up queues that have been processing for too long
 * Reduced threshold and frequency to prevent memory accumulation
 */
const watchdogInterval = setInterval(() => {
  // Check per-user queue sizes
  for (const [chatId, queue] of userQueues.entries()) {
    // Reduced threshold from 2x to 1x for earlier cleanup
    if (queue.length > MAX_QUEUE_SIZE_PER_USER) {
      logger.error(
        `⚠️ CRITICAL: Queue for chat ${chatId} is too large (${queue.length}), clearing`,
        { chatId, queueSize: queue.length, maxSize: MAX_QUEUE_SIZE_PER_USER }
      );
      // Clear queue and notify all waiting messages
      queue.forEach((msg) =>
        msg.reject(new Error("Queue cleared due to excessive size"))
      );
      userQueues.delete(chatId);
      processingUsers.delete(chatId);
    }
  }

  // Check global queue size across all users
  const totalQueued = Array.from(userQueues.values()).reduce(
    (sum, q) => sum + q.length,
    0
  );

  if (totalQueued > MAX_TOTAL_QUEUED_MESSAGES) {
    logger.error(
      `⚠️ CRITICAL: Total queued messages (${totalQueued}) exceeds global limit`,
      {
        totalQueued,
        activeUsers: userQueues.size,
        maxTotal: MAX_TOTAL_QUEUED_MESSAGES,
      }
    );

    // Emergency: clear largest queues first
    const sorted = Array.from(userQueues.entries()).sort(
      (a, b) => b[1].length - a[1].length
    );

    for (let i = 0; i < Math.min(10, sorted.length); i++) {
      const [chatId, queue] = sorted[i];
      logger.error(
        `Emergency clearing queue for chat ${chatId} (${queue.length} messages)`,
        { chatId, queueSize: queue.length }
      );
      queue.forEach((msg) =>
        msg.reject(new Error("Queue cleared - memory pressure"))
      );
      userQueues.delete(chatId);
      processingUsers.delete(chatId);
    }
  }
}, 30000); // Check every 30 seconds (reduced from 60s for more aggressive cleanup)

// Track last send time per chat to respect per-chat limits
// Using LRUCache with 24-hour TTL to prevent memory leaks
// Increased maxSize to 50000 to support large-scale deployments (1000+ users)
const lastSendTimePerChat = new LRUCache<number, number>({
  maxSize: 50000,
  ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});

// Start automatic cleanup (runs every hour)
lastSendTimePerChat.startAutoCleanup();

// Configuration
// TELEGRAM HARD RATE LIMITS:
// - Global: 30 messages/sec per bot token (shared across ALL workers — self-hosted API does NOT bypass)
// - Per chat: ~1 msg/sec sustained for private chats, less for groups
// - Bursts above either limit get 429 + retry_after of 15-90s
//
// Production logs (Jan-Apr 2026) showed ~45,000 429 errors and ~3,800 final delivery
// failures with the previous "intentionally exceed and retry" tuning. The retries
// stacked up across 3 PM2 workers and produced retry_after windows of 53-73s.
//
// Current strategy: stay closer to documented limits.
// - Per worker: 2 concurrent sends (3 workers × 2 = 6 in-flight ≈ within global 30/s)
// - Per chat: 200ms gap (5 msg/s theoretical, well under sustained burst tolerance)
// - Backoff: exponential WITH jitter so workers don't synchronize on the same retry instant
const MIN_DELAY_MS = 10;
const MAX_DELAY_MS = 15;
const PER_CHAT_MIN_DELAY_MS = 200;
const MAX_RETRIES = 5;
const INITIAL_RETRY_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 60000;
const MAX_ITERATIONS = 10000;
const CONCURRENT_SENDS = 2;

/**
 * Get a random delay between min and max (in milliseconds)
 */
function getRandomDelay(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Calculate exponential backoff delay with jitter.
 * Jitter prevents 3 PM2 workers from retrying the same chat at the same instant,
 * which would re-trigger the same 429 in lock-step.
 */
function getRetryDelay(retryCount: number): number {
  const base = INITIAL_RETRY_DELAY_MS * Math.pow(2, retryCount);
  const jittered = base * (0.5 + Math.random());
  return Math.min(jittered, MAX_RETRY_DELAY_MS);
}

/**
 * Sleep for a given number of milliseconds
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Highest pending priority in a chat's queue, or -Infinity if empty.
 */
function maxPriorityInQueue(queue: QueuedMessage[] | undefined): number {
  if (!queue || queue.length === 0) return -Infinity;
  let max = queue[0].priority as number;
  for (let i = 1; i < queue.length; i++) {
    if ((queue[i].priority as number) > max) max = queue[i].priority as number;
  }
  return max;
}

/**
 * Process a single user's queue
 * Each user's queue is processed independently
 */
async function processUserQueue(chatId: number): Promise<void> {
  const queue = userQueues.get(chatId);
  if (!queue || queue.length === 0) {
    processingUsers.delete(chatId);
    userQueues.delete(chatId);
    return;
  }

  // Mark this user as being processed
  processingUsers.add(chatId);

  try {
    let processedCount = 0;

    // Process messages from this user's queue
    while (queue.length > 0 && processedCount < MAX_ITERATIONS) {
      // Sort queue by priority (highest first)
      queue.sort((a, b) => b.priority - a.priority);

      const message = queue.shift();
      if (!message) break;

      processedCount++;

      try {
        // Check if we need to wait for per-chat rate limit
        const lastSend = lastSendTimePerChat.get(message.chatId);
        if (lastSend) {
          const timeSinceLastSend = Date.now() - lastSend;
          if (timeSinceLastSend < PER_CHAT_MIN_DELAY_MS) {
            const waitTime = PER_CHAT_MIN_DELAY_MS - timeSinceLastSend;
            await sleep(waitTime);
          }
        }

        // Add random delay between sends to appear more natural
        const randomDelay = getRandomDelay(MIN_DELAY_MS, MAX_DELAY_MS);
        await sleep(randomDelay);

        // Bot-wide gate: enforce Telegram's ~30 msg/s global limit across
        // all processes sharing this bot token. The per-chat sleep above
        // only spaces a single chat — it cannot stop 4 processes from
        // collectively exceeding the bucket and triggering a 429 storm.
        await acquireGlobalTelegramToken();

        // Execute the send function
        const result = await message.sendFunction();

        // Update last send time for this chat
        lastSendTimePerChat.set(message.chatId, Date.now());

        message.resolve(result);
      } catch (error: any) {
        // Check if it's a rate limit error (429)
        if (error?.response?.error_code === 429) {
          // When Telegram supplies retry_after, every chat queued behind
          // the same global 429 receives the SAME value and would otherwise
          // wake at the exact same instant, repeating the storm. Add up to
          // 25% jitter (never less than what Telegram asked for).
          // getRetryDelay already adds its own jitter for the fallback path.
          const tgRetryAfter = error.response.parameters?.retry_after;
          const retryAfter =
            tgRetryAfter !== undefined
              ? jitterRetryAfter(tgRetryAfter)
              : getRetryDelay(message.retries) / 1000;

          const queueStats = getQueueStats();
          logger.warn(
            `⚠️ TELEGRAM RATE LIMIT (429) - Retry after ${retryAfter}s (attempt ${
              message.retries + 1
            }/${MAX_RETRIES})`,
            {
              chatId: message.chatId,
              retries: message.retries,
              retryAfterSeconds: retryAfter,
              queueLength: queueStats.queueLength,
              activeUsers: queueStats.activeUsers,
              processingUsers: queueStats.processingUsers,
              errorDescription: error.response.description,
              suggestion:
                message.retries === 0
                  ? "First retry - this is normal during high traffic"
                  : message.retries >= 2
                  ? "Multiple retries - consider reducing message volume"
                  : "Retrying with exponential backoff",
            }
          );

          if (message.retries < MAX_RETRIES) {
            // Re-queue with incremented retry count
            const retryDelayMs = retryAfter * 1000;

            logger.info(
              `Waiting ${Math.round(
                retryDelayMs / 1000
              )}s before retry for chat ${message.chatId}`,
              {
                retryDelayMs,
                queuePosition: queue.length,
              }
            );

            // Wait the specified time before re-queuing
            await sleep(retryDelayMs);

            queue.unshift({
              ...message,
              retries: message.retries + 1,
            });
          } else {
            logger.error(
              `❌ CRITICAL: Rate limit exceeded after ${MAX_RETRIES} retries for chat ${message.chatId}`,
              {
                error: error.response.description,
                totalRetries: MAX_RETRIES,
                lastRetryAfter: retryAfter,
                queueStats: getQueueStats(),
                recommendation:
                  "Consider increasing MAX_RETRIES or reducing CONCURRENT_SENDS in telegramRateLimit.ts",
              }
            );
            message.reject(
              new Error(`Rate limit exceeded after ${MAX_RETRIES} retries`)
            );
          }
        }
        // Check for "blocked by user" error
        else if (error?.response?.error_code === 403) {
          logger.debug(`Chat ${message.chatId} has blocked the bot`, {
            errorDescription: error.response.description,
          });
          // Don't reject - just silently fail for blocked users
          message.resolve(null);
        }
        // Pre-send network failures (couldn't establish a connection / resolve DNS).
        // Safe to retry — the request never reached Telegram, so no duplicate delivery.
        else if (
          error?.code === "ENOTFOUND" ||
          error?.code === "ECONNREFUSED" ||
          (error?.message &&
            (error.message.includes("ENOTFOUND") ||
              error.message.includes("ECONNREFUSED")))
        ) {
          logger.warn(
            `Pre-send network error to chat ${message.chatId}, will retry`,
            {
              errorCode: error?.code,
              errorMessage: error?.message,
              attempt: message.retries + 1,
              maxRetries: MAX_RETRIES,
            }
          );

          if (message.retries < MAX_RETRIES) {
            const retryDelayMs = getRetryDelay(message.retries);
            await sleep(retryDelayMs);

            queue.unshift({
              ...message,
              retries: message.retries + 1,
            });
          } else {
            logger.error(
              `Max retries exceeded for message to chat ${message.chatId} due to pre-send network errors`,
              {
                error: error?.message || error,
                errorCode: error?.code,
              }
            );
            message.reject(
              new Error(
                `Pre-send network error after ${MAX_RETRIES} retries: ${
                  error?.message || error
                }`
              )
            );
          }
        }
        // Post-send network failures (ECONNRESET, ETIMEDOUT, socket hang up, etc.)
        // The request was already transmitted — Telegram may have delivered it. Retrying
        // is non-idempotent and can cause duplicate messages to recipients. Fail hard
        // instead. The outer relay layer treats this as a single failed recipient.
        else if (
          error?.code === "ECONNRESET" ||
          error?.code === "ETIMEDOUT" ||
          error?.type === "system" ||
          error?.cause?.code ||
          (error?.message &&
            (error.message.includes("ECONNRESET") ||
              error.message.includes("ETIMEDOUT") ||
              error.message.includes("socket hang up") ||
              error.message.includes("network timeout") ||
              (error.message.includes("request to") &&
                error.message.includes("failed"))))
        ) {
          logger.warn(
            `[NO_RETRY] Post-send network error to chat ${message.chatId}; ` +
              `not retrying (delivery status unknown — would risk duplicate)`,
            {
              errorCode: error?.code,
              errorType: error?.type,
              errorMessage: error?.message,
              errorCause: error?.cause?.message || error?.cause?.code,
            }
          );
          message.reject(
            new Error(
              `Post-send network error (not retried to avoid duplicate): ${
                error?.message || error
              }`
            )
          );
        }
        // Other errors
        else {
          logger.error(`Failed to send message to chat ${message.chatId}`, {
            error: error?.message || error,
            errorCode: error?.response?.error_code,
            errorDescription: error?.response?.description,
            errorType: error?.name || error?.constructor?.name,
            errorCause: error?.cause?.message || error?.cause,
            errorStack: error?.stack,
          });
          message.reject(error);
        }
      }
    }

    // Log warning if queue still has messages
    if (queue.length > 0) {
      logger.debug(
        `[QUEUE] User ${chatId} still has ${queue.length} messages queued after processing ${processedCount} messages`
      );
    }
  } catch (error) {
    logger.error(`Error processing queue for chat ${chatId}`, { error });
  } finally {
    // Remove from processing set
    processingUsers.delete(chatId);

    // If queue still has messages, continue processing immediately (no delay)
    if (queue.length > 0) {
      // Process immediately without waiting - this prevents message stacking
      processUserQueue(chatId).catch((error) => {
        logger.error(`Error in continued processUserQueue for ${chatId}`, {
          error,
        });
      });
    } else {
      // Clean up empty queue
      userQueues.delete(chatId);
    }
  }
}

/**
 * Global queue processor - processes multiple users in parallel
 */
async function processAllQueues(): Promise<void> {
  if (globalProcessingActive) {
    return; // Already processing
  }

  globalProcessingActive = true;

  try {
    // Get all chat IDs that have queued messages and are not currently processing
    const chatsToProcess = Array.from(userQueues.keys()).filter(
      (chatId) => !processingUsers.has(chatId)
    );

    if (chatsToProcess.length === 0) {
      return;
    }

    logger.debug(
      `[QUEUE] Processing ${chatsToProcess.length} user queues (batch size: ${CONCURRENT_SENDS})`
    );

    // Cross-chat priority: a chat whose queue holds an URGENT message must
    // run before a chat whose queue is BULK-only, otherwise priority only
    // reorders messages inside a single chat and reaction sweeps (BULK,
    // fanned out across hundreds of distinct recipient chats) still drain
    // the global rate budget ahead of user-visible relays. Sort descending
    // by the highest priority currently pending in each chat's queue.
    chatsToProcess.sort((a, b) => {
      const maxA = maxPriorityInQueue(userQueues.get(a));
      const maxB = maxPriorityInQueue(userQueues.get(b));
      return maxB - maxA;
    });

    // Process up to CONCURRENT_SENDS users in parallel
    const batch = chatsToProcess.slice(0, CONCURRENT_SENDS);

    await Promise.all(
      batch.map((chatId) =>
        processUserQueue(chatId).catch((error) => {
          logger.error(`Error processing user queue for ${chatId}`, { error });
        })
      )
    );
  } finally {
    globalProcessingActive = false;

    // Check if more messages arrived while processing or if queues still have messages
    // This prevents the race condition where messages queued after processing starts
    // could be left without a processor
    const remainingChats = Array.from(userQueues.keys()).filter((chatId) => {
      const queue = userQueues.get(chatId);
      return queue && queue.length > 0 && !processingUsers.has(chatId);
    });

    if (remainingChats.length > 0) {
      logger.debug(
        `[QUEUE] ${remainingChats.length} queues still have messages, restarting processor`
      );
      // Restart processing without blocking (prevent stack overflow)
      setTimeout(() => {
        processAllQueues().catch((error) => {
          logger.error("[QUEUE] Error restarting queue processor", { error });
        });
      }, 0);
    }
  }
}

/**
 * Queue a message to be sent with rate limiting
 *
 * @param chatId - The chat ID to send to
 * @param sendFunction - Function that executes the Telegram API call
 * @param priority - Optional priority level (defaults to URGENT for single messages)
 * @returns Promise that resolves with the API response
 */
export function queueMessage<T>(
  chatId: number,
  sendFunction: () => Promise<T>,
  priority: MessagePriority = MessagePriority.URGENT
): Promise<T> {
  return new Promise((resolve, reject) => {
    // Get or create queue for this user
    let queue = userQueues.get(chatId);
    if (!queue) {
      queue = [];
      userQueues.set(chatId, queue);
    }

    // Check if queue is too full
    if (queue.length >= MAX_QUEUE_SIZE_PER_USER) {
      reject(
        new Error(
          `Queue full for chat ${chatId}. Too many messages pending (${queue.length}/${MAX_QUEUE_SIZE_PER_USER})`
        )
      );
      return;
    }

    // Track queue length before adding
    const queueLengthBefore = queue.length;

    // Add message to user's queue
    queue.push({
      sendFunction,
      chatId,
      retries: 0,
      resolve: resolve as any,
      reject,
      priority,
    });

    // Log queue additions for monitoring (only if queue was already populated)
    if (queueLengthBefore > 0 && queue.length % 10 === 0) {
      logger.debug(
        `[QUEUE] Chat ${chatId} queue growing: ${queue.length} messages pending`
      );
    }

    // Start processing immediately without deferring
    // This prevents message buildup during high-volume relays
    processAllQueues().catch((error) => {
      logger.error("Error in processAllQueues", { error });
    });
  });
}

/**
 * Get queue statistics (for debugging/monitoring)
 */
export function getQueueStats(): {
  queueLength: number;
  activeUsers: number;
  processingUsers: number;
  trackedChats: number;
} {
  const totalMessages = Array.from(userQueues.values()).reduce(
    (sum, queue) => sum + queue.length,
    0
  );
  return {
    queueLength: totalMessages,
    activeUsers: userQueues.size,
    processingUsers: processingUsers.size,
    trackedChats: lastSendTimePerChat.size(),
  };
}

/**
 * Stop the watchdog interval and disable cleanup loop. Call from shutdown hooks.
 */
export function stopRateLimitWatchdog(): void {
  clearInterval(watchdogInterval);
  lastSendTimePerChat.stopAutoCleanup?.();
}

/**
 * Clear queue and reset state (for testing or emergency stops)
 */
export function clearQueue(): void {
  // Reject all pending messages
  for (const queue of userQueues.values()) {
    queue.forEach((msg) =>
      msg.reject(new Error("Queue cleared by administrator"))
    );
  }

  userQueues.clear();
  processingUsers.clear();
  globalProcessingActive = false;
  lastSendTimePerChat.clear();
  logger.info("Rate limit queues cleared");
}
