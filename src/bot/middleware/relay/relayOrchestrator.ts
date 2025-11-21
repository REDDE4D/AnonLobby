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
 * SELF-HOSTED OPTIMIZATION (2025-11-21 Performance Tuning):
 * - Database optimizations (NOT EXISTS, selective columns) reduced query time from 2-3s to 4ms
 * - Aggressive parallelism works well with self-hosted Bot API
 * - No artificial delays - let Bot API and rate limiter handle flow control
 * - 8 parallel batches to fully utilize 8-core CPU
 */
export const RELAY_BATCH_SIZE = 200; // Process recipients in batches of 200
export const RELAY_BATCH_DELAY_MS = 0; // No delay - self-hosted can handle it
export const PARALLEL_BATCHES = 8; // Process 8 batches in parallel (1 per CPU core)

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
export async function processBatched<T>(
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

/**
 * Track which message IDs we're currently processing to prevent duplicates
 * Note: Entries are automatically removed in the finally block after processing
 */
export const processingMessages = new Set<string>();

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
 * Clear all processing message tracking state
 * Used for emergency recovery
 */
export function clearProcessingMessages(): void {
  processingMessages.clear();
  logger.debug("[RELAY_ORCHESTRATOR] Cleared processing messages state");
}
