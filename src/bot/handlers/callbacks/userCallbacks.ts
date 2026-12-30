// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import * as dynamicSettings from "../../../utils/dynamicSettings";
import { logger } from "../../../utils/logger";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";

export const userCallbacks = new Composer<BotContext>();

/**
 * Handle leave confirmation callback
 */
userCallbacks.callbackQuery("confirm_leave", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await safeAnswerCallback(ctx, "You haven't joined yet");
    return;
  }

  try {
    // Import deleteUser function
    const { deleteUser } = await import("../../services/user");

    // Delete the user and all their data
    const deleted = await deleteUser(user.id);

    if (!deleted) {
      await safeAnswerCallback(ctx, "❌ Failed to leave", true);
      await safeEditMessageText(
        ctx,
        `❌ <b>Error</b>\n\n` +
          `An error occurred while trying to leave. Please try again or contact an admin.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    await safeAnswerCallback(ctx, "You have left the lobby");

    // Edit the original message to confirm
    await safeEditMessageText(
      ctx,
      `👋 <b>Goodbye!</b>\n\n` +
        `You have successfully left ${dynamicSettings.getLobbyName()}.\n\n` +
        `All your data has been permanently deleted:\n` +
        `• Your account and alias\n` +
        `• All your messages\n` +
        `• Your reputation and statistics\n\n` +
        `You can always rejoin by using /start again.\n\n` +
        `Thank you for being part of the lobby! 💫`,
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.telegram_id} (${user.alias}) left the lobby`);
  } catch (error) {
    logger.error("Error processing leave request", {
      error,
      userId: user.id,
    });
    await safeAnswerCallback(ctx, "❌ An error occurred", true);
    await safeEditMessageText(
      ctx,
      `❌ <b>Error</b>\n\n` +
        `An unexpected error occurred. Please try again later.`,
      { parse_mode: "HTML" }
    );
  }
});

/**
 * Handle leave cancellation callback
 */
userCallbacks.callbackQuery("cancel_leave", async (ctx) => {
  await safeAnswerCallback(ctx, "Leave cancelled");

  await safeEditMessageText(
    ctx,
    `✅ <b>Cancelled</b>\n\n` + `You're still a member of ${dynamicSettings.getLobbyName()}!`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle noop (for display-only buttons)
 */
userCallbacks.callbackQuery("noop", async (ctx) => {
  await safeAnswerCallback(ctx);
});

/**
 * Handle removal acknowledgment callback
 * Format: ack_removal:removalId
 *
 * When a user returns after being removed (rejected, quota failure, etc.),
 * they must acknowledge they've seen the reason before proceeding.
 */
userCallbacks.callbackQuery(/^ack_removal:(\d+)$/, async (ctx) => {
  const removalId = parseInt(ctx.match[1]);
  // ctx.dbUser may be undefined for deleted/archived users who haven't been
  // re-created yet, so fall back to ctx.from for identification
  const telegramId = ctx.dbUser?.telegram_id ?? ctx.from!.id;

  try {
    const { acknowledgeRemoval, canUserReapply, formatCooldownMessage } = await import(
      "../../services/removalService"
    );

    // Mark the removal as acknowledged
    await acknowledgeRemoval(removalId);
    logger.info(`User ${telegramId} acknowledged removal ${removalId}`);

    // Check if there's a cooldown
    const reapplyStatus = await canUserReapply(telegramId);
    if (!reapplyStatus.canReapply && reapplyStatus.waitUntil) {
      const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
      await safeAnswerCallback(ctx, "Acknowledged");
      await safeEditMessageText(
        ctx,
        `⏳ <b>Cooldown Active</b>\n\n` +
          `${waitMessage}\n\n` +
          `Please try again later.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    await safeAnswerCallback(ctx, "✅ Acknowledged - you can now continue");

    // Delete the acknowledgment message and prompt to /start
    try {
      await ctx.deleteMessage();
    } catch (e) {
      // Ignore deletion errors
    }

    await ctx.reply(
      `✅ <b>Ready to Continue</b>\n\n` +
        `Send /start to begin your new application.`,
      { parse_mode: "HTML" }
    );
  } catch (error) {
    logger.error("Error acknowledging removal", {
      error,
      removalId,
      telegramId,
    });
    await safeAnswerCallback(ctx, "❌ An error occurred", true);
  }
});

