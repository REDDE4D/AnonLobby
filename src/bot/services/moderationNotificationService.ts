// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Api, InlineKeyboard } from "grammy";
import { escapeHtml } from "../../utils/telegram";
import {
  sendMessageRateLimited,
  sendPhotoRateLimited,
  sendVideoRateLimited,
  sendDocumentRateLimited,
  sendAudioRateLimited,
  sendVoiceRateLimited,
  sendAnimationRateLimited,
  sendStickerRateLimited,
} from "./rateLimit";
import { sendLobbyNotification } from "../handlers/moderation/shared";
import { logger } from "../../utils/logger";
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
 * Send a preview of the original message that triggered the warning.
 * For text messages, returns the text to inline in the warning notification.
 * For media messages, sends the media as a separate message before the warning.
 */
async function sendOriginalMessagePreview(
  telegram: Api,
  chatId: number,
  message: any
): Promise<string | null> {
  if (!message) return null;

  try {
    // For text messages, return the content to inline in the warning text
    if (message.type === "text" && message.caption) {
      const truncated = message.caption.length > 500
        ? message.caption.substring(0, 500) + "..."
        : message.caption;
      return `\n📎 <b>Message you were warned for:</b>\n<blockquote>${escapeHtml(truncated)}</blockquote>\n`;
    }

    // For media messages, send the media first with a caption
    const fileId = message.file_data?.file_id;
    if (!fileId) return null;

    const caption = `📎 <b>Message you were warned for:</b>` +
      (message.caption ? `\n\n<i>${escapeHtml(message.caption)}</i>` : "");
    const extra = { parse_mode: "HTML" as const, caption };

    switch (message.type) {
      case "photo":
        await sendPhotoRateLimited(telegram, chatId, fileId, extra);
        break;
      case "video":
        await sendVideoRateLimited(telegram, chatId, fileId, extra);
        break;
      case "document":
        await sendDocumentRateLimited(telegram, chatId, fileId, extra);
        break;
      case "audio":
        await sendAudioRateLimited(telegram, chatId, fileId, extra);
        break;
      case "voice":
        await sendVoiceRateLimited(telegram, chatId, fileId, extra);
        break;
      case "animation":
        await sendAnimationRateLimited(telegram, chatId, fileId, extra);
        break;
      case "sticker":
        await sendStickerRateLimited(telegram, chatId, fileId);
        break;
      case "video_note":
        await telegram.sendVideoNote(chatId, fileId);
        break;
      default:
        return null;
    }

    // Media was sent as a separate message, no text to inline
    return null;
  } catch (error) {
    logger.warn("Failed to send original message preview in warning", {
      chatId,
      messageType: message.type,
      error,
    });
    return null;
  }
}

/**
 * Unified Warning Notification System
 * Sends consistent warning notifications to users with Accept/Reject flow
 */
export async function sendWarningNotification(
  telegram: Api,
  targetUser: any,
  moderator: any,
  reason: string,
  warningId: number,
  autoBanned: boolean,
  originalMessage?: any
): Promise<void> {
  const warningCount = await getUserWarnings(targetUser.id);
  const moderatorDisplay = formatModerator(moderator.alias || "Moderator", moderator.reputation || 0);
  const timestamp = formatTimestamp(new Date());

  // Send original message preview if available (before the warning text)
  let inlinePreview = "";
  if (originalMessage) {
    const preview = await sendOriginalMessagePreview(
      telegram,
      targetUser.telegram_id,
      originalMessage
    );
    if (preview) {
      inlinePreview = preview;
    }
  }

  if (autoBanned) {
    // Auto-banned at 3 warnings - permanent ban notification
    await sendMessageRateLimited(
      telegram,
      targetUser.telegram_id,
      `${NotificationTypes.WARNING.emoji} <b>${NotificationTypes.WARNING.title}</b>\n\n` +
        `<b>Reason:</b> <i>${escapeHtml(reason)}</i>\n` +
        `${FieldEmojis.warnings} <b>Warnings:</b> ${warningCount.length}/3\n` +
        `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n` +
        inlinePreview + `\n` +
        `🚫 <b>PERMANENT BAN TRIGGERED</b>\n` +
        `You have been permanently banned for accumulating 3 warnings.\n\n` +
        `${formatFooter(FieldEmojis.help, 'Contact an administrator if you believe this was a mistake.')}`,
      { parse_mode: "HTML" }
    );
  } else {
    try {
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
          `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n` +
          inlinePreview + `\n` +
          `⚠️ <b>You cannot send or receive messages until you respond.</b>\n\n` +
          `<b>Choose your response:</b>\n` +
          `• <b>Accept</b>: Blocked for 30 minutes, then fully unblocked\n` +
          `• <b>Reject</b>: 48-hour ban\n\n` +
          `${formatFooter(FieldEmojis.help, 'Please review the rules with /rules')}`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard()
            .text("✅ Accept Warning", `warning_accept:${pendingWarning.id}`)
            .text("❌ Reject Warning", `warning_reject:${pendingWarning.id}`)
        }
      );
    } catch (error) {
      // Log failure but don't throw - the warning was already issued in the database
      // Users can still respond via the buttons resent when they try to send a message
      logger.warn("Failed to send warning notification to user", {
        targetUserId: targetUser.id,
        warningId,
        error,
      });
    }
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
  telegram: Api,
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
  telegram: Api,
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
