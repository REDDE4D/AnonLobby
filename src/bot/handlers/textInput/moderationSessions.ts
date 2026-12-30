// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { BotContext } from "../../middleware/auth";
import { logger, logModAction } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import {
  getPendingModerationAction,
  clearPendingModerationAction,
} from "../callbacks/shared/utilities";
import {
  issueWarning,
  issueKick,
  executeBan,
  getUserWarnings,
} from "../../services/moderationService";
import { getUserById } from "../../services/user";

/**
 * Handle pending moderation action (warn/kick/ban reason input)
 */
export async function handlePendingModerationAction(
  ctx: BotContext,
  user: any
): Promise<void> {
  const pendingAction = getPendingModerationAction(user.telegram_id);

  if (!pendingAction) {
    return;
  }

  // User provided a reason for the moderation action
  const reason = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '').trim() : '';

  if (reason.length === 0) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason or click 'No Reason'.");
    return;
  }

  if (reason.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  // Get target user
  const targetUser = await getUserById(pendingAction.targetUserId);
  if (!targetUser) {
    await ctx.reply("❌ Target user not found.");
    clearPendingModerationAction(user.telegram_id);
    return;
  }

  const alias = targetUser.alias || "Unknown";

  try {
    // Process the action based on type
    switch (pendingAction.action) {
      case "warn":
        await processWarning(ctx, user, targetUser, alias, reason);
        break;
      case "kick":
        await processKick(ctx, user, targetUser, alias, reason);
        break;
      case "ban":
        await processBan(ctx, user, targetUser, alias, reason);
        break;
    }

    // Clear the pending action
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error processing moderation action from text input", {
      error,
      action: pendingAction.action,
      targetUserId: pendingAction.targetUserId,
      moderatorId: user.id,
    });

    await ctx.reply("❌ An error occurred while processing the action.");
    clearPendingModerationAction(user.telegram_id);
  }
}

/**
 * Process a warning with custom reason
 */
async function processWarning(
  ctx: BotContext,
  moderator: any,
  targetUser: any,
  alias: string,
  reason: string
): Promise<void> {
  const result = await issueWarning(targetUser.id, moderator.id, reason);
  const warningCount = await getUserWarnings(targetUser.id);

  // Capture evidence (no message context in this flow)
  const { captureEvidence } = await import("../../services/evidenceService");
  await captureEvidence({ warningId: result.warning.id });

  // Send unified warning notification to target user
  const {
    sendWarningNotification,
    sendWarningLobbyNotification,
  } = await import("../../services/moderationNotificationService");

  await sendWarningNotification(
    ctx.api,
    targetUser,
    moderator,
    reason,
    result.warning.id,
    result.autoBanned
  );

  // Invalidate cache so user stops receiving messages immediately
  const { invalidateRecipientCache } = await import("../../services/user/recipientFilter");
  invalidateRecipientCache();

  // Send unified lobby notification
  await sendWarningLobbyNotification(
    alias,
    moderator,
    reason,
    warningCount.length,
    result.autoBanned
  );

  await ctx.reply(
    `✅ <b>Warning Issued</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Reason: ${escapeHtml(reason)}\n` +
      `Warnings: ${warningCount.length}/3` +
      (result.autoBanned
        ? `\n\n🚫 User was auto-banned permanently for accumulating 3 warnings.`
        : ``),
    { parse_mode: "HTML" }
  );

  logModAction(moderator.telegram_id, targetUser.telegram_id, "warn", reason);
}

/**
 * Process a kick with custom reason
 */
async function processKick(
  ctx: BotContext,
  moderator: any,
  targetUser: any,
  alias: string,
  reason: string
): Promise<void> {
  await issueKick(targetUser.id, moderator.id, reason);

  // Get kick count for warning message
  const { getUserKicks } = await import("../../services/moderationService");
  const kicks = await getUserKicks(targetUser.id);
  const kickCount = kicks.length;

  // Send unified kick notification to target user
  const {
    sendKickNotification,
    sendKickLobbyNotification,
  } = await import("../../services/moderationNotificationService");

  await sendKickNotification(ctx.api, targetUser, moderator, reason, kickCount);

  // Send unified lobby notification
  await sendKickLobbyNotification(alias, moderator, reason);

  await ctx.reply(
    `✅ <b>User Kicked</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Reason: ${escapeHtml(reason)}`,
    { parse_mode: "HTML" }
  );

  logModAction(moderator.telegram_id, targetUser.telegram_id, "kick", reason);
}

/**
 * Process a ban with custom reason
 */
async function processBan(
  ctx: BotContext,
  moderator: any,
  targetUser: any,
  alias: string,
  reason: string
): Promise<void> {
  const ban = await executeBan(targetUser.id, reason, moderator.id);

  // Capture evidence (no message context in this flow)
  const { captureEvidence } = await import("../../services/evidenceService");
  await captureEvidence({ banId: ban.id });

  // Send unified ban notification to target user
  const {
    sendBanNotification,
    sendBanLobbyNotification,
  } = await import("../../services/moderationNotificationService");

  await sendBanNotification(ctx.api, targetUser, moderator, reason);

  // Send unified lobby notification
  await sendBanLobbyNotification(alias, moderator, reason);

  await ctx.reply(
    `✅ <b>User Banned</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Reason: ${escapeHtml(reason)}`,
    { parse_mode: "HTML" }
  );

  logModAction(moderator.telegram_id, targetUser.telegram_id, "ban", reason);
}
