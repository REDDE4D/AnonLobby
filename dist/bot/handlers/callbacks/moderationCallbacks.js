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
exports.moderationCallbacks = void 0;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../utils/auditLog");
const user_1 = require("../../services/user");
const moderationService_1 = require("../../services/moderationService");
const blockService_1 = require("../../services/blockService");
const telegram_1 = require("../../../utils/telegram");
const logger_1 = require("../../../utils/logger");
const rateLimit_1 = require("../../services/rateLimit");
// Import shared helpers
const helpers_1 = require("./shared/helpers");
const shared_1 = require("../moderation/shared");
exports.moderationCallbacks = new grammy_1.Composer();
/**
 * Handle warn callback - prompts for reason
 */
exports.moderationCallbacks.callbackQuery(/^warn:(\d+)$/, async (ctx) => {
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
            .text("No Reason", `warn_confirm:${userId}:none`)
            .text("❌ Cancel", `warn_cancel:${userId}`),
    });
    // Store pending action in a temporary map for text input handling
    const { storePendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
    storePendingModerationAction(user.telegram_id, {
        action: "warn",
        targetUserId: userId,
        targetAlias: alias,
    });
    return;
});
/**
 * Handle warn confirmation with no reason
 */
exports.moderationCallbacks.callbackQuery(/^warn_confirm:(\d+):none$/, async (ctx) => {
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
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
        await captureEvidence({ warningId: result.warning.id });
        const { getUserWarnings } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
        const warningCount = await getUserWarnings(targetUser.id);
        // Send unified warning notification to target user
        const { sendWarningNotification, sendWarningLobbyNotification } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
        await sendWarningNotification(ctx.api, targetUser, user, reason, result.warning.id, result.autoBanned);
        // Invalidate cache so user stops receiving messages immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
        invalidateRecipientCache();
        // Send unified lobby notification
        await sendWarningLobbyNotification(alias, user, reason, warningCount.length, result.autoBanned);
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Warning issued to ${alias}` +
            (result.autoBanned
                ? `. User was auto-banned permanently for 3 warnings.`
                : ``));
        // Edit the message to show completion
        const { safeEditMessageText } = await Promise.resolve().then(() => __importStar(require("./shared/helpers")));
        await safeEditMessageText(ctx, `✅ <b>Warning Issued</b>\n\n` +
            `User: ${(0, telegram_1.escapeHtml)(alias)}\n` +
            `Reason: ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `Warnings: ${warningCount.length}/3` +
            (result.autoBanned
                ? `\n\n🚫 User was auto-banned permanently for accumulating 3 warnings.`
                : ``), { parse_mode: "HTML" });
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "warn", reason);
        // Clear pending action
        const { clearPendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
        clearPendingModerationAction(user.telegram_id);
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
exports.moderationCallbacks.callbackQuery(/^warn_cancel:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Warning cancelled");
    const { safeEditMessageText } = await Promise.resolve().then(() => __importStar(require("./shared/helpers")));
    await safeEditMessageText(ctx, `❌ <b>Warning Cancelled</b>\n\nNo action taken.`, {
        parse_mode: "HTML",
    });
    // Clear pending action
    const { clearPendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
    clearPendingModerationAction(user.telegram_id);
});
/**
 * Handle kick callback - prompts for reason
 */
exports.moderationCallbacks.callbackQuery(/^kick:(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can kick users
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized kick attempt", {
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
    const { InlineKeyboard: InlineKb } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.answerCallbackQuery();
    await ctx.reply(`👢 <b>Kick User: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please provide a reason for this kick, or choose an option:`, {
        parse_mode: "HTML",
        reply_markup: new InlineKb()
            .text("No Reason", `kick_confirm:${userId}:none`)
            .text("❌ Cancel", `kick_cancel:${userId}`),
    });
    // Store pending action in a temporary map for text input handling
    const { storePendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
    storePendingModerationAction(user.telegram_id, {
        action: "kick",
        targetUserId: userId,
        targetAlias: alias,
    });
    return;
});
/**
 * Handle kick confirmation with no reason
 */
exports.moderationCallbacks.callbackQuery(/^kick_confirm:(\d+):none$/, async (ctx) => {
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
        await (0, moderationService_1.issueKick)(targetUser.id, user.id, reason);
        // Get kick count for warning message
        const { getUserKicks } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
        const kicks = await getUserKicks(targetUser.id);
        const kickCount = kicks.length;
        // Send unified kick notification to target user
        const { sendKickNotification, sendKickLobbyNotification } = await Promise.resolve().then(() => __importStar(require("../../services/moderationNotificationService")));
        await sendKickNotification(ctx.api, targetUser, user, reason, kickCount);
        // Send unified lobby notification
        await sendKickLobbyNotification(alias, user, reason);
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ ${alias} has been kicked`);
        // Edit the message to show completion
        const { safeEditMessageText } = await Promise.resolve().then(() => __importStar(require("./shared/helpers")));
        await safeEditMessageText(ctx, `✅ <b>User Kicked</b>\n\n` +
            `User: ${(0, telegram_1.escapeHtml)(alias)}\n` +
            `Reason: ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "kick", reason);
        // Clear pending action
        const { clearPendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
        clearPendingModerationAction(user.telegram_id);
    }
    catch (error) {
        logger_1.logger.error("Error in kick callback", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to kick user via callback: ${alias}`, {
            moderator: user.alias,
            targetAlias: alias,
            reason,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error issuing kick");
    }
});
/**
 * Handle kick cancellation
 */
exports.moderationCallbacks.callbackQuery(/^kick_cancel:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Kick cancelled");
    const { safeEditMessageText } = await Promise.resolve().then(() => __importStar(require("./shared/helpers")));
    await safeEditMessageText(ctx, `❌ <b>Kick Cancelled</b>\n\nNo action taken.`, {
        parse_mode: "HTML",
    });
    // Clear pending action
    const { clearPendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
    clearPendingModerationAction(user.telegram_id);
});
/**
 * Handle ban callback - prompts for reason
 */
exports.moderationCallbacks.callbackQuery(/^ban:(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can ban users
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized ban attempt", {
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
    // Prompt for reason (required)
    const { InlineKeyboard: InlineKb2 } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.answerCallbackQuery();
    await ctx.reply(`🚫 <b>Ban User: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please type a reason for this ban:`, {
        parse_mode: "HTML",
        reply_markup: new InlineKb2()
            .text("❌ Cancel", `ban_cancel:${userId}`),
    });
    // Store pending action in a temporary map for text input handling
    const { storePendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
    storePendingModerationAction(user.telegram_id, {
        action: "ban",
        targetUserId: userId,
        targetAlias: alias,
    });
    return;
});
/**
 * Handle ban cancellation
 */
exports.moderationCallbacks.callbackQuery(/^ban_cancel:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Ban cancelled");
    const { safeEditMessageText } = await Promise.resolve().then(() => __importStar(require("./shared/helpers")));
    await safeEditMessageText(ctx, `❌ <b>Ban Cancelled</b>\n\nNo action taken.`, {
        parse_mode: "HTML",
    });
    // Clear pending action
    const { clearPendingModerationAction } = await Promise.resolve().then(() => __importStar(require("./shared/utilities")));
    clearPendingModerationAction(user.telegram_id);
});
/**
 * Handle mute callback - prompts for duration and reason
 */
exports.moderationCallbacks.callbackQuery(/^mute:(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can mute users
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized mute attempt", {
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
    await ctx.answerCallbackQuery();
    await ctx.reply(`🔇 <b>Mute User: ${alias}</b>\n\n` +
        `Please use the command:\n` +
        `<code>/mute ${alias} &lt;duration&gt; [reason]</code>\n\n` +
        `Duration examples:\n` +
        `• <code>/mute ${alias} 5m spam</code>\n` +
        `• <code>/mute ${alias} 2h harassment</code>\n` +
        `• <code>/mute ${alias} 1d inappropriate content</code>\n` +
        `• <code>/mute ${alias} 1w repeated violations</code>`, { parse_mode: "HTML" });
});
/**
 * Handle unmute callback
 */
exports.moderationCallbacks.callbackQuery(/^unmute:(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    // Authorization check: only mods and admins can unmute users
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized unmute attempt", {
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
    try {
        const { getUserActiveMute, unmuteUser } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
        // Check if user is muted
        const activeMute = await getUserActiveMute(targetUser.id);
        if (!activeMute) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `${alias} is not currently muted`);
            return;
        }
        const success = await unmuteUser(targetUser.id);
        if (success) {
            // Invalidate cache so user can send messages immediately
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
            invalidateRecipientCache();
            // Notify target user
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `🔊 <b>You Have Been Unmuted</b>\n\n` +
                    `You can now send messages to the lobby again.`, { parse_mode: "HTML" });
            }
            catch (e) {
                // Ignore
            }
            // Send notification to lobby
            const { getRankEmoji } = await Promise.resolve().then(() => __importStar(require("../../services/rankService")));
            const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
            const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;
            await (0, shared_1.sendLobbyNotification)(`━━━━━━━━━━━━━━━━━━━━━━\n` +
                `⚖️ <b>MODERATION ACTION</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
                `👤 <b>User:</b> <code>${(0, telegram_1.escapeHtml)(alias)}</code>\n` +
                `🔊 <b>Action:</b> <i>Unmuted</i>\n` +
                `✅ <b>Status:</b> Can send messages again\n` +
                `👮 <b>Moderator:</b> ${(0, telegram_1.escapeHtml)(moderatorDisplayName)}`, user.id, user.alias || "Moderator");
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ ${alias} has been unmuted`);
            (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "unmute");
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed to unmute ${alias}`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error in unmute callback", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to unmute user via callback: ${alias}`, {
            moderator: user.alias,
            targetAlias: alias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error unmuting user");
    }
});
/**
 * Handle block/unblock callback
 */
exports.moderationCallbacks.callbackQuery(/^block:(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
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
    if (targetUser.id === user.id) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Cannot block yourself");
        return;
    }
    try {
        const nowBlocked = await (0, blockService_1.toggleBlock)(user.id, targetUser.id);
        if (nowBlocked) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `🚷 Blocked ${alias}`);
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Unblocked ${alias}`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error in block callback", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to toggle block via callback for ${alias}`, {
            user: user.alias,
            targetAlias: alias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error toggling block");
    }
});
/**
 * Handle delete warning callback
 */
exports.moderationCallbacks.callbackQuery(/^delwarn:(.+)$/, async (ctx) => {
    const alias = ctx.match[1];
    const targetUser = await (0, user_1.getUserByAlias)(alias);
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
/**
 * Handle delete kick callback
 */
exports.moderationCallbacks.callbackQuery(/^delkick:(.+)$/, async (ctx) => {
    const alias = ctx.match[1];
    const targetUser = await (0, user_1.getUserByAlias)(alias);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    try {
        const success = await (0, moderationService_1.deleteLastKick)(targetUser.id);
        if (success) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Kick deleted for ${alias}`);
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, `❌ No kicks found for ${alias}`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error in delkick callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error deleting kick");
    }
});
/**
 * Handle delete ban callback
 */
exports.moderationCallbacks.callbackQuery(/^delban:(.+)$/, async (ctx) => {
    const alias = ctx.match[1];
    const targetUser = await (0, user_1.getUserByAlias)(alias);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    try {
        const success = await (0, moderationService_1.deleteLastBan)(targetUser.id);
        if (success) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Ban deleted for ${alias}`);
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, `❌ No bans found for ${alias}`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error in delban callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error deleting ban");
    }
});
