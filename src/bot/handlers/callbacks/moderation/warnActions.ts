// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Moderation Warn Actions
 * Handles warning-related callbacks
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logCriticalError } from "../../../../utils/auditLog";
import { getUserById } from "../../../services/user";
import { issueWarning, deleteLastWarning } from "../../../services/moderationService";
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

export const moderationWarnActions = new Composer<BotContext>();

/**
 * Handle warn callback - prompts for reason
 */
moderationWarnActions.callbackQuery(/^warn:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can issue warnings
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized warn attempt", {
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
    `⚠️ <b>Warn User: ${escapeHtml(alias)}</b>\n\n` +
      `Please provide a reason for this warning, or choose an option:`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("No Reason", `warn_confirm:${userId}:none`).style("danger")
        .text("❌ Cancel", `warn_cancel:${userId}`),
    }
  );

  // Store pending action in a temporary map for text input handling
  storePendingModerationAction(user.telegram_id, {
    action: "warn",
    targetUserId: userId,
    targetAlias: alias,
  });
  return;
});

/**
 * Handle warn confirmation with no reason
 */
moderationWarnActions.callbackQuery(/^warn_confirm:(\d+):none$/, async (ctx) => {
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
    const result = await issueWarning(targetUser.id, user.id, reason);

    // Capture evidence (no message context in callback flow)
    const { captureEvidence } = await import("../../../services/evidenceService");
    await captureEvidence({ warningId: result.warning.id });

    const { getUserWarnings } = await import(
      "../../../services/moderationService"
    );
    const warningCount = await getUserWarnings(targetUser.id);

    // Send unified warning notification to target user
    const { sendWarningNotification, sendWarningLobbyNotification } =
      await import("../../../services/moderationNotificationService");

    await sendWarningNotification(
      ctx.api,
      targetUser,
      user,
      reason,
      result.warning.id,
      result.autoBanned
    );

    // Invalidate cache so user stops receiving messages immediately
    const { invalidateRecipientCache } = await import(
      "../../../services/user/recipientFilter"
    );
    invalidateRecipientCache();

    // Send unified lobby notification
    await sendWarningLobbyNotification(
      alias,
      user,
      reason,
      warningCount.length,
      result.autoBanned
    );

    await safeAnswerCallback(
      ctx,
      `✅ Warning issued to ${alias}` +
        (result.autoBanned
          ? `. User was auto-banned permanently for 3 warnings.`
          : ``)
    );

    // Edit the message to show completion
    await safeEditMessageText(
      ctx,
      `✅ <b>Warning Issued</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Warnings: ${warningCount.length}/3` +
        (result.autoBanned
          ? `\n\n🚫 User was auto-banned permanently for accumulating 3 warnings.`
          : ``),
      { parse_mode: "HTML" }
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);

    // Clear pending action
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in warn callback", { error });
    await logCriticalError(`Failed to issue warning via callback to ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing warning");
  }
});

/**
 * Handle warn cancellation
 */
moderationWarnActions.callbackQuery(/^warn_cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  await safeAnswerCallback(ctx, "❌ Warning cancelled");

  await safeEditMessageText(
    ctx,
    `❌ <b>Warning Cancelled</b>\n\nNo action taken.`,
    {
      parse_mode: "HTML",
    }
  );

  // Clear pending action
  clearPendingModerationAction(user.telegram_id);
});

/**
 * Handle delete warning callback
 */
moderationWarnActions.callbackQuery(/^delwarn:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];
  const { getUserByAlias } = await import("../../../services/user");

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastWarning(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Warning deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No warnings found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delwarn callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting warning");
  }
});
