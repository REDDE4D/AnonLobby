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
}

// Global message queue
const messageQueue: QueuedMessage[] = [];
let isProcessing = false;
let processingStartTime: number | null = null;

// Watchdog timer to detect stuck processing
setInterval(() => {
  if (isProcessing && processingStartTime) {
    const processingDuration = Date.now() - processingStartTime;
    if (processingDuration > PROCESSING_TIMEOUT_MS) {
      logger.error(
        "⚠️ CRITICAL: Rate limiter processing stuck - forcing reset",
        {
          processingDuration,
          queueLength: messageQueue.length,
          timeoutMs: PROCESSING_TIMEOUT_MS,
        }
      );
      // Force reset to allow queue to recover from deadlock
      isProcessing = false;
      processingStartTime = null;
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
const PROCESSING_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes - watchdog timeout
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
 * Process the message queue with deadlock protection and concurrent processing
 */
async function processQueue() {
  if (isProcessing) {
    return; // Already processing
  }

  isProcessing = true;
  processingStartTime = Date.now();
  let iterationCount = 0;

  try {
    // Process messages concurrently in small batches
    while (messageQueue.length > 0 && iterationCount < MAX_ITERATIONS) {
      // Take up to CONCURRENT_SENDS messages from queue
      const batch: QueuedMessage[] = [];
      for (let i = 0; i < CONCURRENT_SENDS && messageQueue.length > 0; i++) {
        const message = messageQueue.shift();
        if (message) {
          batch.push(message);
        }
      }

      if (batch.length === 0) break;

      iterationCount += batch.length;

      // Process batch concurrently
      await Promise.all(
        batch.map(async (message) => {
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

                messageQueue.unshift({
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
            // Other errors
            else {
              logger.error(`Failed to send message to chat ${message.chatId}`, {
                error: error?.message || error,
                errorCode: error?.response?.error_code,
              });
              message.reject(error);
            }
          }
        })
      );
    }

    // Log warning if iteration limit was hit
    if (iterationCount >= MAX_ITERATIONS && messageQueue.length > 0) {
      logger.warn(
        `⚠️ Queue processing iteration limit reached (${MAX_ITERATIONS}). ` +
          `${messageQueue.length} messages still in queue. Will resume on next cycle.`,
        {
          iterationCount,
          remainingMessages: messageQueue.length,
        }
      );
    }
  } catch (error) {
    // Critical error in queue processing - log and reset
    logger.error("Critical error in processQueue", {
      error,
      queueLength: messageQueue.length,
      iterationCount,
    });
  } finally {
    // Always reset isProcessing flag and timestamp to prevent queue from getting stuck
    isProcessing = false;
    processingStartTime = null;
  }
}

/**
 * Queue a message to be sent with rate limiting
 *
 * @param chatId - The chat ID to send to
 * @param sendFunction - Function that executes the Telegram API call
 * @returns Promise that resolves with the API response
 */
export function queueMessage<T>(
  chatId: number,
  sendFunction: () => Promise<T>
): Promise<T> {
  return new Promise((resolve, reject) => {
    messageQueue.push({
      sendFunction,
      chatId,
      retries: 0,
      resolve,
      reject,
    });

    // Start processing if not already running
    // Use .catch() to prevent unhandled rejections from stopping the queue
    processQueue().catch((error) => {
      logger.error("Error in processQueue", { error });
      // Reset processing flag to allow queue to recover
      isProcessing = false;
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
  return {
    queueLength: messageQueue.length,
    isProcessing,
    trackedChats: lastSendTimePerChat.size,
  };
}

/**
 * Clear queue and reset state (for testing or emergency stops)
 */
export function clearQueue() {
  messageQueue.length = 0;
  isProcessing = false;
  processingStartTime = null;
  lastSendTimePerChat.clear();
  logger.info("Rate limit queue cleared");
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
