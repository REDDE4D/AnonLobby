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
exports.handleQuickModCustomDuration = handleQuickModCustomDuration;
exports.handleQuickModModerationAction = handleQuickModModerationAction;
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
const moderationService_1 = require("../../services/moderationService");
/**
 * Handle Quick Mod custom duration input
 */
async function handleQuickModCustomDuration(ctx, user, session) {
    const message = ctx.message;
    if (!message || !("text" in message) || !message.text) {
        await ctx.reply("❌ Please provide a text message.");
        return;
    }
    const text = message.text.trim();
    if (!text) {
        await ctx.reply("❌ Please provide a duration in minutes.");
        return;
    }
    const duration = parseInt(text, 10);
    if (isNaN(duration) || duration <= 0) {
        await ctx.reply("❌ Invalid duration. Please enter a positive number of minutes.");
        return;
    }
    if (duration > 525600) { // 1 year
        await ctx.reply("❌ Duration too long. Maximum is 525,600 minutes (1 year).");
        return;
    }
    // Import session managers
    const { clearDurationSelectorSession, setModerationActionSession, } = await Promise.resolve().then(() => __importStar(require("../callbacks/admin/quickModeration")));
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    // Clear duration selector and create moderation action session
    clearDurationSelectorSession(user.telegram_id);
    setModerationActionSession(user.telegram_id, {
        action: "mute",
        targetUserId: session.targetUserId,
        targetAlias: session.targetAlias,
        duration: duration,
        awaitingReason: true,
        sourceCallback: "admin:quickmod",
    });
    await ctx.reply(`🔇 <b>Mute ${(0, telegram_1.escapeHtml)(session.targetAlias)}</b>\n\n` +
        `Duration: <b>${duration} minutes</b>\n\n` +
        `Please reply with the reason for this mute.\n\n` +
        `<i>Type your reason below (or /cancel to abort):</i>`, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("❌ Cancel", "admin:quickmod"),
    });
}
/**
 * Handle Quick Mod moderation action reason input
 */
async function handleQuickModModerationAction(ctx, user, session) {
    const message = ctx.message;
    if (!message || !("text" in message) || !message.text) {
        await ctx.reply("❌ Please provide a text message.");
        return;
    }
    const reason = message.text.trim();
    if (!reason) {
        await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason.");
        return;
    }
    if (reason.length > 500) {
        await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
        return;
    }
    // Import required functions
    const { clearModerationActionSession } = await Promise.resolve().then(() => __importStar(require("../callbacks/admin/quickModeration")));
    const { auditAdminAction } = await Promise.resolve().then(() => __importStar(require("../../../utils/auditLog")));
    const { query, queryOne } = await Promise.resolve().then(() => __importStar(require("../../../db")));
    try {
        // Get target user
        const targetUser = await queryOne("SELECT id, alias, telegram_id FROM users WHERE id = $1", [session.targetUserId]);
        if (!targetUser) {
            await ctx.reply("❌ Target user not found.");
            clearModerationActionSession(user.telegram_id);
            return;
        }
        // Execute moderation action
        switch (session.action) {
            case "warn":
                {
                    const result = await (0, moderationService_1.issueWarning)(targetUser.id, user.id, reason);
                    // Capture evidence (no message context in quick mod flow)
                    const { captureEvidence: captureWarnEv } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
                    await captureWarnEv({ warningId: result.warning.id });
                    const { getUserWarnings } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
                    const warningCount = await getUserWarnings(targetUser.id);
                    await auditAdminAction(user.alias, `Warned User: ${targetUser.alias}`, reason);
                    // Send unified warning notification to target user
                    const { sendWarningNotification, sendWarningLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
                    await sendWarningNotification(ctx.api, targetUser, user, reason, result.warning.id, result.autoBanned);
                    // Invalidate cache so user stops receiving messages immediately
                    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
                    invalidateRecipientCache();
                    // Send unified lobby notification
                    await sendWarningLobbyNotification(targetUser.alias, user, reason, warningCount.length, result.autoBanned);
                    await ctx.reply(`✅ <b>Warning Issued</b>\n\n` +
                        `User: ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n` +
                        `Reason: ${(0, telegram_1.escapeHtml)(reason)}\n` +
                        `Warnings: ${warningCount.length}/3` +
                        (result.autoBanned
                            ? `\n\n🚫 User was auto-banned permanently for accumulating 3 warnings.`
                            : ``), { parse_mode: "HTML" });
                }
                break;
            case "mute":
                // Insert mute record
                await query(`INSERT INTO moderation_actions (user_id, action, moderator_user_id, reason, duration_minutes, created_at)
           VALUES ($1, 'mute', $2, $3, $4, NOW())`, [targetUser.id, user.id, reason, session.duration || null]);
                const durationText = session.duration
                    ? `${session.duration} minutes`
                    : "permanent";
                await auditAdminAction(user.alias, `Muted User: ${targetUser.alias}`, `Duration: ${durationText} | Reason: ${reason}`);
                // Notify target user
                if (targetUser.telegram_id) {
                    try {
                        await ctx.api.sendMessage(targetUser.telegram_id, `🔇 <b>You have been muted</b>\n\n` +
                            `Duration: ${durationText}\n` +
                            `Reason: ${(0, telegram_1.escapeHtml)(reason)}\n\n` +
                            `<i>You cannot send messages while muted.</i>`, { parse_mode: "HTML" });
                    }
                    catch (error) {
                        logger_1.logger.warn("Failed to send mute notification", { error });
                    }
                }
                await ctx.reply(`✅ <b>User Muted</b>\n\n` +
                    `User: ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n` +
                    `Duration: ${durationText}\n` +
                    `Reason: ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
                break;
            case "kick":
                {
                    await (0, moderationService_1.issueKick)(targetUser.id, user.id, reason);
                    // Get kick count for notification
                    const { getUserKicks } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
                    const kicks = await getUserKicks(targetUser.id);
                    const kickCount = kicks.length;
                    await auditAdminAction(user.alias, `Kicked User: ${targetUser.alias}`, reason);
                    // Send unified kick notification to target user
                    const { sendKickNotification, sendKickLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
                    await sendKickNotification(ctx.api, targetUser, user, reason, kickCount);
                    // Send unified lobby notification
                    await sendKickLobbyNotification(targetUser.alias, user, reason);
                    await ctx.reply(`✅ <b>User Kicked</b>\n\n` +
                        `User: ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n` +
                        `Reason: ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
                }
                break;
            case "ban":
                {
                    const ban = await (0, moderationService_1.executeBan)(targetUser.id, reason, user.id);
                    // Capture evidence (no message context in quick mod flow)
                    const { captureEvidence: captureBanEv } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
                    await captureBanEv({ banId: ban.id });
                    const banDurationText = session.duration
                        ? `${session.duration} minutes`
                        : "permanent";
                    await auditAdminAction(user.alias, `Banned User: ${targetUser.alias}`, `Duration: ${banDurationText} | Reason: ${reason}`);
                    // Send unified ban notification to target user
                    const { sendBanNotification, sendBanLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
                    await sendBanNotification(ctx.api, targetUser, user, reason);
                    // Send unified lobby notification
                    await sendBanLobbyNotification(targetUser.alias, user, reason);
                    await ctx.reply(`✅ <b>User Banned</b>\n\n` +
                        `User: ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n` +
                        `Duration: ${banDurationText}\n` +
                        `Reason: ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
                }
                break;
        }
        // Clear session
        clearModerationActionSession(user.telegram_id);
    }
    catch (error) {
        logger_1.logger.error("Failed to execute Quick Mod action", {
            error,
            action: session.action,
            targetUserId: session.targetUserId,
        });
        await ctx.reply(`❌ Failed to ${session.action} user: ${error instanceof Error ? error.message : "Unknown error"}`);
    }
}
