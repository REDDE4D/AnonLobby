"use strict";
/**
 * Moderation Ban Actions
 * Handles ban-related callbacks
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
exports.moderationBanActions = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../../services/user");
const moderationService_1 = require("../../../services/moderationService");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const utilities_1 = require("../shared/utilities");
exports.moderationBanActions = new grammy_1.Composer();
/**
 * Handle ban callback - prompts for reason
 */
exports.moderationBanActions.callbackQuery(/^ban:(\d+)$/, async (ctx) => {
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
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.answerCallbackQuery();
    await ctx.reply(`🚫 <b>Ban User: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
        `Please type a reason for this ban:`, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("❌ Cancel", `ban_cancel:${userId}`),
    });
    // Store pending action in a temporary map for text input handling
    (0, utilities_1.storePendingModerationAction)(user.telegram_id, {
        action: "ban",
        targetUserId: userId,
        targetAlias: alias,
    });
    return;
});
/**
 * Handle ban cancellation
 */
exports.moderationBanActions.callbackQuery(/^ban_cancel:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Ban cancelled");
    await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Ban Cancelled</b>\n\nNo action taken.`, {
        parse_mode: "HTML",
    });
    // Clear pending action
    (0, utilities_1.clearPendingModerationAction)(user.telegram_id);
});
/**
 * Handle delete ban callback
 */
exports.moderationBanActions.callbackQuery(/^delban:(.+)$/, async (ctx) => {
    const alias = ctx.match[1];
    const { getUserByAlias } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
    const targetUser = await getUserByAlias(alias);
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
