"use strict";
/**
 * Moderation Warn Actions
 * Handles warning-related callbacks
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
exports.moderationWarnActions = void 0;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../../utils/auditLog");
const user_1 = require("../../../services/user");
const moderationService_1 = require("../../../services/moderationService");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const utilities_1 = require("../shared/utilities");
exports.moderationWarnActions = new grammy_1.Composer();
/**
 * Handle warn callback - prompts for reason
 */
exports.moderationWarnActions.callbackQuery(/^warn:(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can issue warnings
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized warn attempt", {
            userId: user.id,
            role: user.role,
            targetUserId: userId,
        });
        return;
    }
    if (isNaN(userId)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid user ID");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    // Prompt for reason with inline keyboard
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.answerCallbackQuery();
    await ctx.reply(`⚠️ <b>Warn User: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please provide a reason for this warning, or choose an option:`, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("No Reason", `warn_confirm:${userId}:none`).style("danger")
            .text("❌ Cancel", `warn_cancel:${userId}`),
    });
    // Store pending action in a temporary map for text input handling
    (0, utilities_1.storePendingModerationAction)(user.telegram_id, {
        action: "warn",
        targetUserId: userId,
        targetAlias: alias,
    });
    return;
});
/**
 * Handle warn confirmation with no reason
 */
exports.moderationWarnActions.callbackQuery(/^warn_confirm:(\d+):none$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    const reason = "No reason provided";
    try {
        const result = await (0, moderationService_1.issueWarning)(targetUser.id, user.id, reason);
        // Capture evidence (no message context in callback flow)
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../services/evidenceService")));
        await captureEvidence({ warningId: result.warning.id });
        const { getUserWarnings } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationService")));
        const warningCount = await getUserWarnings(targetUser.id);
        // Send unified warning notification to target user
        const { sendWarningNotification, sendWarningLobbyNotification } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationNotificationService")));
        await sendWarningNotification(ctx.api, targetUser, user, reason, result.warning.id, result.autoBanned);
        // Invalidate cache so user stops receiving messages immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
        invalidateRecipientCache();
        // Send unified lobby notification
        await sendWarningLobbyNotification(alias, user, reason, warningCount.length, result.autoBanned);
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Warning issued to ${alias}` +
            (result.autoBanned
                ? `. User was auto-banned permanently for 3 warnings.`
                : ``));
        // Edit the message to show completion
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Warning Issued</b>\n\n` +
            `User: ${(0, telegram_1.escapeHtml)(alias)}\n` +
            `Reason: ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `Warnings: ${warningCount.length}/3` +
            (result.autoBanned
                ? `\n\n🚫 User was auto-banned permanently for accumulating 3 warnings.`
                : ``), { parse_mode: "HTML" });
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "warn", reason);
        // Clear pending action
        (0, utilities_1.clearPendingModerationAction)(user.telegram_id);
    }
    catch (error) {
        logger_1.logger.error("Error in warn callback", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to issue warning via callback to ${alias}`, {
            moderator: user.alias,
            targetAlias: alias,
            reason,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error issuing warning");
    }
});
/**
 * Handle warn cancellation
 */
exports.moderationWarnActions.callbackQuery(/^warn_cancel:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Warning cancelled");
    await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Warning Cancelled</b>\n\nNo action taken.`, {
        parse_mode: "HTML",
    });
    // Clear pending action
    (0, utilities_1.clearPendingModerationAction)(user.telegram_id);
});
/**
 * Handle delete warning callback
 */
exports.moderationWarnActions.callbackQuery(/^delwarn:(.+)$/, async (ctx) => {
    const alias = ctx.match[1];
    const { getUserByAlias } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
    const targetUser = await getUserByAlias(alias);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    try {
        const success = await (0, moderationService_1.deleteLastWarning)(targetUser.id);
        if (success) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Warning deleted for ${alias}`);
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, `❌ No warnings found for ${alias}`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error in delwarn callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error deleting warning");
    }
});
