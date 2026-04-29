"use strict";
/**
 * Relay Orchestrator Module
 *
 * Core relay coordination logic including batching, recipient fetching,
 * and parallel processing orchestration for scalability.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processingMessages = exports.RATE_LIMIT_BACKOFF = exports.PARALLEL_BATCHES = exports.RELAY_BATCH_DELAY_MS = exports.RELAY_BATCH_SIZE = void 0;
exports.handleRateLimitError = handleRateLimitError;
exports.resetRateLimitBackoff = resetRateLimitBackoff;
exports.getCurrentBackoffDelay = getCurrentBackoffDelay;
exports.processBatched = processBatched;
exports.clearProcessingMessages = clearProcessingMessages;
exports.enforceProcessingMessagesLimit = enforceProcessingMessagesLimit;
const logger_1 = require("../../../utils/logger");
/**
 * Configuration for large-scale relay operations (1000+ users)
 * Optimized for self-hosted hardware: 32GB RAM, 8-core CPU
 *
 * PERFORMANCE: Now uses batch queries to eliminate N+1 pattern
 * - Before: 5-7 queries per recipient (500-700 queries for 100 recipients)
 * - After: 2-3 queries total regardless of recipient count
 *
 * TUNING (conservative rate limit handling):
 * - Telegram rate limits: ~30 msg/sec broadcast, 429 errors cause delays
 * - 2 parallel batches × 30 batch size = 60 msgs per group
 * - 100ms delay provides more breathing room between groups
 * - Effective rate: ~60 msgs per 100ms = ~600/sec theoretical max
 * - With workers processing jobs, stays well under rate limits
 * - Reduced from 3×75=225 to prevent 429 rate limit spikes
 */
exports.RELAY_BATCH_SIZE = 30; // Smaller batches to stay under rate limits
exports.RELAY_BATCH_DELAY_MS = 100; // 100ms between batch groups (increased from 50ms)
exports.PARALLEL_BATCHES = 2; // Reduced parallelism to prevent rate limit hits
/**
 * Adaptive backoff configuration for 429 rate limit errors
 */
exports.RATE_LIMIT_BACKOFF = {
    initialDelayMs: 500, // Start with 500ms delay after first 429
    maxDelayMs: 10000, // Max 10 second delay
    multiplier: 2, // Double delay on each consecutive 429
    resetAfterMs: 30000, // Reset backoff after 30s without 429
};
/**
 * Track rate limit backoff state
 */
let currentBackoffDelayMs = 0;
let lastRateLimitTime = 0;
/**
 * Handle a 429 rate limit error by increasing backoff delay
 * @returns The delay in ms to wait before retrying
 */
function handleRateLimitError() {
    const now = Date.now();
    // Reset backoff if enough time has passed
    if (now - lastRateLimitTime > exports.RATE_LIMIT_BACKOFF.resetAfterMs) {
        currentBackoffDelayMs = exports.RATE_LIMIT_BACKOFF.initialDelayMs;
    }
    else {
        // Increase backoff exponentially
        currentBackoffDelayMs = Math.min(currentBackoffDelayMs === 0
            ? exports.RATE_LIMIT_BACKOFF.initialDelayMs
            : currentBackoffDelayMs * exports.RATE_LIMIT_BACKOFF.multiplier, exports.RATE_LIMIT_BACKOFF.maxDelayMs);
    }
    lastRateLimitTime = now;
    logger_1.logger.warn(`[RELAY] Rate limit hit, backing off for ${currentBackoffDelayMs}ms`, {
        currentBackoffDelayMs,
        lastRateLimitTime,
    });
    return currentBackoffDelayMs;
}
/**
 * Reset rate limit backoff (call after successful batch)
 */
function resetRateLimitBackoff() {
    if (currentBackoffDelayMs > 0) {
        logger_1.logger.debug(`[RELAY] Resetting rate limit backoff from ${currentBackoffDelayMs}ms`);
        currentBackoffDelayMs = 0;
    }
}
/**
 * Get current backoff delay (0 if not in backoff mode)
 */
function getCurrentBackoffDelay() {
    const now = Date.now();
    // Auto-reset if enough time has passed
    if (now - lastRateLimitTime > exports.RATE_LIMIT_BACKOFF.resetAfterMs) {
        currentBackoffDelayMs = 0;
    }
    return currentBackoffDelayMs;
}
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
async function processBatched(items, batchSize, processor, onBatchComplete, parallelBatches = 1, shouldCancel, onBatchResolved) {
    const results = [];
    const totalBatches = Math.ceil(items.length / batchSize);
    // Process batches in parallel groups
    for (let i = 0; i < items.length; i += batchSize * parallelBatches) {
        // Check cancellation between batch groups (e.g. message deleted mid-relay)
        if (shouldCancel && i > 0) {
            const cancel = await shouldCancel();
            if (cancel) {
                return results;
            }
        }
        const parallelPromises = [];
        // Create parallel batch promises
        for (let p = 0; p < parallelBatches; p++) {
            const batchStart = i + p * batchSize;
            if (batchStart >= items.length)
                break;
            const batch = items.slice(batchStart, batchStart + batchSize);
            const batchNumber = Math.floor(batchStart / batchSize) + 1;
            // Process this batch
            const batchPromise = Promise.allSettled(batch.map((item) => processor(item))).then((batchResults) => {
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
        // Persist per-batch results before moving on. Doing this progressively (rather
        // than once at the end) is what protects against retries re-relaying to users
        // who already received the message when a job is interrupted mid-relay.
        if (onBatchResolved) {
            for (const batchResults of parallelResults) {
                try {
                    await onBatchResolved(batchResults);
                }
                catch (error) {
                    logger_1.logger.error("[RELAY] onBatchResolved callback threw", { error });
                }
            }
        }
        // Small delay between parallel batch groups to prevent rate limit spikes
        if (i + batchSize * parallelBatches < items.length &&
            exports.RELAY_BATCH_DELAY_MS > 0) {
            await new Promise((resolve) => setTimeout(resolve, exports.RELAY_BATCH_DELAY_MS));
        }
    }
    return results;
}
/**
 * Track which message IDs we're currently processing to prevent duplicates
 * Maps message key to timestamp when processing started
 * Note: Entries are automatically removed in the finally block after processing
 */
exports.processingMessages = new Map();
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
    const stuckMessages = [];
    for (const [key, startedAt] of exports.processingMessages.entries()) {
        const processingTime = now - startedAt;
        if (processingTime > PROCESSING_TIMEOUT_MS) {
            exports.processingMessages.delete(key);
            clearedCount++;
            stuckMessages.push(key);
            logger_1.logger.warn(`[RELAY] Cleared stuck processing message: ${key}`, {
                processingTime,
                processingTimeMinutes: Math.round(processingTime / 60000),
            });
        }
    }
    if (clearedCount > 0) {
        logger_1.logger.info(`[RELAY] Cleaned up ${clearedCount} stuck processing messages`, {
            remainingCount: exports.processingMessages.size,
            stuckMessages: stuckMessages.slice(0, 10), // Log first 10 for debugging
        });
    }
    else if (exports.processingMessages.size > 100) {
        // Log warning if many messages are legitimately processing
        logger_1.logger.debug(`[RELAY] ${exports.processingMessages.size} messages currently processing`);
    }
}, 15000); // Every 15 seconds (reduced from 30s for more aggressive cleanup)
/**
 * Clear all processing message tracking state
 * Used for emergency recovery
 */
function clearProcessingMessages() {
    exports.processingMessages.clear();
    logger_1.logger.debug("[RELAY_ORCHESTRATOR] Cleared processing messages state");
}
/**
 * Force cleanup of oldest processing messages if map reaches capacity
 * Called before adding new messages to prevent memory exhaustion
 *
 * @returns true if cleanup was performed
 */
function enforceProcessingMessagesLimit() {
    if (exports.processingMessages.size >= MAX_PROCESSING_MESSAGES) {
        logger_1.logger.error("[RELAY] Processing messages at capacity, forcing cleanup", {
            currentSize: exports.processingMessages.size,
            maxSize: MAX_PROCESSING_MESSAGES,
        });
        // Force cleanup of oldest 10%
        const sorted = Array.from(exports.processingMessages.entries()).sort((a, b) => a[1] - b[1]);
        const toRemove = Math.floor(sorted.length * 0.1);
        for (let i = 0; i < toRemove; i++) {
            exports.processingMessages.delete(sorted[i][0]);
        }
        logger_1.logger.info("[RELAY] Force-cleaned oldest processing messages", {
            removedCount: toRemove,
            newSize: exports.processingMessages.size,
        });
        return true;
    }
    return false;
}
