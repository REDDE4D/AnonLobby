import { Composer, Markup } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import {
  getSettingsByCategory,
  updateSetting,
  formatSettingValueForDisplay,
} from "../../services/settingsService";
import { settingsManager } from "../../../utils/settingsManager";
import { SettingCategory } from "../../../types/database";
import { auditAdminAction } from "../../../utils/auditLog";

export const adminMenuCallbacks = new Composer<BotContext>();

/**
 * Safely answer a callback query, handling timeout errors gracefully
 */
async function safeAnswerCallback(
  ctx: BotContext,
  text?: string,
  showAlert = false
): Promise<void> {
  try {
    await ctx.answerCbQuery(text, { show_alert: showAlert });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (
      errorMessage.includes("query is too old") ||
      errorMessage.includes("query ID is invalid")
    ) {
      logger.debug("Callback query expired, skipping answer");
      return;
    }
    throw error;
  }
}

// Session storage for setting editing
interface SettingEditSession {
  key: string;
  category: SettingCategory;
  currentValue: any;
}
const settingEditSessions = new LRUCache<number, SettingEditSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

settingEditSessions.startAutoCleanup();

/**
 * Close admin menu
 */
adminMenuCallbacks.action("admin_menu:close", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    await ctx.deleteMessage();
  } catch (error) {
    // Message might already be deleted
    logger.debug("Failed to delete menu message", { error });
  }

  await safeAnswerCallback(ctx, "Menu closed");
});

/**
 * Category view handlers - show settings in each category
 */
const categoryHandlers = [
  "quotas",
  "moderation",
  "relay",
  "aliases",
  "rate_limits",
  "system",
] as const;

for (const category of categoryHandlers) {
  adminMenuCallbacks.action(`admin_menu:${category}`, async (ctx) => {
    const user = ctx.dbUser!;

    if (user.role !== "admin") {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    const settings = await getSettingsByCategory(category as SettingCategory);

    if (settings.length === 0) {
      await safeAnswerCallback(ctx, "No settings found");
      return;
    }

    // Build category display message
    const categoryNames: Record<string, string> = {
      quotas: "⚙️ Quota Settings",
      moderation: "🛡️ Moderation Settings",
      relay: "📨 Relay Settings",
      aliases: "👤 Alias Settings",
      rate_limits: "⚡ Rate Limit Settings",
      system: "🔧 System Settings",
    };

    let message = `<b>${categoryNames[category]}</b>\n\n`;

    // Build inline keyboard with edit buttons
    const buttons: any[][] = [];

    for (const setting of settings) {
      const displayValue = formatSettingValueForDisplay(setting);
      const label = setting.key
        .split("_")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");

      message += `<b>${label}:</b> ${displayValue}\n`;
      message += `<i>${setting.description}</i>\n\n`;

      buttons.push([
        Markup.button.callback(
          `✏️ Edit ${label}`,
          `edit_setting:${setting.key}`
        ),
      ]);
    }

    // Add back button
    buttons.push([
      Markup.button.callback("⬅️ Back to Menu", "admin_menu:back"),
    ]);

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  });
}

/**
 * Back to main admin menu
 */
adminMenuCallbacks.action("admin_menu:back", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback("⚙️ Quota Settings", "admin_menu:quotas"),
      Markup.button.callback("🛡️ Moderation", "admin_menu:moderation"),
    ],
    [
      Markup.button.callback("📨 Relay Settings", "admin_menu:relay"),
      Markup.button.callback("👤 Alias Settings", "admin_menu:aliases"),
    ],
    [
      Markup.button.callback("⚡ Rate Limits", "admin_menu:rate_limits"),
      Markup.button.callback("🔧 System", "admin_menu:system"),
    ],
    [
      Markup.button.callback("📋 View Warnings", "admin_menu:warnings"),
      Markup.button.callback("🔄 System Control", "admin_menu:control"),
    ],
    [Markup.button.callback("❌ Close Menu", "admin_menu:close")],
  ]);

  await ctx.editMessageText(
    "🎛️ <b>Admin Control Panel</b>\n\n" +
      "Select a category to manage bot settings and operations:\n\n" +
      "⚙️ <b>Quota Settings</b> - Media requirements and time windows\n" +
      "🛡️ <b>Moderation</b> - Auto-ban thresholds and mute durations\n" +
      "📨 <b>Relay Settings</b> - Message batching and parallel processing\n" +
      "👤 <b>Alias Settings</b> - Length limits and banned words\n" +
      "⚡ <b>Rate Limits</b> - User rate limits and pagination\n" +
      "🔧 <b>System</b> - Maintenance mode and cache settings\n" +
      "📋 <b>View Warnings</b> - Browse and manage all user warnings\n" +
      "🔄 <b>System Control</b> - Reload config or restart bot",
    {
      parse_mode: "HTML",
      reply_markup: keyboard.reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Edit setting - show current value and prompt for new value
 */
adminMenuCallbacks.action(/^edit_setting:(.+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const key = ctx.match[1];

  const { getSetting } = await import("../../services/settingsService");
  const setting = await getSetting(key);

  if (!setting) {
    await safeAnswerCallback(ctx, "❌ Setting not found");
    return;
  }

  // Store session for text input handling
  settingEditSessions.set(user.telegram_id, {
    key: setting.key,
    category: setting.category,
    currentValue: setting.value,
  });

  const label = setting.key
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

  const displayValue = formatSettingValueForDisplay(setting);

  let constraints = "";
  if (setting.min_value !== null || setting.max_value !== null) {
    constraints = `\n<b>Valid range:</b> ${setting.min_value ?? "any"} to ${
      setting.max_value ?? "any"
    }`;
  }

  const message =
    `<b>Edit ${label}</b>\n\n` +
    `<b>Current value:</b> ${displayValue}\n` +
    `<b>Type:</b> ${setting.type}${constraints}\n\n` +
    `<i>${setting.description}</i>\n\n` +
    `Send the new value as your next message, or use the buttons below:`;

  const buttons: any[][] = [];

  // Add special buttons for boolean settings
  if (setting.type === "boolean") {
    buttons.push([
      Markup.button.callback("✅ Enable", `set_setting:${key}:true`),
      Markup.button.callback("❌ Disable", `set_setting:${key}:false`),
    ]);
  }

  // Add cancel button
  buttons.push([
    Markup.button.callback("❌ Cancel", `admin_menu:${setting.category}`),
  ]);

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Set setting value (from button click)
 */
adminMenuCallbacks.action(/^set_setting:([^:]+):(.+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const key = ctx.match[1];
  const value = ctx.match[2];

  try {
    // Parse the value based on type
    let parsedValue: any;
    if (value === "true" || value === "false") {
      parsedValue = value === "true";
    } else if (!isNaN(Number(value))) {
      parsedValue = Number(value);
    } else {
      parsedValue = value;
    }

    await updateSetting(key, parsedValue, user.telegram_id);

    // Refresh settings manager cache
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      `Setting Updated: ${key}`,
      `New value: ${parsedValue}`
    );

    await safeAnswerCallback(ctx, "✅ Setting updated successfully");

    // Show success message
    await ctx.editMessageText(
      `✅ <b>Setting Updated</b>\n\n` +
        `<b>${key}:</b> ${parsedValue}\n\n` +
        `Use /admin to return to the menu.`,
      { parse_mode: "HTML" }
    );
  } catch (error) {
    logger.error("Failed to update setting", { key, value, error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed to update: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
      true
    );
  }
});

/**
 * Handle text input for setting values
 * This is registered as a text handler in the main bot
 */
export function getSettingEditSession(
  telegramId: number
): SettingEditSession | undefined {
  return settingEditSessions.get(telegramId);
}

export function clearSettingEditSession(telegramId: number): void {
  settingEditSessions.delete(telegramId);
}

/**
 * System Control Panel - reload config or restart bot
 */
adminMenuCallbacks.action("admin_menu:control", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { settingsManager } = await import("../../../utils/settingsManager");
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
    `• <b>View Queue Stats</b> - Show message queue statistics`;

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback("🔄 Reload Config", "control:reload"),
        Markup.button.callback("⚡ Full Restart", "control:restart"),
      ],
      [
        Markup.button.callback("🛠️ Toggle Maintenance", "control:maintenance"),
        Markup.button.callback("📊 Queue Stats", "control:queuestats"),
      ],
      [Markup.button.callback("⬅️ Back to Menu", "admin_menu:back")],
    ]).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Reload config (refresh settings cache)
 */
adminMenuCallbacks.action("control:reload", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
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

    await ctx.editMessageText(
      `🔄 <b>System Control</b>\n\n` +
        `✅ <b>Config Reloaded Successfully</b>\n\n` +
        `<b>Settings Cache:</b>\n` +
        `• Cached settings: ${stats.cachedSettings}\n` +
        `• Last refresh: ${new Date(stats.lastRefresh!).toLocaleString()}\n` +
        `• Auto-refresh: ${
          stats.isAutoRefreshing ? "✅ Active" : "❌ Inactive"
        }`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("⬅️ Back", "admin_menu:control")],
        ]).reply_markup,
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
adminMenuCallbacks.action("control:restart", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await ctx.editMessageText(
    `⚡ <b>Full Restart</b>\n\n` +
      `⚠️ This will restart the bot process via PM2.\n` +
      `There will be a brief downtime (5-10 seconds).\n\n` +
      `Are you sure you want to restart the bot?`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("✅ Yes, Restart", "control:restart:confirm"),
          Markup.button.callback("❌ Cancel", "admin_menu:control"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Confirm full restart
 */
adminMenuCallbacks.action("control:restart:confirm", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    await ctx.editMessageText(
      `⚡ <b>Restarting bot...</b>\n\n` +
        `Executing: <code>pm2 restart NutHouse</code>\n\n` +
        `The bot will be back online in a few seconds.`,
      { parse_mode: "HTML" }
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
        await execAsync("pm2 restart NutHouse");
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
 * Toggle maintenance mode
 */
adminMenuCallbacks.action("control:maintenance", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../services/settingsService");
    const maintenanceSetting = await getSetting("maintenance_mode");

    if (!maintenanceSetting) {
      await safeAnswerCallback(ctx, "❌ Maintenance setting not found", true);
      return;
    }

    const currentValue = maintenanceSetting.value === true;
    const newValue = !currentValue;

    await updateSetting("maintenance_mode", newValue, user.telegram_id);
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      `Maintenance Mode: ${newValue ? "Enabled" : "Disabled"}`,
      newValue
        ? "Bot will block media processing"
        : "Bot will accept media normally"
    );

    await safeAnswerCallback(
      ctx,
      `${newValue ? "🛠️" : "✅"} Maintenance mode ${
        newValue ? "enabled" : "disabled"
      }`,
      false
    );

    // Refresh control panel
    await ctx.editMessageText(
      `🛠️ <b>Maintenance Mode ${newValue ? "Enabled" : "Disabled"}</b>\n\n` +
        `Status: ${
          newValue
            ? "⚠️ Active - Media processing blocked"
            : "✅ Normal operation"
        }\n\n` +
        `Use /admin to return to the menu.`,
      { parse_mode: "HTML" }
    );
  } catch (error) {
    logger.error("Failed to toggle maintenance mode", { error });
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
adminMenuCallbacks.action("control:queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedQueueStats, getHealthEmoji } = await import(
    "../../middleware/relay/queueStatsAggregator"
  );

  try {
    const stats = getAggregatedQueueStats();

    // Format overall health indicator
    const healthEmoji = getHealthEmoji(stats.overallHealth);
    const healthText = stats.overallHealth.toUpperCase();

    // Format timestamp
    const timestamp = stats.timestamp.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    // Build message with formatted stats
    const message =
      `📊 <b>Message Queue Statistics</b>\n\n` +
      `<b>🔄 Telegram API Queue</b>\n` +
      `• Messages queued: ${stats.telegramApiQueue.details.queueLength}\n` +
      `• Active users: ${stats.telegramApiQueue.details.activeUsers}\n` +
      `• Processing: ${stats.telegramApiQueue.details.processingUsers}\n` +
      `• Status: ${getHealthEmoji(stats.telegramApiQueue.health)} ${
        stats.telegramApiQueue.utilizationPercent !== undefined
          ? `(${Math.round(
              stats.telegramApiQueue.utilizationPercent * 100
            )}% capacity)`
          : "Healthy"
      }\n\n` +
      `<b>👤 Sender Throttle Queue</b>\n` +
      `• Messages queued: ${stats.senderThrottleQueue.details.totalQueued}\n` +
      `• Senders queued: ${stats.senderThrottleQueue.details.totalSenders}\n` +
      `• Processing: ${stats.senderThrottleQueue.details.processing}\n` +
      `• Status: ${getHealthEmoji(stats.senderThrottleQueue.health)} ${
        stats.senderThrottleQueue.utilizationPercent !== undefined
          ? `(${Math.round(
              stats.senderThrottleQueue.utilizationPercent * 100
            )}% capacity)`
          : "Healthy"
      }\n\n` +
      `<b>📸 Media Group Buffer</b>\n` +
      `• Buffering: ${stats.mediaGroupBuffer.details.buffering} groups\n` +
      `• Processing: ${stats.mediaGroupBuffer.details.processing} groups\n` +
      `• Status: ${getHealthEmoji(stats.mediaGroupBuffer.health)} ${
        stats.mediaGroupBuffer.utilizationPercent !== undefined
          ? `(${Math.round(
              stats.mediaGroupBuffer.utilizationPercent * 100
            )}% capacity)`
          : "Healthy"
      }\n\n` +
      `<b>⚡ Active Relay Operations</b>\n` +
      `• Messages being relayed: ${stats.relayProcessing.details.activeRelays}\n\n` +
      `<b>Overall Status:</b> ${healthEmoji} ${healthText}\n` +
      `<i>Last updated: ${timestamp}</i>`;

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔄 Refresh", "control:queuestats:refresh")],
        [Markup.button.callback("⬅️ Back", "admin_menu:control")],
      ]).reply_markup,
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
adminMenuCallbacks.action("control:queuestats:refresh", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedQueueStats, getHealthEmoji } = await import(
    "../../middleware/relay/queueStatsAggregator"
  );

  try {
    const stats = getAggregatedQueueStats();

    // Format overall health indicator
    const healthEmoji = getHealthEmoji(stats.overallHealth);
    const healthText = stats.overallHealth.toUpperCase();

    // Format timestamp
    const timestamp = stats.timestamp.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    // Build message with formatted stats
    const message =
      `📊 <b>Message Queue Statistics</b>\n\n` +
      `<b>🔄 Telegram API Queue</b>\n` +
      `• Messages queued: ${stats.telegramApiQueue.details.queueLength}\n` +
      `• Active users: ${stats.telegramApiQueue.details.activeUsers}\n` +
      `• Processing: ${stats.telegramApiQueue.details.processingUsers}\n` +
      `• Status: ${getHealthEmoji(stats.telegramApiQueue.health)} ${
        stats.telegramApiQueue.utilizationPercent !== undefined
          ? `(${Math.round(
              stats.telegramApiQueue.utilizationPercent * 100
            )}% capacity)`
          : "Healthy"
      }\n\n` +
      `<b>👤 Sender Throttle Queue</b>\n` +
      `• Messages queued: ${stats.senderThrottleQueue.details.totalQueued}\n` +
      `• Senders queued: ${stats.senderThrottleQueue.details.totalSenders}\n` +
      `• Processing: ${stats.senderThrottleQueue.details.processing}\n` +
      `• Status: ${getHealthEmoji(stats.senderThrottleQueue.health)} ${
        stats.senderThrottleQueue.utilizationPercent !== undefined
          ? `(${Math.round(
              stats.senderThrottleQueue.utilizationPercent * 100
            )}% capacity)`
          : "Healthy"
      }\n\n` +
      `<b>📸 Media Group Buffer</b>\n` +
      `• Buffering: ${stats.mediaGroupBuffer.details.buffering} groups\n` +
      `• Processing: ${stats.mediaGroupBuffer.details.processing} groups\n` +
      `• Status: ${getHealthEmoji(stats.mediaGroupBuffer.health)} ${
        stats.mediaGroupBuffer.utilizationPercent !== undefined
          ? `(${Math.round(
              stats.mediaGroupBuffer.utilizationPercent * 100
            )}% capacity)`
          : "Healthy"
      }\n\n` +
      `<b>⚡ Active Relay Operations</b>\n` +
      `• Messages being relayed: ${stats.relayProcessing.details.activeRelays}\n\n` +
      `<b>Overall Status:</b> ${healthEmoji} ${healthText}\n` +
      `<i>Last updated: ${timestamp}</i>`;

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔄 Refresh", "control:queuestats:refresh")],
        [Markup.button.callback("⬅️ Back", "admin_menu:control")],
      ]).reply_markup,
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

/**
 * Warnings Management View
 */
adminMenuCallbacks.action(/^admin_menu:warnings(?::(\d+))?$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const page = ctx.match[1] ? parseInt(ctx.match[1]) : 0;
  const pageSize = 10;

  const { queryMany } = await import("../../../db");

  // Get all warnings with user info, grouped by user
  const warnings = await queryMany<any>(
    `SELECT
      u.id as user_id,
      u.alias,
      u.telegram_id,
      COUNT(w.id) as warning_count,
      MAX(w.created_at) as last_warning_date,
      MAX(w.reason) as last_warning_reason
    FROM users u
    INNER JOIN warnings w ON w.user_id = u.id
    WHERE w.is_deleted = false
    GROUP BY u.id, u.alias, u.telegram_id
    ORDER BY warning_count DESC, last_warning_date DESC
    LIMIT $1 OFFSET $2`,
    [pageSize, page * pageSize]
  );

  // Get total count for pagination
  const totalResult = await queryMany<any>(
    `SELECT COUNT(DISTINCT user_id) as total
    FROM warnings
    WHERE is_deleted = false`
  );

  const totalUsers = totalResult[0]?.total || 0;
  const totalPages = Math.ceil(totalUsers / pageSize);

  if (warnings.length === 0) {
    await ctx.editMessageText(
      `📋 <b>Warning Management</b>\n\n` +
        `No users with active warnings found.\n\n` +
        `<i>All clear!</i>`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("⬅️ Back to Menu", "admin_menu:back")],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  let message = `📋 <b>Warning Management</b> (Page ${
    page + 1
  }/${totalPages})\n\n`;

  const buttons: any[][] = [];

  for (const warning of warnings) {
    const lastWarningDate = new Date(warning.last_warning_date);
    message += `<b>${warning.alias}</b> - ${warning.warning_count} warning(s)\n`;
    message += `Last: ${lastWarningDate.toLocaleDateString()} - ${
      warning.last_warning_reason
    }\n\n`;

    buttons.push([
      Markup.button.callback(
        `👤 ${warning.alias} (${warning.warning_count})`,
        `view_warnings:${warning.user_id}`
      ),
    ]);
  }

  // Pagination buttons
  const paginationButtons: any[] = [];
  if (page > 0) {
    paginationButtons.push(
      Markup.button.callback("⬅️ Previous", `admin_menu:warnings:${page - 1}`)
    );
  }
  if (page < totalPages - 1) {
    paginationButtons.push(
      Markup.button.callback("Next ➡️", `admin_menu:warnings:${page + 1}`)
    );
  }
  if (paginationButtons.length > 0) {
    buttons.push(paginationButtons);
  }

  // Back button
  buttons.push([Markup.button.callback("⬅️ Back to Menu", "admin_menu:back")]);

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Handle remove all incomplete users callback
 */
adminMenuCallbacks.action("remove_all_incomplete", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { query } = await import("../../../db");

    // Count incomplete users first
    const countResult = await query(
      `SELECT COUNT(*) as count FROM users
       WHERE alias IS NULL
       AND joined_at IS NULL`
    );

    const count = parseInt(countResult.rows[0]?.count || "0");

    if (count === 0) {
      await safeAnswerCallback(ctx, "✅ No incomplete users to remove");
      await ctx.editMessageText("✅ No incomplete users found.", {
        parse_mode: "HTML",
      });
      return;
    }

    // Show confirmation dialog
    await ctx.editMessageText(
      `⚠️ <b>Confirm Deletion</b>\n\n` +
        `You are about to delete <b>${count}</b> incomplete user${
          count > 1 ? "s" : ""
        } from the database.\n\n` +
        `These are users who contacted /start but never set an alias.\n\n` +
        `⚠️ <b>This action cannot be undone!</b>`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback(
              "✅ Yes, Delete All",
              "remove_all_incomplete_confirm"
            ),
            Markup.button.callback("❌ Cancel", "remove_incomplete_cancel"),
          ],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in remove_all_incomplete", { error });
    await safeAnswerCallback(ctx, "❌ Error processing request");
  }
});

/**
 * Confirm removal of all incomplete users
 */
adminMenuCallbacks.action("remove_all_incomplete_confirm", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { query } = await import("../../../db");

    // Show progress message
    await ctx.editMessageText(
      `🗑️ <b>Deleting incomplete users...</b>\n\n` + `Please wait...`,
      { parse_mode: "HTML" }
    );

    // Delete all incomplete users
    const result = await query(
      `DELETE FROM users
       WHERE alias IS NULL
       AND joined_at IS NULL`
    );

    const deletedCount = result.rowCount || 0;

    // Audit log the action
    await auditAdminAction(
      user.alias!,
      "Deleted Incomplete Users",
      `Removed ${deletedCount} user(s) who never started approval flow`
    );

    // Show success message
    await ctx.editMessageText(
      `✅ <b>Deletion Complete</b>\n\n` +
        `Successfully deleted <b>${deletedCount}</b> incomplete user${
          deletedCount !== 1 ? "s" : ""
        } from the database.\n\n` +
        `These users had contacted /start but never set an alias.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, `✅ Deleted ${deletedCount} user(s)`, false);

    logger.info(`Admin ${user.alias} deleted ${deletedCount} incomplete users`);
  } catch (error) {
    logger.error("Failed to delete incomplete users", { error });

    await ctx.editMessageText(
      `❌ <b>Deletion Failed</b>\n\n` +
        `An error occurred while deleting users. Check the logs for details.\n\n` +
        `Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Cancel removal of incomplete users
 */
adminMenuCallbacks.action("remove_incomplete_cancel", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await ctx.editMessageText(
    `❌ <b>Deletion Cancelled</b>\n\n` + `No users were deleted.`,
    { parse_mode: "HTML" }
  );

  await safeAnswerCallback(ctx, "Cancelled");
});

/**
 * View individual user's warnings
 */
adminMenuCallbacks.action(/^view_warnings:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const userId = parseInt(ctx.match[1]);

  const { queryOne, queryMany } = await import("../../../db");

  const targetUser = await queryOne<any>(
    "SELECT id, alias, telegram_id FROM users WHERE id = $1",
    [userId]
  );

  if (!targetUser) {
    await safeAnswerCallback(ctx, "❌ User not found", true);
    return;
  }

  const warnings = await queryMany<any>(
    `SELECT w.id, w.reason, w.created_at, u.alias as issued_by
    FROM warnings w
    LEFT JOIN users u ON u.id = w.issued_by_user_id
    WHERE w.user_id = $1 AND w.is_deleted = false
    ORDER BY w.created_at DESC`,
    [userId]
  );

  let message = `📋 <b>Warnings for ${targetUser.alias}</b>\n\n`;
  message += `Total warnings: ${warnings.length}\n\n`;

  if (warnings.length > 0) {
    for (let i = 0; i < warnings.length; i++) {
      const warning = warnings[i];
      const date = new Date(warning.created_at);
      message += `<b>${i + 1}.</b> ${date.toLocaleDateString()}\n`;
      message += `   Reason: ${warning.reason}\n`;
      message += `   By: ${warning.issued_by || "System"}\n\n`;
    }
  }

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback(
          "🗑️ Clear All Warnings",
          `clear_warnings:${userId}`
        ),
      ],
      [Markup.button.callback("⬅️ Back", "admin_menu:warnings")],
    ]).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Clear all warnings for a user
 */
adminMenuCallbacks.action(/^clear_warnings:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const userId = parseInt(ctx.match[1]);

  const { query, queryOne } = await import("../../../db");

  const targetUser = await queryOne<any>(
    "SELECT alias FROM users WHERE id = $1",
    [userId]
  );

  if (!targetUser) {
    await safeAnswerCallback(ctx, "❌ User not found", true);
    return;
  }

  try {
    await query("UPDATE warnings SET is_deleted = true WHERE user_id = $1", [
      userId,
    ]);

    await auditAdminAction(
      user.alias!,
      `Warnings Cleared: ${targetUser.alias}`,
      "All warnings marked as deleted by admin"
    );

    await safeAnswerCallback(ctx, "✅ All warnings cleared", false);

    await ctx.editMessageText(
      `✅ <b>Warnings Cleared</b>\n\n` +
        `All warnings for <b>${targetUser.alias}</b> have been removed.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("⬅️ Back", "admin_menu:warnings")],
        ]).reply_markup,
      }
    );
  } catch (error) {
    logger.error("Failed to clear warnings", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Unblock a user from rate limit auto-block
 */
adminMenuCallbacks.action(/^ratelimit:unblock:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const userId = parseInt(ctx.match[1]);

  try {
    const { unblockUser, getUserRateLimitStats } = await import(
      "../../services/rateLimit"
    );
    const { getUserById } = await import("../../services/user");
    const { auditAdminAction } = await import("../../../utils/auditLog");

    const targetUser = await getUserById(userId);
    const userDisplay = targetUser
      ? targetUser.alias || `User ID ${userId}`
      : `User ID ${userId}`;

    const stats = getUserRateLimitStats(userId);
    if (!stats || !stats.autoBlocked) {
      await safeAnswerCallback(ctx, "❌ User is not currently auto-blocked");
      return;
    }

    const success = unblockUser(userId);

    if (success) {
      await auditAdminAction(
        user.alias!,
        `Rate Limit Unblock: ${userDisplay}`,
        `Manually removed auto-block (had ${stats.violations} violations)`
      );

      await safeAnswerCallback(ctx, `✅ Unblocked ${userDisplay}`);

      // Notify the unblocked user
      if (targetUser) {
        const { sendMessageRateLimited } = await import(
          "../../services/rateLimit"
        );
        try {
          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `✅ <b>Rate Limit Block Removed</b>\n\n` +
              `Your rate limit auto-block has been manually removed by a moderator.\n\n` +
              `You can now send messages again. Please avoid spamming to prevent future blocks.`,
            { parse_mode: "HTML" }
          );
        } catch (e) {
          // User might have blocked the bot
        }
      }

      // Refresh the list by simulating a refresh callback
      await refreshRateLimitList(ctx);
    } else {
      await safeAnswerCallback(ctx, "❌ Failed to unblock user");
    }
  } catch (error) {
    logger.error("Failed to unblock user from rate limit", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Refresh the rate limit blocked users list
 */
adminMenuCallbacks.action("ratelimit:refresh", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "🔄 Refreshing...");
  await refreshRateLimitList(ctx);
});

/**
 * Helper function to refresh the rate limit list
 */
async function refreshRateLimitList(ctx: BotContext): Promise<void> {
  try {
    const { getAllAutoBlockedUsers } = await import("../../services/rateLimit");
    const { getUserById } = await import("../../services/user");
    const { escapeHtml } = await import("../../../utils/telegram");

    const blockedUsers = getAllAutoBlockedUsers();

    if (blockedUsers.length === 0) {
      await ctx.editMessageText(
        "✅ <b>No Auto-Blocked Users</b>\n\n" +
          "There are currently no users blocked by the rate limiting system.",
        {
          parse_mode: "HTML",
          reply_markup: undefined,
        }
      );
      return;
    }

    let message =
      `🚫 <b>Rate Limit Auto-Blocked Users</b>\n` +
      `<i>Users temporarily blocked for spam violations</i>\n\n` +
      `<b>Total Blocked:</b> ${blockedUsers.length}\n\n`;

    // Display up to 10 blocked users
    const displayLimit = 10;
    const usersToDisplay = blockedUsers.slice(0, displayLimit);

    for (const blockedUser of usersToDisplay) {
      const dbUser = await getUserById(blockedUser.userId);
      const userDisplay = dbUser
        ? `${escapeHtml(dbUser.alias || "Unknown")} (ID: ${blockedUser.userId})`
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
    const buttons = [];

    for (const blockedUser of usersToDisplay) {
      const dbUser = await getUserById(blockedUser.userId);
      const label = dbUser?.alias
        ? `Unblock ${dbUser.alias}`
        : `Unblock ID:${blockedUser.userId}`;

      buttons.push([
        Markup.button.callback(
          `🔓 ${label}`,
          `ratelimit:unblock:${blockedUser.userId}`
        ),
      ]);
    }

    // Add refresh button
    buttons.push([Markup.button.callback("🔄 Refresh", "ratelimit:refresh")]);

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Failed to refresh rate limit list", { error });
  }
}
