"use strict";
/**
 * Flag Warning Actions
 * Handles warning users from flagged content
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.flagWarnActions = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const telegram_1 = require("../../../../utils/telegram");
const config_1 = require("../../../../utils/config");
const user_1 = require("../../../services/user");
const moderationService_1 = require("../../../services/moderationService");
const helpers_1 = require("../shared/helpers");
const moderationNotificationService_1 = require("../../../services/moderationNotificationService");
const notificationRouting_1 = require("../../../../utils/notificationRouting");
exports.flagWarnActions = new grammy_1.Composer();
/**
 * Handle flag warn menu - shows options for warning from flag
 * Format: flag_warn_menu:userId:flagId
 */
exports.flagWarnActions.callbackQuery(/^flag_warn_menu:(\d+):(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const flagId = parseInt(ctx.match[2], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can perform moderation actions from flags
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized flag warn menu attempt", {
            userId: user.id,
            role: user.role,
            targetUserId: userId,
            flagId,
        });
        return;
    }
    if (isNaN(userId) || isNaN(flagId)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid callback data");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    try {
        // Update the original flag message to show warn menu is active
        const callbackMessage = ctx.callbackQuery?.message;
        if (callbackMessage && "text" in callbackMessage) {
            try {
                await (0, helpers_1.safeEditMessageText)(ctx, callbackMessage.text + `\n\n⏳ <b>Warning menu opened...</b>\n` +
                    `Moderator: @${ctx.from?.username || ctx.from?.id}`, { parse_mode: "HTML" });
            }
            catch (e) {
                logger_1.logger.warn("Failed to update flag message during warn menu", {
                    error: e instanceof Error ? e.message : e,
                    flagId,
                });
            }
        }
        // Show warning options menu
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await (0, helpers_1.safeAnswerCallback)(ctx);
        const sendOptions = {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
                .text("⚠️ Auto Warn", `flag_warn_auto:${userId}:${flagId}`).style("danger")
                .row()
                .text("✏️ Custom Warn", `flag_warn_custom:${userId}:${flagId}`).style("danger")
                .row()
                .text("❌ Cancel", `flag_warn_cancel:${flagId}`)
        };
        if (callbackMessage && "message_thread_id" in callbackMessage) {
            sendOptions.message_thread_id = callbackMessage.message_thread_id;
        }
        await ctx.api.sendMessage(ctx.chat.id, `⚠️ <b>Warn User: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
            `<b>Choose warning type:</b>\n` +
            `• <b>Auto Warn:</b> Use default reason "Content flagged as inappropriate"\n` +
            `• <b>Custom Warn:</b> Provide your own reason`, sendOptions);
    }
    catch (error) {
        logger_1.logger.error("Error showing flag warn menu", { error, userId, flagId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error showing warn menu");
    }
});
/**
 * Handle auto warn from flag menu
 * Format: flag_warn_auto:userId:flagId
 */
exports.flagWarnActions.callbackQuery(/^flag_warn_auto:(\d+):(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const flagId = parseInt(ctx.match[2], 10);
    const user = ctx.dbUser;
    // Authorization check
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        return;
    }
    if (isNaN(userId) || isNaN(flagId)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid callback data");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    const reason = "Content flagged as inappropriate";
    // Delete the warn menu message
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
        try {
            await ctx.api.deleteMessage(callbackMessage.chat.id, callbackMessage.message_id);
        }
        catch (e) {
            logger_1.logger.debug("Failed to delete warn menu message", { error: e });
        }
    }
    // Answer callback immediately
    await (0, helpers_1.safeAnswerCallback)(ctx, "⏳ Processing...");
    try {
        const chatId = config_1.config.adminGroupChatId ? parseInt(config_1.config.adminGroupChatId, 10) : null;
        // Load flag data first to get message_id for evidence capture
        const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById } = await Promise.resolve().then(() => __importStar(require("../../../services/flagService")));
        const flag = await getFlagById(flagId);
        const result = await (0, moderationService_1.issueWarning)(targetUser.id, user.id, reason, flag?.message_id);
        const warningCount = await (0, moderationService_1.getUserWarnings)(targetUser.id);
        // Capture evidence before message deletion
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../services/evidenceService")));
        await captureEvidence({ warningId: result.warning.id, flagId, messageId: flag?.message_id });
        // Update flag status
        await updateFlagStatus(flagId, "resolved");
        // Delete preview message if it exists
        if (chatId) {
            await (0, helpers_1.deleteFlagPreviewMessage)(ctx.api, chatId, flagId);
        }
        // Delete flagged message from all recipients (fire-and-forget)
        enqueueFlaggedMessageDeletion(flagId, user.id, user.alias || "Moderator", reason)
            .catch(err => logger_1.logger.error("Flag message deletion failed", { err, flagId }));
        // Load original message from flag for preview in warning notification
        const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
        const originalMessage = flag?.message_id ? await getMessageById(flag.message_id) : null;
        // Notify target user using unified notification system
        await (0, moderationNotificationService_1.sendWarningNotification)(ctx.api, targetUser, user, reason, result.warning.id, result.autoBanned, originalMessage);
        // Send notification to lobby using unified notification system
        await (0, moderationNotificationService_1.sendWarningLobbyNotification)(alias, user, reason, warningCount.length, result.autoBanned);
        // Update flag notification in all staff private topics
        const resolvedText = `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(alias)}\n\n` +
            `<b>Action:</b> Warning issued\n` +
            `<b>Warning Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `<b>Warnings:</b> ${warningCount.length}/3\n` +
            `<b>Moderator:</b> @${ctx.from?.username || ctx.from?.id}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}` +
            (result.autoBanned ? `\n\n🚫 <b>User was auto-banned for 24 hours for accumulating 3 warnings</b>` : ``);
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "flag", flagId, resolvedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff flag notifications", { error: err });
        });
        // Log success
        logger_1.logger.info(`Flag ${flagId} resolved - auto warning issued to ${alias}`);
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Warning issued to ${alias}`);
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "warn", reason);
    }
    catch (error) {
        logger_1.logger.error("Error issuing auto warning from flag", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error issuing warning");
    }
});
/**
 * Handle custom warn from flag menu
 * Format: flag_warn_custom:userId:flagId
 */
exports.flagWarnActions.callbackQuery(/^flag_warn_custom:(\d+):(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const flagId = parseInt(ctx.match[2], 10);
    const user = ctx.dbUser;
    // Authorization check
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        return;
    }
    if (isNaN(userId) || isNaN(flagId)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid callback data");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    // Store session for this moderator
    const moderatorId = ctx.from?.id;
    const notificationMessageId = ctx.callbackQuery?.message?.message_id;
    if (moderatorId) {
        helpers_1.flagWarningSessionsMap.set(moderatorId, {
            alias,
            userId: targetUser.id,
            flagId,
            notificationMessageId
        });
    }
    // Update the warn menu message to show custom input prompt
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await (0, helpers_1.safeEditMessageText)(ctx, `✏️ <b>Custom Warning for ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please type your custom warning reason in this chat.`, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("❌ Cancel", `warn_custom_cancel_flag:${moderatorId}`)
    });
    await (0, helpers_1.safeAnswerCallback)(ctx, "✏️ Type custom warning reason");
});
/**
 * Handle cancel warn menu
 * Format: flag_warn_cancel:flagId
 */
exports.flagWarnActions.callbackQuery(/^flag_warn_cancel:(\d+)$/, async (ctx) => {
    const flagId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    // Authorization check
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized");
        return;
    }
    try {
        // Delete the warn menu message
        const callbackMessage = ctx.callbackQuery?.message;
        if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
            try {
                await ctx.api.deleteMessage(callbackMessage.chat.id, callbackMessage.message_id);
            }
            catch (e) {
                logger_1.logger.debug("Failed to delete warn menu message", { error: e });
            }
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Warning cancelled");
        logger_1.logger.info(`Flag warn menu cancelled for flag ${flagId} by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error cancelling flag warn menu", { error, flagId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error cancelling");
    }
});
/**
 * Handle warn from flag callback (DEPRECATED - kept for backward compatibility)
 */
exports.flagWarnActions.callbackQuery(/^warn_from_flag:(\d+):(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const flagId = parseInt(ctx.match[2], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can perform moderation actions from flags
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized moderation from flag attempt", {
            userId: user.id,
            role: user.role,
            targetUserId: userId,
            flagId,
        });
        return;
    }
    if (isNaN(userId) || isNaN(flagId)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid callback data");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    const reason = "Content flagged as inappropriate";
    // Update the message to show processing status
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "text" in callbackMessage) {
        try {
            await (0, helpers_1.safeEditMessageText)(ctx, callbackMessage.text + `\n\n⏳ <b>Processing warning...</b>\n` +
                `Moderator: @${ctx.from?.username || ctx.from?.id}`, { parse_mode: "HTML" });
        }
        catch (e) {
            logger_1.logger.warn("Failed to update flag message during warning", {
                error: e instanceof Error ? e.message : e,
                flagId,
            });
        }
    }
    // Answer callback immediately to show responsiveness
    await (0, helpers_1.safeAnswerCallback)(ctx, "⏳ Processing...");
    try {
        const chatId = config_1.config.adminGroupChatId ? parseInt(config_1.config.adminGroupChatId, 10) : null;
        // Load flag data first to get message_id for evidence capture
        const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById } = await Promise.resolve().then(() => __importStar(require("../../../services/flagService")));
        const flag = await getFlagById(flagId);
        const result = await (0, moderationService_1.issueWarning)(targetUser.id, user.id, reason, flag?.message_id);
        const warningCount = await (0, moderationService_1.getUserWarnings)(targetUser.id);
        // Capture evidence before message deletion
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../services/evidenceService")));
        await captureEvidence({ warningId: result.warning.id, flagId, messageId: flag?.message_id });
        // Update flag status
        await updateFlagStatus(flagId, "resolved");
        // Delete preview message if it exists
        if (chatId) {
            await (0, helpers_1.deleteFlagPreviewMessage)(ctx.api, chatId, flagId);
        }
        // Delete flagged message from all recipients (fire-and-forget)
        enqueueFlaggedMessageDeletion(flagId, user.id, user.alias || "Moderator", reason)
            .catch(err => logger_1.logger.error("Flag message deletion failed", { err, flagId }));
        // Load original message from flag for preview in warning notification
        const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
        const originalMessage = flag?.message_id ? await getMessageById(flag.message_id) : null;
        // Notify target user using unified notification system
        await (0, moderationNotificationService_1.sendWarningNotification)(ctx.api, targetUser, user, reason, result.warning.id, result.autoBanned, originalMessage);
        // Send notification to lobby using unified notification system
        await (0, moderationNotificationService_1.sendWarningLobbyNotification)(alias, user, reason, warningCount.length, result.autoBanned);
        // Build resolved text for reuse
        const flagger = flag ? await (0, user_1.getUserById)(flag.flagged_by_user_id) : null;
        const resolvedText = `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(alias)}\n` +
            `<b>Flag Reason:</b> ${(0, telegram_1.escapeHtml)(flag?.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Warning issued\n` +
            `<b>Warning Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `<b>Warnings:</b> ${warningCount.length}/3\n` +
            `<b>Moderator:</b> @${ctx.from?.username || ctx.from?.id}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}` +
            (result.autoBanned ? `\n\n🚫 <b>User was auto-banned for 24 hours for accumulating 3 warnings</b>` : ``);
        // Update the notification message in admin group
        if (chatId) {
            const cbMessage = ctx.callbackQuery?.message;
            if (cbMessage && "message_id" in cbMessage) {
                try {
                    await ctx.api.editMessageText(chatId, cbMessage.message_id, resolvedText, { parse_mode: "HTML" });
                    logger_1.logger.info(`Updated flag notification message ${cbMessage.message_id} for flag ${flagId}`);
                }
                catch (error) {
                    logger_1.logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
                }
            }
        }
        // Update flag notification in all staff private topics
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "flag", flagId, resolvedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff flag notifications", { error: err });
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Warning issued to ${alias}`);
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "warn", reason);
        logger_1.logger.info(`Flag ${flagId} resolved - warning issued to ${alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error issuing warning from flag", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error issuing warning");
    }
});
/**
 * Handle custom warning from flag callback (DEPRECATED - kept for backward compatibility)
 * Use flag_warn_menu flow instead
 */
exports.flagWarnActions.callbackQuery(/^warn_custom_flag:(\d+):(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const flagId = parseInt(ctx.match[2], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can perform moderation actions from flags
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized moderation from flag attempt", {
            userId: user.id,
            role: user.role,
            targetUserId: userId,
            flagId,
        });
        return;
    }
    if (isNaN(userId) || isNaN(flagId)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid callback data");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    // Store session for this moderator including notification message ID
    const moderatorId = ctx.from?.id;
    const notificationMessageId = ctx.callbackQuery?.message?.message_id;
    if (moderatorId) {
        helpers_1.flagWarningSessionsMap.set(moderatorId, {
            alias,
            userId: targetUser.id,
            flagId,
            notificationMessageId
        });
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "✏️ Send warning reason as your next message");
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    const sendOptions = {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("❌ Cancel", `warn_custom_cancel_flag:${moderatorId}`)
    };
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_thread_id" in callbackMessage) {
        sendOptions.message_thread_id = callbackMessage.message_thread_id;
    }
    await ctx.api.sendMessage(ctx.chat.id, `⚠️ <b>Custom Warning for ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please send the warning reason as your next message.`, sendOptions);
});
/**
 * Handle cancel custom warning from flag callback
 */
exports.flagWarnActions.callbackQuery(/^warn_custom_cancel_flag:(\d+)$/, async (ctx) => {
    const moderatorId = parseInt(ctx.match[1], 10);
    const currentUserId = ctx.from?.id;
    // Verify the user canceling is the one who initiated the warning
    if (currentUserId !== moderatorId) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ This is not your session");
        return;
    }
    // Clear the session
    if (helpers_1.flagWarningSessionsMap.has(moderatorId)) {
        helpers_1.flagWarningSessionsMap.delete(moderatorId);
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Custom warning cancelled");
        // Edit the message to show it was cancelled
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Custom Warning Cancelled</b>\n\nNo action taken.", { parse_mode: "HTML" });
    }
    else {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ No active warning session found");
    }
});
