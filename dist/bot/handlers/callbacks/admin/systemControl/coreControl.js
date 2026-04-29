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
exports.coreControlCallbacks = void 0;
/**
 * Core Control Callbacks
 * Handles: System control panel, reload config, restart bot
 * Callback prefixes: settings_menu:control, control:reload*, control:restart*
 */
const grammy = __importStar(require("grammy"));
const logger = __importStar(require("../../../../../utils/logger"));
const settingsManager = __importStar(require("../../../../../utils/settingsManager"));
const auditLog = __importStar(require("../../../../../utils/auditLog"));
const helpers = __importStar(require("../../shared/helpers"));
exports.coreControlCallbacks = new grammy.Composer();
/**
 * System Control Panel - reload config or restart bot
 */
exports.coreControlCallbacks.callbackQuery("settings_menu:control", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const stats = settingsManager.settingsManager.getStats();
    const message = `🔄 <b>System Control</b>\n\n` +
        `<b>Settings Cache:</b>\n` +
        `• Cached settings: ${stats.cachedSettings}\n` +
        `• Last refresh: ${stats.lastRefresh ? new Date(stats.lastRefresh).toLocaleString() : "Never"}\n` +
        `• Auto-refresh: ${stats.isAutoRefreshing ? "✅ Active" : "❌ Inactive"}\n\n` +
        `<b>Available Actions:</b>\n` +
        `• <b>Reload Config</b> - Refresh settings cache without downtime\n` +
        `• <b>Full Restart</b> - Restart bot process via PM2 (brief downtime)\n` +
        `• <b>Toggle Maintenance</b> - Enable/disable maintenance mode\n` +
        `• <b>Content Restrictions</b> - Control who can send messages/media\n` +
        `• <b>Ratings Settings</b> - Configure media rating system\n` +
        `• <b>View Queue Stats</b> - Show message queue statistics`;
    await helpers.safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("🔄 Reload Config", "control:reload").text("⚡ Full Restart", "control:restart")
            .row()
            .text("🛠️ Toggle Maintenance", "control:maintenance").text("🚫 Content Restrictions", "control:restrictions")
            .row()
            .text("📊 Ratings", "control:ratings").text("📊 Queue Stats", "control:queuestats")
            .row()
            .text("⬅️ Back to Menu", "settings_menu:back").text("❌ Close", "settings_menu:close"),
    });
    await helpers.safeAnswerCallback(ctx);
});
/**
 * Reload config (refresh settings cache)
 */
exports.coreControlCallbacks.callbackQuery("control:reload", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        await settingsManager.settingsManager.refresh();
        await auditLog.auditAdminAction(user.alias, "System: Config Reloaded", "Settings cache refreshed from database");
        await helpers.safeAnswerCallback(ctx, "✅ Config reloaded successfully", false);
        // Refresh the control panel view
        const stats = settingsManager.settingsManager.getStats();
        await helpers.safeEditMessageText(ctx, `🔄 <b>Config Reloaded Successfully</b>\n\n` +
            `<b>Settings Cache:</b>\n` +
            `• Cached settings: ${stats.cachedSettings}\n` +
            `• Last refresh: ${new Date(stats.lastRefresh).toLocaleString()}\n` +
            `• Auto-refresh: ${stats.isAutoRefreshing ? "✅ Active" : "❌ Inactive"}`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
    }
    catch (error) {
        logger.logger.error("Failed to reload config", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Reload failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Full restart via PM2
 */
exports.coreControlCallbacks.callbackQuery("control:restart", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    await helpers.safeEditMessageText(ctx, `⚡ <b>Full Restart</b>\n\n` +
        `⚠️ This will restart the bot process via PM2.\n` +
        `There will be a brief downtime (5-10 seconds).\n\n` +
        `Are you sure you want to restart the bot?`, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("✅ Yes, Restart", "control:restart:confirm").style("danger").text("❌ Cancel", "settings_menu:control")
            .row()
            .text("🔒 Close", "settings_menu:close"),
    });
    await helpers.safeAnswerCallback(ctx);
});
/**
 * Confirm full restart
 */
exports.coreControlCallbacks.callbackQuery("control:restart:confirm", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        await helpers.safeEditMessageText(ctx, `⚡ <b>Restarting bot...</b>\n\n` +
            `Executing: <code>pm2 restart ecosystem.config.cjs</code>\n\n` +
            `The bot will be back online in a few seconds.`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await auditLog.auditAdminAction(user.alias, "System: Full Restart", "PM2 restart initiated by admin");
        // Execute PM2 restart command
        const { exec } = await Promise.resolve().then(() => __importStar(require("child_process")));
        const { promisify } = await Promise.resolve().then(() => __importStar(require("util")));
        const execAsync = promisify(exec);
        // Execute restart in background
        setTimeout(async () => {
            try {
                await execAsync("pm2 restart ecosystem.config.cjs");
            }
            catch (error) {
                logger.logger.error("PM2 restart failed", { error });
            }
        }, 1000);
        await helpers.safeAnswerCallback(ctx, "✅ Restart command sent", false);
    }
    catch (error) {
        logger.logger.error("Failed to restart bot", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Restart failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
