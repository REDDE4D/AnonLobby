// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Sender Throttle Module
 *
 * Prevents "relay storms" when users send many media items rapidly.
 * Queues messages per sender and processes them sequentially to avoid:
 * - Multiple concurrent relay operations from the same user
 * - Queue explosion across all recipient queues
 * - Database query storms
 * - Bot hanging/lagging under load
 */

import { Message as TelegramMessage } from "grammy/types";
import { BotContext } from "../auth";
import { MessageType } from "../../../types/database";
import { logger } from "../../../utils/logger";
import { sendMessageRateLimited } from "../../services/rateLimit";

/**
 * Queued message for processing
 */
interface QueuedMessage {
  ctx: BotContext;
  msg: TelegramMessage;
  messageType: MessageType;
  timestamp: number;
}

/**
 * Queue state for a sender
 */
interface SenderQueue {
  queue: QueuedMessage[];
  processing: boolean;
  lastProcessedTime: number;
}

/**
 * Per-sender message queues
 * Key: user ID (from ctx.dbUser.id)
 */
const senderQueues = new Map<number, SenderQueue>();

/**
 * Configuration
 */
const QUEUE_PROCESSING_DELAY_MS = 500; // 500ms delay between processing messages from same sender
const MAX_QUEUE_SIZE_PER_SENDER = 50; // Max 50 queued messages per sender
const QUEUE_TIMEOUT_MS = 2 * 60 * 1000; // Clear stale queues after 2 minutes (reduced from 5 to prevent accumulation)
const RAPID_SEND_THRESHOLD = 2; // Consider it "rapid" if 2+ messages within threshold
const RAPID_SEND_WINDOW_MS = 2000; // 2 second window for rapid detection
const MAX_ITERATIONS_PER_CYCLE = 1000; // Prevent infinite loops - max iterations per processing cycle

/**
 * Cleanup stale queues periodically
 */
setInterval(() => {
  const now = Date.now();
  for (const [userId, queueState] of senderQueues.entries()) {
    if (
      !queueState.processing &&
      queueState.queue.length === 0 &&
      now - queueState.lastProcessedTime > QUEUE_TIMEOUT_MS
    ) {
      senderQueues.delete(userId);
      logger.debug(
        `[SENDER_THROTTLE] Cleaned up stale queue for user ${userId}`
      );
    }
  }
}, 30000); // Check every 30 seconds (reduced from 60s for more aggressive cleanup)

/**
 * Check if user is sending messages rapidly (within the rapid send window)
 */
function isRapidSending(userId: number): boolean {
  const queueState = senderQueues.get(userId);
  if (!queueState || queueState.queue.length === 0) {
    return false;
  }

  const now = Date.now();
  const recentMessages = queueState.queue.filter(
    (item) => now - item.timestamp < RAPID_SEND_WINDOW_MS
  );

  return recentMessages.length >= RAPID_SEND_THRESHOLD;
}

/**
 * Add a message to the sender's queue
 * Returns true if queued, false if rejected (queue full)
 */
export function queueSenderMessage(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType
): boolean {
  const userId = ctx.dbUser!.id;

  // Get or create queue for this sender
  let queueState = senderQueues.get(userId);
  if (!queueState) {
    queueState = {
      queue: [],
      processing: false,
      lastProcessedTime: Date.now(),
    };
    senderQueues.set(userId, queueState);
  }

  // Check queue size limit
  if (queueState.queue.length >= MAX_QUEUE_SIZE_PER_SENDER) {
    logger.warn(
      `[SENDER_THROTTLE] Queue full for user ${userId} (${queueState.queue.length}/${MAX_QUEUE_SIZE_PER_SENDER})`
    );
    return false;
  }

  // Add to queue
  queueState.queue.push({
    ctx,
    msg,
    messageType,
    timestamp: Date.now(),
  });

  logger.info(
    `[SENDER_THROTTLE] Queued message for user ${userId} (${queueState.queue.length} in queue)`
  );

  return true;
}

/**
 * Check if sender should be throttled (has queued messages or is processing)
 */
export function shouldThrottleSender(userId: number): boolean {
  const queueState = senderQueues.get(userId);
  if (!queueState) {
    return false;
  }

  // Throttle if currently processing OR has messages queued
  return queueState.processing || queueState.queue.length > 0;
}

/**
 * Start processing the sender's queue
 * This should be called after queueing a message
 */
export async function processSenderQueue(
  userId: number,
  handler: (
    ctx: BotContext,
    msg: TelegramMessage,
    messageType: MessageType
  ) => Promise<void>
): Promise<void> {
  const queueState = senderQueues.get(userId);
  if (!queueState) {
    return;
  }

  // Already processing, will continue automatically
  if (queueState.processing) {
    return;
  }

  // Mark as processing
  queueState.processing = true;

  try {
    let iterations = 0;

    while (
      queueState.queue.length > 0 &&
      iterations < MAX_ITERATIONS_PER_CYCLE
    ) {
      iterations++;

      // Safety check every 100 iterations to detect runaway queues
      if (iterations % 100 === 0 && queueState.queue.length > 100) {
        if (queueState.queue.length > MAX_QUEUE_SIZE_PER_SENDER * 0.9) {
          logger.error(
            `[SENDER_THROTTLE] Queue growing too fast for user ${userId}, pausing`,
            {
              iterations,
              queueLength: queueState.queue.length,
              maxQueueSize: MAX_QUEUE_SIZE_PER_SENDER,
            }
          );
          break;
        }
      }

      const item = queueState.queue.shift();
      if (!item) break;

      logger.info(
        `[SENDER_THROTTLE] Processing queued message for user ${userId} (${queueState.queue.length} remaining)`
      );

      try {
        // Process the message
        await handler(item.ctx, item.msg, item.messageType);

        // Update last processed time
        queueState.lastProcessedTime = Date.now();

        // Add delay before processing next message (if there are more)
        if (queueState.queue.length > 0) {
          logger.debug(
            `[SENDER_THROTTLE] Waiting ${QUEUE_PROCESSING_DELAY_MS}ms before next message`
          );
          await new Promise((resolve) =>
            setTimeout(resolve, QUEUE_PROCESSING_DELAY_MS)
          );
        }
      } catch (error) {
        logger.error(
          `[SENDER_THROTTLE] Error processing queued message for user ${userId}`,
          { error }
        );

        // Notify user about error
        try {
          await sendMessageRateLimited(
            item.ctx.api,
            item.ctx.chat!.id,
            "⚠️ An error occurred while processing your queued message."
          );
        } catch (notifyError) {
          logger.error("Failed to notify user about queue processing error", {
            notifyError,
          });
        }
      }
    }

    // Log warning if iteration limit was reached
    if (iterations >= MAX_ITERATIONS_PER_CYCLE) {
      logger.warn(
        `[SENDER_THROTTLE] Hit iteration limit for user ${userId}`,
        {
          iterations,
          remainingQueue: queueState.queue.length,
          maxIterations: MAX_ITERATIONS_PER_CYCLE,
        }
      );
    }
  } finally {
    // Mark as not processing
    queueState.processing = false;

    // Clean up immediately if queue is empty (reduced memory footprint)
    if (queueState.queue.length === 0) {
      senderQueues.delete(userId);
      logger.debug(
        `[SENDER_THROTTLE] Queue empty, removed for user ${userId}`
      );
    }
  }
}

/**
 * Get queue stats for a sender (for debugging)
 */
export function getSenderQueueStats(userId: number): {
  queueLength: number;
  processing: boolean;
  isRapid: boolean;
} | null {
  const queueState = senderQueues.get(userId);
  if (!queueState) {
    return null;
  }

  return {
    queueLength: queueState.queue.length,
    processing: queueState.processing,
    isRapid: isRapidSending(userId),
  };
}

/**
 * Get all queue stats (for monitoring)
 */
export function getAllSenderQueueStats(): {
  totalSenders: number;
  totalQueued: number;
  processing: number;
} {
  return {
    totalSenders: senderQueues.size,
    totalQueued: Array.from(senderQueues.values()).reduce(
      (sum, state) => sum + state.queue.length,
      0
    ),
    processing: Array.from(senderQueues.values()).filter(
      (state) => state.processing
    ).length,
  };
}

/**
 * Clear all sender queues and reset state (for emergency recovery)
 */
export function clearAllSenderQueues(): void {
  senderQueues.clear();
  logger.info("[SENDER_THROTTLE] All sender queues cleared");
}
