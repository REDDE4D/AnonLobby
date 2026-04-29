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
exports.didYouMeanCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const user_1 = require("../../services/user");
const banManagement_1 = require("../../services/user/banManagement");
const moderationService_1 = require("../../services/moderationService");
const moderationService_2 = require("../../services/moderationService");
const telegram_1 = require("../../../utils/telegram");
const rateLimit_1 = require("../../services/rateLimit");
const auditLog_1 = require("../../../utils/auditLog");
const helpers_1 = require("./shared/helpers");
const duration_1 = require("../../../utils/duration");
exports.didYouMeanCallbacks = new grammy_1.Composer();
/**
 * Cancel "did you mean" action
 */
exports.didYouMeanCallbacks.callbackQuery("didyoumean:cancel", async (ctx) => {
    try {
        await ctx.deleteMessage();
    }
    catch (error) {
        // Message might already be deleted
        logger_1.logger.debug("Failed to delete did you mean message", { error });
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "Cancelled");
});
/**
 * Handle "did you mean" callback for all commands
 * Format: didyoumean:<command>:<alias>[:<additionalArgs>]
 */
exports.didYouMeanCallbacks.callbackQuery(/^didyoumean:([^:]+):([^:]+)(?::(.+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    const command = ctx.match[1];
    const alias = ctx.match[2];
    const additionalArgs = ctx.match[3];
    // Delete the suggestion message
    try {
        await ctx.deleteMessage();
    }
    catch (error) {
        logger_1.logger.debug("Failed to delete suggestion message", { error });
    }
    // Get the target user
    const targetUser = await (0, user_1.getUserByAlias)(alias);
    if (!targetUser) {
        await ctx.reply(`❌ User with alias "${(0, telegram_1.escapeHtml)(alias)}" not found anymore.`, { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    try {
        // Execute the command based on type
        switch (command) {
            case "promote":
                {
                    const role = additionalArgs;
                    if (!["user", "mod", "admin"].includes(role)) {
                        await ctx.reply("❌ Invalid role");
                        return;
                    }
                    await (0, user_1.setUserRole)(targetUser.id, role);
                    // Invalidate recipient cache so the promoted user starts receiving messages immediately
                    const { invalidateRecipientCache: invalidateRecipientCachePromote } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
                    invalidateRecipientCachePromote();
                    await ctx.reply(`✅ ${(0, telegram_1.escapeHtml)(alias)} is now a ${role}.`);
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `🎖️ Your role has been changed to: <b>${role}</b>`, { parse_mode: "HTML" });
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Promoted: ${alias}`, `New role: ${role}`);
                }
                break;
            case "whitelist":
                {
                    await (0, user_1.setWhitelist)(targetUser.id, true);
                    await ctx.reply(`✅ ${(0, telegram_1.escapeHtml)(alias)} has been added to whitelist.`);
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Whitelisted: ${alias}`, "Media auto-approved without review");
                }
                break;
            case "unwhitelist":
                {
                    await (0, user_1.setWhitelist)(targetUser.id, false);
                    await ctx.reply(`✅ ${(0, telegram_1.escapeHtml)(alias)} has been removed from whitelist.`);
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Unwhitelisted: ${alias}`, "Media now requires approval again");
                }
                break;
            case "warn":
                {
                    const reason = additionalArgs || "No reason provided";
                    const warnResult = await (0, moderationService_1.issueWarning)(targetUser.id, user.id, reason);
                    const { captureEvidence: captureWarnEv } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
                    await captureWarnEv({ warningId: warnResult.warning.id });
                    const warningCount = await (0, moderationService_1.getActiveWarningsCount)(targetUser.id);
                    await ctx.reply(`⚠️ ${(0, telegram_1.escapeHtml)(alias)} has been warned.\nReason: ${(0, telegram_1.escapeHtml)(reason)}\nTotal warnings: ${warningCount}`);
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `⚠️ You have received a warning.\n<b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n\nTotal warnings: ${warningCount}`, { parse_mode: "HTML" });
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Warned: ${alias}`, `Reason: ${reason} (Total: ${warningCount})`);
                }
                break;
            case "kick":
                {
                    const reason = additionalArgs || "No reason provided";
                    await (0, moderationService_1.issueKick)(targetUser.id, user.id, reason);
                    await ctx.reply(`👢 ${(0, telegram_1.escapeHtml)(alias)} has been kicked.\nReason: ${(0, telegram_1.escapeHtml)(reason)}`);
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `👢 You have been kicked from the lobby.\n<b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n\nYou can rejoin anytime.`, { parse_mode: "HTML" });
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Kicked: ${alias}`, `Reason: ${reason}`);
                }
                break;
            case "ban":
                {
                    const reason = additionalArgs || "No reason provided";
                    await (0, moderationService_1.issueBan)(targetUser.id, user.id, reason);
                    await ctx.reply(`🚫 ${(0, telegram_1.escapeHtml)(alias)} has been permanently banned.\nReason: ${(0, telegram_1.escapeHtml)(reason)}`);
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `🚫 You have been permanently banned from the lobby.\n<b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Banned: ${alias}`, `Reason: ${reason}`);
                }
                break;
            case "unban":
                {
                    await (0, banManagement_1.unbanUser)(targetUser.id);
                    await ctx.reply(`✅ ${(0, telegram_1.escapeHtml)(alias)} has been unbanned.`);
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `✅ You have been unbanned from the lobby. Welcome back!`, { parse_mode: "HTML" });
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Unbanned: ${alias}`, "Ban removed");
                    // Sync lobby topics for the unbanned user
                    const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../services/topicService")));
                    await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
                }
                break;
            case "mute":
                {
                    // Parse duration and reason from additionalArgs
                    // Format: "duration::reason" (using :: to separate because reason might contain :)
                    const parts = (additionalArgs || "").split("::");
                    const durationStr = parts[0] || "1h";
                    const reason = parts[1] || "No reason provided";
                    // Parse duration string to minutes
                    const durationMinutes = (0, duration_1.parseDuration)(durationStr);
                    await (0, moderationService_1.issueMute)(targetUser.id, user.id, reason, durationMinutes);
                    // Invalidate cache so user stops sending messages immediately
                    const { invalidateRecipientCache: invalidateRecipientCacheMute } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
                    invalidateRecipientCacheMute();
                    await ctx.reply(`🔇 ${(0, telegram_1.escapeHtml)(alias)} has been muted for ${(0, telegram_1.escapeHtml)(durationStr)}.\nReason: ${(0, telegram_1.escapeHtml)(reason)}`);
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `🔇 You have been muted for ${durationStr}.\n<b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Muted: ${alias}`, `Duration: ${durationStr}, Reason: ${reason}`);
                }
                break;
            case "unmute":
                {
                    await (0, moderationService_1.unmuteUser)(targetUser.id);
                    // Invalidate cache so user can send messages immediately
                    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
                    invalidateRecipientCache();
                    await ctx.reply(`🔊 ${(0, telegram_1.escapeHtml)(alias)} has been unmuted.`);
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `🔊 You have been unmuted. You can send messages again.`, { parse_mode: "HTML" });
                    await (0, auditLog_1.auditAdminAction)(user.alias, `User Unmuted: ${alias}`, "Mute removed");
                }
                break;
            case "delwarn":
                {
                    await (0, moderationService_2.deleteLastWarning)(targetUser.id);
                    await ctx.reply(`✅ Last warning deleted for ${(0, telegram_1.escapeHtml)(alias)}.`);
                    await (0, auditLog_1.auditAdminAction)(user.alias, `Warning Deleted: ${alias}`, "Last warning removed from record");
                }
                break;
            case "delkick":
                {
                    await (0, moderationService_2.deleteLastKick)(targetUser.id);
                    await ctx.reply(`✅ Last kick deleted for ${(0, telegram_1.escapeHtml)(alias)}.`);
                    await (0, auditLog_1.auditAdminAction)(user.alias, `Kick Record Deleted: ${alias}`, "Last kick removed from record");
                }
                break;
            case "delban":
                {
                    await (0, moderationService_2.deleteLastBan)(targetUser.id);
                    await ctx.reply(`✅ Last ban deleted for ${(0, telegram_1.escapeHtml)(alias)}.`);
                    await (0, auditLog_1.auditAdminAction)(user.alias, `Ban Record Deleted: ${alias}`, "Last ban removed from record");
                }
                break;
            case "user":
                {
                    // Get user info and display - just show basic info, suggest full command
                    await ctx.reply(`👤 <b>User Information: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
                        `ID: <code>${targetUser.telegram_id}</code>\n` +
                        `Alias: ${(0, telegram_1.escapeHtml)(alias)}\n` +
                        `Role: ${targetUser.role}\n` +
                        `Reputation: ${targetUser.reputation}\n\n` +
                        `Use <code>/user ${(0, telegram_1.escapeHtml)(alias)}</code> for full details.`, { parse_mode: "HTML" });
                }
                break;
            case "msglink":
                {
                    // This would need access to the message ID from the original command
                    // For now, show an error
                    await ctx.reply(`❌ Message link generation via button not supported yet. Please use the command directly.`);
                }
                break;
            default:
                await ctx.reply(`❌ Unknown command: ${command}`);
                logger_1.logger.warn(`Unknown did-you-mean command: ${command}`);
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Command executed", false);
    }
    catch (error) {
        logger_1.logger.error(`Failed to execute did-you-mean command: ${command}`, {
            error,
            alias,
            command,
        });
        await (0, auditLog_1.logCriticalError)(`Failed to execute ${command} via did-you-mean`, {
            command,
            alias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply(`❌ An error occurred while executing the command. Check the logs for details.`);
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
