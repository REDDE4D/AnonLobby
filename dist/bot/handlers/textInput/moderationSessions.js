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
exports.handlePendingModerationAction = handlePendingModerationAction;
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
const utilities_1 = require("../callbacks/shared/utilities");
const moderationService_1 = require("../../services/moderationService");
const user_1 = require("../../services/user");
/**
 * Handle pending moderation action (warn/kick/ban reason input)
 */
async function handlePendingModerationAction(ctx, user) {
    const pendingAction = (0, utilities_1.getPendingModerationAction)(user.telegram_id);
    if (!pendingAction) {
        return;
    }
    // User provided a reason for the moderation action
    const reason = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '').trim() : '';
    if (reason.length === 0) {
        await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason or click 'No Reason'.");
        return;
    }
    if (reason.length > 500) {
        await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
        return;
    }
    // Get target user
    const targetUser = await (0, user_1.getUserById)(pendingAction.targetUserId);
    if (!targetUser) {
        await ctx.reply("❌ Target user not found.");
        (0, utilities_1.clearPendingModerationAction)(user.telegram_id);
        return;
    }
    const alias = targetUser.alias || "Unknown";
    try {
        // Process the action based on type
        switch (pendingAction.action) {
            case "warn":
                await processWarning(ctx, user, targetUser, alias, reason);
                break;
            case "kick":
                await processKick(ctx, user, targetUser, alias, reason);
                break;
            case "ban":
                await processBan(ctx, user, targetUser, alias, reason);
                break;
        }
        // Clear the pending action
        (0, utilities_1.clearPendingModerationAction)(user.telegram_id);
    }
    catch (error) {
        logger_1.logger.error("Error processing moderation action from text input", {
            error,
            action: pendingAction.action,
            targetUserId: pendingAction.targetUserId,
            moderatorId: user.id,
        });
        await ctx.reply("❌ An error occurred while processing the action.");
        (0, utilities_1.clearPendingModerationAction)(user.telegram_id);
    }
}
/**
 * Process a warning with custom reason
 */
async function processWarning(ctx, moderator, targetUser, alias, reason) {
    const result = await (0, moderationService_1.issueWarning)(targetUser.id, moderator.id, reason);
    const warningCount = await (0, moderationService_1.getUserWarnings)(targetUser.id);
    // Capture evidence (no message context in this flow)
    const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
    await captureEvidence({ warningId: result.warning.id });
    // Send unified warning notification to target user
    const { sendWarningNotification, sendWarningLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
    await sendWarningNotification(ctx.api, targetUser, moderator, reason, result.warning.id, result.autoBanned);
    // Invalidate cache so user stops receiving messages immediately
    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
    invalidateRecipientCache();
    // Send unified lobby notification
    await sendWarningLobbyNotification(alias, moderator, reason, warningCount.length, result.autoBanned);
    await ctx.reply(`✅ <b>Warning Issued</b>\n\n` +
        `User: ${(0, telegram_1.escapeHtml)(alias)}\n` +
        `Reason: ${(0, telegram_1.escapeHtml)(reason)}\n` +
        `Warnings: ${warningCount.length}/3` +
        (result.autoBanned
            ? `\n\n🚫 User was auto-banned permanently for accumulating 3 warnings.`
            : ``), { parse_mode: "HTML" });
    (0, logger_1.logModAction)(moderator.telegram_id, targetUser.telegram_id, "warn", reason);
}
/**
 * Process a kick with custom reason
 */
async function processKick(ctx, moderator, targetUser, alias, reason) {
    await (0, moderationService_1.issueKick)(targetUser.id, moderator.id, reason);
    // Get kick count for warning message
    const { getUserKicks } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
    const kicks = await getUserKicks(targetUser.id);
    const kickCount = kicks.length;
    // Send unified kick notification to target user
    const { sendKickNotification, sendKickLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
    await sendKickNotification(ctx.api, targetUser, moderator, reason, kickCount);
    // Send unified lobby notification
    await sendKickLobbyNotification(alias, moderator, reason);
    await ctx.reply(`✅ <b>User Kicked</b>\n\n` +
        `User: ${(0, telegram_1.escapeHtml)(alias)}\n` +
        `Reason: ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
    (0, logger_1.logModAction)(moderator.telegram_id, targetUser.telegram_id, "kick", reason);
}
/**
 * Process a ban with custom reason
 */
async function processBan(ctx, moderator, targetUser, alias, reason) {
    const ban = await (0, moderationService_1.executeBan)(targetUser.id, reason, moderator.id);
    // Capture evidence (no message context in this flow)
    const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
    await captureEvidence({ banId: ban.id });
    // Send unified ban notification to target user
    const { sendBanNotification, sendBanLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
    await sendBanNotification(ctx.api, targetUser, moderator, reason);
    // Send unified lobby notification
    await sendBanLobbyNotification(alias, moderator, reason);
    await ctx.reply(`✅ <b>User Banned</b>\n\n` +
        `User: ${(0, telegram_1.escapeHtml)(alias)}\n` +
        `Reason: ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
    (0, logger_1.logModAction)(moderator.telegram_id, targetUser.telegram_id, "ban", reason);
}
