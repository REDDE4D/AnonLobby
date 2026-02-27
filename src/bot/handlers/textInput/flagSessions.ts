import { BotContext } from "../../middleware/auth";
import { logger, logModAction } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import {
  issueWarning,
  issueBan,
  getUserWarnings,
} from "../../services/moderationService";
import { getUserByAlias, getUserById, findSimilarAliases, banUser } from "../../services/user";
import { config } from "../../../utils/config";
import { flagWarningSessionsMap, flagBanSessionsMap, deleteFlagPreviewMessage } from "../callbacks/shared/helpers";
import {
  sendWarningNotification,
  sendWarningLobbyNotification,
  sendBanNotification,
  sendBanLobbyNotification,
} from "../../services/moderationNotificationService";
import { editNotificationInStaffPrivateChats } from "../../../utils/notificationRouting";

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

  // Process the warning
  const targetUser = await getUserByAlias(session.alias);
  if (!targetUser) {
    const suggestions = await findSimilarAliases(session.alias);
    let message = `❌ User "${escapeHtml(session.alias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    flagWarningSessionsMap.delete(userId);
    return;
  }

  // Send progress feedback
  const statusMsg = await ctx.reply("⏳ <b>Processing warning...</b>", { parse_mode: "HTML" });

  try {
    const result = await issueWarning(targetUser.id, moderator.id, text);
    const warningCount = await getUserWarnings(targetUser.id);

    // Update flag status
    const { updateFlagStatus } = await import("../../services/flagService");
    await updateFlagStatus(session.flagId, "resolved");

    // Delete preview message if it exists
    if (config.adminGroupChatId) {
      const chatId = parseInt(config.adminGroupChatId);
      await deleteFlagPreviewMessage(ctx.api, chatId, session.flagId);
    }

    // Delete flagged message from all recipients (fire-and-forget)
    const { enqueueFlaggedMessageDeletion } = await import("../../services/flagService");
    enqueueFlaggedMessageDeletion(session.flagId, moderator.id, moderator.alias || "Moderator", text)
      .catch(err => logger.error("Flag message deletion failed", { err, flagId: session.flagId }));

    // Notify target user using unified notification system
    await sendWarningNotification(
      ctx.api,
      targetUser,
      moderator,
      text,
      result.warning.id,
      result.autoBanned
    );

    // Send notification to lobby using unified notification system
    await sendWarningLobbyNotification(
      session.alias,
      moderator,
      text,
      warningCount.length,
      result.autoBanned
    );

    // Build resolved text for reuse
    const { getFlagById } = await import("../../services/flagService");
    const { getRankEmoji } = await import("../../services/rankService");
    const flag = await getFlagById(session.flagId);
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
    if (session.notificationMessageId && config.adminGroupChatId) {
      const chatId = parseInt(config.adminGroupChatId);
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
    await issueBan(targetUser.id, moderator.id, reason);
    await banUser(targetUser.id, reason);

    // Update flag status
    const { updateFlagStatus } = await import("../../services/flagService");
    await updateFlagStatus(session.flagId, "resolved");

    // Delete preview message if it exists
    if (config.adminGroupChatId) {
      const chatId = parseInt(config.adminGroupChatId);
      await deleteFlagPreviewMessage(ctx.api, chatId, session.flagId);
    }

    // Delete flagged message from all recipients (fire-and-forget)
    const { enqueueFlaggedMessageDeletion } = await import("../../services/flagService");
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
    if (session.notificationMessageId && config.adminGroupChatId) {
      const chatId = parseInt(config.adminGroupChatId);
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
