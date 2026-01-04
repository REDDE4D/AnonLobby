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
import { sendLobbyNotification } from "../moderation/shared";
import { flagWarningSessionsMap, flagBanSessionsMap, deleteFlagPreviewMessage } from "../callbacks/shared/helpers";

/**
 * Handle flag warning session (custom warning reason input)
 */
export async function handleFlagWarningSession(
  ctx: BotContext,
  moderator: any,
  userId: number
): Promise<void> {
  const session = flagWarningSessionsMap.get(userId)!;
  const text = ctx.message && 'text' in ctx.message ? ctx.message.text : '';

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
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, session.flagId);

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `⚠️ <b>Warning Issued</b>\n\n` +
          `Reason: ${text}\n\n` +
          `Warnings: ${warningCount.length}/3\n\n` +
          (result.autoBanned
            ? `🚫 You have been automatically banned for 24 hours for accumulating 3 warnings. You may return after the ban expires.\n\n`
            : ``) +
          `Please review the rules with /rules`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // User may have blocked bot
    }

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

    await sendLobbyNotification(
      `⚠️ <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(session.alias)}\n` +
        `Action: Warning issued\n` +
        `Reason: ${escapeHtml(text)}\n` +
        `Warnings: ${warningCount.length}/3\n` +
        `Moderator: ${escapeHtml(moderatorDisplayName)}` +
        (result.autoBanned
          ? `\n\n🚫 User was automatically banned for 24 hours for accumulating 3 warnings.`
          : ``),
      moderator.id,
      moderator.alias || "Moderator"
    );

    // Update the notification message if we have the message ID
    if (session.notificationMessageId) {
      const chatId = parseInt(config.adminGroupChatId);
      try {
        const { getFlagById } = await import("../../services/flagService");
        const flag = await getFlagById(session.flagId);
        const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;

        await ctx.telegram.editMessageText(
          chatId,
          session.notificationMessageId,
          undefined,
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
            (result.autoBanned ? `\n\n🚫 <b>User was auto-banned for 24 hours for accumulating 3 warnings</b>` : ``),
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    // Delete the status message
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsg.message_id);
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
  const text = ctx.message && 'text' in ctx.message ? ctx.message.text : '';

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
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, session.flagId);

    // Notify target with enhanced information
    try {
      const moderatorAlias = moderator.alias || "Moderator";

      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `🚫 <b>You Have Been Banned</b>\n\n` +
          `<b>Moderator:</b> ${escapeHtml(moderatorAlias)}\n` +
          `<b>Reason:</b> ${escapeHtml(reason)}\n` +
          `<b>Date:</b> ${new Date().toLocaleString()}\n` +
          `<b>Lobby:</b> ${config.lobbyName}\n\n` +
          `This ban is permanent. Please contact an administrator if you believe this was a mistake.`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore if user blocked the bot
    }

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

    await sendLobbyNotification(
      `🚫 <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(session.alias)}\n` +
        `Action: Banned\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Moderator: ${escapeHtml(moderatorDisplayName)}`,
      moderator.id,
      moderator.alias || "Moderator"
    );

    // Update the notification message if we have the message ID
    if (session.notificationMessageId) {
      const chatId = parseInt(config.adminGroupChatId);
      try {
        const { getFlagById } = await import("../../services/flagService");
        const flag = await getFlagById(session.flagId);
        const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;

        await ctx.telegram.editMessageText(
          chatId,
          session.notificationMessageId,
          undefined,
          `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
            `<b>Flag ID:</b> #${session.flagId}\n` +
            `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${escapeHtml(session.alias)}\n` +
            `<b>Flag Reason:</b> ${escapeHtml(flag?.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Banned\n` +
            `<b>Ban Reason:</b> ${escapeHtml(reason)}\n` +
            `<b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`,
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    // Delete the status message
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsg.message_id);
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
