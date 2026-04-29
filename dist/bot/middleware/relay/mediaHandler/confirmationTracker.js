"use strict";
/**
 * Confirmation Tracker Module
 *
 * Handles batched media upload confirmations with debouncing
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendBatchedMediaConfirmation = sendBatchedMediaConfirmation;
const rateLimit_1 = require("../../../services/rateLimit");
const lruCache_1 = require("../../../../utils/lruCache");
const types_1 = require("../types");
/**
 * Store for batching sequential media uploads
 */
const mediaUploadBatcher = new lruCache_1.TimerCache({
    maxSize: types_1.CACHE_CONFIG.SMALL_MAX_SIZE,
    ttlMs: types_1.CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});
/**
 * Track media counts for batched confirmations
 * Using LRUCache with 10-minute TTL for consistency and to prevent memory leaks
 */
const mediaCountTracker = new lruCache_1.LRUCache({
    maxSize: types_1.CACHE_CONFIG.SMALL_MAX_SIZE,
    ttlMs: types_1.CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});
// Start automatic cleanup
mediaUploadBatcher.startAutoCleanup();
mediaCountTracker.startAutoCleanup();
/**
 * Send batched media confirmation (waits for additional uploads)
 *
 * NOTE: mediaUploadBatcher stores timer objects in a TimerCache that automatically
 * manages cleanup. We track the count separately.
 */
async function sendBatchedMediaConfirmation(ctx, mediaCount) {
    try {
        const user = ctx.dbUser;
        // Clear existing timer if any
        const existingTimer = mediaUploadBatcher.get(user.id);
        if (existingTimer) {
            clearTimeout(existingTimer);
            mediaUploadBatcher.delete(user.id);
            const existingCount = mediaCountTracker.get(user.id) || 0;
            mediaCount += existingCount;
        }
        // Store the count
        mediaCountTracker.set(user.id, mediaCount);
        // Set new timer to send confirmation after 3 seconds of no uploads
        const timer = setTimeout(async () => {
            try {
                const count = mediaCountTracker.get(user.id) || mediaCount;
                const confirmMsg = await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, user.telegram_id, count === 1 ? ` 1 media received` : ` ${count} media received`);
                // Delete after 5 seconds
                setTimeout(async () => {
                    try {
                        await ctx.api.deleteMessage(user.telegram_id, confirmMsg.message_id);
                    }
                    catch (e) {
                        // Ignore
                    }
                }, types_1.RELAY_CONFIG.MEDIA_CONFIRMATION_DELETE_MS);
                // Clean up
                mediaUploadBatcher.delete(user.id);
                mediaCountTracker.delete(user.id);
            }
            catch (error) {
                // Ignore confirmation errors
                mediaUploadBatcher.delete(user.id);
                mediaCountTracker.delete(user.id);
            }
        }, types_1.RELAY_CONFIG.MEDIA_CONFIRMATION_DELAY_MS);
        mediaUploadBatcher.set(user.id, timer);
    }
    catch (error) {
        // Ignore confirmation errors
    }
}
