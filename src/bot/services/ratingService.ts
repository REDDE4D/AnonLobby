// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Rating Service
 *
 * Manages like/dislike ratings on media messages with reputation integration.
 * Supports rating changes (like→dislike or vice versa) with reputation adjustment.
 */

import { query, queryOne, queryMany } from "../../db/queries";
import { logger } from "../../utils/logger";
import { settingsManager } from "../../utils/settingsManager";
import { invalidateRankCache } from "./rankService";
import { InlineKeyboard } from "grammy";

/**
 * Rating type enum
 */
export type RatingType = "like" | "dislike";

/**
 * Rating counts result
 */
export interface RatingCounts {
  likes: number;
  dislikes: number;
  netRating: number; // likes - dislikes
}

/**
 * User's current rating on a message (if any)
 */
export interface UserRating {
  ratingType: RatingType;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Result of handling a rating action
 */
export interface HandleRatingResult {
  counts: RatingCounts;
  previousRating: RatingType | null;
  senderUserId: number;
  updateCounter: number; // Current update counter value
  shouldBroadcastUpdate: boolean; // Whether to broadcast to all users
}

/**
 * Update user reputation by delta
 * @param userId - Database user ID
 * @param delta - Reputation change (positive or negative)
 */
async function updateUserReputation(
  userId: number,
  delta: number
): Promise<void> {
  if (delta === 0) return;

  const result = await queryOne<{ reputation: number }>(
    `UPDATE users
     SET reputation = reputation + $1
     WHERE id = $2
     RETURNING reputation`,
    [delta, userId]
  );

  // Invalidate rank cache for this user's reputation value
  if (result?.reputation !== undefined) {
    invalidateRankCache(result.reputation);
  }
}

/**
 * Handle user rating action (add, change, or remove)
 *
 * @param messageId - Database message ID (original, not relayed)
 * @param userId - Database user ID of the rater
 * @param ratingType - 'like' or 'dislike'
 * @returns Updated rating counts, previous rating, and broadcast flag
 */
export async function handleRating(
  messageId: number,
  userId: number,
  ratingType: RatingType
): Promise<HandleRatingResult> {
  try {
    // Get message sender to update their reputation
    const message = await queryOne<{ sender_user_id: number }>(
      `SELECT sender_user_id FROM messages WHERE id = $1`,
      [messageId]
    );

    if (!message) {
      throw new Error(`Message ${messageId} not found`);
    }

    const senderUserId = message.sender_user_id;

    // Prevent self-rating
    if (userId === senderUserId) {
      throw new Error("Users cannot rate their own messages");
    }

    // Check for existing rating
    const existingRating = await queryOne<{ rating_type: string }>(
      `SELECT rating_type FROM message_ratings
       WHERE message_id = $1 AND user_id = $2`,
      [messageId, userId]
    );

    const previousRating = existingRating
      ? (existingRating.rating_type as RatingType)
      : null;

    // Calculate reputation delta
    const likePoints = settingsManager.getOrDefault(
      "rating_like_reputation_points",
      1
    );
    const dislikePoints = settingsManager.getOrDefault(
      "rating_dislike_reputation_points",
      -1
    );

    let reputationDelta = 0;

    if (previousRating === null) {
      // New rating
      reputationDelta = ratingType === "like" ? likePoints : dislikePoints;

      await query(
        `INSERT INTO message_ratings (message_id, user_id, rating_type)
         VALUES ($1, $2, $3)`,
        [messageId, userId, ratingType]
      );

      logger.info("[RATING] New rating added", {
        messageId,
        userId,
        ratingType,
        reputationDelta,
      });
    } else if (previousRating !== ratingType) {
      // Rating change - need to reverse old and apply new
      const oldDelta = previousRating === "like" ? likePoints : dislikePoints;
      const newDelta = ratingType === "like" ? likePoints : dislikePoints;
      reputationDelta = newDelta - oldDelta;

      await query(
        `UPDATE message_ratings
         SET rating_type = $1, updated_at = NOW()
         WHERE message_id = $2 AND user_id = $3`,
        [ratingType, messageId, userId]
      );

      logger.info("[RATING] Rating changed", {
        messageId,
        userId,
        previousRating,
        newRating: ratingType,
        reputationDelta,
      });
    } else {
      // Same rating clicked - do nothing (no toggle-off behavior)
      logger.debug("[RATING] Same rating clicked, no change", {
        messageId,
        userId,
        ratingType,
      });
    }

    // Update sender's reputation
    if (reputationDelta !== 0) {
      await updateUserReputation(senderUserId, reputationDelta);
    }

    // Increment update counter and check if we should broadcast
    const broadcastInterval = settingsManager.getOrDefault(
      "rating_broadcast_interval",
      5
    );

    const counterResult = await queryOne<{ rating_update_counter: number }>(
      `UPDATE messages
       SET rating_update_counter = rating_update_counter + 1
       WHERE id = $1
       RETURNING rating_update_counter`,
      [messageId]
    );

    const updateCounter = counterResult?.rating_update_counter || 0;
    const shouldBroadcastUpdate = updateCounter % broadcastInterval === 0;

    // Get updated counts
    const counts = await getRatingCounts(messageId);

    return {
      counts,
      previousRating,
      senderUserId,
      updateCounter,
      shouldBroadcastUpdate,
    };
  } catch (error) {
    logger.error("[RATING] Error handling rating", {
      error,
      messageId,
      userId,
      ratingType,
    });
    throw error;
  }
}

/**
 * Rating counts for a brand-new message (nobody has rated it yet).
 *
 * The relay fan-out always sends freshly-created messages, so their counts are
 * zero by construction. Use this constant to build the initial keyboard instead
 * of issuing one identical `getRatingCounts` query per recipient — subsequent
 * votes are reflected via ratingUpdateService's editMessageReplyMarkup broadcast.
 */
export const EMPTY_RATING_COUNTS: RatingCounts = {
  likes: 0,
  dislikes: 0,
  netRating: 0,
};

/**
 * Get aggregated rating counts for a message
 */
export async function getRatingCounts(
  messageId: number
): Promise<RatingCounts> {
  try {
    const result = await queryMany<{ rating_type: string; count: string }>(
      `SELECT rating_type, COUNT(*) as count
       FROM message_ratings
       WHERE message_id = $1
       GROUP BY rating_type`,
      [messageId]
    );

    const likes = result.find((r) => r.rating_type === "like")?.count || "0";
    const dislikes =
      result.find((r) => r.rating_type === "dislike")?.count || "0";

    const likesNum = parseInt(likes, 10);
    const dislikesNum = parseInt(dislikes, 10);

    return {
      likes: likesNum,
      dislikes: dislikesNum,
      netRating: likesNum - dislikesNum,
    };
  } catch (error) {
    logger.error("[RATING] Failed to get rating counts", {
      error,
      messageId,
    });
    return { likes: 0, dislikes: 0, netRating: 0 };
  }
}

/**
 * Get user's current rating on a message (if any)
 */
export async function getUserRating(
  messageId: number,
  userId: number
): Promise<UserRating | null> {
  try {
    const result = await queryOne<{
      rating_type: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT rating_type, created_at, updated_at
       FROM message_ratings
       WHERE message_id = $1 AND user_id = $2`,
      [messageId, userId]
    );

    if (!result) return null;

    return {
      ratingType: result.rating_type as RatingType,
      createdAt: result.created_at,
      updatedAt: result.updated_at,
    };
  } catch (error) {
    logger.error("[RATING] Failed to get user rating", {
      error,
      messageId,
      userId,
    });
    return null;
  }
}

/**
 * Format rating button text
 * Returns "👍 42" or "👍" (if count is 0)
 */
export function formatRatingButton(emoji: string, count: number): string {
  return count > 0 ? `${emoji} ${count}` : emoji;
}

/**
 * Build inline keyboard with rating buttons
 */
export function buildRatingKeyboard(
  messageId: number,
  counts: RatingCounts
): InlineKeyboard {
  logger.debug("[RATING] Building rating keyboard", {
    messageId,
    counts,
  });

  return new InlineKeyboard()
    .text(
      formatRatingButton("👍", counts.likes),
      `rate:${messageId}:like`
    )
    .text(
      formatRatingButton("👎", counts.dislikes),
      `rate:${messageId}:dislike`
    )
    .text("🚩", `rate:${messageId}:flag`);
}
