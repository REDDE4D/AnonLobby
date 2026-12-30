// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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

import { Composer } from "grammy";
import { BotContext } from "../middleware/auth";
import { MessageReactionUpdated } from "grammy/types";
import { logger } from "../../utils/logger";
import { handleMessageReaction, containsOnlyPaidReactions } from "../services/reactionService";
import { settingsManager } from "../../utils/settingsManager";

export const reactionHandler = new Composer<BotContext>();

/**
 * Handle message_reaction updates
 * Priority: Reactions should be processed immediately for real-time feel
 */
reactionHandler.on("message_reaction", async (ctx) => {
  try {
    // Check if reactions feature is enabled
    const reactionsEnabled = settingsManager.getOrDefault(
      "reactions_enabled",
      false
    );
    if (!reactionsEnabled) {
      logger.debug("[REACTION] Reactions feature is disabled, ignoring update");
      return;
    }

    const reactionUpdate = ctx.messageReaction as MessageReactionUpdated;

    // Extract reaction data
    const chatId = reactionUpdate.chat.id;
    const messageId = reactionUpdate.message_id;
    const userId = reactionUpdate.user?.id;
    const oldReaction = reactionUpdate.old_reaction;
    const newReaction = reactionUpdate.new_reaction;

    // Check if user ID is available
    if (!userId) {
      logger.warn("[REACTION] Reaction update without user ID", {
        chatId,
        messageId,
      });
      return;
    }

    // Ensure user is authenticated
    if (!ctx.dbUser) {
      logger.warn("[REACTION] Reaction from unauthenticated user", {
        userId,
        chatId,
        messageId,
      });
      return;
    }

    // Skip paid-only reactions (Telegram Stars reactions) — we don't track these
    if (containsOnlyPaidReactions(newReaction) && containsOnlyPaidReactions(oldReaction)) {
      logger.debug("[REACTION] Skipping paid-only reaction update", {
        chatId,
        messageId,
        userId,
      });
      return;
    }

    // Process the reaction change
    await handleMessageReaction(
      ctx,
      chatId,
      messageId,
      ctx.dbUser.id,
      oldReaction,
      newReaction
    );
  } catch (error) {
    logger.error("[REACTION] Error handling message reaction", {
      error,
      userId: ctx.from?.id,
      chatId: ctx.chat?.id,
    });
  }
});
