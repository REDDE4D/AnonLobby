"use strict";
/**
 * Reaction Handler
 *
 * Processes message_reaction updates from Telegram and updates all relayed copies
 * of the message with aggregated reaction counts.
 *
 * Flow:
 * 1. User reacts to a relayed message in their private chat
 * 2. Telegram sends message_reaction update with old/new reaction
 * 3. We look up the original message ID from relayed_messages table
 * 4. We add/remove reaction in message_reactions table
 * 5. We aggregate all reactions for the original message
 * 6. We update ALL relayed copies with new reaction display
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.reactionHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../utils/logger");
const reactionService_1 = require("../services/reactionService");
const settingsManager_1 = require("../../utils/settingsManager");
exports.reactionHandler = new grammy_1.Composer();
/**
 * Handle message_reaction updates
 * Priority: Reactions should be processed immediately for real-time feel
 */
exports.reactionHandler.on("message_reaction", async (ctx) => {
    try {
        // Check if reactions feature is enabled
        const reactionsEnabled = settingsManager_1.settingsManager.getOrDefault("reactions_enabled", false);
        if (!reactionsEnabled) {
            logger_1.logger.debug("[REACTION] Reactions feature is disabled, ignoring update");
            return;
        }
        const reactionUpdate = ctx.messageReaction;
        // Extract reaction data
        const chatId = reactionUpdate.chat.id;
        const messageId = reactionUpdate.message_id;
        const userId = reactionUpdate.user?.id;
        const oldReaction = reactionUpdate.old_reaction;
        const newReaction = reactionUpdate.new_reaction;
        // Check if user ID is available
        if (!userId) {
            logger_1.logger.warn("[REACTION] Reaction update without user ID", {
                chatId,
                messageId,
            });
            return;
        }
        // Ensure user is authenticated
        if (!ctx.dbUser) {
            logger_1.logger.warn("[REACTION] Reaction from unauthenticated user", {
                userId,
                chatId,
                messageId,
            });
            return;
        }
        // Skip paid-only reactions (Telegram Stars reactions) — we don't track these
        if ((0, reactionService_1.containsOnlyPaidReactions)(newReaction) && (0, reactionService_1.containsOnlyPaidReactions)(oldReaction)) {
            logger_1.logger.debug("[REACTION] Skipping paid-only reaction update", {
                chatId,
                messageId,
                userId,
            });
            return;
        }
        // Process the reaction change
        await (0, reactionService_1.handleMessageReaction)(ctx, chatId, messageId, ctx.dbUser.id, oldReaction, newReaction);
    }
    catch (error) {
        logger_1.logger.error("[REACTION] Error handling message reaction", {
            error,
            userId: ctx.from?.id,
            chatId: ctx.chat?.id,
        });
    }
});
