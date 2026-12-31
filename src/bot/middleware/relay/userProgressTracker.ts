// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User Progress Tracker Module
 *
 * Tracks rapid single media sends per user and batches their progress
 * messages to avoid spamming the chat with individual upload confirmations.
 */

import { Api } from "grammy";
import { logger } from "../../../utils/logger";

/**
 * User progress tracker for batching rapid single media sends
 */
export interface UserProgressTracker {
  progressMessageId: number;
  itemCount: number;
  lastUpdateTime: number;
  timeout: NodeJS.Timeout;
  jobIds: string[];
}

/**
 * Map of userId to their active progress tracker
 * Used to reuse progress messages when users send multiple single media items rapidly
 */
export const userProgressTrackers = new Map<number, UserProgressTracker>();

/**
 * Timeout window for batching single media items (3 seconds)
 * If another media arrives within this window, it reuses the same progress message
 */
export const SINGLE_MEDIA_BATCH_WINDOW_MS = 3000;

/**
 * Cleanup stale progress trackers periodically
 */
setInterval(() => {
  const now = Date.now();
  const staleThreshold = 30000; // 30 seconds
  let cleanedCount = 0;

  for (const [userId, tracker] of userProgressTrackers.entries()) {
    if (now - tracker.lastUpdateTime > staleThreshold) {
      clearTimeout(tracker.timeout);
      userProgressTrackers.delete(userId);
      cleanedCount++;
    }
  }

  if (cleanedCount > 0) {
    logger.debug(
      `[USER_PROGRESS] Cleaned up ${cleanedCount} stale progress trackers`
    );
  }
}, 30000).unref(); // Check every 30 seconds

/**
 * Finalize user progress by showing the final processing message
 */
export async function finalizeUserProgress(
  userId: number,
  chatId: number,
  telegram: Api
): Promise<void> {
  const tracker = userProgressTrackers.get(userId);
  if (!tracker) {
    return;
  }

  // Retire this tracker before awaiting the API: a new upload can start a
  // fresh tracker while this edit is in flight.
  clearTimeout(tracker.timeout);
  userProgressTrackers.delete(userId);

  // Build final message
  const itemText =
    tracker.itemCount === 1 ? "Media" : `${tracker.itemCount} Media`;
  let queueInfo = "";
  if (tracker.jobIds.length > 0) {
    if (tracker.jobIds.length === 1) {
      queueInfo = `\nQueue: #${tracker.jobIds[0]}`;
    } else {
      // Show first and last job IDs if multiple
      queueInfo = `\nQueues: #${tracker.jobIds[0]}...#${
        tracker.jobIds[tracker.jobIds.length - 1]
      }`;
    }
  }
  const finalText = `✅ ${itemText} received - PROCESSING please wait${queueInfo}`;

  try {
    await telegram.editMessageText(
      chatId,
      tracker.progressMessageId,
      finalText
    );
  } catch (error) {
    logger.debug("Failed to finalize progress message", { error });
    // A fast worker may already have deleted the progress message. Never
    // recreate it: the queued job only knows the original message ID.
  }

  logger.debug(
    `[USER_PROGRESS] Finalized progress for user ${userId}: ${tracker.itemCount} items`
  );
}
