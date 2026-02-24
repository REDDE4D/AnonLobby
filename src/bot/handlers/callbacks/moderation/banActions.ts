/**
 * Moderation Ban Actions
 * Handles ban-related callbacks
 */

import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logCriticalError } from "../../../../utils/auditLog";
import { getUserById } from "../../../services/user";
import { issueBan, deleteLastBan } from "../../../services/moderationService";
import { escapeHtml } from "../../../../utils/telegram";
import { logger, logModAction } from "../../../../utils/logger";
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
moderationBanActions.action(/^ban:(\d+)$/, async (ctx) => {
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

  // Prompt for reason with inline keyboard
  const { Markup } = await import("telegraf");
  await ctx.answerCbQuery();
  await ctx.reply(
    `🚫 <b>Ban User: ${escapeHtml(alias)}</b>\n\n` +
      `Please provide a reason for this ban, or choose an option:`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("No Reason", `ban_confirm:${userId}:none`),
          Markup.button.callback("❌ Cancel", `ban_cancel:${userId}`),
        ],
      ]).reply_markup,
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
 * Handle ban confirmation with no reason
 */
moderationBanActions.action(/^ban_confirm:(\d+):none$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";
  const reason = "No reason provided";

  try {
    await issueBan(targetUser.id, user.id, reason);

    // IMPORTANT: Also call banUser to set is_banned flag
    const { banUser } = await import("../../../services/user");
    await banUser(targetUser.id, reason);

    // Send unified ban notification to target user
    const { sendBanNotification, sendBanLobbyNotification } = await import(
      "../../../services/moderationNotificationService"
    );

    await sendBanNotification(ctx.telegram, targetUser, user, reason);

    // Send unified lobby notification
    await sendBanLobbyNotification(alias, user, reason);

    await safeAnswerCallback(ctx, `✅ ${alias} has been banned`);

    // Edit the message to show completion
    await safeEditMessageText(
      ctx,
      `✅ <b>User Banned</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Reason: ${escapeHtml(reason)}`,
      { parse_mode: "HTML" }
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);

    // Clear pending action
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in ban callback", { error });
    await logCriticalError(`Failed to ban user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing ban");
  }
});

/**
 * Handle ban cancellation
 */
moderationBanActions.action(/^ban_cancel:(\d+)$/, async (ctx) => {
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
moderationBanActions.action(/^delban:(.+)$/, async (ctx) => {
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
