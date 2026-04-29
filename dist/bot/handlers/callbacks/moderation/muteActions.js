"use strict";
/**
 * Moderation Mute Actions
 * Handles mute/unmute-related callbacks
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
exports.moderationMuteActions = void 0;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../../utils/auditLog");
const user_1 = require("../../../services/user");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const rateLimit_1 = require("../../../services/rateLimit");
const shared_1 = require("../../moderation/shared");
const helpers_1 = require("../shared/helpers");
exports.moderationMuteActions = new grammy_1.Composer();
/**
 * Handle mute callback - prompts for duration and reason
 */
exports.moderationMuteActions.callbackQuery(/^mute:(\d+)$/, async (ctx) => {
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
exports.moderationMuteActions.callbackQuery(/^unmute:(\d+)$/, async (ctx) => {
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
        const { getUserActiveMute, unmuteUser } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationService")));
        // Check if user is muted
        const activeMute = await getUserActiveMute(targetUser.id);
        if (!activeMute) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `${alias} is not currently muted`);
            return;
        }
        const success = await unmuteUser(targetUser.id);
        if (success) {
            // Invalidate cache so user can send messages immediately
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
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
            const { getRankEmoji } = await Promise.resolve().then(() => __importStar(require("../../../services/rankService")));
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
