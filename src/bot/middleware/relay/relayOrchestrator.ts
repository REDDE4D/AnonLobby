/**
 * Relay Orchestrator Module
 *
 * Core relay coordination logic including batching, recipient fetching,
 * and parallel processing orchestration for scalability.
 */

import { logger } from "../../../utils/logger";

/**
 * Configuration for large-scale relay operations (1000+ users)
 * Optimized for self-hosted hardware: 32GB RAM, 8-core CPU
 *
 * PERFORMANCE: Now uses batch queries to eliminate N+1 pattern
 * - Before: 5-7 queries per recipient (500-700 queries for 100 recipients)
 * - After: 2-3 queries total regardless of recipient count
 * - This allows aggressive parallelization without overwhelming the database
 *
 * RELIABILITY TUNING (2025-12-14 Rate Limit Fix):
 * - Database optimizations (NOT EXISTS, selective columns) reduced query time from 2-3s to 4ms
 * - Reduced parallelism to prevent Telegram API rate limit (429 errors)
 * - Telegram global rate limits apply even to self-hosted Bot API
 * - Strategy: Moderate parallelism + rate limiter delays = reliable high throughput
 * - Previous: 8 parallel batches × 200 batch size = 1600 concurrent operations (too aggressive)
 * - Current: 2 parallel batches × 200 batch size × 50 concurrent sends = ~400 operations (sustainable)
 * - With 3 workers: 3 × 2 × 50 = ~300 concurrent operations (stays under Telegram limits)
 */
export const RELAY_BATCH_SIZE = 200; // Process recipients in batches of 200
export const RELAY_BATCH_DELAY_MS = 25; // Small delay between batch groups
export const PARALLEL_BATCHES = 2; // Conservative parallelism to prevent 429 errors

/**
 * Process an array of promises in batches to prevent overwhelming the system
 * Critical for scaling to 1000+ concurrent recipients
 * Now supports parallel batch processing for improved performance
 *
 * @param items Array of items to process
 * @param batchSize Number of items per batch
 * @param processor Function to process each item
 * @param onBatchComplete Optional callback when each batch completes
 * @param parallelBatches Number of batches to process in parallel (default: 1)
 * @returns Array of settled promise results
 */
export async function processBatched<T, U = T>(
  items: U[],
  batchSize: number,
  processor: (item: U) => Promise<T>,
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

/**
 * Track which message IDs we're currently processing to prevent duplicates
 * Maps message key to timestamp when processing started
 * Note: Entries are automatically removed in the finally block after processing
 */
export const processingMessages = new Map<string, number>();

/**
 * Maximum time a message should be processing (2 minutes, reduced from 8 to prevent memory accumulation)
 * After this time, we consider the message stuck and remove it
 */
const PROCESSING_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes

/**
 * Hard limit on processing messages map size to prevent memory exhaustion
 * If exceeded, oldest entries are force-cleaned
 */
const MAX_PROCESSING_MESSAGES = 10000;

/**
 * Periodic cleanup for processingMessages to prevent memory leaks
 * Removes messages that have been processing for longer than PROCESSING_TIMEOUT_MS
 * (In case finally blocks don't execute due to crashes or errors)
 */
setInterval(() => {
  const now = Date.now();
  let clearedCount = 0;
  const stuckMessages: string[] = [];

  for (const [key, startedAt] of processingMessages.entries()) {
    const processingTime = now - startedAt;

    if (processingTime > PROCESSING_TIMEOUT_MS) {
      processingMessages.delete(key);
      clearedCount++;
      stuckMessages.push(key);

      logger.warn(`[RELAY] Cleared stuck processing message: ${key}`, {
        processingTime,
        processingTimeMinutes: Math.round(processingTime / 60000),
      });
    }
  }

  if (clearedCount > 0) {
    logger.info(
      `[RELAY] Cleaned up ${clearedCount} stuck processing messages`,
      {
        remainingCount: processingMessages.size,
        stuckMessages: stuckMessages.slice(0, 10), // Log first 10 for debugging
      }
    );
  } else if (processingMessages.size > 100) {
    // Log warning if many messages are legitimately processing
    logger.debug(
      `[RELAY] ${processingMessages.size} messages currently processing`
    );
  }
}, 15000); // Every 15 seconds (reduced from 30s for more aggressive cleanup)

/**
 * Clear all processing message tracking state
 * Used for emergency recovery
 */
export function clearProcessingMessages(): void {
  processingMessages.clear();
  logger.debug("[RELAY_ORCHESTRATOR] Cleared processing messages state");
}

/**
 * Force cleanup of oldest processing messages if map reaches capacity
 * Called before adding new messages to prevent memory exhaustion
 *
 * @returns true if cleanup was performed
 */
export function enforceProcessingMessagesLimit(): boolean {
  if (processingMessages.size >= MAX_PROCESSING_MESSAGES) {
    logger.error("[RELAY] Processing messages at capacity, forcing cleanup", {
      currentSize: processingMessages.size,
      maxSize: MAX_PROCESSING_MESSAGES,
    });

    // Force cleanup of oldest 10%
    const sorted = Array.from(processingMessages.entries()).sort(
      (a, b) => a[1] - b[1]
    );
    const toRemove = Math.floor(sorted.length * 0.1);

    for (let i = 0; i < toRemove; i++) {
      processingMessages.delete(sorted[i][0]);
    }

    logger.info("[RELAY] Force-cleaned oldest processing messages", {
      removedCount: toRemove,
      newSize: processingMessages.size,
    });

    return true;
  }

  return false;
}
