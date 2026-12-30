// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Confirmation Tracker Module
 *
 * Handles batched media upload confirmations with debouncing
 */

import { BotContext } from "../../auth";
import { sendMessageRateLimited } from "../../../services/rateLimit";
import { LRUCache, TimerCache } from "../../../../utils/lruCache";
import { RELAY_CONFIG, CACHE_CONFIG } from "../types";

/**
 * Store for batching sequential media uploads
 */
const mediaUploadBatcher = new TimerCache<number>({
  maxSize: CACHE_CONFIG.SMALL_MAX_SIZE,
  ttlMs: CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});

/**
 * Track media counts for batched confirmations
 * Using LRUCache with 10-minute TTL for consistency and to prevent memory leaks
 */
const mediaCountTracker = new LRUCache<number, number>({
  maxSize: CACHE_CONFIG.SMALL_MAX_SIZE,
  ttlMs: CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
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
export async function sendBatchedMediaConfirmation(
  ctx: BotContext,
  mediaCount: number
): Promise<void> {
  try {
    const user = ctx.dbUser!;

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
        const confirmMsg = await sendMessageRateLimited(
          ctx.api,
          user.telegram_id,
          count === 1 ? ` 1 media received` : ` ${count} media received`
        );

        // Delete after 5 seconds
        setTimeout(async () => {
          try {
            await ctx.api.deleteMessage(
              user.telegram_id,
              confirmMsg.message_id
            );
          } catch (e) {
            // Ignore
          }
        }, RELAY_CONFIG.MEDIA_CONFIRMATION_DELETE_MS);

        // Clean up
        mediaUploadBatcher.delete(user.id);
        mediaCountTracker.delete(user.id);
      } catch (error) {
        // Ignore confirmation errors
        mediaUploadBatcher.delete(user.id);
        mediaCountTracker.delete(user.id);
      }
    }, RELAY_CONFIG.MEDIA_CONFIRMATION_DELAY_MS);

    mediaUploadBatcher.set(user.id, timer);
  } catch (error) {
    // Ignore confirmation errors
  }
}
