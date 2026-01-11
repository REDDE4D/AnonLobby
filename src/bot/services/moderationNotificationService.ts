import { Telegraf } from "telegraf";
import { escapeHtml } from "../../utils/telegram";
import { sendMessageRateLimited } from "./rateLimit";
import { sendLobbyNotification } from "../handlers/moderation/shared";
import { logger } from "../../utils/logger";
import { Markup } from "telegraf";
import {
  createPendingWarning,
  getUserWarnings,
} from "./moderationService";
import {
  formatNotificationHeader,
  formatModerator,
  formatUserRef,
  formatFooter,
  formatTimestamp,
  NotificationTypes,
  ActionEmojis,
  FieldEmojis,
} from "../../utils/notificationFormatting";

/**
 * Unified Warning Notification System
 * Sends consistent warning notifications to users with Accept/Reject flow
 */
export async function sendWarningNotification(
  telegram: Telegraf["telegram"],
  targetUser: any,
  moderator: any,
  reason: string,
  warningId: number,
  autoBanned: boolean
): Promise<void> {
  const warningCount = await getUserWarnings(targetUser.id);
  const moderatorDisplay = formatModerator(moderator.alias || "Moderator", moderator.reputation || 0);
  const timestamp = formatTimestamp(new Date());

  if (autoBanned) {
    // Auto-banned at 3 warnings - permanent ban notification
    await sendMessageRateLimited(
      telegram,
      targetUser.telegram_id,
      `${NotificationTypes.WARNING.emoji} <b>${NotificationTypes.WARNING.title}</b>\n\n` +
        `<b>Reason:</b> <i>${escapeHtml(reason)}</i>\n` +
        `${FieldEmojis.warnings} <b>Warnings:</b> ${warningCount.length}/3\n` +
        `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
        `🚫 <b>PERMANENT BAN TRIGGERED</b>\n` +
        `You have been permanently banned for accumulating 3 warnings.\n\n` +
        `${formatFooter(FieldEmojis.help, 'Contact an administrator if you believe this was a mistake.')}`,
      { parse_mode: "HTML" }
    );
  } else {
    // Create pending warning record for Accept/Reject flow
    const pendingWarning = await createPendingWarning(warningId, targetUser.id);

    // Notify target user with Accept/Reject buttons
    await sendMessageRateLimited(
      telegram,
      targetUser.telegram_id,
      `${NotificationTypes.WARNING.emoji} <b>${NotificationTypes.WARNING.title}</b>\n\n` +
        `<b>Reason:</b> <i>${escapeHtml(reason)}</i>\n` +
        `${FieldEmojis.warnings} <b>Warnings:</b> ${warningCount.length}/3\n` +
        `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
        `⚠️ <b>You cannot send or receive messages until you respond.</b>\n\n` +
        `<b>Choose your response:</b>\n` +
        `• <b>Accept</b>: Blocked for 30 minutes, then fully unblocked\n` +
        `• <b>Reject</b>: 48-hour ban\n\n` +
        `${formatFooter(FieldEmojis.help, 'Please review the rules with /rules')}`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("✅ Accept Warning", `warning_accept:${pendingWarning.id}`),
            Markup.button.callback("❌ Reject Warning", `warning_reject:${pendingWarning.id}`)
          ]
        ]).reply_markup
      }
    );
  }
}

/**
 * Unified Warning Lobby Notification
 * Sends consistent warning notifications to the lobby
 */
export async function sendWarningLobbyNotification(
  targetAlias: string,
  moderator: any,
  reason: string,
  warningCount: number,
  autoBanned: boolean
): Promise<void> {
  const moderatorDisplay = formatModerator(moderator.alias || "Moderator", moderator.reputation || 0);
  const timestamp = formatTimestamp(new Date());

  await sendLobbyNotification(
    `${formatNotificationHeader(NotificationTypes.MODERATION_ACTION.emoji, NotificationTypes.MODERATION_ACTION.title)}\n\n` +
      `${FieldEmojis.user} <b>User:</b> ${formatUserRef(targetAlias)}\n` +
      `${ActionEmojis.warning} <b>Action:</b> <i>Warning Issued</i>\n` +
      `${FieldEmojis.reason} <b>Reason:</b> ${escapeHtml(reason)}\n` +
      `${FieldEmojis.warnings} <b>Warnings:</b> ${warningCount}/3\n` +
      `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
      `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}` +
      (autoBanned
        ? `\n\n🚫 <b>Auto-banned permanently (3 warnings)</b>`
        : ``) +
      `\n\n${formatFooter(FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`,
    moderator.id,
    moderator.alias || "Moderator"
  );
}

/**
 * Unified Ban Notification System
 * Sends consistent ban notifications to users
 */
export async function sendBanNotification(
  telegram: Telegraf["telegram"],
  targetUser: any,
  moderator: any,
  reason: string
): Promise<void> {
  const moderatorDisplay = formatModerator(moderator.alias || "Moderator", moderator.reputation || 0);
  const timestamp = formatTimestamp(new Date());

  try {
    await sendMessageRateLimited(
      telegram,
      targetUser.telegram_id,
      `${NotificationTypes.BAN.emoji} <b>${NotificationTypes.BAN.title}</b>\n\n` +
        `<b>Reason:</b> <i>${escapeHtml(reason)}</i>\n` +
        `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
        `<i>This ban is permanent. You will no longer be able to access the lobby. Contact an administrator if you believe this was a mistake.</i>`,
      { parse_mode: "HTML" }
    );
  } catch (error) {
    // User may have blocked the bot
    logger.warn("Failed to send ban notification to user", {
      targetUserId: targetUser.id,
      error,
    });
  }
}

/**
 * Unified Ban Lobby Notification
 * Sends consistent ban notifications to the lobby
 */
export async function sendBanLobbyNotification(
  targetAlias: string,
  moderator: any,
  reason: string
): Promise<void> {
  const moderatorDisplay = formatModerator(moderator.alias || "Moderator", moderator.reputation || 0);
  const timestamp = formatTimestamp(new Date());

  await sendLobbyNotification(
    `${formatNotificationHeader(NotificationTypes.MODERATION_ACTION.emoji, NotificationTypes.MODERATION_ACTION.title)}\n\n` +
      `${FieldEmojis.user} <b>User:</b> ${formatUserRef(targetAlias)}\n` +
      `${ActionEmojis.ban} <b>Action:</b> <i>Banned</i>\n` +
      `${FieldEmojis.reason} <b>Reason:</b> ${escapeHtml(reason)}\n` +
      `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
      `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
      `${formatFooter(FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`,
    moderator.id,
    moderator.alias || "Moderator"
  );
}

/**
 * Unified Kick Notification System
 * Sends consistent kick notifications to users
 */
export async function sendKickNotification(
  telegram: Telegraf["telegram"],
  targetUser: any,
  moderator: any,
  reason: string,
  kickCount: number
): Promise<void> {
  const moderatorDisplay = formatModerator(moderator.alias || "Moderator", moderator.reputation || 0);
  const timestamp = formatTimestamp(new Date());
  const ordinalSuffix = (n: number) => {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };

  try {
    await sendMessageRateLimited(
      telegram,
      targetUser.telegram_id,
      `${NotificationTypes.KICK.emoji} <b>${NotificationTypes.KICK.title}</b>\n\n` +
        `<b>Reason:</b> <i>${escapeHtml(reason)}</i>\n` +
        `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n` +
        (kickCount > 1
          ? `\n⚠️ <b>Warning:</b> This is your ${ordinalSuffix(
              kickCount
            )} kick. Repeated violations may result in a permanent ban.\n`
          : "") +
        `\n<i>You may request re-approval by using /start again.</i>`,
      { parse_mode: "HTML" }
    );
  } catch (error) {
    // User may have blocked the bot
    logger.warn("Failed to send kick notification to user", {
      targetUserId: targetUser.id,
      error,
    });
  }
}

/**
 * Unified Kick Lobby Notification
 * Sends consistent kick notifications to the lobby
 */
export async function sendKickLobbyNotification(
  targetAlias: string,
  moderator: any,
  reason: string
): Promise<void> {
  const moderatorDisplay = formatModerator(moderator.alias || "Moderator", moderator.reputation || 0);
  const timestamp = formatTimestamp(new Date());

  await sendLobbyNotification(
    `${formatNotificationHeader(NotificationTypes.MODERATION_ACTION.emoji, NotificationTypes.MODERATION_ACTION.title)}\n\n` +
      `${FieldEmojis.user} <b>User:</b> ${formatUserRef(targetAlias)}\n` +
      `${ActionEmojis.kick} <b>Action:</b> <i>Kicked</i>\n` +
      `${FieldEmojis.reason} <b>Reason:</b> ${escapeHtml(reason)}\n` +
      `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
      `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
      `${formatFooter(FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`,
    moderator.id,
    moderator.alias || "Moderator"
  );
}
