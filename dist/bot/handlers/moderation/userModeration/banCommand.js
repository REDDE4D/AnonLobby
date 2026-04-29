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
exports.banCommandHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../../services/user");
const moderationService_1 = require("../../../services/moderationService");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const auditLog_1 = require("../../../../utils/auditLog");
const shared_1 = require("../shared");
const roleService_1 = require("../../../services/roleService");
exports.banCommandHandler = new grammy_1.Composer();
/**
 * /ban command
 */
exports.banCommandHandler.command("ban", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    // Check if this is a reply to a message
    const replyResult = await (0, shared_1.getAliasFromReply)(ctx);
    let targetAlias = null;
    let targetUser = null;
    let reason;
    let isPreemptiveBan = false;
    if (replyResult.alias) {
        // Reply-based: all parts after command are the reason
        targetAlias = replyResult.alias;
        const replyReason = parts.slice(1).join(" ").trim();
        if (!replyReason) {
            await ctx.reply("❌ A ban reason is required. Usage: reply to a message with `/ban <reason>`", { parse_mode: "HTML" });
            return;
        }
        reason = replyReason;
    }
    else if (replyResult.errorMessage && parts.length < 2) {
        // Reply failed and no arguments provided - user intended reply-based usage
        await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
        return;
    }
    else {
        // Traditional command usage
        if (parts.length < 2) {
            await ctx.reply("❓ <b>Ban User</b>\n\n" +
                "Usage: `/ban <alias|@username|telegram_id> [reason]` or reply to a message with `/ban [reason]`\n\n" +
                "Permanently bans a user from the lobby.\n\n" +
                "You can ban by:\n" +
                "• Alias: `/ban JohnDoe spamming`\n" +
                "• Username: `/ban @johndoe spamming`\n" +
                "• Telegram ID: `/ban 123456789 preemptive ban`", { parse_mode: "HTML" });
            return;
        }
        const identifier = parts[1];
        // Check if it's a numeric Telegram ID (preemptive ban)
        if (/^\d+$/.test(identifier)) {
            const telegramId = parseInt(identifier);
            reason = parts.slice(2).join(" ").trim();
            if (!reason) {
                await ctx.reply("❌ A ban reason is required. Usage: `/ban <telegram_id> <reason>`", { parse_mode: "HTML" });
                return;
            }
            // Import getUserByTelegramId
            const { getUserByTelegramId } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
            // Check if user exists by Telegram ID
            targetUser = await getUserByTelegramId(telegramId);
            if (!targetUser) {
                // User doesn't exist yet - create a preban archive record
                // This stores the ban in archived_users instead of creating an active user record,
                // preventing prebanned users from polluting the active users list and the checkblocked scan
                try {
                    const tempAlias = `PreBanned_${telegramId}`;
                    const { createPrebanArchive } = await Promise.resolve().then(() => __importStar(require("../../../services/userArchiveService")));
                    const archiveId = await createPrebanArchive(telegramId, reason, user.id);
                    if (!archiveId) {
                        await ctx.reply(`❌ Failed to create preemptive ban record for Telegram ID ${telegramId}.`);
                        return;
                    }
                    isPreemptiveBan = true;
                    targetAlias = tempAlias;
                    // Send confirmation and audit log directly, then return
                    // (skip the normal ban flow below since user isn't in the users table)
                    await ctx.reply(`✅ ${tempAlias} has been banned. (Preemptive ban for Telegram ID ${telegramId})`);
                    (0, logger_1.logModAction)(user.telegram_id, telegramId, "ban", reason);
                    await (0, auditLog_1.auditModAction)(user.alias || "Moderator", tempAlias, "Preemptively banned", reason);
                    logger_1.logger.info(`Created preemptive ban archive for Telegram ID ${telegramId}`);
                    return;
                }
                catch (error) {
                    logger_1.logger.error("Error creating preemptive ban record", { error, telegramId });
                    await ctx.reply(`❌ Failed to create preemptive ban record for Telegram ID ${telegramId}.`);
                    return;
                }
            }
            else {
                targetAlias = targetUser.alias || `TelegramID_${telegramId}`;
            }
        }
        else if (identifier.startsWith("@")) {
            // Username-based ban
            const username = identifier.slice(1);
            reason = parts.slice(2).join(" ") || "No reason provided";
            const { getUserByUsername } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
            targetUser = await getUserByUsername(username);
            if (!targetUser) {
                await ctx.reply(`❌ No user with username @${(0, telegram_1.escapeHtml)(username)} found.\n\n` +
                    `Use a Telegram ID for preemptive bans: \`/ban 123456789 reason\``, { parse_mode: "HTML" });
                return;
            }
            targetAlias = targetUser.alias || `@${username}`;
        }
        else {
            // Standard alias-based ban
            const { alias: extractedAlias, remainingArgs, searchedAlias, } = await (0, shared_1.extractAliasAndArgs)(parts.slice(1));
            if (!extractedAlias) {
                const suggestions = searchedAlias
                    ? await (0, user_1.findSimilarAliases)(searchedAlias)
                    : [];
                let message = `❌ User not found. Make sure the alias is correct or use a numeric Telegram ID.`;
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
    }
    // Get target user if not already loaded (for alias-based bans)
    if (!targetUser && targetAlias) {
        targetUser = await (0, user_1.getUserByAlias)(targetAlias);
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
    }
    // Safety check - targetAlias and targetUser should always be set by this point
    if (!targetAlias || !targetUser) {
        await ctx.reply("❌ Failed to identify target user.");
        return;
    }
    if (!(0, roleService_1.canModerate)(user, targetUser)) {
        await ctx.reply("❌ You cannot moderate users with equal or higher authority.");
        return;
    }
    try {
        const ban = await (0, moderationService_1.executeBan)(targetUser.id, reason, user.id);
        // Capture evidence for the ban
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../services/evidenceService")));
        await captureEvidence({ banId: ban.id, messageId: replyResult.originalMessage?.id });
        // Send unified ban notification to target user (skip if preemptive ban)
        const { sendBanNotification, sendBanLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationNotificationService")));
        if (!isPreemptiveBan) {
            await sendBanNotification(ctx.api, targetUser, user, reason);
        }
        // Send unified lobby notification
        await sendBanLobbyNotification(targetAlias, user, reason);
        await ctx.reply(`✅ ${targetAlias} has been banned.${isPreemptiveBan
            ? ` (Preemptive ban for Telegram ID ${targetUser.telegram_id})`
            : ""}`);
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "ban", reason);
        // Send audit log to admin group
        await (0, auditLog_1.auditModAction)(user.alias || "Moderator", targetAlias, isPreemptiveBan ? "Preemptively banned" : "Permanently banned", reason, targetUser.id);
    }
    catch (error) {
        logger_1.logger.error("Error banning user", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to ban user ${targetAlias}`, {
            moderator: user.alias,
            targetAlias,
            reason,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /unban command
 * Supports unbanning by alias or Telegram ID (for prebanned users)
 */
exports.banCommandHandler.command("unban", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Unban User</b>\n\n" +
            "Usage: `/unban <alias|@username|telegram_id>`\n\n" +
            "Removes a ban from a user.\n" +
            "Use a Telegram ID to unban preemptively banned users.", { parse_mode: "HTML" });
        return;
    }
    const identifier = parts.slice(1).join(" ");
    // Check if it's a numeric Telegram ID (for prebanned users)
    if (/^\d+$/.test(identifier)) {
        const telegramId = parseInt(identifier);
        // First check active users
        const { getUserByTelegramId } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        const targetUser = await getUserByTelegramId(telegramId);
        if (targetUser) {
            // User exists in active table - standard unban
            try {
                await (0, user_1.unbanUser)(targetUser.id);
                const displayAlias = targetUser.alias || `TelegramID_${telegramId}`;
                await ctx.reply(`✅ ${displayAlias} has been unbanned.`);
                (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "unban");
                await (0, auditLog_1.auditModAction)(user.alias || "Moderator", displayAlias, "Unbanned", undefined, targetUser.id);
                // Sync lobby topics for the unbanned user
                const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
            }
            catch (error) {
                logger_1.logger.error("Error unbanning user", { error });
                await ctx.reply("❌ An error occurred.");
            }
            return;
        }
        // Check for preban in archive
        const { findActivePreban, markArchiveAsRestored } = await Promise.resolve().then(() => __importStar(require("../../../services/userArchiveService")));
        const preban = await findActivePreban(telegramId);
        if (preban) {
            try {
                await markArchiveAsRestored(preban.archiveId);
                await ctx.reply(`✅ Preemptive ban for Telegram ID ${telegramId} has been removed.`);
                (0, logger_1.logModAction)(user.telegram_id, telegramId, "unban");
                await (0, auditLog_1.auditModAction)(user.alias || "Moderator", `PreBanned_${telegramId}`, "Preemptive ban removed", undefined);
            }
            catch (error) {
                logger_1.logger.error("Error removing preban", { error, telegramId });
                await ctx.reply("❌ An error occurred.");
            }
            return;
        }
        await ctx.reply(`❌ No banned user found with Telegram ID ${telegramId}.`, { parse_mode: "HTML" });
        return;
    }
    // Username-based unban
    if (identifier.startsWith("@")) {
        const username = identifier.slice(1);
        const { getUserByUsername } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        const targetUser = await getUserByUsername(username);
        if (!targetUser) {
            await ctx.reply(`❌ No user with username @${(0, telegram_1.escapeHtml)(username)} found.`, { parse_mode: "HTML" });
            return;
        }
        try {
            await (0, user_1.unbanUser)(targetUser.id);
            const displayAlias = targetUser.alias || `@${username}`;
            await ctx.reply(`✅ ${displayAlias} has been unbanned.`);
            (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "unban");
            await (0, auditLog_1.auditModAction)(user.alias || "Moderator", displayAlias, "Unbanned", undefined, targetUser.id);
            // Sync lobby topics for the unbanned user
            const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
            await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
        }
        catch (error) {
            logger_1.logger.error("Error unbanning user", { error });
            await ctx.reply("❌ An error occurred.");
        }
        return;
    }
    // Standard alias-based unban
    const targetAlias = identifier;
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
        await (0, user_1.unbanUser)(targetUser.id);
        await ctx.reply(`✅ ${targetAlias} has been unbanned.`);
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "unban");
        // Send audit log to admin group
        await (0, auditLog_1.auditModAction)(user.alias || "Moderator", targetAlias, "Unbanned", undefined, targetUser.id);
        // Sync lobby topics for the unbanned user
        const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
        await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
    }
    catch (error) {
        logger_1.logger.error("Error unbanning user", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to unban user ${targetAlias}`, {
            moderator: user.alias,
            targetAlias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
