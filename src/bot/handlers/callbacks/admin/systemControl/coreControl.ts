// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Core Control Callbacks
 * Handles: System control panel, reload config, restart bot
 * Callback prefixes: settings_menu:control, control:reload*, control:restart*
 */
import * as grammy from "grammy";
import * as logger from "../../../../../utils/logger";
import * as settingsManager from "../../../../../utils/settingsManager";
import * as auditLog from "../../../../../utils/auditLog";
import * as helpers from "../../shared/helpers";
import { BotContext } from "../../../../middleware/auth";
import { isContainerRestartEnabled, requestWorkerRestart } from "../../../../../utils/containerRestart";
export const coreControlCallbacks = new grammy.Composer<BotContext>();
/**
 * System Control Panel - reload config or restart bot
 */
coreControlCallbacks.callbackQuery("settings_menu:control", async (ctx) => {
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
        `• <b>Restart bot and worker</b> - Restart the bot and relay worker (brief downtime)\n` +
        `• <b>Toggle Maintenance</b> - Enable/disable maintenance mode\n` +
        `• <b>Content Restrictions</b> - Control who can send messages/media\n` +
        `• <b>Ratings Settings</b> - Configure media rating system\n` +
        `• <b>View Queue Stats</b> - Show message queue statistics`;
    await helpers.safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("🔄 Reload Config", "control:reload").text("Restart bot and worker", "control:restart")
            .row()
            .text("🛠️ Toggle Maintenance", "control:maintenance").text("🚫 Content Restrictions", "control:restrictions")
            .row()
            .text("📊 Ratings", "control:ratings").text("📊 Queue Stats", "control:queuestats")
            .row()
            .text("Back", "admin_menu:system").text("❌ Close", "settings_menu:close"),
    });
    await helpers.safeAnswerCallback(ctx);
});
/**
 * Reload config (refresh settings cache)
 */
coreControlCallbacks.callbackQuery("control:reload", async (ctx) => {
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
coreControlCallbacks.callbackQuery(["control:restart", "control:restart:system"], async (ctx) => {
    if (!helpers.hasAdminPermission(ctx.dbUser)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const target = isContainerRestartEnabled()
        ? "Docker will restart the bot and relay worker after they shut down."
        : "PM2 will restart the application processes.";
    await helpers.safeEditMessageText(ctx, `⚡ <b>Restart bot and worker</b>\n\n${target}\n\nConfirm restart?`, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("✅ Yes, Restart", "control:restart:confirm").style("danger")
            .text("Cancel", ctx.callbackQuery.data.endsWith(":system") ? "admin_menu:system" : "settings_menu:control"),
    });
    await helpers.safeAnswerCallback(ctx);
});

let restartRequested = false;

coreControlCallbacks.callbackQuery("control:restart:confirm", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    if (restartRequested) {
        await helpers.safeAnswerCallback(ctx, "A restart is already in progress.");
        return;
    }

    restartRequested = true;
    try {
        const containerRestart = isContainerRestartEnabled();
        await auditLog.auditAdminAction(
            user.alias, "System: Full Restart", containerRestart ? "Docker restart requested" : "PM2 restart requested"
        );
        if (containerRestart && await requestWorkerRestart() === 0) {
            restartRequested = false;
            await helpers.safeAnswerCallback(ctx, "No relay worker received the restart request.", true);
            return;
        }
        await helpers.safeEditMessageText(ctx, "⚡ Restart requested. Give the bot a moment to return.");
        await helpers.safeAnswerCallback(ctx, "Restart scheduled.");

        if (containerRestart) {
            setImmediate(() => process.kill(process.pid, "SIGTERM"));
            return;
        }
        const { execFile } = await import("node:child_process");
        execFile("pm2", ["restart", "ecosystem.config.cjs"], (error) => {
            if (error) {
                restartRequested = false;
                logger.logger.error("PM2 restart failed", { error });
            }
        });
    } catch (error) {
        restartRequested = false;
        logger.logger.error("Failed to restart bot", { error });
        await helpers.safeAnswerCallback(ctx, "❌ Restart request failed.", true);
    }
});
