"use strict";
/**
 * Flag Notification Service
 *
 * Sends flag notifications to admin group with action buttons
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendFlagNotification = sendFlagNotification;
const grammy_1 = require("grammy");
const logger_1 = require("../../utils/logger");
const config_1 = require("../../utils/config");
const telegram_1 = require("../../utils/telegram");
const mediaService_1 = require("./mediaService");
const user_1 = require("./user");
const db_1 = require("../../db");
const flagService_1 = require("./flagService");
const notificationFormatting_1 = require("../../utils/notificationFormatting");
const events_1 = require("../../events");
const settingsManager_1 = require("../../utils/settingsManager");
const notificationRouting_1 = require("../../utils/notificationRouting");
/**
 * Send flag notification to admin group with action buttons
 */
async function sendFlagNotification(telegram, flag, messageId, flaggerAlias, reason) {
    try {
        const message = await (0, mediaService_1.getMessageById)(messageId);
        if (!message) {
            logger_1.logger.warn(`Message ${messageId} not found for flag ${flag.id}`);
            return;
        }
        const sender = await (0, user_1.getUserById)(message.sender_user_id);
        if (!sender) {
            logger_1.logger.warn(`Sender ${message.sender_user_id} not found for flag ${flag.id}`);
            return;
        }
        const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date(message.created_at));
        const notificationText = `${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.FLAG.emoji, notificationFormatting_1.NotificationTypes.FLAG.title)}\n\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flaggerAlias)}\n` +
            `<b>Reason:</b> <i>${(0, telegram_1.escapeHtml)(reason || "No reason provided")}</i>\n\n` +
            `${notificationFormatting_1.FieldEmojis.message_details} <b>Message Details:</b>\n` +
            `<b>Author:</b> ${(0, telegram_1.escapeHtml)(sender.alias || "Unknown")} <code>(ID: ${sender.id})</code>\n` +
            `<b>Type:</b> ${message.type}\n` +
            `<b>Sent:</b> ${timestamp}\n` +
            `<b>Flag ID:</b> <code>#${flag.id}</code>\n\n` +
            `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.review, 'Review content and take appropriate action.')}`;
        const keyboard = new grammy_1.InlineKeyboard()
            .text("👁️ View Content", `view_flag:${flag.id}`)
            .text("✅ Dismiss", `dismiss_flag:${flag.id}`)
            .row()
            .text("⚠️ Warn", `flag_warn_menu:${sender.id}:${flag.id}`)
            .text("🚫 Ban", `flag_ban_menu:${sender.id}:${flag.id}`);
        // Determine routing: admin_group (default), private_topics, or both
        const flagRouting = settingsManager_1.settingsManager.getTopicsEnabled()
            ? settingsManager_1.settingsManager.getTopicsFlagRouting()
            : "admin_group";
        // Send to admin group unless routing is private_topics only
        if ((flagRouting === "admin_group" || flagRouting === "both") && config_1.config.adminGroupChatId) {
            const sendOptions = {
                parse_mode: "HTML",
                reply_markup: keyboard,
            };
            // Use flag topic ID if configured
            if (config_1.config.flagTopicId) {
                sendOptions.message_thread_id = config_1.config.flagTopicId;
            }
            const sentMessage = await telegram.sendMessage(config_1.config.adminGroupChatId, notificationText, sendOptions);
            // Store the notification message ID for later editing (when flag is resolved)
            await (0, flagService_1.updateFlagNotificationMessageId)(flag.id, sentMessage.message_id);
            // Track the flag notification message for cleanup
            if (config_1.config.flagTopicId) {
                await (0, db_1.saveTopicMessage)(sentMessage.message_id, parseInt(config_1.config.adminGroupChatId, 10), config_1.config.flagTopicId, "flag");
            }
            logger_1.logger.info(`Flag notification sent to admin group`, {
                flagId: flag.id,
                messageId,
                flaggerAlias,
                notificationMessageId: sentMessage.message_id,
            });
        }
        // Send to admin private chats if routing includes private_topics
        if (flagRouting === "private_topics" || flagRouting === "both") {
            (0, notificationRouting_1.sendNotificationToStaffPrivateChats)(telegram, notificationText, { notificationType: "flag", reply_markup: keyboard, trackingEntityId: flag.id }).catch((err) => {
                logger_1.logger.error("Failed to send flag notification to private chats", {
                    error: err,
                });
            });
        }
        // Emit dashboard event for real-time updates
        (0, events_1.emitFlagCreated)(flag.id, sender.id, sender.alias || "Unknown", flag.flagged_by_user_id, flaggerAlias, reason, (0, events_1.systemSource)()).catch((error) => {
            logger_1.logger.error("Failed to emit flag created event", { error });
        });
    }
    catch (error) {
        logger_1.logger.error("Failed to send flag notification", {
            error,
            flagId: flag.id,
            messageId,
        });
    }
}
