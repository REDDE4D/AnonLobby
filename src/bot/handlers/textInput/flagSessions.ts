// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { BotContext } from "../../middleware/auth";
import { logger, logModAction } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import {
  issueWarning,
  executeBan,
  getUserWarnings,
} from "../../services/moderationService";
import { getUserById } from "../../services/user";
import * as dynamicSettings from '../../../utils/dynamicSettings';
import { flagWarningSessionsMap, flagBanSessionsMap, flagReasonSessionsMap, blockReasonSessionsMap, deleteFlagPreviewMessage } from "../callbacks/shared/helpers";
import {
  sendWarningNotification,
  sendWarningLobbyNotification,
  sendBanNotification,
  sendBanLobbyNotification,
} from "../../services/moderationNotificationService";
import { editNotificationInStaffPrivateChats } from "../../../utils/notificationRouting";
import { createFlag } from "../../services/flagService";
import { sendFlagNotification } from "../../services/flagNotificationService";

/**
 * Handle flag reason session (user entering reason for flagging a message)
 */
export async function handleFlagReasonSession(
  ctx: BotContext,
  user: any,
  userId: number
): Promise<void> {
  const session = flagReasonSessionsMap.get(userId)!;
  const text = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';

  // Allow cancellation
  if (text.toLowerCase() === '/cancel') {
    flagReasonSessionsMap.delete(userId);
    await ctx.reply("❌ Flag cancelled.");
    return;
  }

  const reason = text.trim();

  if (!reason || reason.length === 0) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a reason for flagging, or type <code>/cancel</code> to cancel.", { parse_mode: "HTML" });
    return;
  }

  if (reason.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  try {
    const flag = await createFlag(user.id, session.messageId, reason);

    await sendFlagNotification(
      ctx.api,
      flag as any,
      session.messageId,
      user.alias || "Unknown",
      reason
    );

    await ctx.reply(
      "✅ <b>Content Flagged</b>\n\n" +
        "Thank you for reporting. Admins have been notified.",
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.id} (${user.alias}) flagged message ${session.messageId} via button`, {
      flagId: flag.id,
      reason,
    });
  } catch (error) {
    logger.error("Error flagging message from reason session", { error, userId: user.id });
    await ctx.reply("❌ An error occurred while flagging. Please try again.");
  }

  flagReasonSessionsMap.delete(userId);
}

/**
 * Handle flag warning session (custom warning reason input)
 */
export async function handleFlagWarningSession(
  ctx: BotContext,
  moderator: any,
  userId: number
): Promise<void> {
  const session = flagWarningSessionsMap.get(userId)!;
  const text = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';

  // Process the warning - use getUserById (no archive filter) for consistency with ban sessions
  const targetUser = await getUserById(session.userId);
  if (!targetUser) {
    await ctx.reply(`❌ User not found (ID: ${session.userId}).`, { parse_mode: "HTML" });
    flagWarningSessionsMap.delete(userId);
    return;
  }

  // Send progress feedback
  const statusMsg = await ctx.reply("⏳ <b>Processing warning...</b>", { parse_mode: "HTML" });

  try {
    // Load flag data first to get message_id for evidence capture
    const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById } = await import("../../services/flagService");
    const flag = await getFlagById(session.flagId);

    const result = await issueWarning(targetUser.id, moderator.id, text, flag?.message_id);
    const warningCount = await getUserWarnings(targetUser.id);

    // Capture evidence before message deletion
    const { captureEvidence } = await import("../../services/evidenceService");
    await captureEvidence({ warningId: result.warning.id, flagId: session.flagId, messageId: flag?.message_id });

    // Update flag status
    await updateFlagStatus(session.flagId, "resolved");

    // Delete preview message if it exists
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    if (adminGroupChatId) {
      const chatId = parseInt(adminGroupChatId);
      await deleteFlagPreviewMessage(ctx.api, chatId, session.flagId);
    }

    // Delete flagged message from all recipients (fire-and-forget)
    enqueueFlaggedMessageDeletion(session.flagId, moderator.id, moderator.alias || "Moderator", text)
      .catch(err => logger.error("Flag message deletion failed", { err, flagId: session.flagId }));

    // Load original message from flag for preview in warning notification
    const { getMessageById } = await import("../../services/mediaService");
    const originalMessage = flag?.message_id ? await getMessageById(flag.message_id) : null;

    // Notify target user using unified notification system
    await sendWarningNotification(
      ctx.api,
      targetUser,
      moderator,
      text,
      result.warning.id,
      result.autoBanned,
      originalMessage
    );

    // Send notification to lobby using unified notification system
    await sendWarningLobbyNotification(
      session.alias,
      moderator,
      text,
      warningCount.length,
      result.autoBanned
    );

    // Build resolved text for reuse (flag already loaded above)
    const { getRankEmoji } = await import("../../services/rankService");
    const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;
    const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

    const resolvedText =
      `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
      `<b>Flag ID:</b> #${session.flagId}\n` +
      `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
      `<b>Sender:</b> ${escapeHtml(session.alias)}\n` +
      `<b>Flag Reason:</b> ${escapeHtml(flag?.reason || "No reason provided")}\n\n` +
      `<b>Action:</b> Warning issued\n` +
      `<b>Warning Reason:</b> ${escapeHtml(text)}\n` +
      `<b>Warnings:</b> ${warningCount.length}/3\n` +
      `<b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}` +
      (result.autoBanned ? `\n\n🚫 <b>User was auto-banned for 24 hours for accumulating 3 warnings</b>` : ``);

    // Update the notification message in admin group if we have the message ID
    const adminGroupChatIdForWarnNotif = dynamicSettings.getAdminGroupChatId();
    if (session.notificationMessageId && adminGroupChatIdForWarnNotif) {
      const chatId = parseInt(adminGroupChatIdForWarnNotif);
      try {
        await ctx.api.editMessageText(
          chatId,
          session.notificationMessageId,
          resolvedText,
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    // Update flag notification in all staff private topics
    editNotificationInStaffPrivateChats(ctx.api, "flag", session.flagId, resolvedText).catch((err) => {
      logger.error("Failed to edit staff flag notifications", { error: err });
    });

    // Delete the status message
    try {
      await ctx.api.deleteMessage(ctx.chat!.id, statusMsg.message_id);
    } catch (e) {
      // Ignore if already deleted
    }

    await ctx.reply(
      `✅ <b>Warning Issued</b>\n\n` +
        `User: ${session.alias}\n` +
        `Reason: ${text}\n` +
        `Warnings: ${warningCount.length}/3\n` +
        `Flag #${session.flagId} resolved.` +
        (result.autoBanned
          ? `\n\n🚫 User was auto-banned for 24 hours for accumulating 3 warnings.`
          : ``),
      { parse_mode: "HTML" }
    );

    logModAction(moderator.telegram_id, targetUser.telegram_id, "warn", text);
    logger.info(
      `Flag ${session.flagId} resolved - custom warning issued to ${session.alias}`
    );

    // Clean up session
    flagWarningSessionsMap.delete(userId);
  } catch (error) {
    logger.error("Error issuing custom warning from flag", { error });
    await ctx.reply("❌ Error issuing warning. Please try again.");
    // Don't delete the session on error, allow retry
  }
}

/**
 * Handle flag ban session (custom ban reason input)
 */
export async function handleFlagBanSession(
  ctx: BotContext,
  moderator: any,
  userId: number
): Promise<void> {
  const session = flagBanSessionsMap.get(userId)!;
  const text = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';

  if (!text || text.trim().length === 0) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason or click 'Cancel'.");
    return;
  }

  if (text.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  const reason = text.trim();

  // Get the target user
  const targetUser = await getUserById(session.userId);
  if (!targetUser) {
    await ctx.reply("❌ User not found.");
    flagBanSessionsMap.delete(userId);
    return;
  }

  // Send progress feedback
  const statusMsg = await ctx.reply("⏳ <b>Processing ban...</b>", { parse_mode: "HTML" });

  try {
    // Load flag data first to get message_id for evidence capture
    const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById: getFlagByIdForBan } = await import("../../services/flagService");
    const flagForBan = await getFlagByIdForBan(session.flagId);

    const ban = await executeBan(targetUser.id, reason, moderator.id);

    // Capture evidence before message deletion
    const { captureEvidence } = await import("../../services/evidenceService");
    await captureEvidence({ banId: ban.id, flagId: session.flagId, messageId: flagForBan?.message_id });

    // Update flag status
    await updateFlagStatus(session.flagId, "resolved");

    // Delete preview message if it exists
    const adminGroupChatIdForBan = dynamicSettings.getAdminGroupChatId();
    if (adminGroupChatIdForBan) {
      const chatId = parseInt(adminGroupChatIdForBan);
      await deleteFlagPreviewMessage(ctx.api, chatId, session.flagId);
    }

    // Delete flagged message from all recipients (fire-and-forget)
    enqueueFlaggedMessageDeletion(session.flagId, moderator.id, moderator.alias || "Moderator", reason)
      .catch(err => logger.error("Flag message deletion failed", { err, flagId: session.flagId }));

    // Notify target user using unified notification system
    await sendBanNotification(
      ctx.api,
      targetUser,
      moderator,
      reason
    );

    // Send notification to lobby using unified notification system
    await sendBanLobbyNotification(
      session.alias,
      moderator,
      reason
    );

    // Build resolved text for reuse
    const { getFlagById } = await import("../../services/flagService");
    const { getRankEmoji } = await import("../../services/rankService");
    const flag = await getFlagById(session.flagId);
    const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;
    const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

    const resolvedText =
      `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
      `<b>Flag ID:</b> #${session.flagId}\n` +
      `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
      `<b>Sender:</b> ${escapeHtml(session.alias)}\n` +
      `<b>Flag Reason:</b> ${escapeHtml(flag?.reason || "No reason provided")}\n\n` +
      `<b>Action:</b> Banned\n` +
      `<b>Ban Reason:</b> ${escapeHtml(reason)}\n` +
      `<b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}`;

    // Update the notification message if we have the message ID
    const adminGroupChatIdForBanNotif = dynamicSettings.getAdminGroupChatId();
    if (session.notificationMessageId && adminGroupChatIdForBanNotif) {
      const chatId = parseInt(adminGroupChatIdForBanNotif);
      try {
        await ctx.api.editMessageText(
          chatId,
          session.notificationMessageId,
          resolvedText,
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    // Update flag notification in all staff private topics
    editNotificationInStaffPrivateChats(ctx.api, "flag", session.flagId, resolvedText).catch((err) => {
      logger.error("Failed to edit staff flag notifications", { error: err });
    });

    // Delete the status message
    try {
      await ctx.api.deleteMessage(ctx.chat!.id, statusMsg.message_id);
    } catch (e) {
      // Ignore if already deleted
    }

    await ctx.reply(
      `✅ <b>User Banned</b>\n\n` +
        `User: ${escapeHtml(session.alias)}\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Flag #${session.flagId} resolved.`,
      { parse_mode: "HTML" }
    );

    logModAction(moderator.telegram_id, targetUser.telegram_id, "ban", reason);
    logger.info(
      `Flag ${session.flagId} resolved - ${session.alias} banned with reason: ${reason}`
    );

    // Clean up session
    flagBanSessionsMap.delete(userId);
  } catch (error) {
    logger.error("Error issuing ban from flag", { error });
    await ctx.reply("❌ Error issuing ban. Please try again.");
    // Don't delete the session on error, allow retry
  }
}

/**
 * Handle block reason session (moderator entering reason for blocking during approval)
 */
export async function handleBlockReasonSession(
  ctx: BotContext,
  moderator: any,
  userId: number
): Promise<void> {
  const session = blockReasonSessionsMap.get(userId)!;
  const text = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';

  // Allow cancellation
  if (text.toLowerCase() === '/cancel') {
    blockReasonSessionsMap.delete(userId);
    await ctx.reply("❌ Block cancelled.");
    return;
  }

  const reason = text.trim();

  if (!reason || reason.length === 0) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a reason for blocking, or type <code>/cancel</code> to cancel.", { parse_mode: "HTML" });
    return;
  }

  if (reason.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  try {
    const { executeApprovalBlock } = await import("../callbacks/approval/blockFlow");
    await executeApprovalBlock(ctx, moderator, session.approvalId, reason);
  } catch (error) {
    logger.error("Error executing block from reason session", { error, userId: moderator.id });
    await ctx.reply("❌ An error occurred while blocking. Please try again.");
  }

  blockReasonSessionsMap.delete(userId);
}
