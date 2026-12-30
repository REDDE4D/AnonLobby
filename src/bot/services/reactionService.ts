// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Reaction Service
 *
 * Core business logic for handling message reactions in the anonymous relay system.
 * Manages reaction storage, aggregation, and propagation to all relayed message copies.
 */

import { query, queryMany, queryOne } from "../../db/queries";
import { logger } from "../../utils/logger";
import { BotContext } from "../middleware/auth";
import { getOriginalMessageId } from "../middleware/relay/messageMapper";
import { updateAllRelayedMessagesWithReactions } from "./reactionUpdateService";
import { queueReactionToOrigin } from "./syncedRelay/controlBus";
import { getPeerByBotId } from "./syncedRelay/peerAllowlist";
import { isSyncedRelayEnabled } from "./federationService";
import { settingsManager } from "../../utils/settingsManager";

/**
 * Normalize emoji by removing Unicode variation selectors
 * This ensures emojis with variation selectors (like "❤️" U+2764 U+FE0F)
 * match the same emoji without selectors (like "❤" U+2764) from Telegram's API
 */
function normalizeEmoji(emoji: string): string {
  return emoji.replace(/[\uFE0E\uFE0F]/g, '');
}

/**
 * Reaction aggregation result
 */
export interface ReactionCounts {
  emoji: string;
  count: number;
}

/**
 * Handle a message reaction update
 * Called when user adds or removes a reaction
 *
 * @param ctx - Bot context
 * @param chatId - Telegram chat ID where reaction occurred
 * @param relayedMessageId - Telegram message ID that was reacted to
 * @param userId - Database user ID of the reactor
 * @param oldReaction - Previous reactions (can be empty array)
 * @param newReaction - New reactions (can be empty array)
 */
export async function handleMessageReaction(
  ctx: BotContext,
  chatId: number,
  relayedMessageId: number,
  userId: number,
  oldReaction: any[],
  newReaction: any[]
): Promise<void> {
  try {
    // Find the original message ID from the relayed message
    const originalMessageId = await getOriginalMessageId(
      chatId,
      relayedMessageId,
      userId
    );

    if (!originalMessageId) {
      logger.warn("[REACTION] Could not find original message for relayed message", {
        chatId,
        relayedMessageId,
        userId,
      });
      return;
    }

    // Extract emoji reactions (filter out custom emoji, only support standard emoji)
    const oldEmojis = extractEmojiReactions(oldReaction);
    const newEmojis = extractEmojiReactions(newReaction);

    // Determine what changed
    const addedReactions = newEmojis.filter((e) => !oldEmojis.includes(e));
    const removedReactions = oldEmojis.filter((e) => !newEmojis.includes(e));

    logger.info("[REACTION] Processing reaction change", {
      originalMessageId,
      userId,
      addedReactions,
      removedReactions,
    });

    // Update database
    for (const emoji of removedReactions) {
      await removeReaction(originalMessageId, userId, emoji);
    }

    for (const emoji of addedReactions) {
      await addReaction(originalMessageId, userId, emoji);
    }

    // Emit reaction events to origin if this message came from a federated peer
    for (const emoji of removedReactions) {
      await emitFederatedReactionEvent(originalMessageId, emoji, -1);
    }
    for (const emoji of addedReactions) {
      await emitFederatedReactionEvent(originalMessageId, emoji, 1);
    }

    // Get aggregated reaction counts
    const reactionCounts = await getReactionCounts(originalMessageId);

    // Update ALL relayed message copies with new reaction counts
    await updateAllRelayedMessagesWithReactions(
      ctx.api,
      originalMessageId,
      reactionCounts
    );
  } catch (error) {
    logger.error("[REACTION] Error processing reaction", {
      error,
      chatId,
      relayedMessageId,
      userId,
    });
    throw error;
  }
}

/**
 * Extract emoji reactions from Telegram reaction array
 * Accepts ALL standard emoji reactions (supports all ~60 Telegram reactions)
 * Filters out custom emoji and paid reactions, applies Unicode normalization
 */
function extractEmojiReactions(reactions: any[]): string[] {
  if (!reactions || !Array.isArray(reactions)) {
    return [];
  }

  return reactions
    .filter((r) => r.type === "emoji")  // Only standard emoji, exclude custom emoji and paid reactions
    .map((r) => normalizeEmoji(r.emoji)); // Normalize to handle variation selectors
}

/**
 * Check if a reaction update contains only paid reactions (no standard emoji)
 * Used to silently skip paid reaction updates since we don't track them
 */
export function containsOnlyPaidReactions(reactions: any[]): boolean {
  if (!reactions || !Array.isArray(reactions) || reactions.length === 0) {
    return false;
  }
  return reactions.every((r) => r.type === "paid");
}

/**
 * Emit a reaction delta event to the origin peer bot if this message is federated.
 *
 * The origin_bot_id / origin_message_id are stored on the relayed_messages row, not on
 * messages itself. We use DISTINCT to fetch the unique peer reference for this message
 * (all relayed copies of a federated message share the same origin fields).
 *
 * countDelta must be +1 (add) or -1 (remove).
 */
async function emitFederatedReactionEvent(
  localMessageId: number,
  emoji: string,
  countDelta: 1 | -1,
): Promise<void> {
  if (!isSyncedRelayEnabled()) return;

  try {
    const row = await queryOne<{
      origin_bot_id: string | null;
      origin_message_id: number | null;
    }>(
      `SELECT DISTINCT origin_bot_id, origin_message_id
         FROM relayed_messages
        WHERE message_id = $1
          AND origin_bot_id IS NOT NULL
        LIMIT 1`,
      [localMessageId],
    );

    if (!row?.origin_bot_id || row.origin_message_id == null) {
      // Non-federated message — nothing to emit
      return;
    }

    const peer = getPeerByBotId(row.origin_bot_id);
    if (!peer) {
      logger.debug("[REACTION] origin peer not in allowlist, skipping emit", {
        origin_bot_id: row.origin_bot_id,
        localMessageId,
      });
      return;
    }

    queueReactionToOrigin(row.origin_message_id, peer.username, {
      kind: countDelta > 0 ? "reaction.set" : "reaction.clear",
      originMessageId: row.origin_message_id,
      emoji,
      countDelta,
      fromBotId: settingsManager.getDashboardBotId() ?? "",
    });

    logger.debug("[REACTION] Queued federated reaction event", {
      localMessageId,
      originMessageId: row.origin_message_id,
      peerUsername: peer.username,
      emoji,
      countDelta,
    });
  } catch (error) {
    // Non-critical — local reaction DB change already succeeded
    logger.warn("[REACTION] Failed to emit federated reaction event", {
      error,
      localMessageId,
      emoji,
      countDelta,
    });
  }
}

/**
 * Add a reaction to the database
 * Uses ON CONFLICT to handle race conditions
 */
async function addReaction(
  messageId: number,
  userId: number,
  emoji: string
): Promise<void> {
  try {
    await query(
      `INSERT INTO message_reactions (message_id, user_id, reaction_emoji)
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id, user_id, reaction_emoji) DO NOTHING`,
      [messageId, userId, emoji]
    );

    logger.debug("[REACTION] Added reaction", {
      messageId,
      userId,
      emoji,
    });
  } catch (error) {
    logger.error("[REACTION] Failed to add reaction", {
      error,
      messageId,
      userId,
      emoji,
    });
    throw error;
  }
}

/**
 * Remove a reaction from the database
 */
async function removeReaction(
  messageId: number,
  userId: number,
  emoji: string
): Promise<void> {
  try {
    await query(
      `DELETE FROM message_reactions
       WHERE message_id = $1 AND user_id = $2 AND reaction_emoji = $3`,
      [messageId, userId, emoji]
    );

    logger.debug("[REACTION] Removed reaction", {
      messageId,
      userId,
      emoji,
    });
  } catch (error) {
    logger.error("[REACTION] Failed to remove reaction", {
      error,
      messageId,
      userId,
      emoji,
    });
    throw error;
  }
}

/**
 * Get aggregated reaction counts for a message
 * Returns array of {emoji, count} ordered by count descending
 */
export async function getReactionCounts(
  messageId: number
): Promise<ReactionCounts[]> {
  try {
    const result = await queryMany<{ reaction_emoji: string; count: string }>(
      `SELECT reaction_emoji, COUNT(*) as count
       FROM message_reactions
       WHERE message_id = $1
       GROUP BY reaction_emoji
       ORDER BY COUNT(*) DESC, reaction_emoji ASC`,
      [messageId]
    );

    return result.map((row) => ({
      emoji: row.reaction_emoji,
      count: parseInt(row.count, 10),
    }));
  } catch (error) {
    logger.error("[REACTION] Failed to get reaction counts", {
      error,
      messageId,
    });
    return [];
  }
}

/**
 * Format reaction counts for display
 * Example: "❤️ 3 | 👍 2 | 🔥 1"
 */
export function formatReactionDisplay(reactions: ReactionCounts[]): string {
  if (reactions.length === 0) {
    return "";
  }

  return reactions.map((r) => `${r.emoji} ${r.count}`).join(" | ");
}
