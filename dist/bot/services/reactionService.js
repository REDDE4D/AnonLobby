"use strict";
/**
 * Reaction Service
 *
 * Core business logic for handling message reactions in the anonymous relay system.
 * Manages reaction storage, aggregation, and propagation to all relayed message copies.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleMessageReaction = handleMessageReaction;
exports.containsOnlyPaidReactions = containsOnlyPaidReactions;
exports.getReactionCounts = getReactionCounts;
exports.formatReactionDisplay = formatReactionDisplay;
const queries_1 = require("../../db/queries");
const logger_1 = require("../../utils/logger");
const messageMapper_1 = require("../middleware/relay/messageMapper");
const reactionUpdateService_1 = require("./reactionUpdateService");
/**
 * Normalize emoji by removing Unicode variation selectors
 * This ensures emojis with variation selectors (like "❤️" U+2764 U+FE0F)
 * match the same emoji without selectors (like "❤" U+2764) from Telegram's API
 */
function normalizeEmoji(emoji) {
    return emoji.replace(/[\uFE0E\uFE0F]/g, '');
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
async function handleMessageReaction(ctx, chatId, relayedMessageId, userId, oldReaction, newReaction) {
    try {
        // Find the original message ID from the relayed message
        const originalMessageId = await (0, messageMapper_1.getOriginalMessageId)(chatId, relayedMessageId, userId);
        if (!originalMessageId) {
            logger_1.logger.warn("[REACTION] Could not find original message for relayed message", {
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
        logger_1.logger.info("[REACTION] Processing reaction change", {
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
        // Get aggregated reaction counts
        const reactionCounts = await getReactionCounts(originalMessageId);
        // Update ALL relayed message copies with new reaction counts
        await (0, reactionUpdateService_1.updateAllRelayedMessagesWithReactions)(ctx.api, originalMessageId, reactionCounts);
    }
    catch (error) {
        logger_1.logger.error("[REACTION] Error processing reaction", {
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
function extractEmojiReactions(reactions) {
    if (!reactions || !Array.isArray(reactions)) {
        return [];
    }
    return reactions
        .filter((r) => r.type === "emoji") // Only standard emoji, exclude custom emoji and paid reactions
        .map((r) => normalizeEmoji(r.emoji)); // Normalize to handle variation selectors
}
/**
 * Check if a reaction update contains only paid reactions (no standard emoji)
 * Used to silently skip paid reaction updates since we don't track them
 */
function containsOnlyPaidReactions(reactions) {
    if (!reactions || !Array.isArray(reactions) || reactions.length === 0) {
        return false;
    }
    return reactions.every((r) => r.type === "paid");
}
/**
 * Add a reaction to the database
 * Uses ON CONFLICT to handle race conditions
 */
async function addReaction(messageId, userId, emoji) {
    try {
        await (0, queries_1.query)(`INSERT INTO message_reactions (message_id, user_id, reaction_emoji)
       VALUES ($1, $2, $3)
       ON CONFLICT (message_id, user_id, reaction_emoji) DO NOTHING`, [messageId, userId, emoji]);
        logger_1.logger.debug("[REACTION] Added reaction", {
            messageId,
            userId,
            emoji,
        });
    }
    catch (error) {
        logger_1.logger.error("[REACTION] Failed to add reaction", {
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
async function removeReaction(messageId, userId, emoji) {
    try {
        await (0, queries_1.query)(`DELETE FROM message_reactions
       WHERE message_id = $1 AND user_id = $2 AND reaction_emoji = $3`, [messageId, userId, emoji]);
        logger_1.logger.debug("[REACTION] Removed reaction", {
            messageId,
            userId,
            emoji,
        });
    }
    catch (error) {
        logger_1.logger.error("[REACTION] Failed to remove reaction", {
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
async function getReactionCounts(messageId) {
    try {
        const result = await (0, queries_1.queryMany)(`SELECT reaction_emoji, COUNT(*) as count
       FROM message_reactions
       WHERE message_id = $1
       GROUP BY reaction_emoji
       ORDER BY COUNT(*) DESC, reaction_emoji ASC`, [messageId]);
        return result.map((row) => ({
            emoji: row.reaction_emoji,
            count: parseInt(row.count, 10),
        }));
    }
    catch (error) {
        logger_1.logger.error("[REACTION] Failed to get reaction counts", {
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
function formatReactionDisplay(reactions) {
    if (reactions.length === 0) {
        return "";
    }
    return reactions.map((r) => `${r.emoji} ${r.count}`).join(" | ");
}
