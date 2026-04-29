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
exports.settingsCommandsHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const shared_1 = require("../shared");
const telegram_1 = require("../../../../utils/telegram");
exports.settingsCommandsHandler = new grammy_1.Composer();
/**
 * /settings command - comprehensive admin settings dashboard (admin only)
 */
exports.settingsCommandsHandler.command("settings", async (ctx) => {
    const { isAdmin } = await Promise.resolve().then(() => __importStar(require("../shared")));
    if (!isAdmin(ctx)) {
        await ctx.reply("❌ This command is only available to the bot admins.");
        return;
    }
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.reply("⚙️ <b>Settings</b>\n\n" +
        "Configure bot behavior:\n" +
        "• <b>Quotas & Moderation</b> - Requirements and thresholds\n" +
        "• <b>Relay & Aliases</b> - Message handling and display\n" +
        "• <b>Rate Limits & Approval</b> - Limits and registration\n" +
        "• <b>System & Rejections</b> - Cache and rejection messages", {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("⚙️ Quotas", "settings_menu:quotas").style("primary")
            .text("🛡️ Moderation", "settings_menu:moderation").style("primary")
            .row()
            .text("📨 Relay", "settings_menu:relay").style("primary")
            .text("👤 Aliases", "settings_menu:aliases").style("primary")
            .row()
            .text("⚡ Rate Limits", "settings_menu:rate_limits").style("primary")
            .text("✅ Approval", "settings_menu:approval").style("primary")
            .row()
            .text("🔧 System", "settings_menu:system").style("primary")
            .text("📝 Rejections", "settings_menu:rejection_reasons").style("primary")
            .row()
            .text("❌ Close", "settings_menu:close").style("danger"),
    });
    logger_1.logger.info(`Settings menu opened by ${ctx.dbUser.alias}`);
});
/**
 * /admin command - comprehensive admin actions menu (admin only)
 */
exports.settingsCommandsHandler.command("admin", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.reply("🔧 <b>Admin Panel</b>\n\n" +
        "Manage the lobby:\n" +
        "• <b>Users</b> - Promote, whitelist, view members\n" +
        "• <b>Moderation</b> - Warn, mute, kick, ban, view warnings\n" +
        "• <b>Approvals</b> - Pending approvals, incomplete users, flags\n" +
        "• <b>Polls</b> - Create and manage polls\n" +
        "• <b>Lobby</b> - Announcements, rules, welcome message\n" +
        "• <b>System</b> - Control, stats, cleanup, rate limits", {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("👥 Users", "admin_action:users")
            .text("⚡ Moderation", "admin:moderation")
            .row()
            .text("📋 Approvals", "admin_action:pending")
            .text("📊 Polls", "admin:polls:0")
            .row()
            .text("📢 Lobby", "admin_action:lobby")
            .text("🔧 System", "admin:system")
            .row()
            .text("❌ Close", "admin_action:close"),
    });
    logger_1.logger.info(`Admin command panel opened by ${ctx.dbUser.alias}`);
});
/**
 * /ratelimits command - view and manage auto-blocked users (admin/mod only)
 */
exports.settingsCommandsHandler.command("ratelimits", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx) && !(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getAllAutoBlockedUsers } = await Promise.resolve().then(() => __importStar(require("../../../services/rateLimit")));
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        const blockedUsers = getAllAutoBlockedUsers();
        if (blockedUsers.length === 0) {
            await ctx.reply("✅ <b>No Auto-Blocked Users</b>\n\n" +
                "There are currently no users blocked by the rate limiting system.", { parse_mode: "HTML" });
            return;
        }
        let message = `🚫 <b>Rate Limit Auto-Blocked Users</b>\n` +
            `<i>Users temporarily blocked for spam violations</i>\n\n` +
            `<b>Total Blocked:</b> ${blockedUsers.length}\n\n`;
        // Display up to 10 blocked users
        const displayLimit = 10;
        const usersToDisplay = blockedUsers.slice(0, displayLimit);
        for (const blockedUser of usersToDisplay) {
            const dbUser = await getUserById(blockedUser.userId);
            const userDisplay = dbUser
                ? `${(0, telegram_1.escapeHtml)(dbUser.alias || "Unknown")} (ID: ${blockedUser.userId})`
                : `User ID: ${blockedUser.userId}`;
            const remainingMinutes = Math.ceil(blockedUser.remainingMs / (60 * 1000));
            const expiresTime = blockedUser.expiresAt.toLocaleString("en-US", {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
            });
            message +=
                `👤 ${userDisplay}\n` +
                    `⚠️ Violations: ${blockedUser.violations}/3\n` +
                    `⏰ Expires: ${expiresTime} (${remainingMinutes} min)\n\n`;
        }
        if (blockedUsers.length > displayLimit) {
            message += `<i>...and ${blockedUsers.length - displayLimit} more</i>\n\n`;
        }
        message += `<i>💡 Use the buttons below to unblock users or refresh the list</i>`;
        // Create inline keyboard with buttons for each user
        const rateLimitKeyboard = new InlineKeyboard();
        for (const blockedUser of usersToDisplay) {
            const dbUser = await getUserById(blockedUser.userId);
            const label = dbUser?.alias
                ? `Unblock ${dbUser.alias}`
                : `Unblock ID:${blockedUser.userId}`;
            rateLimitKeyboard.text(`🔓 ${label}`, `ratelimit:unblock:${blockedUser.userId}`).row();
        }
        // Add refresh button
        rateLimitKeyboard.text("🔄 Refresh", "ratelimit:refresh");
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: rateLimitKeyboard,
        });
        logger_1.logger.info(`Rate limit blocked users viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error listing rate limit blocked users", { error });
        await ctx.reply("❌ An error occurred while fetching blocked users.");
    }
});
