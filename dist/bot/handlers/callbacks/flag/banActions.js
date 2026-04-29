"use strict";
/**
 * Flag Ban Actions
 * Handles banning users from flagged content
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
exports.flagBanActions = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const telegram_1 = require("../../../../utils/telegram");
const config_1 = require("../../../../utils/config");
const user_1 = require("../../../services/user");
const helpers_1 = require("../shared/helpers");
const notificationRouting_1 = require("../../../../utils/notificationRouting");
exports.flagBanActions = new grammy_1.Composer();
/**
 * Handle flag ban menu - shows options for banning from flag
 * Format: flag_ban_menu:userId:flagId
 */
exports.flagBanActions.callbackQuery(/^flag_ban_menu:(\d+):(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const flagId = parseInt(ctx.match[2], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can perform moderation actions from flags
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized flag ban menu attempt", {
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
        // Update the original flag message to show ban menu is active
        const callbackMessage = ctx.callbackQuery?.message;
        if (callbackMessage && "text" in callbackMessage) {
            try {
                await (0, helpers_1.safeEditMessageText)(ctx, callbackMessage.text + `\n\n⏳ <b>Ban menu opened...</b>\n` +
                    `Moderator: @${ctx.from?.username || ctx.from?.id}`, { parse_mode: "HTML" });
            }
            catch (e) {
                logger_1.logger.warn("Failed to update flag message during ban menu", {
                    error: e instanceof Error ? e.message : e,
                    flagId,
                });
            }
        }
        // Show ban options menu
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await (0, helpers_1.safeAnswerCallback)(ctx);
        const sendOptions = {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
                .text("🚫 Auto Ban", `flag_ban_auto:${userId}:${flagId}`).style("danger")
                .row()
                .text("✏️ Custom Ban", `flag_ban_custom:${userId}:${flagId}`).style("danger")
                .row()
                .text("❌ Cancel", `flag_ban_cancel:${flagId}`)
        };
        if (callbackMessage && "message_thread_id" in callbackMessage) {
            sendOptions.message_thread_id = callbackMessage.message_thread_id;
        }
        await ctx.api.sendMessage(ctx.chat.id, `🚫 <b>Ban User: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
            `<b>Choose ban type:</b>\n` +
            `• <b>Auto Ban:</b> Use default reason "Content flagged as inappropriate - banned"\n` +
            `• <b>Custom Ban:</b> Provide your own reason`, sendOptions);
    }
    catch (error) {
        logger_1.logger.error("Error showing flag ban menu", { error, userId, flagId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error showing ban menu");
    }
});
/**
 * Handle auto ban from flag menu
 * Format: flag_ban_auto:userId:flagId
 */
exports.flagBanActions.callbackQuery(/^flag_ban_auto:(\d+):(\d+)$/, async (ctx) => {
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
    const reason = "Content flagged as inappropriate - banned";
    // Delete the ban menu message
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
        try {
            await ctx.api.deleteMessage(callbackMessage.chat.id, callbackMessage.message_id);
        }
        catch (e) {
            logger_1.logger.debug("Failed to delete ban menu message", { error: e });
        }
    }
    // Answer callback immediately
    await (0, helpers_1.safeAnswerCallback)(ctx, "⏳ Processing...");
    try {
        const chatId = config_1.config.adminGroupChatId ? parseInt(config_1.config.adminGroupChatId, 10) : null;
        const { executeBan } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationService")));
        // Load flag data first to get message_id for evidence capture
        const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById } = await Promise.resolve().then(() => __importStar(require("../../../services/flagService")));
        const flag = await getFlagById(flagId);
        const ban = await executeBan(targetUser.id, reason, user.id);
        // Capture evidence before message deletion
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../services/evidenceService")));
        await captureEvidence({ banId: ban.id, flagId, messageId: flag?.message_id });
        // Update flag status
        await updateFlagStatus(flagId, "resolved");
        // Delete preview message if it exists
        if (chatId) {
            await (0, helpers_1.deleteFlagPreviewMessage)(ctx.api, chatId, flagId);
        }
        // Delete flagged message from all recipients (fire-and-forget)
        enqueueFlaggedMessageDeletion(flagId, user.id, user.alias || "Moderator", reason)
            .catch(err => logger_1.logger.error("Flag message deletion failed", { err, flagId }));
        // Notify target user using unified notification system
        const { sendBanNotification, sendBanLobbyNotification } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationNotificationService")));
        await sendBanNotification(ctx.api, targetUser, user, reason);
        // Send notification to lobby using unified notification system
        await sendBanLobbyNotification(alias, user, reason);
        // Update flag notification in all staff private topics
        const resolvedText = `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(alias)}\n\n` +
            `<b>Action:</b> Banned\n` +
            `<b>Ban Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `<b>Moderator:</b> @${ctx.from?.username || ctx.from?.id}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`;
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "flag", flagId, resolvedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff flag notifications", { error: err });
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ User banned: ${alias}`);
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "ban", reason);
        logger_1.logger.info(`Flag ${flagId} resolved - auto ban issued to ${alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error issuing auto ban from flag", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error issuing ban");
    }
});
/**
 * Handle custom ban from flag menu
 * Format: flag_ban_custom:userId:flagId
 */
exports.flagBanActions.callbackQuery(/^flag_ban_custom:(\d+):(\d+)$/, async (ctx) => {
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
        helpers_1.flagBanSessionsMap.set(moderatorId, {
            alias,
            userId: targetUser.id,
            flagId,
            notificationMessageId
        });
    }
    // Update the ban menu message to show custom input prompt
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await (0, helpers_1.safeEditMessageText)(ctx, `✏️ <b>Custom Ban for ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please type your custom ban reason in this chat.`, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("❌ Cancel", `ban_custom_cancel_flag:${moderatorId}`)
    });
    await (0, helpers_1.safeAnswerCallback)(ctx, "✏️ Type custom ban reason");
});
/**
 * Handle cancel ban menu
 * Format: flag_ban_cancel:flagId
 */
exports.flagBanActions.callbackQuery(/^flag_ban_cancel:(\d+)$/, async (ctx) => {
    const flagId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    // Authorization check
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized");
        return;
    }
    try {
        // Delete the ban menu message
        const callbackMessage = ctx.callbackQuery?.message;
        if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
            try {
                await ctx.api.deleteMessage(callbackMessage.chat.id, callbackMessage.message_id);
            }
            catch (e) {
                logger_1.logger.debug("Failed to delete ban menu message", { error: e });
            }
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Ban cancelled");
        logger_1.logger.info(`Flag ban menu cancelled for flag ${flagId} by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error cancelling flag ban menu", { error, flagId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error cancelling");
    }
});
/**
 * Handle ban from flag callback (DEPRECATED - kept for backward compatibility)
 * Use flag_ban_menu flow instead
 */
exports.flagBanActions.callbackQuery(/^ban_from_flag:(\d+):(\d+)$/, async (ctx) => {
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
        helpers_1.flagBanSessionsMap.set(moderatorId, {
            alias,
            userId,
            flagId,
            notificationMessageId
        });
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "✏️ Send ban reason as your next message");
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    const sendOptions = {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("❌ Cancel", `ban_custom_cancel_flag:${moderatorId}`)
    };
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_thread_id" in callbackMessage) {
        sendOptions.message_thread_id = callbackMessage.message_thread_id;
    }
    await ctx.api.sendMessage(ctx.chat.id, `🚫 <b>Ban ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please send the ban reason as your next message.`, sendOptions);
});
/**
 * Handle cancel ban from flag callback
 */
exports.flagBanActions.callbackQuery(/^ban_custom_cancel_flag:(\d+)$/, async (ctx) => {
    const moderatorId = parseInt(ctx.match[1], 10);
    const currentUserId = ctx.from?.id;
    // Verify the user canceling is the one who initiated the ban
    if (currentUserId !== moderatorId) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ This is not your session");
        return;
    }
    // Clear the session
    if (helpers_1.flagBanSessionsMap.has(moderatorId)) {
        helpers_1.flagBanSessionsMap.delete(moderatorId);
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Ban cancelled");
        // Edit the message to show it was cancelled
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Ban Cancelled</b>\n\nNo action taken.", { parse_mode: "HTML" });
    }
    else {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ No active ban session found");
    }
});
