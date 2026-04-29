"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendWarningNotification = sendWarningNotification;
exports.sendWarningLobbyNotification = sendWarningLobbyNotification;
exports.sendBanNotification = sendBanNotification;
exports.sendBanLobbyNotification = sendBanLobbyNotification;
exports.sendKickNotification = sendKickNotification;
exports.sendKickLobbyNotification = sendKickLobbyNotification;
const grammy_1 = require("grammy");
const telegram_1 = require("../../utils/telegram");
const rateLimit_1 = require("./rateLimit");
const shared_1 = require("../handlers/moderation/shared");
const logger_1 = require("../../utils/logger");
const moderationService_1 = require("./moderationService");
const notificationFormatting_1 = require("../../utils/notificationFormatting");
/**
 * Send a preview of the original message that triggered the warning.
 * For text messages, returns the text to inline in the warning notification.
 * For media messages, sends the media as a separate message before the warning.
 */
async function sendOriginalMessagePreview(telegram, chatId, message) {
    if (!message)
        return null;
    try {
        // For text messages, return the content to inline in the warning text
        if (message.type === "text" && message.caption) {
            const truncated = message.caption.length > 500
                ? message.caption.substring(0, 500) + "..."
                : message.caption;
            return `\n📎 <b>Message you were warned for:</b>\n<blockquote>${(0, telegram_1.escapeHtml)(truncated)}</blockquote>\n`;
        }
        // For media messages, send the media first with a caption
        const fileId = message.file_data?.file_id;
        if (!fileId)
            return null;
        const caption = `📎 <b>Message you were warned for:</b>` +
            (message.caption ? `\n\n<i>${(0, telegram_1.escapeHtml)(message.caption)}</i>` : "");
        const extra = { parse_mode: "HTML", caption };
        switch (message.type) {
            case "photo":
                await (0, rateLimit_1.sendPhotoRateLimited)(telegram, chatId, fileId, extra);
                break;
            case "video":
                await (0, rateLimit_1.sendVideoRateLimited)(telegram, chatId, fileId, extra);
                break;
            case "document":
                await (0, rateLimit_1.sendDocumentRateLimited)(telegram, chatId, fileId, extra);
                break;
            case "audio":
                await (0, rateLimit_1.sendAudioRateLimited)(telegram, chatId, fileId, extra);
                break;
            case "voice":
                await (0, rateLimit_1.sendVoiceRateLimited)(telegram, chatId, fileId, extra);
                break;
            case "animation":
                await (0, rateLimit_1.sendAnimationRateLimited)(telegram, chatId, fileId, extra);
                break;
            case "sticker":
                await (0, rateLimit_1.sendStickerRateLimited)(telegram, chatId, fileId);
                break;
            case "video_note":
                await telegram.sendVideoNote(chatId, fileId);
                break;
            default:
                return null;
        }
        // Media was sent as a separate message, no text to inline
        return null;
    }
    catch (error) {
        logger_1.logger.warn("Failed to send original message preview in warning", {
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
async function sendWarningNotification(telegram, targetUser, moderator, reason, warningId, autoBanned, originalMessage) {
    const warningCount = await (0, moderationService_1.getUserWarnings)(targetUser.id);
    const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(moderator.alias || "Moderator", moderator.reputation || 0);
    const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
    // Send original message preview if available (before the warning text)
    let inlinePreview = "";
    if (originalMessage) {
        const preview = await sendOriginalMessagePreview(telegram, targetUser.telegram_id, originalMessage);
        if (preview) {
            inlinePreview = preview;
        }
    }
    if (autoBanned) {
        // Auto-banned at 3 warnings - permanent ban notification
        await (0, rateLimit_1.sendMessageRateLimited)(telegram, targetUser.telegram_id, `${notificationFormatting_1.NotificationTypes.WARNING.emoji} <b>${notificationFormatting_1.NotificationTypes.WARNING.title}</b>\n\n` +
            `<b>Reason:</b> <i>${(0, telegram_1.escapeHtml)(reason)}</i>\n` +
            `${notificationFormatting_1.FieldEmojis.warnings} <b>Warnings:</b> ${warningCount.length}/3\n` +
            `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
            `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n` +
            inlinePreview + `\n` +
            `🚫 <b>PERMANENT BAN TRIGGERED</b>\n` +
            `You have been permanently banned for accumulating 3 warnings.\n\n` +
            `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.help, 'Contact an administrator if you believe this was a mistake.')}`, { parse_mode: "HTML" });
    }
    else {
        try {
            // Create pending warning record for Accept/Reject flow
            const pendingWarning = await (0, moderationService_1.createPendingWarning)(warningId, targetUser.id);
            // Notify target user with Accept/Reject buttons
            await (0, rateLimit_1.sendMessageRateLimited)(telegram, targetUser.telegram_id, `${notificationFormatting_1.NotificationTypes.WARNING.emoji} <b>${notificationFormatting_1.NotificationTypes.WARNING.title}</b>\n\n` +
                `<b>Reason:</b> <i>${(0, telegram_1.escapeHtml)(reason)}</i>\n` +
                `${notificationFormatting_1.FieldEmojis.warnings} <b>Warnings:</b> ${warningCount.length}/3\n` +
                `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
                `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n` +
                inlinePreview + `\n` +
                `⚠️ <b>You cannot send or receive messages until you respond.</b>\n\n` +
                `<b>Choose your response:</b>\n` +
                `• <b>Accept</b>: Blocked for 30 minutes, then fully unblocked\n` +
                `• <b>Reject</b>: 48-hour ban\n\n` +
                `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.help, 'Please review the rules with /rules')}`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("✅ Accept Warning", `warning_accept:${pendingWarning.id}`)
                    .text("❌ Reject Warning", `warning_reject:${pendingWarning.id}`)
            });
        }
        catch (error) {
            // Log failure but don't throw - the warning was already issued in the database
            // Users can still respond via the buttons resent when they try to send a message
            logger_1.logger.warn("Failed to send warning notification to user", {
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
async function sendWarningLobbyNotification(targetAlias, moderator, reason, warningCount, autoBanned) {
    const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(moderator.alias || "Moderator", moderator.reputation || 0);
    const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
    await (0, shared_1.sendLobbyNotification)(`${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.MODERATION_ACTION.emoji, notificationFormatting_1.NotificationTypes.MODERATION_ACTION.title)}\n\n` +
        `${notificationFormatting_1.FieldEmojis.user} <b>User:</b> ${(0, notificationFormatting_1.formatUserRef)(targetAlias)}\n` +
        `${notificationFormatting_1.ActionEmojis.warning} <b>Action:</b> <i>Warning Issued</i>\n` +
        `${notificationFormatting_1.FieldEmojis.reason} <b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
        `${notificationFormatting_1.FieldEmojis.warnings} <b>Warnings:</b> ${warningCount}/3\n` +
        `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}` +
        (autoBanned
            ? `\n\n🚫 <b>Auto-banned permanently (3 warnings)</b>`
            : ``) +
        `\n\n${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`, moderator.id, moderator.alias || "Moderator");
}
/**
 * Unified Ban Notification System
 * Sends consistent ban notifications to users
 */
async function sendBanNotification(telegram, targetUser, moderator, reason) {
    const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(moderator.alias || "Moderator", moderator.reputation || 0);
    const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
    try {
        await (0, rateLimit_1.sendMessageRateLimited)(telegram, targetUser.telegram_id, `${notificationFormatting_1.NotificationTypes.BAN.emoji} <b>${notificationFormatting_1.NotificationTypes.BAN.title}</b>\n\n` +
            `<b>Reason:</b> <i>${(0, telegram_1.escapeHtml)(reason)}</i>\n` +
            `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
            `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
            `<i>This ban is permanent. You will no longer be able to access the lobby. Contact an administrator if you believe this was a mistake.</i>`, { parse_mode: "HTML" });
    }
    catch (error) {
        // User may have blocked the bot
        logger_1.logger.warn("Failed to send ban notification to user", {
            targetUserId: targetUser.id,
            error,
        });
    }
}
/**
 * Unified Ban Lobby Notification
 * Sends consistent ban notifications to the lobby
 */
async function sendBanLobbyNotification(targetAlias, moderator, reason) {
    const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(moderator.alias || "Moderator", moderator.reputation || 0);
    const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
    await (0, shared_1.sendLobbyNotification)(`${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.MODERATION_ACTION.emoji, notificationFormatting_1.NotificationTypes.MODERATION_ACTION.title)}\n\n` +
        `${notificationFormatting_1.FieldEmojis.user} <b>User:</b> ${(0, notificationFormatting_1.formatUserRef)(targetAlias)}\n` +
        `${notificationFormatting_1.ActionEmojis.ban} <b>Action:</b> <i>Banned</i>\n` +
        `${notificationFormatting_1.FieldEmojis.reason} <b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
        `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
        `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`, moderator.id, moderator.alias || "Moderator");
}
/**
 * Unified Kick Notification System
 * Sends consistent kick notifications to users
 */
async function sendKickNotification(telegram, targetUser, moderator, reason, kickCount) {
    const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(moderator.alias || "Moderator", moderator.reputation || 0);
    const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
    const ordinalSuffix = (n) => {
        const s = ["th", "st", "nd", "rd"];
        const v = n % 100;
        return n + (s[(v - 20) % 10] || s[v] || s[0]);
    };
    try {
        await (0, rateLimit_1.sendMessageRateLimited)(telegram, targetUser.telegram_id, `${notificationFormatting_1.NotificationTypes.KICK.emoji} <b>${notificationFormatting_1.NotificationTypes.KICK.title}</b>\n\n` +
            `<b>Reason:</b> <i>${(0, telegram_1.escapeHtml)(reason)}</i>\n` +
            `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
            `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n` +
            (kickCount > 1
                ? `\n⚠️ <b>Warning:</b> This is your ${ordinalSuffix(kickCount)} kick. Repeated violations may result in a permanent ban.\n`
                : "") +
            `\n<i>You may request re-approval by using /start again.</i>`, { parse_mode: "HTML" });
    }
    catch (error) {
        // User may have blocked the bot
        logger_1.logger.warn("Failed to send kick notification to user", {
            targetUserId: targetUser.id,
            error,
        });
    }
}
/**
 * Unified Kick Lobby Notification
 * Sends consistent kick notifications to the lobby
 */
async function sendKickLobbyNotification(targetAlias, moderator, reason) {
    const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(moderator.alias || "Moderator", moderator.reputation || 0);
    const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
    await (0, shared_1.sendLobbyNotification)(`${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.MODERATION_ACTION.emoji, notificationFormatting_1.NotificationTypes.MODERATION_ACTION.title)}\n\n` +
        `${notificationFormatting_1.FieldEmojis.user} <b>User:</b> ${(0, notificationFormatting_1.formatUserRef)(targetAlias)}\n` +
        `${notificationFormatting_1.ActionEmojis.kick} <b>Action:</b> <i>Kicked</i>\n` +
        `${notificationFormatting_1.FieldEmojis.reason} <b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
        `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
        `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`, moderator.id, moderator.alias || "Moderator");
}
