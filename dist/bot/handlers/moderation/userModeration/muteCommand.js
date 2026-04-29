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
exports.muteCommandHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../../services/user");
const moderationService_1 = require("../../../services/moderationService");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const auditLog_1 = require("../../../../utils/auditLog");
const rateLimit_1 = require("../../../services/rateLimit");
const shared_1 = require("../shared");
const roleService_1 = require("../../../services/roleService");
const notificationFormatting_1 = require("../../../../utils/notificationFormatting");
exports.muteCommandHandler = new grammy_1.Composer();
/**
 * /mute command - Mute a user for a specified duration
 */
exports.muteCommandHandler.command("mute", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    // Check if this is a reply to a message
    const replyResult = await (0, shared_1.getAliasFromReply)(ctx);
    let targetAlias = null;
    let durationMinutes;
    let reason;
    if (replyResult.alias) {
        // Reply-based: first arg is duration, rest is reason
        if (parts.length < 2) {
            await ctx.reply("❓ <b>Mute User</b>\n\n" +
                "Usage: Reply to a message with `/mute <duration> [reason]`\n\n" +
                "Duration examples:\n" +
                "• `5m` - 5 minutes\n" +
                "• `2h` - 2 hours\n" +
                "• `1d` - 1 day\n" +
                "• `1w` - 1 week\n\n" +
                "Example: Reply to a message with `/mute 1h spamming`", { parse_mode: "HTML" });
            return;
        }
        targetAlias = replyResult.alias;
        const durationStr = parts[1];
        const durationMatch = durationStr.match(/^(\d+)([mhdw])$/);
        if (!durationMatch) {
            await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
            return;
        }
        const amount = parseInt(durationMatch[1]);
        const unit = durationMatch[2];
        switch (unit) {
            case "m":
                durationMinutes = amount;
                break;
            case "h":
                durationMinutes = amount * 60;
                break;
            case "d":
                durationMinutes = amount * 60 * 24;
                break;
            case "w":
                durationMinutes = amount * 60 * 24 * 7;
                break;
            default:
                await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
                return;
        }
        reason = parts.slice(2).join(" ") || "No reason provided";
    }
    else if (replyResult.errorMessage && parts.length < 2) {
        // Reply failed and no arguments provided - user intended reply-based usage
        await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
        return;
    }
    else {
        // Traditional command usage
        if (parts.length < 3) {
            await ctx.reply("❓ <b>Mute User</b>\n\n" +
                "Usage: `/mute <alias> <duration> [reason]` or reply to a message with `/mute <duration> [reason]`\n\n" +
                "Duration examples:\n" +
                "• `5m` - 5 minutes\n" +
                "• `2h` - 2 hours\n" +
                "• `1d` - 1 day\n" +
                "• `1w` - 1 week\n\n" +
                "Example: `/mute JohnDoe 1h spamming`", { parse_mode: "HTML" });
            return;
        }
        // Parse duration (format: 5m, 2h, 1d, 1w)
        const durationStr = parts[parts.length - 1];
        const durationMatch = durationStr.match(/^(\d+)([mhdw])$/);
        let reasonStartIndex;
        if (durationMatch) {
            // Duration is the last argument
            const amount = parseInt(durationMatch[1]);
            const unit = durationMatch[2];
            switch (unit) {
                case "m":
                    durationMinutes = amount;
                    break;
                case "h":
                    durationMinutes = amount * 60;
                    break;
                case "d":
                    durationMinutes = amount * 60 * 24;
                    break;
                case "w":
                    durationMinutes = amount * 60 * 24 * 7;
                    break;
                default:
                    await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
                    return;
            }
            reasonStartIndex = parts.length - 1;
        }
        else {
            // Try parsing the second-to-last argument as duration
            const secondDurationStr = parts[parts.length - 2];
            const secondDurationMatch = secondDurationStr.match(/^(\d+)([mhdw])$/);
            if (secondDurationMatch) {
                const amount = parseInt(secondDurationMatch[1]);
                const unit = secondDurationMatch[2];
                switch (unit) {
                    case "m":
                        durationMinutes = amount;
                        break;
                    case "h":
                        durationMinutes = amount * 60;
                        break;
                    case "d":
                        durationMinutes = amount * 60 * 24;
                        break;
                    case "w":
                        durationMinutes = amount * 60 * 24 * 7;
                        break;
                    default:
                        await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
                        return;
                }
                reasonStartIndex = parts.length - 2;
            }
            else {
                await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
                return;
            }
        }
        // Extract alias and reason
        const { alias: extractedAlias, remainingArgs, searchedAlias, } = await (0, shared_1.extractAliasAndArgs)(parts.slice(1, reasonStartIndex));
        if (!extractedAlias) {
            const suggestions = searchedAlias
                ? await (0, user_1.findSimilarAliases)(searchedAlias)
                : [];
            let message = `❌ User not found. Make sure the alias is correct.`;
            if (suggestions.length > 0) {
                message += `\n\n<b>Did you mean:</b>\n`;
                suggestions.forEach((alias) => {
                    message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
                });
            }
            await ctx.reply(message, { parse_mode: "HTML" });
            return;
        }
        targetAlias = extractedAlias;
        reason = remainingArgs.join(" ") || "No reason provided";
    }
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    if (!(0, roleService_1.canModerate)(user, targetUser)) {
        await ctx.reply("❌ You cannot moderate users with equal or higher authority.");
        return;
    }
    try {
        const mute = await (0, moderationService_1.issueMute)(targetUser.id, user.id, reason, durationMinutes);
        // Invalidate cache so user stops sending messages immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
        invalidateRecipientCache();
        // Format duration for display
        let durationDisplay;
        if (durationMinutes < 60) {
            durationDisplay = `${durationMinutes} minute${durationMinutes !== 1 ? "s" : ""}`;
        }
        else if (durationMinutes < 60 * 24) {
            const hours = Math.floor(durationMinutes / 60);
            durationDisplay = `${hours} hour${hours !== 1 ? "s" : ""}`;
        }
        else if (durationMinutes < 60 * 24 * 7) {
            const days = Math.floor(durationMinutes / (60 * 24));
            durationDisplay = `${days} day${days !== 1 ? "s" : ""}`;
        }
        else {
            const weeks = Math.floor(durationMinutes / (60 * 24 * 7));
            durationDisplay = `${weeks} week${weeks !== 1 ? "s" : ""}`;
        }
        // Notify target user
        const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(user.alias || "Moderator", user.reputation || 0);
        const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
        const expiresAt = (0, notificationFormatting_1.formatTimestamp)(new Date(mute.muted_until));
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `${notificationFormatting_1.NotificationTypes.MUTE.emoji} <b>${notificationFormatting_1.NotificationTypes.MUTE.title}</b>\n\n` +
            `<b>Reason:</b> <i>${(0, telegram_1.escapeHtml)(reason)}</i>\n` +
            `${notificationFormatting_1.FieldEmojis.duration} <b>Duration:</b> ${durationDisplay}\n` +
            `<b>Expires:</b> ${expiresAt}\n` +
            `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n\n` +
            `<i>You cannot send messages until the mute expires.</i>`, { parse_mode: "HTML" });
        // Send notification to lobby
        await (0, shared_1.sendLobbyNotification)(`${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.MODERATION_ACTION.emoji, notificationFormatting_1.NotificationTypes.MODERATION_ACTION.title)}\n\n` +
            `${notificationFormatting_1.FieldEmojis.user} <b>User:</b> ${(0, notificationFormatting_1.formatUserRef)(targetAlias)}\n` +
            `${notificationFormatting_1.ActionEmojis.mute} <b>Action:</b> <i>Muted</i>\n` +
            `${notificationFormatting_1.FieldEmojis.duration} <b>Duration:</b> ${durationDisplay}\n` +
            `${notificationFormatting_1.FieldEmojis.reason} <b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n` +
            `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
            `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
            `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`, user.id, user.alias || "Moderator");
        await ctx.reply(`✅ ${targetAlias} has been muted for ${durationDisplay}.\nExpires: ${new Date(mute.muted_until).toLocaleString()}`);
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "mute", reason);
        // Send audit log to admin group
        await (0, auditLog_1.auditModAction)(user.alias || "Moderator", targetAlias, `Muted for ${durationDisplay}`, reason, targetUser.id);
    }
    catch (error) {
        logger_1.logger.error("Error muting user", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to mute user ${targetAlias}`, {
            moderator: user.alias,
            targetAlias,
            reason,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /unmute command - Remove active mute from a user
 */
exports.muteCommandHandler.command("unmute", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Unmute User</b>\n\n" +
            "Usage: `/unmute <alias>`\n\n" +
            "Removes an active mute from a user.");
        return;
    }
    const targetAlias = parts.slice(1).join(" ");
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    try {
        // Check if user is muted
        const activeMute = await (0, moderationService_1.getUserActiveMute)(targetUser.id);
        if (!activeMute) {
            await ctx.reply(`❌ ${targetAlias} is not currently muted.`);
            return;
        }
        const success = await (0, moderationService_1.unmuteUser)(targetUser.id);
        if (success) {
            // Invalidate cache so user can send messages immediately
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
            invalidateRecipientCache();
            // Notify target user
            const moderatorDisplay = (0, notificationFormatting_1.formatModerator)(user.alias || "Moderator", user.reputation || 0);
            const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `${notificationFormatting_1.NotificationTypes.UNMUTE.emoji} <b>${notificationFormatting_1.NotificationTypes.UNMUTE.title}</b>\n\n` +
                `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
                `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
                `<i>You can now send messages to the lobby again.</i>`, { parse_mode: "HTML" });
            // Send notification to lobby
            await (0, shared_1.sendLobbyNotification)(`${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.MODERATION_ACTION.emoji, notificationFormatting_1.NotificationTypes.MODERATION_ACTION.title)}\n\n` +
                `${notificationFormatting_1.FieldEmojis.user} <b>User:</b> ${(0, notificationFormatting_1.formatUserRef)(targetAlias)}\n` +
                `${notificationFormatting_1.ActionEmojis.unmute} <b>Action:</b> <i>Unmuted</i>\n` +
                `${notificationFormatting_1.FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
                `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
                `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`, user.id, user.alias || "Moderator");
            await ctx.reply(`✅ ${targetAlias} has been unmuted.`);
            (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "unmute");
            // Send audit log to admin group
            await (0, auditLog_1.auditModAction)(user.alias || "Moderator", targetAlias, "Unmuted", undefined, targetUser.id);
        }
        else {
            await ctx.reply(`❌ Failed to unmute ${targetAlias}.`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error unmuting user", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to unmute user ${targetAlias}`, {
            moderator: user.alias,
            targetAlias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
