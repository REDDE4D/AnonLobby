// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Moderation Ban Actions
 * Handles ban-related callbacks
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { getUserById } from "../../../services/user";
import { deleteLastBan } from "../../../services/moderationService";
import { escapeHtml } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
} from "../shared/helpers";
import {
  storePendingModerationAction,
  clearPendingModerationAction,
} from "../shared/utilities";

export const moderationBanActions = new Composer<BotContext>();

/**
 * Handle ban callback - prompts for reason
 */
moderationBanActions.callbackQuery(/^ban:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can ban users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized ban attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Prompt for reason (required)
  const { InlineKeyboard } = await import("grammy");
  await ctx.answerCallbackQuery();
  await ctx.reply(
    `🚫 <b>Ban User: ${escapeHtml(alias)}</b>\n\n` +
      `Please type a reason for this ban:`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("❌ Cancel", `ban_cancel:${userId}`),
    }
  );

  // Store pending action in a temporary map for text input handling
  storePendingModerationAction(user.telegram_id, {
    action: "ban",
    targetUserId: userId,
    targetAlias: alias,
  });
  return;
});

/**
 * Handle ban cancellation
 */
moderationBanActions.callbackQuery(/^ban_cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  await safeAnswerCallback(ctx, "❌ Ban cancelled");

  await safeEditMessageText(
    ctx,
    `❌ <b>Ban Cancelled</b>\n\nNo action taken.`,
    {
      parse_mode: "HTML",
    }
  );

  // Clear pending action
  clearPendingModerationAction(user.telegram_id);
});

/**
 * Handle delete ban callback
 */
moderationBanActions.callbackQuery(/^delban:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];
  const { getUserByAlias } = await import("../../../services/user");

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastBan(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Ban deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No bans found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delban callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting ban");
  }
});
