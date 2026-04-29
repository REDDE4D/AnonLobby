"use strict";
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
exports.handleFlagReasonSession = handleFlagReasonSession;
exports.handleFlagWarningSession = handleFlagWarningSession;
exports.handleFlagBanSession = handleFlagBanSession;
exports.handleBlockReasonSession = handleBlockReasonSession;
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
const moderationService_1 = require("../../services/moderationService");
const user_1 = require("../../services/user");
const config_1 = require("../../../utils/config");
const helpers_1 = require("../callbacks/shared/helpers");
const moderationNotificationService_1 = require("../../services/moderationNotificationService");
const notificationRouting_1 = require("../../../utils/notificationRouting");
const flagService_1 = require("../../services/flagService");
const flagNotificationService_1 = require("../../services/flagNotificationService");
/**
 * Handle flag reason session (user entering reason for flagging a message)
 */
async function handleFlagReasonSession(ctx, user, userId) {
    const session = helpers_1.flagReasonSessionsMap.get(userId);
    const text = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';
    // Allow cancellation
    if (text.toLowerCase() === '/cancel') {
        helpers_1.flagReasonSessionsMap.delete(userId);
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
        const flag = await (0, flagService_1.createFlag)(user.id, session.messageId, reason);
        await (0, flagNotificationService_1.sendFlagNotification)(ctx.api, flag, session.messageId, user.alias || "Unknown", reason);
        await ctx.reply("✅ <b>Content Flagged</b>\n\n" +
            "Thank you for reporting. Admins have been notified.", { parse_mode: "HTML" });
        logger_1.logger.info(`User ${user.id} (${user.alias}) flagged message ${session.messageId} via button`, {
            flagId: flag.id,
            reason,
        });
    }
    catch (error) {
        logger_1.logger.error("Error flagging message from reason session", { error, userId: user.id });
        await ctx.reply("❌ An error occurred while flagging. Please try again.");
    }
    helpers_1.flagReasonSessionsMap.delete(userId);
}
/**
 * Handle flag warning session (custom warning reason input)
 */
async function handleFlagWarningSession(ctx, moderator, userId) {
    const session = helpers_1.flagWarningSessionsMap.get(userId);
    const text = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';
    // Process the warning - use getUserById (no archive filter) for consistency with ban sessions
    const targetUser = await (0, user_1.getUserById)(session.userId);
    if (!targetUser) {
        await ctx.reply(`❌ User not found (ID: ${session.userId}).`, { parse_mode: "HTML" });
        helpers_1.flagWarningSessionsMap.delete(userId);
        return;
    }
    // Send progress feedback
    const statusMsg = await ctx.reply("⏳ <b>Processing warning...</b>", { parse_mode: "HTML" });
    try {
        // Load flag data first to get message_id for evidence capture
        const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById } = await Promise.resolve().then(() => __importStar(require("../../services/flagService")));
        const flag = await getFlagById(session.flagId);
        const result = await (0, moderationService_1.issueWarning)(targetUser.id, moderator.id, text, flag?.message_id);
        const warningCount = await (0, moderationService_1.getUserWarnings)(targetUser.id);
        // Capture evidence before message deletion
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
        await captureEvidence({ warningId: result.warning.id, flagId: session.flagId, messageId: flag?.message_id });
        // Update flag status
        await updateFlagStatus(session.flagId, "resolved");
        // Delete preview message if it exists
        if (config_1.config.adminGroupChatId) {
            const chatId = parseInt(config_1.config.adminGroupChatId);
            await (0, helpers_1.deleteFlagPreviewMessage)(ctx.api, chatId, session.flagId);
        }
        // Delete flagged message from all recipients (fire-and-forget)
        enqueueFlaggedMessageDeletion(session.flagId, moderator.id, moderator.alias || "Moderator", text)
            .catch(err => logger_1.logger.error("Flag message deletion failed", { err, flagId: session.flagId }));
        // Load original message from flag for preview in warning notification
        const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../services/mediaService")));
        const originalMessage = flag?.message_id ? await getMessageById(flag.message_id) : null;
        // Notify target user using unified notification system
        await (0, moderationNotificationService_1.sendWarningNotification)(ctx.api, targetUser, moderator, text, result.warning.id, result.autoBanned, originalMessage);
        // Send notification to lobby using unified notification system
        await (0, moderationNotificationService_1.sendWarningLobbyNotification)(session.alias, moderator, text, warningCount.length, result.autoBanned);
        // Build resolved text for reuse (flag already loaded above)
        const { getRankEmoji } = await Promise.resolve().then(() => __importStar(require("../../services/rankService")));
        const flagger = flag ? await (0, user_1.getUserById)(flag.flagged_by_user_id) : null;
        const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
        const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;
        const resolvedText = `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
            `<b>Flag ID:</b> #${session.flagId}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(session.alias)}\n` +
            `<b>Flag Reason:</b> ${(0, telegram_1.escapeHtml)(flag?.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Warning issued\n` +
            `<b>Warning Reason:</b> ${(0, telegram_1.escapeHtml)(text)}\n` +
            `<b>Warnings:</b> ${warningCount.length}/3\n` +
            `<b>Moderator:</b> ${(0, telegram_1.escapeHtml)(moderatorDisplayName)}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}` +
            (result.autoBanned ? `\n\n🚫 <b>User was auto-banned for 24 hours for accumulating 3 warnings</b>` : ``);
        // Update the notification message in admin group if we have the message ID
        if (session.notificationMessageId && config_1.config.adminGroupChatId) {
            const chatId = parseInt(config_1.config.adminGroupChatId);
            try {
                await ctx.api.editMessageText(chatId, session.notificationMessageId, resolvedText, { parse_mode: "HTML" });
                logger_1.logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
            }
            catch (error) {
                logger_1.logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
            }
        }
        // Update flag notification in all staff private topics
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "flag", session.flagId, resolvedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff flag notifications", { error: err });
        });
        // Delete the status message
        try {
            await ctx.api.deleteMessage(ctx.chat.id, statusMsg.message_id);
        }
        catch (e) {
            // Ignore if already deleted
        }
        await ctx.reply(`✅ <b>Warning Issued</b>\n\n` +
            `User: ${session.alias}\n` +
            `Reason: ${text}\n` +
            `Warnings: ${warningCount.length}/3\n` +
            `Flag #${session.flagId} resolved.` +
            (result.autoBanned
                ? `\n\n🚫 User was auto-banned for 24 hours for accumulating 3 warnings.`
                : ``), { parse_mode: "HTML" });
        (0, logger_1.logModAction)(moderator.telegram_id, targetUser.telegram_id, "warn", text);
        logger_1.logger.info(`Flag ${session.flagId} resolved - custom warning issued to ${session.alias}`);
        // Clean up session
        helpers_1.flagWarningSessionsMap.delete(userId);
    }
    catch (error) {
        logger_1.logger.error("Error issuing custom warning from flag", { error });
        await ctx.reply("❌ Error issuing warning. Please try again.");
        // Don't delete the session on error, allow retry
    }
}
/**
 * Handle flag ban session (custom ban reason input)
 */
async function handleFlagBanSession(ctx, moderator, userId) {
    const session = helpers_1.flagBanSessionsMap.get(userId);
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
    const targetUser = await (0, user_1.getUserById)(session.userId);
    if (!targetUser) {
        await ctx.reply("❌ User not found.");
        helpers_1.flagBanSessionsMap.delete(userId);
        return;
    }
    // Send progress feedback
    const statusMsg = await ctx.reply("⏳ <b>Processing ban...</b>", { parse_mode: "HTML" });
    try {
        // Load flag data first to get message_id for evidence capture
        const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById: getFlagByIdForBan } = await Promise.resolve().then(() => __importStar(require("../../services/flagService")));
        const flagForBan = await getFlagByIdForBan(session.flagId);
        const ban = await (0, moderationService_1.executeBan)(targetUser.id, reason, moderator.id);
        // Capture evidence before message deletion
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
        await captureEvidence({ banId: ban.id, flagId: session.flagId, messageId: flagForBan?.message_id });
        // Update flag status
        await updateFlagStatus(session.flagId, "resolved");
        // Delete preview message if it exists
        if (config_1.config.adminGroupChatId) {
            const chatId = parseInt(config_1.config.adminGroupChatId);
            await (0, helpers_1.deleteFlagPreviewMessage)(ctx.api, chatId, session.flagId);
        }
        // Delete flagged message from all recipients (fire-and-forget)
        enqueueFlaggedMessageDeletion(session.flagId, moderator.id, moderator.alias || "Moderator", reason)
            .catch(err => logger_1.logger.error("Flag message deletion failed", { err, flagId: session.flagId }));
        // Notify target user using unified notification system
        await (0, moderationNotificationService_1.sendBanNotification)(ctx.api, targetUser, moderator, reason);
        // Send notification to lobby using unified notification system
        await (0, moderationNotificationService_1.sendBanLobbyNotification)(session.alias, moderator, reason);
        // Build resolved text for reuse
        const { getFlagById } = await Promise.resolve().then(() => __importStar(require("../../services/flagService")));
        const { getRankEmoji } = await Promise.resolve().then(() => __importStar(require("../../services/rankService")));
        const flag = await getFlagById(session.flagId);
        const flagger = flag ? await (0, user_1.getUserById)(flag.flagged_by_user_id) : null;
        const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
        const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;
        const resolvedText = `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
            `<b>Flag ID:</b> #${session.flagId}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(session.alias)}\n` +
            `<b>Flag Reason:</b> ${(0, telegram_1.escapeHtml)(flag?.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Banned\n` +
            `<b>Ban Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `<b>Moderator:</b> ${(0, telegram_1.escapeHtml)(moderatorDisplayName)}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`;
        // Update the notification message if we have the message ID
        if (session.notificationMessageId && config_1.config.adminGroupChatId) {
            const chatId = parseInt(config_1.config.adminGroupChatId);
            try {
                await ctx.api.editMessageText(chatId, session.notificationMessageId, resolvedText, { parse_mode: "HTML" });
                logger_1.logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
            }
            catch (error) {
                logger_1.logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
            }
        }
        // Update flag notification in all staff private topics
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "flag", session.flagId, resolvedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff flag notifications", { error: err });
        });
        // Delete the status message
        try {
            await ctx.api.deleteMessage(ctx.chat.id, statusMsg.message_id);
        }
        catch (e) {
            // Ignore if already deleted
        }
        await ctx.reply(`✅ <b>User Banned</b>\n\n` +
            `User: ${(0, telegram_1.escapeHtml)(session.alias)}\n` +
            `Reason: ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `Flag #${session.flagId} resolved.`, { parse_mode: "HTML" });
        (0, logger_1.logModAction)(moderator.telegram_id, targetUser.telegram_id, "ban", reason);
        logger_1.logger.info(`Flag ${session.flagId} resolved - ${session.alias} banned with reason: ${reason}`);
        // Clean up session
        helpers_1.flagBanSessionsMap.delete(userId);
    }
    catch (error) {
        logger_1.logger.error("Error issuing ban from flag", { error });
        await ctx.reply("❌ Error issuing ban. Please try again.");
        // Don't delete the session on error, allow retry
    }
}
/**
 * Handle block reason session (moderator entering reason for blocking during approval)
 */
async function handleBlockReasonSession(ctx, moderator, userId) {
    const session = helpers_1.blockReasonSessionsMap.get(userId);
    const text = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';
    // Allow cancellation
    if (text.toLowerCase() === '/cancel') {
        helpers_1.blockReasonSessionsMap.delete(userId);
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
        const { executeApprovalBlock } = await Promise.resolve().then(() => __importStar(require("../callbacks/approval/blockFlow")));
        await executeApprovalBlock(ctx, moderator, session.approvalId, reason);
    }
    catch (error) {
        logger_1.logger.error("Error executing block from reason session", { error, userId: moderator.id });
        await ctx.reply("❌ An error occurred while blocking. Please try again.");
    }
    helpers_1.blockReasonSessionsMap.delete(userId);
}
