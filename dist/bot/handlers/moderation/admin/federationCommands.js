"use strict";
/**
 * Federation Commands
 * Admin-only commands for federation status and management.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.federationCommandsHandler = void 0;
const grammy_1 = require("grammy");
const federationService_1 = require("../../../services/federationService");
const roleService_1 = require("../../../services/roleService");
const telegram_1 = require("../../../../utils/telegram");
exports.federationCommandsHandler = new grammy_1.Composer();
/**
 * /federationstatus - Show federation info (admin only)
 */
exports.federationCommandsHandler.command("federationstatus", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_settings")) {
        return;
    }
    if (!(0, federationService_1.isInFederation)()) {
        await ctx.reply("ℹ️ This bot is not part of a federation.", {
            parse_mode: "HTML",
        });
        return;
    }
    const federation = await (0, federationService_1.getFederationInfo)();
    if (!federation) {
        await ctx.reply("⚠️ Failed to fetch federation info.", {
            parse_mode: "HTML",
        });
        return;
    }
    let message = `🌐 <b>Federation Status</b>\n\n` +
        `<b>Name:</b> ${(0, telegram_1.escapeHtml)(federation.name)}\n` +
        `<b>Bots:</b> ${federation.botIds.length}\n\n`;
    for (const bot of federation.bots) {
        const statusEmoji = bot.status === "connected" ? "🟢" :
            bot.status === "disconnected" ? "🔴" :
                bot.status === "error" ? "⚠️" : "⚪";
        message += `${statusEmoji} <b>${(0, telegram_1.escapeHtml)(bot.name)}</b>`;
        if (bot.telegramBotUsername) {
            message += ` (@${(0, telegram_1.escapeHtml)(bot.telegramBotUsername)})`;
        }
        if (bot.lobbyName) {
            message += ` — ${(0, telegram_1.escapeHtml)(bot.lobbyName)}`;
        }
        message += `\n`;
    }
    message += `\n<b>Settings:</b>\n`;
    message += `• Auto-sync bans: ${federation.settings.autoSyncBans ? "✅" : "❌"}\n`;
    message += `• Global aliases: ${federation.settings.globalAliases ? "✅" : "❌"}\n`;
    message += `• Auto-balance: ${federation.settings.autoBalance ? "✅" : "❌"}\n`;
    message += `• Shared admin group: ${federation.settings.sharedAdminGroup ? "✅" : "❌"}\n`;
    await ctx.reply(message, { parse_mode: "HTML" });
});
