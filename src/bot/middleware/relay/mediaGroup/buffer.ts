// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Media Group Buffer Management Module
 *
 * Handles buffer management for collecting media group items before processing.
 * Includes LRU caching with automatic cleanup to prevent memory leaks.
 */

import { Message as TelegramMessage } from "grammy/types";
import { Api } from "grammy";
import { MessageType } from "../../../../types/database";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";

/**
 * Buffer for collecting media group items before sending
 */
export interface MediaGroupBuffer {
  messages: TelegramMessage[];
  messageType: MessageType;
  userId: number;
  dbMessageIds: number[];
  timeout: NodeJS.Timeout;
  telegram: Api; // Store telegram instance to avoid stale context
  chatId: number; // Store chat ID for operations
  isProcessing: boolean; // Flag to prevent duplicate processing
  cancelled: boolean; // Flag to cancel timeout callback execution (prevents memory leaks)
  progressMessageId?: number; // Tracks the live progress message being edited
  itemCount: number; // Count of items received for display
  topicId?: number | null; // Lobby topic ID if message was sent in a topic
}

/**
 * Specialized cache for media group buffers that automatically clears timeouts
 * Prevents memory leaks by using LRU eviction and TTL-based cleanup
 */
class MediaGroupBufferCache extends LRUCache<string, MediaGroupBuffer> {
  /**
   * Cancel a buffer's timeout and set the cancellation flag. Used both by the
   * overridden delete() and by set() before LRU eviction.
   */
  private cancelBuffer(key: string, reason: string): void {
    const entry = this.cache.get(key);
    if (!entry) return;
    try {
      entry.value.cancelled = true;
      clearTimeout(entry.value.timeout);
      logger.debug(`[MEDIA_GROUP] Cleared timeout for ${key} (${reason})`);
    } catch (error) {
      logger.error(`[MEDIA_GROUP] Error clearing timeout for ${key}`, { error });
    }
  }

  /**
   * Override delete to clear timeout and set cancellation flag before removing
   * This prevents memory leaks from timeout callback promise chains
   */
  delete(key: string): boolean {
    this.cancelBuffer(key, "explicit delete");
    return super.delete(key);
  }

  /**
   * Override set() to ensure LRU eviction also cancels timeouts.
   *
   * The parent LRUCache.set() evicts via this.cache.delete() (Map's delete),
   * which bypasses our delete() override. Without this override, an evicted
   * buffer's setTimeout would still fire, keeping the buffer object alive via
   * the callback closure and potentially executing stale work.
   *
   * We also need to cancel the existing timeout when updating an entry, since
   * the parent calls this.cache.delete() at the start of set() for the same
   * reason.
   */
  set(key: string, value: MediaGroupBuffer): void {
    // If replacing an existing entry, cancel the old timeout first.
    if (this.cache.has(key)) {
      this.cancelBuffer(key, "replace");
    } else if (this.cache.size >= this.maxSize) {
      // Would trigger LRU eviction in parent set() — pre-cancel the victim's
      // timeout using our delete() override, then let parent set() proceed
      // without triggering eviction (size is now maxSize - 1).
      const firstKey = this.cache.keys().next().value;
      if (firstKey !== undefined && firstKey !== key) {
        this.delete(firstKey);
      }
    }
    super.set(key, value);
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
 * Max 1000 buffers with 30 second TTL (10x the 3 second processing window)
 * Reduced from 5 minutes to prevent memory accumulation
 */
export const mediaGroupBuffers = new MediaGroupBufferCache({
  maxSize: 1000,
  ttlMs: 30 * 1000, // 30 seconds (reduced from 5 minutes)
});

// Start automatic cleanup every 5 minutes
mediaGroupBuffers.startAutoCleanup(5 * 60 * 1000);

/**
 * Track which media groups are currently being processed to prevent duplicates
 */
export const processingMediaGroups = new Set<string>();

/**
 * Locks for media group operations to prevent race conditions
 * Maps media group ID to a Promise that completes when the operation is done
 */
export const mediaGroupLocks = new Map<string, Promise<void>>();

/**
 * Track lock creation timestamps to detect and clean up stale locks
 * Maps media group ID to timestamp when lock was created
 */
export const lockTimestamps = new Map<string, number>();

/**
 * Timeout for media group locks (10 seconds - reduced from 30s)
 * Locks should only exist during buffer operations (~100ms)
 * Stale locks are force-cleaned to prevent deadlocks and memory leaks
 */
export const LOCK_TIMEOUT_MS = 10 * 1000; // Reduced to 10s for faster cleanup

/**
 * Cleanup interval for stale locks (check every 10 seconds)
 * More frequent checks to quickly detect and clean stale locks
 */
export const LOCK_CLEANUP_INTERVAL_MS = 10 * 1000;

/**
 * Periodic cleanup for stale media group locks
 * Prevents memory leaks and deadlocks from uncompleted operations
 */
setInterval(() => {
  const now = Date.now();
  let cleanedCount = 0;

  for (const [key, timestamp] of lockTimestamps.entries()) {
    if (now - timestamp > LOCK_TIMEOUT_MS) {
      mediaGroupLocks.delete(key);
      lockTimestamps.delete(key);
      cleanedCount++;

      logger.warn(`[MEDIA_GROUP] Cleared stale lock: ${key}`, {
        age: Math.round((now - timestamp) / 1000) + "s",
        reason: "Lock exceeded timeout - possible crashed operation",
      });
    }
  }

  // Log summary if locks were cleaned
  if (cleanedCount > 0) {
    logger.warn(
      `[MEDIA_GROUP] Lock cleanup: removed ${cleanedCount} stale locks`,
      {
        remainingLocks: lockTimestamps.size,
      }
    );
  }

  // Warn if too many locks are accumulating
  if (lockTimestamps.size > 100) {
    logger.error(
      `[MEDIA_GROUP] WARNING: ${lockTimestamps.size} active locks detected`,
      {
        message:
          "High number of locks may indicate a problem with lock cleanup or high concurrency",
      }
    );
  }
}, LOCK_CLEANUP_INTERVAL_MS);
