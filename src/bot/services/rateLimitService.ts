import { Telegram } from "telegraf";
import { logger } from "../../utils/logger";
import { LRUCache } from "../../utils/lruCache";
import { config } from "../../utils/config";

/**
 * Rate Limiting Service
 *
 * Prevents hitting Telegram's API rate limits and spam detection by:
 * - Queuing outbound messages
 * - Adding random delays between sends (100-500ms)
 * - Implementing exponential backoff on 429 errors
 * - Tracking per-chat rate limits
 */

interface QueuedMessage {
  sendFunction: () => Promise<any>;
  chatId: number;
  retries: number;
  resolve: (value: any) => void;
  reject: (error: any) => void;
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

// Global processing state
let globalProcessingActive = false;

/**
 * Watchdog timer to detect stuck user queues
 * Cleans up queues that have been processing for too long
 */
setInterval(() => {
  for (const [chatId, queue] of userQueues.entries()) {
    if (queue.length > MAX_QUEUE_SIZE_PER_USER * 2) {
      logger.error(
        `⚠️ CRITICAL: Queue for chat ${chatId} is too large (${queue.length}), clearing`,
        { chatId, queueSize: queue.length }
      );
      // Clear queue and notify all waiting messages
      queue.forEach((msg) =>
        msg.reject(new Error("Queue cleared due to excessive size"))
      );
      userQueues.delete(chatId);
      processingUsers.delete(chatId);
    }
  }
}, 60000); // Check every minute

// Track last send time per chat to respect per-chat limits
// Using LRUCache with 24-hour TTL to prevent memory leaks
// Increased maxSize to 50000 to support large-scale deployments (1000+ users)
const lastSendTimePerChat = new LRUCache<number, number>({
  maxSize: 50000,
  ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});

// Start automatic cleanup (runs every hour)
lastSendTimePerChat.startAutoCleanup();

// Command-specific rate limiting
// Tracks usage of sensitive commands per user to prevent abuse
const commandRateLimits = new LRUCache<string, number[]>({
  maxSize: 10000,
  ttlMs: 60 * 60 * 1000, // 1 hour
});

commandRateLimits.startAutoCleanup();

// Configuration
// SELF-HOSTED Bot API: No cloud API limits!
// - Cloud API: 30 msg/sec per bot, 1 msg/sec per chat
// - Self-hosted: Limited only by your hardware (32GB RAM, 8 cores)
// - Can do 200+ messages/sec easily with your setup
const MIN_DELAY_MS = 0; // No artificial delay needed (self-hosted)
const MAX_DELAY_MS = 5; // Minimal jitter for request spreading (5ms)
const PER_CHAT_MIN_DELAY_MS = 100; // 100ms between messages to same chat (10 msg/sec per chat)
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 500; // Quick retry (500ms)
const MAX_RETRY_DELAY_MS = 5000; // Max 5 seconds retry delay (reduced from 30s)
const MAX_ITERATIONS = 5000; // Process up to 5000 messages per cycle (increased from 1000)
const CONCURRENT_SENDS = 50; // Process 50 messages concurrently (self-hosted can handle it)

/**
 * Get a random delay between min and max (in milliseconds)
 */
function getRandomDelay(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/**
 * Calculate exponential backoff delay
 */
function getRetryDelay(retryCount: number): number {
  const delay = INITIAL_RETRY_DELAY_MS * Math.pow(2, retryCount);
  return Math.min(delay, MAX_RETRY_DELAY_MS);
}

/**
 * Sleep for a given number of milliseconds
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

        // Execute the send function
        const result = await message.sendFunction();

        // Update last send time for this chat
        lastSendTimePerChat.set(message.chatId, Date.now());

        message.resolve(result);
      } catch (error: any) {
        // Check if it's a rate limit error (429)
        if (error?.response?.error_code === 429) {
          const retryAfter =
            error.response.parameters?.retry_after ||
            getRetryDelay(message.retries) / 1000;

          logger.warn(
            `Rate limited by Telegram. Retry after ${retryAfter}s (attempt ${
              message.retries + 1
            }/${MAX_RETRIES})`,
            {
              chatId: message.chatId,
              retries: message.retries,
            }
          );

          if (message.retries < MAX_RETRIES) {
            // Re-queue with incremented retry count
            const retryDelayMs = retryAfter * 1000;

            // Wait the specified time before re-queuing
            await sleep(retryDelayMs);

            queue.unshift({
              ...message,
              retries: message.retries + 1,
            });
          } else {
            logger.error(
              `Max retries exceeded for message to chat ${message.chatId}`,
              { error }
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
        // Check for network errors (ECONNRESET, ETIMEDOUT, ENOTFOUND, etc.)
        else if (
          error?.code === "ECONNRESET" ||
          error?.code === "ETIMEDOUT" ||
          error?.code === "ENOTFOUND" ||
          error?.code === "ECONNREFUSED" ||
          error?.type === "system" ||
          error?.cause?.code ||
          (error?.message &&
            (error.message.includes("ECONNRESET") ||
              error.message.includes("ETIMEDOUT") ||
              error.message.includes("ENOTFOUND") ||
              error.message.includes("socket hang up") ||
              error.message.includes("network timeout") ||
              (error.message.includes("request to") &&
                error.message.includes("failed"))))
        ) {
          logger.warn(
            `Network error sending to chat ${message.chatId}, will retry`,
            {
              errorCode: error?.code,
              errorType: error?.type,
              errorMessage: error?.message,
              errorCause: error?.cause?.message || error?.cause?.code,
              attempt: message.retries + 1,
              maxRetries: MAX_RETRIES,
            }
          );

          if (message.retries < MAX_RETRIES) {
            // Re-queue with incremented retry count and exponential backoff
            const retryDelayMs = getRetryDelay(message.retries);
            await sleep(retryDelayMs);

            queue.unshift({
              ...message,
              retries: message.retries + 1,
            });
          } else {
            logger.error(
              `Max retries exceeded for message to chat ${message.chatId} due to network errors`,
              {
                error: error?.message || error,
                errorCode: error?.code,
              }
            );
            message.reject(
              new Error(
                `Network error after ${MAX_RETRIES} retries: ${
                  error?.message || error
                }`
              )
            );
          }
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

    // If queue still has messages, schedule next processing
    if (queue.length > 0) {
      setImmediate(() =>
        processUserQueue(chatId).catch((error) => {
          logger.error(`Error in scheduled processUserQueue for ${chatId}`, {
            error,
          });
        })
      );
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

    // Add message to user's queue
    queue.push({
      sendFunction,
      chatId,
      retries: 0,
      resolve,
      reject,
      priority,
    });

    // Start processing all queues
    // Use setImmediate to avoid blocking
    setImmediate(() => {
      processAllQueues().catch((error) => {
        logger.error("Error in processAllQueues", { error });
      });
    });
  });
}

/**
 * Wrapper for sendMessage with rate limiting
 */
export async function sendMessageRateLimited(
  telegram: Telegram,
  chatId: number,
  text: string,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendMessage(chatId, text, extra));
}

/**
 * Wrapper for sendPhoto with rate limiting
 */
export async function sendPhotoRateLimited(
  telegram: Telegram,
  chatId: number,
  photo: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendPhoto(chatId, photo, extra));
}

/**
 * Wrapper for sendVideo with rate limiting
 */
export async function sendVideoRateLimited(
  telegram: Telegram,
  chatId: number,
  video: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendVideo(chatId, video, extra));
}

/**
 * Wrapper for sendDocument with rate limiting
 */
export async function sendDocumentRateLimited(
  telegram: Telegram,
  chatId: number,
  document: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendDocument(chatId, document, extra)
  );
}

/**
 * Wrapper for sendAudio with rate limiting
 */
export async function sendAudioRateLimited(
  telegram: Telegram,
  chatId: number,
  audio: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendAudio(chatId, audio, extra));
}

/**
 * Wrapper for sendVoice with rate limiting
 */
export async function sendVoiceRateLimited(
  telegram: Telegram,
  chatId: number,
  voice: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendVoice(chatId, voice, extra));
}

/**
 * Wrapper for sendAnimation with rate limiting
 */
export async function sendAnimationRateLimited(
  telegram: Telegram,
  chatId: number,
  animation: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendAnimation(chatId, animation, extra)
  );
}

/**
 * Wrapper for sendSticker with rate limiting
 */
export async function sendStickerRateLimited(
  telegram: Telegram,
  chatId: number,
  sticker: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendSticker(chatId, sticker, extra)
  );
}

/**
 * Wrapper for sendMediaGroup with rate limiting
 */
export async function sendMediaGroupRateLimited(
  telegram: Telegram,
  chatId: number,
  media: any[],
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendMediaGroup(chatId, media, extra)
  );
}

/**
 * Get queue statistics (for debugging/monitoring)
 */
export function getQueueStats() {
  const totalMessages = Array.from(userQueues.values()).reduce(
    (sum, queue) => sum + queue.length,
    0
  );
  return {
    queueLength: totalMessages,
    activeUsers: userQueues.size,
    processingUsers: processingUsers.size,
    trackedChats: lastSendTimePerChat.size,
  };
}

/**
 * Clear queue and reset state (for testing or emergency stops)
 */
export function clearQueue() {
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

// ============================================================================
// User-Level Rate Limiting (Anti-Spam)
// ============================================================================

interface UserRateLimitData {
  messageCount: number;
  windowStart: number;
  violations: number;
}

// Track user message rates
// Using LRUCache with 1-hour TTL
// Increased maxSize to 50000 to support large-scale deployments (1000+ users)
const userRateLimits = new LRUCache<number, UserRateLimitData>({
  maxSize: 50000,
  ttlMs: 60 * 60 * 1000, // 1 hour
});

// Start automatic cleanup
userRateLimits.startAutoCleanup();

// Configuration
const USER_RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute window
// Use configurable rate limit (default 50 messages per minute)
// This allows bulk media forwarding without triggering spam warnings
const getUserMaxMessagesPerWindow = () => config.userRateLimitPerMinute;
const USER_MAX_VIOLATIONS = 3; // Ban after 3 violations

/**
 * Check if a user is rate limited
 * Returns true if the user should be allowed to send a message
 * Returns false if the user is being rate limited
 */
export function checkUserRateLimit(userId: number): {
  allowed: boolean;
  reason?: string;
  retryAfterMs?: number;
} {
  const now = Date.now();
  const userData = userRateLimits.get(userId);

  // First message from this user
  if (!userData) {
    userRateLimits.set(userId, {
      messageCount: 1,
      windowStart: now,
      violations: 0,
    });
    return { allowed: true };
  }

  // Check if we're still in the same window
  const windowElapsed = now - userData.windowStart;

  if (windowElapsed >= USER_RATE_LIMIT_WINDOW_MS) {
    // New window - reset count
    userRateLimits.set(userId, {
      messageCount: 1,
      windowStart: now,
      violations: userData.violations,
    });
    return { allowed: true };
  }

  // Still in the same window - increment count
  const newCount = userData.messageCount + 1;
  const maxMessages = getUserMaxMessagesPerWindow();

  if (newCount > maxMessages) {
    // Rate limit exceeded
    const newViolations = userData.violations + 1;

    userRateLimits.set(userId, {
      ...userData,
      violations: newViolations,
    });

    const retryAfterMs = USER_RATE_LIMIT_WINDOW_MS - windowElapsed;

    logger.warn(
      `User ${userId} rate limited (${newCount}/${maxMessages} messages, violation #${newViolations})`,
      {
        userId,
        messageCount: newCount,
        violations: newViolations,
      }
    );

    if (newViolations >= USER_MAX_VIOLATIONS) {
      return {
        allowed: false,
        reason: `Too many messages. You have been temporarily blocked for spam. Please contact an admin.`,
        retryAfterMs,
      };
    }

    return {
      allowed: false,
      reason: `You are sending messages too quickly. Please wait ${Math.ceil(
        retryAfterMs / 1000
      )} seconds before sending another message.`,
      retryAfterMs,
    };
  }

  // Update count
  userRateLimits.set(userId, {
    ...userData,
    messageCount: newCount,
  });

  return { allowed: true };
}

/**
 * Reset rate limit violations for a user (admin function)
 */
export function resetUserRateLimit(userId: number): void {
  userRateLimits.delete(userId);
  logger.info(`Rate limit reset for user ${userId}`);
}

/**
 * Get user rate limit statistics
 */
export function getUserRateLimitStats(
  userId: number
): UserRateLimitData | null {
  return userRateLimits.get(userId) || null;
}

/**
 * Check if user can execute a sensitive command
 * Prevents spam/abuse of commands like /flag, /block, etc.
 *
 * Rate limits:
 * - /flag: 5 per minute
 * - /block: 10 per minute
 * - /user: 20 per minute (for lookups)
 *
 * @param userId - The user ID
 * @param command - The command name (e.g., "flag", "block", "user")
 * @returns {allowed: boolean, reason?: string, retryAfterSec?: number}
 */
export function checkCommandRateLimit(
  userId: number,
  command: string
): { allowed: boolean; reason?: string; retryAfterSec?: number } {
  // Configure limits per command (uses per minute)
  const limits: { [key: string]: { max: number; windowMs: number } } = {
    flag: { max: 5, windowMs: 60000 }, // 5 flags per minute
    block: { max: 10, windowMs: 60000 }, // 10 blocks per minute
    user: { max: 20, windowMs: 60000 }, // 20 user lookups per minute
  };

  const limit = limits[command];
  if (!limit) {
    // No rate limit for this command
    return { allowed: true };
  }

  const key = `${userId}:${command}`;
  const now = Date.now();
  const timestamps = commandRateLimits.get(key) || [];

  // Remove timestamps outside the current window
  const validTimestamps = timestamps.filter((ts) => now - ts < limit.windowMs);

  if (validTimestamps.length >= limit.max) {
    // Rate limit exceeded
    const oldestTimestamp = Math.min(...validTimestamps);
    const retryAfterMs = limit.windowMs - (now - oldestTimestamp);
    const retryAfterSec = Math.ceil(retryAfterMs / 1000);

    logger.warn(`Command rate limit exceeded`, {
      userId,
      command,
      count: validTimestamps.length,
      max: limit.max,
      retryAfterSec,
    });

    return {
      allowed: false,
      reason: `Rate limit exceeded. You can use /${command} again in ${retryAfterSec} second(s).`,
      retryAfterSec,
    };
  }

  // Allow command and record timestamp
  validTimestamps.push(now);
  commandRateLimits.set(key, validTimestamps);

  return { allowed: true };
}
