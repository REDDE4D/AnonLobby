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
exports.lobbyConfigurationHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const shared_1 = require("./shared");
const settingsManager_1 = require("../../../utils/settingsManager");
const settingsService_1 = require("../../services/settingsService");
const auditLog_1 = require("../../../utils/auditLog");
exports.lobbyConfigurationHandler = new grammy_1.Composer();
/**
 * /announce command - send announcement to all users (admin only, queued)
 */
exports.lobbyConfigurationHandler.command("announce", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ").slice(1);
    if (parts.length === 0) {
        await ctx.reply("❓ <b>Announce</b>\n\n" +
            "Usage: `/announce <message>`\n\n" +
            "Sends an announcement to all active lobby members.\n" +
            "The message will be formatted beautifully and pinned in each user's chat.", { parse_mode: "HTML" });
        return;
    }
    const announcement = parts.join(" ");
    try {
        // Enqueue the admin operation job
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "announce",
            data: {
                announcement,
            },
            createdAt: Date.now(),
        });
        if (result.success) {
            await ctx.reply("✅ <b>Announcement - Job Queued</b>\n\n" +
                `Your announcement has been queued for delivery.\n\n` +
                `Job ID: <code>${result.jobId}</code>\n\n` +
                `The announcement will be sent to all active users shortly. The bot will remain responsive while this processes in the background.`, { parse_mode: "HTML" });
            logger_1.logger.info(`Admin ${user.alias} queued announcement`, {
                jobId: result.jobId,
                announcementLength: announcement.length,
            });
            // Federation: forward to peer bots via the bot-facing endpoint.
            //
            // Historical bug: this used to POST to /api/cross-bot-announcements/send
            // which requires dashboard session-cookie auth. The bot has no cookie,
            // so every request got a silent 401 (fire-and-forget .catch swallowed
            // it) and announcements never reached peer bots even though the user
            // was told "Announcement also queued for N bot(s)". The new path is
            // authenticated via X-Bot-API-Key and awaits the forwarding result so
            // we can report an accurate status.
            const { isInFederation, forwardAnnouncementToPeers } = await Promise.resolve().then(() => __importStar(require("../../services/federationService")));
            if (isInFederation()) {
                const result = await forwardAnnouncementToPeers(announcement);
                if (result && result.total > 0) {
                    if (result.forwarded === result.total) {
                        await ctx.reply(`🌐 Announcement also queued for ${result.forwarded} federation bot(s).`, { parse_mode: "HTML" });
                    }
                    else {
                        await ctx.reply(`⚠️ <b>Partial federation delivery</b>\n\n` +
                            `Queued for ${result.forwarded}/${result.total} peer bot(s). ` +
                            `Check the logs for which peers failed.`, { parse_mode: "HTML" });
                    }
                }
                else if (result === null) {
                    await ctx.reply(`⚠️ Could not forward to federation peers — check dashboard connectivity and logs.`, { parse_mode: "HTML" });
                }
            }
        }
        else {
            throw new Error(result.error || "Failed to enqueue job");
        }
    }
    catch (error) {
        logger_1.logger.error("Error enqueueing announcement job", { error });
        await ctx.reply("❌ An error occurred while queueing the announcement. Check the logs for details.", { parse_mode: "HTML" });
    }
});
/**
 * /editrules command - Manage lobby rules (admin only)
 */
exports.lobbyConfigurationHandler.command("editrules", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const { getAllRules } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    const rules = await getAllRules();
    let message = "📜 <b>Edit Lobby Rules</b>\n\n";
    message += "Click on a rule to edit it, or add a new rule:\n\n";
    const rulesKeyboard = new InlineKeyboard();
    for (const rule of rules) {
        const status = rule.is_active ? "✅" : "❌";
        rulesKeyboard.text(`${status} ${rule.icon} ${rule.title}`, `edit_rule:${rule.id}`).row();
    }
    rulesKeyboard.text("➕ Add New Rule", "add_rule");
    await ctx.reply(message, {
        parse_mode: "HTML",
        reply_markup: rulesKeyboard,
    });
});
/**
 * /editwelcome command - Manage welcome message (admin only)
 */
exports.lobbyConfigurationHandler.command("editwelcome", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const { getActiveWelcomeMessage } = await Promise.resolve().then(() => __importStar(require("../../services/welcomeService")));
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    const welcomeMessage = await getActiveWelcomeMessage();
    let message = "👋 <b>Edit Welcome Message</b>\n\n";
    if (welcomeMessage) {
        message += `<b>Current Welcome Message:</b>\n${welcomeMessage.message}\n\n`;
        message += "Click below to edit the welcome message:";
    }
    else {
        message +=
            "No welcome message configured yet.\n\nClick below to create one:";
    }
    const welcomeKeyboard = new InlineKeyboard();
    if (welcomeMessage) {
        welcomeKeyboard.text("✏️ Edit Message", `edit_welcome:${welcomeMessage.id}`);
    }
    else {
        welcomeKeyboard.text("➕ Add Welcome Message", "add_welcome");
    }
    await ctx.reply(message, {
        parse_mode: "HTML",
        reply_markup: welcomeKeyboard,
    });
});
/**
 * /restrict command - Manage global content restrictions (admin only)
 */
exports.lobbyConfigurationHandler.command("restrict", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const parts = ctx.message.text.split(" ").slice(1);
    // Show current status if no arguments
    if (parts.length === 0 || parts[0] === "status") {
        const messagesRestricted = settingsManager_1.settingsManager.getMessagesRestricted();
        const mediaRestricted = settingsManager_1.settingsManager.getMediaRestricted();
        await ctx.reply("🔒 <b>Content Restrictions</b>\n\n" +
            `Messages: ${messagesRestricted ? "🔴 Restricted" : "🟢 Allowed"}\n` +
            `Media: ${mediaRestricted ? "🔴 Restricted" : "🟢 Allowed"}\n\n` +
            "<b>Commands:</b>\n" +
            "<code>/restrict messages on|off</code> - Toggle message restriction\n" +
            "<code>/restrict media on|off</code> - Toggle media restriction\n" +
            "<code>/restrict status</code> - Show current status\n\n" +
            "<i>Admins, mods, and whitelisted users bypass all restrictions.\n" +
            "Use /whitelist to add exception users.</i>", { parse_mode: "HTML" });
        return;
    }
    const subcommand = parts[0];
    const action = parts[1];
    // Validate subcommand and action
    if (!["messages", "media"].includes(subcommand)) {
        await ctx.reply("❌ Invalid subcommand. Use: <code>/restrict messages|media on|off</code>", { parse_mode: "HTML" });
        return;
    }
    if (!["on", "off"].includes(action)) {
        await ctx.reply("❌ Invalid action. Use: <code>/restrict messages|media on|off</code>", { parse_mode: "HTML" });
        return;
    }
    try {
        // Update the setting
        const settingKey = subcommand === "messages" ? "messages_restricted" : "media_restricted";
        const newValue = action === "on";
        await (0, settingsService_1.updateSetting)(settingKey, newValue, ctx.dbUser.telegram_id);
        await settingsManager_1.settingsManager.refresh();
        // Send confirmation
        const contentType = subcommand === "messages" ? "Text messages" : "Media";
        const status = action === "on" ? "restricted" : "unrestricted";
        await ctx.reply(`✅ ${contentType} ${status} successfully.`);
        // Audit log
        await (0, auditLog_1.auditAdminAction)(ctx.dbUser.alias, `${contentType} Restriction`, `Set to: ${action}`);
        logger_1.logger.info(`Admin ${ctx.dbUser.alias} ${action === "on" ? "enabled" : "disabled"} ${subcommand} restriction`);
    }
    catch (error) {
        logger_1.logger.error("Error updating content restriction", { error });
        await ctx.reply("❌ An error occurred while updating the restriction. Check the logs for details.");
    }
});
/**
 * /createpoll command - Create and send poll to all users (admin only, interactive menu)
 */
exports.lobbyConfigurationHandler.command("createpoll", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    try {
        const { startPollCreation } = await Promise.resolve().then(() => __importStar(require("../callbacks/admin/pollCreationMenu")));
        await startPollCreation(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error starting poll creation", { error });
        await ctx.reply("❌ An error occurred. Please try again.");
    }
});
