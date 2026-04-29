"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.aliasCommand = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../../services/user");
const telegram_1 = require("../../../../utils/telegram");
const aliasHandler_1 = require("../aliasHandler");
exports.aliasCommand = new grammy_1.Composer();
/**
 * /alias command
 */
exports.aliasCommand.command("alias", async (ctx) => {
    const user = ctx.dbUser;
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    // Check cooldown (7 days)
    const cooldownCheck = (0, user_1.canChangeAlias)(user);
    if (!cooldownCheck.canChange) {
        const lastChanged = user.alias_changed_at
            ? new Date(user.alias_changed_at)
            : new Date();
        const availableAt = new Date(lastChanged.getTime() + 7 * 24 * 60 * 60 * 1000);
        const daysRemaining = Math.ceil((availableAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
        await ctx.reply(`⏳ <b>Alias Change Cooldown</b>\n\n` +
            `You can only change your alias every 7 days.\n\n` +
            `<b>Current alias:</b> ${(0, telegram_1.escapeHtml)(user.alias)}\n` +
            `<b>Last changed:</b> ${lastChanged.toLocaleDateString()}\n` +
            `<b>Available on:</b> ${availableAt.toLocaleDateString()} (${daysRemaining} day${daysRemaining === 1 ? "" : "s"} remaining)`, { parse_mode: "HTML" });
        return;
    }
    const aliasInputMode = (0, aliasHandler_1.getAliasInputMode)();
    aliasInputMode.set(user.telegram_id, true);
    await ctx.reply(`🔄 <b>Change Alias</b>\n\n` +
        `Current alias: ${(0, telegram_1.escapeHtml)(user.alias)}\n\n` +
        `Send your new alias:\n` +
        `• 3-24 characters\n` +
        `• Can include emoji and spaces\n` +
        `• Must be unique`, { parse_mode: "HTML" });
});
