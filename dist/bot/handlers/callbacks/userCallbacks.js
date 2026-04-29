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
exports.userCallbacks = void 0;
const grammy_1 = require("grammy");
const config_1 = require("../../../utils/config");
const logger_1 = require("../../../utils/logger");
const helpers_1 = require("./shared/helpers");
exports.userCallbacks = new grammy_1.Composer();
/**
 * Handle leave confirmation callback
 */
exports.userCallbacks.callbackQuery("confirm_leave", async (ctx) => {
    const user = ctx.dbUser;
    if (!user.alias) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "You haven't joined yet");
        return;
    }
    try {
        // Import deleteUser function
        const { deleteUser } = await Promise.resolve().then(() => __importStar(require("../../services/user")));
        // Delete the user and all their data
        const deleted = await deleteUser(user.id);
        if (!deleted) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Failed to leave", true);
            await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Error</b>\n\n` +
                `An error occurred while trying to leave. Please try again or contact an admin.`, { parse_mode: "HTML" });
            return;
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "You have left the lobby");
        // Edit the original message to confirm
        await (0, helpers_1.safeEditMessageText)(ctx, `👋 <b>Goodbye!</b>\n\n` +
            `You have successfully left ${config_1.config.lobbyName}.\n\n` +
            `All your data has been permanently deleted:\n` +
            `• Your account and alias\n` +
            `• All your messages\n` +
            `• Your reputation and statistics\n\n` +
            `You can always rejoin by using /start again.\n\n` +
            `Thank you for being part of the lobby! 💫`, { parse_mode: "HTML" });
        logger_1.logger.info(`User ${user.telegram_id} (${user.alias}) left the lobby`);
    }
    catch (error) {
        logger_1.logger.error("Error processing leave request", {
            error,
            userId: user.id,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ An error occurred", true);
        await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Error</b>\n\n` +
            `An unexpected error occurred. Please try again later.`, { parse_mode: "HTML" });
    }
});
/**
 * Handle leave cancellation callback
 */
exports.userCallbacks.callbackQuery("cancel_leave", async (ctx) => {
    await (0, helpers_1.safeAnswerCallback)(ctx, "Leave cancelled");
    await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Cancelled</b>\n\n` + `You're still a member of ${config_1.config.lobbyName}!`, { parse_mode: "HTML" });
});
/**
 * Handle noop (for display-only buttons)
 */
exports.userCallbacks.callbackQuery("noop", async (ctx) => {
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle removal acknowledgment callback
 * Format: ack_removal:removalId
 *
 * When a user returns after being removed (rejected, quota failure, etc.),
 * they must acknowledge they've seen the reason before proceeding.
 */
exports.userCallbacks.callbackQuery(/^ack_removal:(\d+)$/, async (ctx) => {
    const removalId = parseInt(ctx.match[1]);
    // ctx.dbUser may be undefined for deleted/archived users who haven't been
    // re-created yet, so fall back to ctx.from for identification
    const telegramId = ctx.dbUser?.telegram_id ?? ctx.from.id;
    try {
        const { acknowledgeRemoval, canUserReapply, formatCooldownMessage } = await Promise.resolve().then(() => __importStar(require("../../services/removalService")));
        // Mark the removal as acknowledged
        await acknowledgeRemoval(removalId);
        logger_1.logger.info(`User ${telegramId} acknowledged removal ${removalId}`);
        // Check if there's a cooldown
        const reapplyStatus = await canUserReapply(telegramId);
        if (!reapplyStatus.canReapply && reapplyStatus.waitUntil) {
            const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
            await (0, helpers_1.safeAnswerCallback)(ctx, "Acknowledged");
            await (0, helpers_1.safeEditMessageText)(ctx, `⏳ <b>Cooldown Active</b>\n\n` +
                `${waitMessage}\n\n` +
                `Please try again later.`, { parse_mode: "HTML" });
            return;
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Acknowledged - you can now continue");
        // Delete the acknowledgment message and prompt to /start
        try {
            await ctx.deleteMessage();
        }
        catch (e) {
            // Ignore deletion errors
        }
        await ctx.reply(`✅ <b>Ready to Continue</b>\n\n` +
            `Send /start to begin your new application.`, { parse_mode: "HTML" });
    }
    catch (error) {
        logger_1.logger.error("Error acknowledging removal", {
            error,
            removalId,
            telegramId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ An error occurred", true);
    }
});
