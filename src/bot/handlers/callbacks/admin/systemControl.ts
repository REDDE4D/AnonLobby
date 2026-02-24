/**
 * System Control Callbacks
 * Extracted from adminMenuCallbacks.ts
 * Handles system operations: restart, reload config, maintenance mode, queue stats
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { settingsManager } from "../../../../utils/settingsManager";
import { updateSetting } from "../../../services/settingsService";
import { auditAdminAction } from "../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";

export const systemControlCallbacks = new Composer<BotContext>();

/**
 * System Control Panel - reload config or restart bot
 */
systemControlCallbacks.callbackQuery("settings_menu:control", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const stats = settingsManager.getStats();

  const message =
    `🔄 <b>System Control</b>\n\n` +
    `<b>Settings Cache:</b>\n` +
    `• Cached settings: ${stats.cachedSettings}\n` +
    `• Last refresh: ${
      stats.lastRefresh ? new Date(stats.lastRefresh).toLocaleString() : "Never"
    }\n` +
    `• Auto-refresh: ${
      stats.isAutoRefreshing ? "✅ Active" : "❌ Inactive"
    }\n\n` +
    `<b>Available Actions:</b>\n` +
    `• <b>Reload Config</b> - Refresh settings cache without downtime\n` +
    `• <b>Full Restart</b> - Restart bot process via PM2 (brief downtime)\n` +
    `• <b>Toggle Maintenance</b> - Enable/disable maintenance mode\n` +
    `• <b>Content Restrictions</b> - Control who can send messages/media\n` +
    `• <b>Ratings Settings</b> - Configure media rating system\n` +
    `• <b>View Queue Stats</b> - Show message queue statistics`;

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard()
      .text("🔄 Reload Config", "control:reload").text("⚡ Full Restart", "control:restart")
      .row()
      .text("🛠️ Toggle Maintenance", "control:maintenance").text("🚫 Content Restrictions", "control:restrictions")
      .row()
      .text("📊 Ratings", "control:ratings").text("📊 Queue Stats", "control:queuestats")
      .row()
      .text("⬅️ Back to Menu", "settings_menu:back").text("❌ Close", "settings_menu:close"),
  });

  await safeAnswerCallback(ctx);
});

/**
 * Reload config (refresh settings cache)
 */
systemControlCallbacks.callbackQuery("control:reload", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      "System: Config Reloaded",
      "Settings cache refreshed from database"
    );

    await safeAnswerCallback(ctx, "✅ Config reloaded successfully", false);

    // Refresh the control panel view
    const stats = settingsManager.getStats();

    await safeEditMessageText(
      ctx,
      `🔄 <b>Config Reloaded Successfully</b>\n\n` +
        `<b>Settings Cache:</b>\n` +
        `• Cached settings: ${stats.cachedSettings}\n` +
        `• Last refresh: ${new Date(stats.lastRefresh!).toLocaleString()}\n` +
        `• Auto-refresh: ${
          stats.isAutoRefreshing ? "✅ Active" : "❌ Inactive"
        }`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      }
    );
  } catch (error) {
    logger.error("Failed to reload config", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Reload failed: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
      true
    );
  }
});

/**
 * Full restart via PM2
 */
systemControlCallbacks.callbackQuery("control:restart", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    `⚡ <b>Full Restart</b>\n\n` +
      `⚠️ This will restart the bot process via PM2.\n` +
      `There will be a brief downtime (5-10 seconds).\n\n` +
      `Are you sure you want to restart the bot?`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("✅ Yes, Restart", "control:restart:confirm").style("danger").text("❌ Cancel", "settings_menu:control")
        .row()
        .text("🔒 Close", "settings_menu:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Confirm full restart
 */
systemControlCallbacks.callbackQuery("control:restart:confirm", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    await safeEditMessageText(
      ctx,
      `⚡ <b>Restarting bot...</b>\n\n` +
        `Executing: <code>pm2 restart ecosystem.config.cjs</code>\n\n` +
        `The bot will be back online in a few seconds.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      }
    );

    await auditAdminAction(
      user.alias!,
      "System: Full Restart",
      "PM2 restart initiated by admin"
    );

    // Execute PM2 restart command
    const { exec } = await import("child_process");
    const { promisify } = await import("util");
    const execAsync = promisify(exec);

    // Execute restart in background
    setTimeout(async () => {
      try {
        await execAsync("pm2 restart ecosystem.config.cjs");
      } catch (error) {
        logger.error("PM2 restart failed", { error });
      }
    }, 1000);

    await safeAnswerCallback(ctx, "✅ Restart command sent", false);
  } catch (error) {
    logger.error("Failed to restart bot", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Restart failed: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
      true
    );
  }
});

/**
 * Maintenance Mode Panel
 * Shows current status or duration selection based on state
 */
systemControlCallbacks.callbackQuery("control:maintenance", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getMaintenanceStatus } = await import("../../../services/maintenanceService");
    const status = getMaintenanceStatus();

    if (status.isActive) {
      // Show current status + management controls
      let message = "🛠️ <b>Maintenance Mode Active</b>\n\n";

      // Status info
      message += `<b>Status:</b> ⚠️ Active\n`;
      message += `<b>Reason:</b> ${status.reason}\n`;

      if (status.endTime) {
        const remaining = Math.max(0, status.endTime.getTime() - Date.now());
        const minutes = Math.ceil(remaining / 60000);

        if (minutes > 0) {
          if (minutes >= 60) {
            const hours = Math.floor(minutes / 60);
            const mins = minutes % 60;
            message += `<b>Remaining:</b> ${hours}h ${mins}m\n`;
          } else {
            message += `<b>Remaining:</b> ${minutes} minute${minutes !== 1 ? "s" : ""}\n`;
          }
          message += `<b>End time:</b> ${status.endTime.toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
          })}\n`;
        } else {
          message += `<b>Status:</b> Ending soon...\n`;
        }
      } else {
        message += `<b>Duration:</b> Indefinite\n`;
      }

      message += `<b>Users notified:</b> ${status.messageCount}\n`;

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("+15min", "maintenance:extend:15").text("+30min", "maintenance:extend:30").text("+1hr", "maintenance:extend:60")
          .row()
          .text("-15min", "maintenance:reduce:15").text("-30min", "maintenance:reduce:30")
          .row()
          .text("📝 Edit Reason", "maintenance:edit_reason").text("🔄 Update Now", "maintenance:update_now")
          .row()
          .text("🛑 End Maintenance", "maintenance:end")
          .row()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      });
    } else {
      // Show duration selection to start maintenance
      const message =
        "🛠️ <b>Enable Maintenance Mode</b>\n\n" +
        "Select a duration for maintenance mode:\n\n" +
        "• All user messages will be blocked (mods/admins can still send)\n" +
        "• Queue jobs will be paused until maintenance ends\n" +
        "• All users will receive a notification\n\n" +
        "<i>Click a duration to start immediately, or set a custom reason first.</i>";

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("15 minutes", "maintenance:start:15").text("30 minutes", "maintenance:start:30").text("1 hour", "maintenance:start:60")
          .row()
          .text("2 hours", "maintenance:start:120").text("4 hours", "maintenance:start:240").text("Custom...", "maintenance:custom_duration")
          .row()
          .text("📝 Set Reason First", "maintenance:set_reason_first")
          .row()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      });
    }

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to show maintenance panel", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Start maintenance with preset duration
 */
systemControlCallbacks.callbackQuery(/^maintenance:start:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  if (!match) return;

  const duration = parseInt(match[1], 10);

  try {
    const { startMaintenance } = await import("../../../services/maintenanceService");

    // Use default reason or check for custom reason in session
    const reason = "System maintenance";

    await safeEditMessageText(
      ctx,
      `🛠️ <b>Starting Maintenance Mode...</b>\n\n` +
        `Duration: ${duration >= 60 ? `${Math.floor(duration / 60)}h ${duration % 60}m` : `${duration} minutes`}\n` +
        `Reason: ${reason}\n\n` +
        `<i>Notifying all users...</i>`,
      { parse_mode: "HTML" }
    );

    const stats = await startMaintenance(reason, duration, user.telegram_id, user.alias!);

    await safeEditMessageText(
      ctx,
      `✅ <b>Maintenance Mode Started</b>\n\n` +
        `Duration: ${duration >= 60 ? `${Math.floor(duration / 60)}h ${duration % 60}m` : `${duration} minutes`}\n` +
        `Reason: ${reason}\n\n` +
        `<b>Notifications sent:</b> ${stats.sent}\n` +
        `<b>Failed:</b> ${stats.failed}`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("🛠️ Manage Maintenance", "control:maintenance")
          .row()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      }
    );

    await safeAnswerCallback(ctx, "✅ Maintenance started", false);
  } catch (error) {
    logger.error("Failed to start maintenance", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Helper function to display the maintenance status panel
 */
async function displayMaintenancePanel(ctx: BotContext): Promise<void> {
  const { getMaintenanceStatus } = await import("../../../services/maintenanceService");
  const status = getMaintenanceStatus();

  let message = "🛠️ <b>Maintenance Mode Active</b>\n\n";

  message += `<b>Status:</b> ⚠️ Active\n`;
  message += `<b>Reason:</b> ${status.reason}\n`;

  if (status.endTime) {
    const remaining = Math.max(0, status.endTime.getTime() - Date.now());
    const minutes = Math.ceil(remaining / 60000);

    if (minutes > 0) {
      if (minutes >= 60) {
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        message += `<b>Remaining:</b> ${hours}h ${mins}m\n`;
      } else {
        message += `<b>Remaining:</b> ${minutes} minute${minutes !== 1 ? "s" : ""}\n`;
      }
      message += `<b>End time:</b> ${status.endTime.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })}\n`;
    } else {
      message += `<b>Status:</b> Ending soon...\n`;
    }
  } else {
    message += `<b>Duration:</b> Indefinite\n`;
  }

  message += `<b>Users notified:</b> ${status.messageCount}\n`;

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard()
      .text("+15min", "maintenance:extend:15").text("+30min", "maintenance:extend:30").text("+1hr", "maintenance:extend:60")
      .row()
      .text("-15min", "maintenance:reduce:15").text("-30min", "maintenance:reduce:30")
      .row()
      .text("📝 Edit Reason", "maintenance:edit_reason").text("🔄 Update Now", "maintenance:update_now")
      .row()
      .text("🛑 End Maintenance", "maintenance:end")
      .row()
      .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
  });
}

/**
 * Extend maintenance duration
 */
systemControlCallbacks.callbackQuery(/^maintenance:extend:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  if (!match) return;

  const minutes = parseInt(match[1], 10);

  try {
    const { extendMaintenance } = await import("../../../services/maintenanceService");

    await extendMaintenance(minutes, user.telegram_id, user.alias!);

    await safeAnswerCallback(ctx, `✅ Extended by ${minutes} minutes`, false);

    // Refresh the maintenance panel
    await displayMaintenancePanel(ctx);
  } catch (error) {
    logger.error("Failed to extend maintenance", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Reduce maintenance duration
 */
systemControlCallbacks.callbackQuery(/^maintenance:reduce:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  if (!match) return;

  const minutes = parseInt(match[1], 10);

  try {
    const { reduceMaintenance, endMaintenance } = await import("../../../services/maintenanceService");

    const shouldEnd = await reduceMaintenance(minutes, user.telegram_id, user.alias!);

    if (shouldEnd) {
      await endMaintenance(user.telegram_id, user.alias!);
      await safeAnswerCallback(ctx, "✅ Maintenance ended (time expired)", false);

      await safeEditMessageText(
        ctx,
        `✅ <b>Maintenance Mode Ended</b>\n\n` +
          `The reduced time put the end time in the past.\n` +
          `Maintenance has been automatically ended.`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard()
            .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        }
      );
    } else {
      await safeAnswerCallback(ctx, `✅ Reduced by ${minutes} minutes`, false);

      // Refresh the maintenance panel
      await displayMaintenancePanel(ctx);
    }
  } catch (error) {
    logger.error("Failed to reduce maintenance", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * End maintenance mode
 */
systemControlCallbacks.callbackQuery("maintenance:end", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { endMaintenance } = await import("../../../services/maintenanceService");

    await safeEditMessageText(
      ctx,
      `🛠️ <b>Ending Maintenance Mode...</b>\n\n` +
        `<i>Notifying all users that the bot is back online...</i>`,
      { parse_mode: "HTML" }
    );

    const notifiedCount = await endMaintenance(user.telegram_id, user.alias!);

    await safeEditMessageText(
      ctx,
      `✅ <b>Maintenance Mode Ended</b>\n\n` +
        `The bot is back to normal operation.\n\n` +
        `<b>Users notified:</b> ${notifiedCount}`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      }
    );

    await safeAnswerCallback(ctx, "✅ Maintenance ended", false);
  } catch (error) {
    logger.error("Failed to end maintenance", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Send manual update to all maintenance messages
 */
systemControlCallbacks.callbackQuery("maintenance:update_now", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { updateMaintenanceMessages } = await import("../../../services/maintenanceService");

    const updatedCount = await updateMaintenanceMessages();

    await safeAnswerCallback(ctx, `✅ Updated ${updatedCount} messages`, false);
  } catch (error) {
    logger.error("Failed to update maintenance messages", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Set reason before starting maintenance - prompts for text input
 */
systemControlCallbacks.callbackQuery("maintenance:set_reason_first", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { addMaintenanceReasonSession } = await import("../../textInput/maintenanceTextHandler");

    addMaintenanceReasonSession(user.telegram_id, "set_before_start");

    await safeEditMessageText(
      ctx,
      `📝 <b>Set Maintenance Reason</b>\n\n` +
        `Please type the reason for maintenance that will be shown to users.\n\n` +
        `<i>Example: "Server upgrade in progress" or "Database maintenance"</i>\n\n` +
        `Maximum 500 characters.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("❌ Cancel", "control:maintenance"),
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to set up reason input", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Edit reason during active maintenance - prompts for text input
 */
systemControlCallbacks.callbackQuery("maintenance:edit_reason", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { addMaintenanceReasonSession } = await import("../../textInput/maintenanceTextHandler");

    addMaintenanceReasonSession(user.telegram_id, "edit_during_maintenance");

    const { getMaintenanceStatus } = await import("../../../services/maintenanceService");
    const status = getMaintenanceStatus();

    await safeEditMessageText(
      ctx,
      `📝 <b>Edit Maintenance Reason</b>\n\n` +
        `Current reason: <i>${status.reason}</i>\n\n` +
        `Type the new reason for maintenance.\n\n` +
        `Maximum 500 characters.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("❌ Cancel", "control:maintenance"),
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to set up reason edit", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Custom duration input - prompts for text input
 */
systemControlCallbacks.callbackQuery("maintenance:custom_duration", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { addMaintenanceDurationSession } = await import("../../textInput/maintenanceTextHandler");

    addMaintenanceDurationSession(user.telegram_id);

    await safeEditMessageText(
      ctx,
      `⏱️ <b>Custom Duration</b>\n\n` +
        `Enter the maintenance duration in minutes.\n\n` +
        `<i>Examples: 45, 90, 180</i>\n\n` +
        `Enter <code>0</code> for indefinite maintenance (no auto-end).`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("❌ Cancel", "control:maintenance"),
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to set up custom duration input", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Start maintenance with custom reason and preset duration
 */
systemControlCallbacks.callbackQuery(/^maintenance:start_with_reason:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  if (!match) return;

  const duration = parseInt(match[1], 10);

  try {
    const { getPendingCustomReason, clearPendingCustomReason } =
      await import("../../textInput/maintenanceTextHandler");
    const { startMaintenance } = await import("../../../services/maintenanceService");

    // Get custom reason (set earlier via "Set Reason First")
    const reason = getPendingCustomReason(user.telegram_id) || "System maintenance";
    clearPendingCustomReason(user.telegram_id);

    const durationDisplay =
      duration >= 60
        ? `${Math.floor(duration / 60)}h ${duration % 60}m`
        : `${duration} minutes`;

    await safeEditMessageText(
      ctx,
      `🛠️ <b>Starting Maintenance Mode...</b>\n\n` +
        `Duration: ${durationDisplay}\n` +
        `Reason: ${reason}\n\n` +
        `<i>Notifying all users...</i>`,
      { parse_mode: "HTML" }
    );

    const stats = await startMaintenance(reason, duration, user.telegram_id, user.alias!);

    await safeEditMessageText(
      ctx,
      `✅ <b>Maintenance Mode Started</b>\n\n` +
        `Duration: ${durationDisplay}\n` +
        `Reason: ${reason}\n\n` +
        `<b>Notifications sent:</b> ${stats.sent}\n` +
        `<b>Failed:</b> ${stats.failed}`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("🛠️ Manage Maintenance", "control:maintenance")
          .row()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      }
    );

    await safeAnswerCallback(ctx, "✅ Maintenance started", false);
  } catch (error) {
    logger.error("Failed to start maintenance with custom reason", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Custom duration with custom reason - prompts for text input
 */
systemControlCallbacks.callbackQuery("maintenance:custom_duration_with_reason", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { addMaintenanceDurationSession } = await import("../../textInput/maintenanceTextHandler");

    addMaintenanceDurationSession(user.telegram_id);

    await safeEditMessageText(
      ctx,
      `⏱️ <b>Custom Duration</b>\n\n` +
        `Enter the maintenance duration in minutes.\n\n` +
        `<i>Examples: 45, 90, 180</i>\n\n` +
        `Enter <code>0</code> for indefinite maintenance (no auto-end).`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("❌ Cancel", "control:maintenance"),
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to set up custom duration with reason input", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Content Restrictions Panel
 */
systemControlCallbacks.callbackQuery("control:restrictions", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../services/settingsService");
    const messagesRestricted = (await getSetting("messages_restricted"))?.value === true;
    const mediaRestricted = (await getSetting("media_restricted"))?.value === true;

    const message =
      `🚫 <b>Content Restrictions</b>\n\n` +
      `<b>Messages Restricted:</b> ${messagesRestricted ? "🔒 Enabled" : "✅ Disabled"}\n` +
      (messagesRestricted
        ? `Only mods, admins, and whitelisted users can send text messages.\n\n`
        : `All users can send text messages.\n\n`) +
      `<b>Media Restricted:</b> ${mediaRestricted ? "🔒 Enabled" : "✅ Disabled"}\n` +
      (mediaRestricted
        ? `Only mods, admins, and whitelisted users can send photos/videos.\n\n`
        : `All users can send photos/videos.\n\n`) +
      `<i>When enabled, restrictions only apply to normal users.\n` +
      `Mods, admins, and whitelisted users are always exempt.</i>\n\n` +
      `<i>Use for temporary lockdowns or special events.</i>`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text(`${messagesRestricted ? "✅ Enable" : "🔒 Disable"} Messages`, "control:toggle_messages")
        .row()
        .text(`${mediaRestricted ? "✅ Enable" : "🔒 Disable"} Media`, "control:toggle_media")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to load content restrictions", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Toggle messages restriction
 */
systemControlCallbacks.callbackQuery("control:toggle_messages", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../services/settingsService");
    const messagesSetting = await getSetting("messages_restricted");

    if (!messagesSetting) {
      await safeAnswerCallback(ctx, "❌ Setting not found", true);
      return;
    }

    const currentValue = messagesSetting.value === true;
    const newValue = !currentValue;

    await updateSetting("messages_restricted", newValue, user.telegram_id);
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      `Messages Restriction: ${newValue ? "Enabled" : "Disabled"}`,
      newValue
        ? "Only mods/admins/whitelist can send text messages"
        : "All users can send text messages"
    );

    await safeAnswerCallback(
      ctx,
      `${newValue ? "🔒" : "✅"} Messages ${newValue ? "restricted" : "unrestricted"}`,
      false
    );

    // Refresh restrictions panel
    const mediaRestricted = (await getSetting("media_restricted"))?.value === true;

    await safeEditMessageText(
      ctx,
      `🚫 <b>Content Restrictions</b>\n\n` +
        `<b>Messages Restricted:</b> ${newValue ? "🔒 Enabled" : "✅ Disabled"}\n` +
        (newValue
          ? `Only mods, admins, and whitelisted users can send text messages.\n\n`
          : `All users can send text messages.\n\n`) +
        `<b>Media Restricted:</b> ${mediaRestricted ? "🔒 Enabled" : "✅ Disabled"}\n` +
        (mediaRestricted
          ? `Only mods, admins, and whitelisted users can send photos/videos.\n\n`
          : `All users can send photos/videos.\n\n`) +
        `<i>When enabled, restrictions only apply to normal users.\n` +
        `Mods, admins, and whitelisted users are always exempt.</i>\n\n` +
        `<i>Use for temporary lockdowns or special events.</i>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text(`${newValue ? "✅ Enable" : "🔒 Disable"} Messages`, "control:toggle_messages")
          .row()
          .text(`${mediaRestricted ? "✅ Enable" : "🔒 Disable"} Media`, "control:toggle_media")
          .row()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      }
    );
  } catch (error) {
    logger.error("Failed to toggle messages restriction", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Toggle media restriction
 */
systemControlCallbacks.callbackQuery("control:toggle_media", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../services/settingsService");
    const mediaSetting = await getSetting("media_restricted");

    if (!mediaSetting) {
      await safeAnswerCallback(ctx, "❌ Setting not found", true);
      return;
    }

    const currentValue = mediaSetting.value === true;
    const newValue = !currentValue;

    await updateSetting("media_restricted", newValue, user.telegram_id);
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      `Media Restriction: ${newValue ? "Enabled" : "Disabled"}`,
      newValue
        ? "Only mods/admins/whitelist can send media"
        : "All users can send media"
    );

    await safeAnswerCallback(
      ctx,
      `${newValue ? "🔒" : "✅"} Media ${newValue ? "restricted" : "unrestricted"}`,
      false
    );

    // Refresh restrictions panel
    const messagesRestricted = (await getSetting("messages_restricted"))?.value === true;

    await safeEditMessageText(
      ctx,
      `🚫 <b>Content Restrictions</b>\n\n` +
        `<b>Messages Restricted:</b> ${messagesRestricted ? "🔒 Enabled" : "✅ Disabled"}\n` +
        (messagesRestricted
          ? `Only mods, admins, and whitelisted users can send text messages.\n\n`
          : `All users can send text messages.\n\n`) +
        `<b>Media Restricted:</b> ${newValue ? "🔒 Enabled" : "✅ Disabled"}\n` +
        (newValue
          ? `Only mods, admins, and whitelisted users can send photos/videos.\n\n`
          : `All users can send photos/videos.\n\n`) +
        `<i>When enabled, restrictions only apply to normal users.\n` +
        `Mods, admins, and whitelisted users are always exempt.</i>\n\n` +
        `<i>Use for temporary lockdowns or special events.</i>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text(`${messagesRestricted ? "✅ Enable" : "🔒 Disable"} Messages`, "control:toggle_messages")
          .row()
          .text(`${newValue ? "✅ Enable" : "🔒 Disable"} Media`, "control:toggle_media")
          .row()
          .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
      }
    );
  } catch (error) {
    logger.error("Failed to toggle media restriction", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Media Ratings Settings Panel
 */
systemControlCallbacks.callbackQuery("control:ratings", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../services/settingsService");
    const ratingsEnabled = (await getSetting("media_ratings_enabled"))?.value === true;
    const likePoints = (await getSetting("rating_like_reputation_points"))?.value || 1;
    const dislikePoints = (await getSetting("rating_dislike_reputation_points"))?.value || -1;

    const message =
      `📊 <b>Media Rating System</b>\n\n` +
      `<b>Status:</b> ${ratingsEnabled ? "✅ Enabled" : "❌ Disabled"}\n\n` +
      (ratingsEnabled
        ? `Users can rate media with interactive buttons:\n` +
          `• 👍 Like: +${likePoints} reputation to sender\n` +
          `• 👎 Dislike: ${dislikePoints} reputation to sender\n` +
          `• 🚩 Flag: Report to moderators\n\n` +
          `<b>Features:</b>\n` +
          `• Counts displayed on buttons (e.g. "👍 42")\n` +
          `• Users can change their rating\n` +
          `• Self-rating is prevented\n` +
          `• All relayed copies update instantly\n\n`
        : `When enabled, rating buttons will appear on all media messages.\n\n`) +
      `<i>Buttons only appear on media (photos, videos, documents, audio, animations).\n` +
      `Text messages do not display rating buttons.</i>`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text(`${ratingsEnabled ? "❌ Disable" : "✅ Enable"} Ratings`, "control:toggle_ratings")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to load ratings settings", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Toggle media ratings feature
 */
systemControlCallbacks.callbackQuery("control:toggle_ratings", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../services/settingsService");
    const ratingsSetting = await getSetting("media_ratings_enabled");

    if (!ratingsSetting) {
      await safeAnswerCallback(ctx, "❌ Setting not found", true);
      return;
    }

    const currentValue = ratingsSetting.value === true;
    const newValue = !currentValue;

    await updateSetting("media_ratings_enabled", newValue, user.telegram_id);
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      `Media Ratings: ${newValue ? "Enabled" : "Disabled"}`,
      newValue
        ? "Users can rate media with 👍👎🚩 buttons"
        : "Rating buttons disabled on media"
    );

    await safeAnswerCallback(
      ctx,
      `${newValue ? "✅" : "❌"} Media ratings ${newValue ? "enabled" : "disabled"}`,
      false
    );

    // Refresh the ratings panel to show new status
    const likePoints = (await getSetting("rating_like_reputation_points"))?.value || 1;
    const dislikePoints = (await getSetting("rating_dislike_reputation_points"))?.value || -1;

    const message =
      `📊 <b>Media Rating System</b>\n\n` +
      `<b>Status:</b> ${newValue ? "✅ Enabled" : "❌ Disabled"}\n\n` +
      (newValue
        ? `Users can rate media with interactive buttons:\n` +
          `• 👍 Like: +${likePoints} reputation to sender\n` +
          `• 👎 Dislike: ${dislikePoints} reputation to sender\n` +
          `• 🚩 Flag: Report to moderators\n\n` +
          `<b>Features:</b>\n` +
          `• Counts displayed on buttons (e.g. "👍 42")\n` +
          `• Users can change their rating\n` +
          `• Self-rating is prevented\n` +
          `• All relayed copies update instantly\n\n`
        : `When enabled, rating buttons will appear on all media messages.\n\n`) +
      `<i>Buttons only appear on media (photos, videos, documents, audio, animations).\n` +
      `Text messages do not display rating buttons.</i>`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text(`${newValue ? "❌ Disable" : "✅ Enable"} Ratings`, "control:toggle_ratings")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });
  } catch (error) {
    logger.error("Failed to toggle media ratings", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Show queue stats
 */
systemControlCallbacks.callbackQuery("control:queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedBullMQStats } = await import(
    "../../../services/bullmqStatsAggregator"
  );
  const { formatBullMQStatsMessage } = await import("../shared/utilities");

  try {
    const stats = await getAggregatedBullMQStats();
    const message = formatBullMQStatsMessage(stats as any);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("🔄 Refresh", "control:queuestats:refresh")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to get queue stats", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Refresh queue stats
 */
systemControlCallbacks.callbackQuery("control:queuestats:refresh", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedBullMQStats } = await import(
    "../../../services/bullmqStatsAggregator"
  );
  const { formatBullMQStatsMessage } = await import("../shared/utilities");

  try {
    const stats = await getAggregatedBullMQStats();
    const message = formatBullMQStatsMessage(stats as any);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("🔄 Refresh", "control:queuestats:refresh")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });

    await safeAnswerCallback(ctx, "🔄 Refreshed", false);
  } catch (error) {
    logger.error("Failed to refresh queue stats", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});
