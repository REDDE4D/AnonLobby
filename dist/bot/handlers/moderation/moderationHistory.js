"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderationHistoryHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../services/user");
const moderationService_1 = require("../../services/moderationService");
const telegram_1 = require("../../../utils/telegram");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const shared_1 = require("./shared");
exports.moderationHistoryHandler = new grammy_1.Composer();
/**
 * /delwarn command
 */
exports.moderationHistoryHandler.command("delwarn", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Delete Warning</b>\n\n" +
            "Usage: `/delwarn <alias>`\n\n" +
            "Deletes the most recent warning for a user.");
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
        const success = await (0, moderationService_1.deleteLastWarning)(targetUser.id);
        if (success) {
            await ctx.reply(`✅ Warning deleted for ${targetAlias}.`);
            await (0, auditLog_1.auditModAction)(user.alias, targetAlias, "Warning Deleted", "Warning record removed");
        }
        else {
            await ctx.reply(`❌ No active warnings found for ${targetAlias}.`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error deleting warning", { error });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /delkick command
 */
exports.moderationHistoryHandler.command("delkick", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Delete Kick</b>\n\n" +
            "Usage: `/delkick <alias>`\n\n" +
            "Deletes the most recent kick for a user.");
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
        const success = await (0, moderationService_1.deleteLastKick)(targetUser.id);
        if (success) {
            await ctx.reply(`✅ Last kick deleted for ${targetAlias}.`);
            await (0, auditLog_1.auditModAction)(user.alias, targetAlias, "Kick Deleted", "Kick record removed");
        }
        else {
            await ctx.reply(`❌ No active kicks found for ${targetAlias}.`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error deleting kick", { error });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /delban command
 */
exports.moderationHistoryHandler.command("delban", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Delete Ban</b>\n\n" +
            "Usage: `/delban <alias>`\n\n" +
            "Deletes the most recent ban record for a user (different from unban).");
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
        const success = await (0, moderationService_1.deleteLastBan)(targetUser.id);
        if (success) {
            await ctx.reply(`✅ Last ban record deleted for ${targetAlias}.`);
            await (0, auditLog_1.auditModAction)(user.alias, targetAlias, "Ban Deleted", "Ban record removed");
        }
        else {
            await ctx.reply(`❌ No active ban records found for ${targetAlias}.`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error deleting ban", { error });
        await ctx.reply("❌ An error occurred.");
    }
});
