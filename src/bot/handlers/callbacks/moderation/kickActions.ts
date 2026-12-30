// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Moderation Kick Actions
 * Handles kick-related callbacks
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logCriticalError } from "../../../../utils/auditLog";
import { getUserById } from "../../../services/user";
import { issueKick, deleteLastKick } from "../../../services/moderationService";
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

export const moderationKickActions = new Composer<BotContext>();

/**
 * Handle kick callback - prompts for reason
 */
moderationKickActions.callbackQuery(/^kick:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can kick users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized kick attempt", {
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
  const { InlineKeyboard } = await import("grammy");
  await ctx.answerCallbackQuery();
  await ctx.reply(
    `👢 <b>Kick User: ${escapeHtml(alias)}</b>\n\n` +
      `Please provide a reason for this kick, or choose an option:`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("No Reason", `kick_confirm:${userId}:none`).style("danger")
        .text("❌ Cancel", `kick_cancel:${userId}`),
    }
  );

  // Store pending action in a temporary map for text input handling
  storePendingModerationAction(user.telegram_id, {
    action: "kick",
    targetUserId: userId,
    targetAlias: alias,
  });
  return;
});

/**
 * Handle kick confirmation with no reason
 */
moderationKickActions.callbackQuery(/^kick_confirm:(\d+):none$/, async (ctx) => {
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
    await issueKick(targetUser.id, user.id, reason);

    // Get kick count for warning message
    const { getUserKicks } = await import("../../../services/moderationService");
    const kicks = await getUserKicks(targetUser.id);
    const kickCount = kicks.length;

    // Send unified kick notification to target user
    const { sendKickNotification, sendKickLobbyNotification } = await import(
      "../../../services/moderationNotificationService"
    );

    await sendKickNotification(
      ctx.api,
      targetUser,
      user,
      reason,
      kickCount
    );

    // Send unified lobby notification
    await sendKickLobbyNotification(alias, user, reason);

    await safeAnswerCallback(ctx, `✅ ${alias} has been kicked`);

    // Edit the message to show completion
    await safeEditMessageText(
      ctx,
      `✅ <b>User Kicked</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Reason: ${escapeHtml(reason)}`,
      { parse_mode: "HTML" }
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "kick", reason);

    // Clear pending action
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in kick callback", { error });
    await logCriticalError(`Failed to kick user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing kick");
  }
});

/**
 * Handle kick cancellation
 */
moderationKickActions.callbackQuery(/^kick_cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  await safeAnswerCallback(ctx, "❌ Kick cancelled");

  await safeEditMessageText(
    ctx,
    `❌ <b>Kick Cancelled</b>\n\nNo action taken.`,
    {
      parse_mode: "HTML",
    }
  );

  // Clear pending action
  clearPendingModerationAction(user.telegram_id);
});

/**
 * Handle delete kick callback
 */
moderationKickActions.callbackQuery(/^delkick:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];
  const { getUserByAlias } = await import("../../../services/user");

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastKick(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Kick deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No kicks found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delkick callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting kick");
  }
});
