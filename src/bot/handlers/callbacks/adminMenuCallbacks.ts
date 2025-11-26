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
import { escapeHtml } from "../../../utils/telegram";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../utils/progressBar";
import { config } from "../../../utils/config";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";

export const adminMenuCallbacks = new Composer<BotContext>();

/**
 * Helper function to format time ago
 */
function getTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - new Date(date).getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${diffDays}d ago`;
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
 * Close settings menu
 */
adminMenuCallbacks.action("settings_menu:close", async (ctx) => {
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
  adminMenuCallbacks.action(`settings_menu:${category}`, async (ctx) => {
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

    // Add back and close buttons
    buttons.push([
      Markup.button.callback("⬅️ Back to Menu", "settings_menu:back"),
      Markup.button.callback("❌ Close", "settings_menu:close"),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  });
}

/**
 * Back to main settings menu
 */
adminMenuCallbacks.action("settings_menu:back", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback("⚙️ Quota Settings", "settings_menu:quotas"),
      Markup.button.callback("🛡️ Moderation", "settings_menu:moderation"),
    ],
    [
      Markup.button.callback("📨 Relay Settings", "settings_menu:relay"),
      Markup.button.callback("👤 Alias Settings", "settings_menu:aliases"),
    ],
    [
      Markup.button.callback("⚡ Rate Limits", "settings_menu:rate_limits"),
      Markup.button.callback("🔧 System", "settings_menu:system"),
    ],
    [
      Markup.button.callback("📋 View Warnings", "settings_menu:warnings"),
      Markup.button.callback("🔄 System Control", "settings_menu:control"),
    ],
    [Markup.button.callback("❌ Close Menu", "settings_menu:close")],
  ]);

  await safeEditMessageText(
    ctx,
    "⚙️ <b>Settings Control Panel</b>\n\n" +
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
    Markup.button.callback("❌ Cancel", `settings_menu:${setting.category}`),
    Markup.button.callback("🔒 Close", "settings_menu:close"),
  ]);

  await safeEditMessageText(ctx, message, {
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

    // Get the setting to find its category for back button
    const { getSetting } = await import("../../services/settingsService");
    const setting = await getSetting(key);

    // Show success message with back/close buttons
    await safeEditMessageText(
      ctx,
      `✅ <b>Setting Updated</b>\n\n` +
        `<b>${key}:</b> ${parsedValue}\n\n` +
        `Setting has been saved successfully.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback(
              "⬅️ Back",
              setting
                ? `settings_menu:${setting.category}`
                : "settings_menu:back"
            ),
            Markup.button.callback("❌ Close", "settings_menu:close"),
          ],
        ]).reply_markup,
      }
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
adminMenuCallbacks.action("settings_menu:control", async (ctx) => {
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

  await safeEditMessageText(ctx, message, {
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
      [
        Markup.button.callback("⬅️ Back to Menu", "settings_menu:back"),
        Markup.button.callback("❌ Close", "settings_menu:close"),
      ],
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
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "settings_menu:control"),
            Markup.button.callback("❌ Close", "settings_menu:close"),
          ],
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

  await safeEditMessageText(
    ctx,
    `⚡ <b>Full Restart</b>\n\n` +
      `⚠️ This will restart the bot process via PM2.\n` +
      `There will be a brief downtime (5-10 seconds).\n\n` +
      `Are you sure you want to restart the bot?`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("✅ Yes, Restart", "control:restart:confirm"),
          Markup.button.callback("❌ Cancel", "settings_menu:control"),
        ],
        [Markup.button.callback("🔒 Close", "settings_menu:close")],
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
    await safeEditMessageText(
      ctx,
      `⚡ <b>Restarting bot...</b>\n\n` +
        `Executing: <code>pm2 restart NutHouse</code>\n\n` +
        `The bot will be back online in a few seconds.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "settings_menu:control"),
            Markup.button.callback("❌ Close", "settings_menu:close"),
          ],
        ]).reply_markup,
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
    await safeEditMessageText(
      ctx,
      `🛠️ <b>Maintenance Mode ${newValue ? "Enabled" : "Disabled"}</b>\n\n` +
        `Status: ${
          newValue
            ? "⚠️ Active - Media processing blocked"
            : "✅ Normal operation"
        }`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "settings_menu:control"),
            Markup.button.callback("❌ Close", "settings_menu:close"),
          ],
        ]).reply_markup,
      }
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

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔄 Refresh", "control:queuestats:refresh")],
        [
          Markup.button.callback("⬅️ Back", "settings_menu:control"),
          Markup.button.callback("❌ Close", "settings_menu:close"),
        ],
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

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔄 Refresh", "control:queuestats:refresh")],
        [
          Markup.button.callback("⬅️ Back", "settings_menu:control"),
          Markup.button.callback("❌ Close", "settings_menu:close"),
        ],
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
adminMenuCallbacks.action(
  /^settings_menu:warnings(?::(\d+))?$/,
  async (ctx) => {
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
      await safeEditMessageText(
        ctx,
        `📋 <b>Warning Management</b>\n\n` +
          `No users with active warnings found.\n\n` +
          `<i>All clear!</i>`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("⬅️ Back to Menu", "settings_menu:back"),
              Markup.button.callback("❌ Close", "settings_menu:close"),
            ],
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
        Markup.button.callback(
          "⬅️ Previous",
          `settings_menu:warnings:${page - 1}`
        )
      );
    }
    if (page < totalPages - 1) {
      paginationButtons.push(
        Markup.button.callback("Next ➡️", `settings_menu:warnings:${page + 1}`)
      );
    }
    if (paginationButtons.length > 0) {
      buttons.push(paginationButtons);
    }

    // Back and close buttons
    buttons.push([
      Markup.button.callback("⬅️ Back to Menu", "settings_menu:back"),
      Markup.button.callback("❌ Close", "settings_menu:close"),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  }
);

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
      await safeEditMessageText(ctx, "✅ No incomplete users found.", {
        parse_mode: "HTML",
      });
      return;
    }

    // Show confirmation dialog
    await safeEditMessageText(
      ctx,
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
    await safeEditMessageText(
      ctx,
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
    await safeEditMessageText(
      ctx,
      `✅ <b>Deletion Complete</b>\n\n` +
        `Successfully deleted <b>${deletedCount}</b> incomplete user${
          deletedCount !== 1 ? "s" : ""
        } from the database.\n\n` +
        `These users had contacted /start but never set an alias.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx, `✅ Deleted ${deletedCount} user(s)`, false);

    logger.info(`Admin ${user.alias} deleted ${deletedCount} incomplete users`);
  } catch (error) {
    logger.error("Failed to delete incomplete users", { error });

    await safeEditMessageText(
      ctx,
      `❌ <b>Deletion Failed</b>\n\n` +
        `An error occurred while deleting users. Check the logs for details.\n\n` +
        `Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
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

  await safeEditMessageText(
    ctx,
    `❌ <b>Deletion Cancelled</b>\n\n` + `No users were deleted.`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:pending"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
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

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback(
          "🗑️ Clear All Warnings",
          `clear_warnings:${userId}`
        ),
      ],
      [
        Markup.button.callback("⬅️ Back", "settings_menu:warnings"),
        Markup.button.callback("❌ Close", "settings_menu:close"),
      ],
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

    await safeEditMessageText(
      ctx,
      `✅ <b>Warnings Cleared</b>\n\n` +
        `All warnings for <b>${targetUser.alias}</b> have been removed.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "settings_menu:warnings"),
            Markup.button.callback("❌ Close", "settings_menu:close"),
          ],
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
      await safeEditMessageText(
        ctx,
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

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Failed to refresh rate limit list", { error });
  }
}

/**
 * ==========================================
 * NEW ADMIN ACTION MENU CALLBACKS
 * ==========================================
 */

/**
 * Close admin action menu
 */
adminMenuCallbacks.action("admin_action:close", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    await ctx.deleteMessage();
  } catch (error) {
    logger.debug("Failed to delete menu message", { error });
  }

  await safeAnswerCallback(ctx, "Menu closed");
});

/**
 * User Management submenu
 */
adminMenuCallbacks.action("admin_action:users", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "👥 <b>User Management</b>\n\n" +
      "Select an action:\n\n" +
      "• <b>Promote User</b> - Change user role to mod/admin\n" +
      "• <b>Whitelist User</b> - Add user to whitelist (bypass quotas)\n" +
      "• <b>Unwhitelist User</b> - Remove user from whitelist\n" +
      "• <b>View Members</b> - Browse all lobby members\n" +
      "• <b>Check Blocked</b> - Find blocked/deleted/deactivated users",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("👑 Promote User", "admin_action:promote"),
          Markup.button.callback("✅ Whitelist", "admin_action:whitelist"),
        ],
        [Markup.button.callback("❌ Unwhitelist", "admin_action:unwhitelist")],
        [
          Markup.button.callback("👥 View Members", "admin_action:members"),
          Markup.button.callback(
            "🔍 Check Blocked",
            "admin_action:checkblocked"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Pending Items submenu
 */
adminMenuCallbacks.action("admin_action:pending", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "📋 <b>Pending Items</b>\n\n" +
      "Select an action:\n\n" +
      "• <b>Pending Approvals</b> - View users awaiting media approval\n" +
      "• <b>Incomplete Users</b> - View users who never set an alias\n" +
      "• <b>View Flags</b> - View all flagged content",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "📝 Pending Approvals",
            "admin_action:pendingapprovals"
          ),
        ],
        [
          Markup.button.callback(
            "❓ Incomplete Users",
            "admin_action:incompleteusers"
          ),
        ],
        [Markup.button.callback("🚩 View Flags", "admin_action:flags")],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Lobby Config submenu
 */
adminMenuCallbacks.action("admin_action:lobby", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "📢 <b>Lobby Configuration</b>\n\n" +
      "Select an action:\n\n" +
      "• <b>Send Announcement</b> - Broadcast message to active users\n" +
      "• <b>Edit Rules</b> - Manage lobby rules\n" +
      "• <b>Edit Welcome Message</b> - Customize welcome message",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "📢 Send Announcement",
            "admin_action:announce"
          ),
        ],
        [
          Markup.button.callback("📜 Edit Rules", "admin_action:editrules"),
          Markup.button.callback("👋 Edit Welcome", "admin_action:editwelcome"),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Topic Cleanup submenu
 */
adminMenuCallbacks.action("admin_action:cleanup", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🧹 <b>Topic Cleanup</b>\n\n" +
      "Select a topic to clear:\n\n" +
      "• <b>Bot Log</b> - Clear bot log topic\n" +
      "• <b>Approvals</b> - Clear approvals topic\n" +
      "• <b>Audit Log</b> - Clear audit log topic\n" +
      "• <b>Flags</b> - Clear flag topic\n" +
      "• <b>Clear Queues</b> - Clear all message queues",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("📋 Bot Log", "admin_action:clearbotlog"),
          Markup.button.callback("✅ Approvals", "admin_action:clearapprovals"),
        ],
        [
          Markup.button.callback("🔍 Audit Log", "admin_action:clearaudit"),
          Markup.button.callback("🚩 Flags", "admin_action:clearflag"),
        ],
        [Markup.button.callback("🗑️ Clear Queues", "admin_action:clearqueues")],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Back to main admin action menu
 */
adminMenuCallbacks.action("admin_action:back", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 <b>Admin Command Panel</b>\n\n" +
      "Quick access to admin commands and actions:\n\n" +
      "👥 <b>User Management</b>\n" +
      "• Promote users to mod/admin\n" +
      "• Whitelist/unwhitelist users\n" +
      "• View all members\n" +
      "• Check blocked users\n\n" +
      "📋 <b>Pending Items</b>\n" +
      "• View pending approvals\n" +
      "• View incomplete users\n" +
      "• View flagged content\n\n" +
      "🚫 <b>Rate Limits</b>\n" +
      "• View auto-blocked users\n" +
      "• Manage rate limit violations\n\n" +
      "📢 <b>Lobby Management</b>\n" +
      "• Send announcements\n" +
      "• Edit rules & welcome message\n\n" +
      "🧹 <b>Topic Cleanup</b>\n" +
      "• Clear bot log, approvals, audit, flags\n" +
      "• View queue statistics\n" +
      "• Clear message queues",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("👥 User Management", "admin_action:users"),
          Markup.button.callback("📋 Pending Items", "admin_action:pending"),
        ],
        [
          Markup.button.callback("🚫 Rate Limits", "admin_action:ratelimits"),
          Markup.button.callback("📢 Lobby Config", "admin_action:lobby"),
        ],
        [
          Markup.button.callback("🧹 Topic Cleanup", "admin_action:cleanup"),
          Markup.button.callback("📊 Queue Stats", "admin_action:queuestats"),
        ],
        [Markup.button.callback("❌ Close Menu", "admin_action:close")],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Action button handlers that execute commands directly
 * These trigger the same functionality as text commands but via buttons
 */

// Promote user - shows instructions
adminMenuCallbacks.action("admin_action:promote", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "👑 <b>Promote User</b>\n\n" +
      "To promote a user, use the command:\n" +
      "<code>/promote &lt;alias&gt; &lt;role&gt;</code>\n\n" +
      "<b>Available roles:</b>\n" +
      "• <code>user</code> - Regular user\n" +
      "• <code>mod</code> - Moderator\n" +
      "• <code>admin</code> - Administrator\n\n" +
      "<b>Example:</b>\n" +
      "<code>/promote JohnDoe mod</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Whitelist user - shows instructions
adminMenuCallbacks.action("admin_action:whitelist", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "✅ <b>Whitelist User</b>\n\n" +
      "To whitelist a user, use the command:\n" +
      "<code>/whitelist &lt;alias&gt;</code>\n\n" +
      "Whitelisted users bypass media approval quotas.\n\n" +
      "<b>Example:</b>\n" +
      "<code>/whitelist JohnDoe</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Unwhitelist user - shows instructions
adminMenuCallbacks.action("admin_action:unwhitelist", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "❌ <b>Unwhitelist User</b>\n\n" +
      "To remove a user from whitelist, use the command:\n" +
      "<code>/unwhitelist &lt;alias&gt;</code>\n\n" +
      "<b>Example:</b>\n" +
      "<code>/unwhitelist JohnDoe</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// View members - directly shows the members list
adminMenuCallbacks.action("admin_action:members", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading members...");

  // Get member counts for display
  const { queryOne } = await import("../../../db");

  const activeCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE joined_at IS NOT NULL AND is_banned = false"
  );
  const inactiveCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE joined_at IS NULL"
  );
  const bannedCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE is_banned = true"
  );

  await safeEditMessageText(
    ctx,
    `👥 <b>Member Management</b>\n\n` +
      `<b>Member Statistics:</b>\n` +
      `• Active members: ${activeCount?.count || 0}\n` +
      `• Inactive members: ${inactiveCount?.count || 0}\n` +
      `• Banned members: ${bannedCount?.count || 0}\n\n` +
      `To view the full interactive member list with search and pagination, use:\n` +
      `<code>/members</code>`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );
});

adminMenuCallbacks.action("admin_action:checkblocked", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Starting check...");

  // Update message to show progress
  await safeEditMessageText(
    ctx,
    "🔍 <b>Checking for Blocked/Deleted Users...</b>\n\nLoading users...",
    { parse_mode: "HTML" }
  );

  // Run the check blocked users logic
  const { queryMany } = await import("../../../db");
  const users = await queryMany<any>(
    "SELECT id, telegram_id, alias, first_name, last_name, username FROM users WHERE joined_at IS NOT NULL ORDER BY id"
  );

  const blockedOrDeleted: Array<{
    name: string;
    username: string | null;
    telegramId: number;
    alias: string | null;
    status: "blocked" | "deleted" | "deactivated" | "unreachable";
  }> = [];
  let checked = 0;
  let lastUpdate = 0;
  const startTime = Date.now();

  for (const checkUser of users) {
    checked++;

    // Update progress with visual progress bar
    if (shouldUpdateProgress(checked, users.length, lastUpdate)) {
      lastUpdate = checked;
      try {
        const progressBar = createProgressBar(
          checked,
          users.length,
          15,
          true,
          startTime
        );

        await safeEditMessageText(
          ctx,
          `🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n` +
            `${progressBar}\n` +
            `Found: ${blockedOrDeleted.length} inaccessible`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        // Ignore edit errors
      }
    }

    try {
      await ctx.telegram.sendChatAction(checkUser.telegram_id, "typing");
      await new Promise((resolve) => setTimeout(resolve, 50));
    } catch (error: any) {
      // Determine the type of error
      let status: "blocked" | "deleted" | "deactivated" | "unreachable" =
        "blocked";
      const errorMsg = (
        error instanceof Error ? error.message : String(error)
      ).toLowerCase();
      const errorDescription = error.response?.description?.toLowerCase() || "";

      if (
        errorMsg.includes("user is deactivated") ||
        errorDescription.includes("user is deactivated")
      ) {
        status = "deactivated";
      } else if (
        errorMsg.includes("user not found") ||
        errorMsg.includes("chat not found") ||
        errorDescription.includes("user not found") ||
        errorDescription.includes("chat not found")
      ) {
        status = "deleted";
      } else if (
        errorMsg.includes("bot was blocked") ||
        errorDescription.includes("bot was blocked")
      ) {
        status = "blocked";
      } else {
        status = "unreachable";
      }

      // Construct name from available data
      const nameParts = [];
      if (checkUser.first_name) nameParts.push(checkUser.first_name);
      if (checkUser.last_name) nameParts.push(checkUser.last_name);
      const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";

      blockedOrDeleted.push({
        name,
        username: checkUser.username || null,
        telegramId: checkUser.telegram_id,
        alias: checkUser.alias,
        status,
      });
    }
  }

  if (blockedOrDeleted.length === 0) {
    await safeEditMessageText(
      ctx,
      `✅ <b>Check Complete</b>\n\n` +
        `No blocked, deleted, or deactivated users found.\n` +
        `All ${users.length} users are reachable.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:users"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    return;
  }

  // Store scan results in cache for deletion callbacks
  const { storeCheckBlockedResults } = await import(
    "../callbacks/checkBlockedCallbacks"
  );
  const scanId = await storeCheckBlockedResults(
    user.telegram_id,
    blockedOrDeleted
  );

  // Group by status
  const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
  const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
  const deactivated = blockedOrDeleted.filter(
    (u) => u.status === "deactivated"
  );
  const unreachable = blockedOrDeleted.filter(
    (u) => u.status === "unreachable"
  );

  let message = `⚠️ <b>Found ${blockedOrDeleted.length} Inaccessible Users</b>\n\n`;

  if (blocked.length > 0) message += `🚫 Blocked: ${blocked.length}\n`;
  if (deleted.length > 0) message += `❌ Deleted: ${deleted.length}\n`;
  if (deactivated.length > 0)
    message += `⚠️ Deactivated: ${deactivated.length}\n`;
  if (unreachable.length > 0)
    message += `📵 Unreachable: ${unreachable.length}\n`;
  message += `\n`;

  const displayLimit = 10;
  const usersToDisplay = blockedOrDeleted.slice(0, displayLimit);

  for (const blockedUser of usersToDisplay) {
    const aliasStr = blockedUser.alias
      ? `${escapeHtml(blockedUser.alias)} - `
      : "";
    const statusEmoji = {
      blocked: "🚫",
      deleted: "❌",
      deactivated: "⚠️",
      unreachable: "📵",
    }[blockedUser.status];
    message += `${statusEmoji} ${aliasStr}${escapeHtml(
      blockedUser.name
    )} (ID: ${blockedUser.telegramId})\n`;
  }

  if (blockedOrDeleted.length > displayLimit) {
    message += `\n<i>...and ${
      blockedOrDeleted.length - displayLimit
    } more</i>\n`;
  }

  // Create buttons for deletion options
  const buttons: any[][] = [];

  if (blocked.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Blocked (${blocked.length})`,
        `delete_blocked:${scanId}:blocked`
      ),
    ]);
  }
  if (deleted.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Deleted (${deleted.length})`,
        `delete_blocked:${scanId}:deleted`
      ),
    ]);
  }
  if (deactivated.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Deactivated (${deactivated.length})`,
        `delete_blocked:${scanId}:deactivated`
      ),
    ]);
  }
  if (unreachable.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Unreachable (${unreachable.length})`,
        `delete_blocked:${scanId}:unreachable`
      ),
    ]);
  }

  buttons.push([
    Markup.button.callback(
      `🗑️ Delete All (${blockedOrDeleted.length})`,
      `delete_blocked:${scanId}:all`
    ),
  ]);

  buttons.push([
    Markup.button.callback("⬅️ Back", "admin_action:users"),
    Markup.button.callback("❌ Close", "admin_action:close"),
  ]);

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});

// Pending approvals - directly shows the pending approvals list
adminMenuCallbacks.action("admin_action:pendingapprovals", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading...");

  // Update message to show loading
  await safeEditMessageText(
    ctx,
    "📋 <b>Loading Pending Approvals...</b>\n\nFetching data...",
    { parse_mode: "HTML" }
  );

  const { getAllPendingApprovals } = await import(
    "../../services/approvalService"
  );
  const { getUserById } = await import("../../services/user");
  const pendingApprovals = await getAllPendingApprovals();

  if (pendingApprovals.length === 0) {
    await safeEditMessageText(
      ctx,
      "✅ <b>No pending approval requests found.</b>",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    return;
  }

  let message = `📋 <b>Pending Approval Requests</b>\n\n`;
  message += `Found ${pendingApprovals.length} pending approval${
    pendingApprovals.length > 1 ? "s" : ""
  }:\n\n`;

  const buttons = [];
  let processed = 0;
  let lastUpdate = 0;
  const startTime = Date.now();

  for (const approval of pendingApprovals) {
    processed++;

    // Update progress bar if there are many approvals
    if (
      pendingApprovals.length > 5 &&
      shouldUpdateProgress(processed, pendingApprovals.length, lastUpdate)
    ) {
      lastUpdate = processed;
      try {
        const progressBar = createProgressBar(
          processed,
          pendingApprovals.length,
          15,
          true,
          startTime
        );

        await safeEditMessageText(
          ctx,
          `📋 <b>Loading Pending Approvals...</b>\n\n${progressBar}`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        // Ignore edit errors
      }
    }

    const approvalUser = await getUserById(approval.user_id);
    const userAlias = approvalUser?.alias || `User #${approval.user_id}`;
    const messageIds = JSON.parse(approval.message_ids);
    const timeAgo = getTimeAgo(approval.created_at);

    message += `• ${escapeHtml(userAlias)} - ${
      messageIds.length
    } media (${timeAgo})\n`;
    buttons.push([
      Markup.button.callback(
        `🗑️ Remove ${userAlias}`,
        `remove_approval:${approval.id}`
      ),
    ]);
  }

  buttons.push([
    Markup.button.callback("🗑️ Remove All", "remove_all_approvals"),
  ]);

  buttons.push([
    Markup.button.callback("⬅️ Back", "admin_action:pending"),
    Markup.button.callback("❌ Close", "admin_action:close"),
  ]);

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});

// Incomplete users - directly shows the incomplete users list
adminMenuCallbacks.action("admin_action:incompleteusers", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading incomplete users...");

  // Update message to show loading
  await safeEditMessageText(
    ctx,
    "👥 <b>Loading Incomplete Users...</b>\n\nFetching data...",
    { parse_mode: "HTML" }
  );

  const { queryMany } = await import("../../../db");
  const incompleteUsers = await queryMany<any>(
    `SELECT id, telegram_id, created_at, last_active_at, first_name, last_name, username
     FROM users
     WHERE alias IS NULL
     AND joined_at IS NULL
     ORDER BY created_at DESC`
  );

  if (incompleteUsers.length === 0) {
    await safeEditMessageText(ctx, "✅ <b>No incomplete users found.</b>", {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:pending"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });
    return;
  }

  let message = `👥 <b>Incomplete Users</b>\n\n`;
  message += `Found ${incompleteUsers.length} user${
    incompleteUsers.length > 1 ? "s" : ""
  } who contacted the bot but never started the approval flow:\n\n`;

  const displayLimit = 20;
  const usersToDisplay = incompleteUsers.slice(0, displayLimit);

  for (const incompleteUser of usersToDisplay) {
    const timeAgo = getTimeAgo(incompleteUser.created_at);
    const name =
      incompleteUser.first_name ||
      incompleteUser.username ||
      `User #${incompleteUser.telegram_id}`;
    const lastActive = getTimeAgo(incompleteUser.last_active_at);
    message += `• ${escapeHtml(name)} (ID: ${
      incompleteUser.telegram_id
    })\n  Created: ${timeAgo} | Last active: ${lastActive}\n\n`;
  }

  if (incompleteUsers.length > displayLimit) {
    message += `\n<i>...and ${
      incompleteUsers.length - displayLimit
    } more</i>\n`;
  }

  message += `\n<b>Note:</b> These users contacted /start but never set an alias.`;

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback(
          "🗑️ Remove All Incomplete Users",
          "remove_all_incomplete"
        ),
      ],
      [
        Markup.button.callback("⬅️ Back", "admin_action:pending"),
        Markup.button.callback("❌ Close", "admin_action:close"),
      ],
    ]).reply_markup,
  });
});

// View flags - directly shows the flags list
adminMenuCallbacks.action("admin_action:flags", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading flags...");

  // Update message to show loading
  await safeEditMessageText(
    ctx,
    "🚩 <b>Loading Flags...</b>\n\nFetching data...",
    {
      parse_mode: "HTML",
    }
  );

  const { queryMany } = await import("../../../db");
  const flags = await queryMany<any>(
    `SELECT f.id, f.message_id, f.reason, f.created_at, f.flagged_by_user_id,
            m.caption, m.sender_user_id, m.type,
            reporter.alias as reporter_alias,
            sender.alias as sender_alias
     FROM flags f
     JOIN messages m ON f.message_id = m.id
     LEFT JOIN users reporter ON f.flagged_by_user_id = reporter.id
     LEFT JOIN users sender ON m.sender_user_id = sender.id
     WHERE f.status = 'open'
     ORDER BY f.created_at DESC
     LIMIT 50`
  );

  if (flags.length === 0) {
    await safeEditMessageText(ctx, "✅ <b>No open flags found.</b>", {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:pending"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });
    return;
  }

  let message = `🚩 <b>Flagged Content</b>\n\n`;
  message += `Found ${flags.length} open flag${
    flags.length > 1 ? "s" : ""
  }:\n\n`;

  const displayLimit = 5;
  const flagsToDisplay = flags.slice(0, displayLimit);

  for (const flag of flagsToDisplay) {
    const timeAgo = getTimeAgo(flag.created_at);
    const reporterName = flag.reporter_alias || "Unknown";
    const senderName = flag.sender_alias || "Unknown";
    const preview = flag.caption
      ? flag.caption.length > 50
        ? flag.caption.substring(0, 50) + "..."
        : flag.caption
      : `[${flag.type || "Media"}]`;
    message += `• <b>${escapeHtml(senderName)}</b> - ${timeAgo}\n`;
    message += `  Reported by: ${escapeHtml(reporterName)}\n`;
    message += `  Reason: ${escapeHtml(flag.reason)}\n`;
    message += `  Content: <i>${escapeHtml(preview)}</i>\n\n`;
  }

  if (flags.length > displayLimit) {
    message += `<i>...and ${flags.length - displayLimit} more</i>\n\n`;
  }

  message += `Use /flags to see the full interactive list with moderation actions.`;

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback("⬅️ Back", "admin_action:pending"),
        Markup.button.callback("❌ Close", "admin_action:close"),
      ],
    ]).reply_markup,
  });
});

// Rate limits - directly shows the rate limits list
adminMenuCallbacks.action("admin_action:ratelimits", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading rate limits...");

  // Update message to show loading
  await safeEditMessageText(
    ctx,
    "🚫 <b>Loading Rate Limits...</b>\n\nFetching data...",
    { parse_mode: "HTML" }
  );

  const { getAllAutoBlockedUsers } = await import("../../services/rateLimit");
  const { getUserById } = await import("../../services/user");
  const blockedUsers = getAllAutoBlockedUsers();

  if (blockedUsers.length === 0) {
    await safeEditMessageText(
      ctx,
      "✅ <b>No Auto-Blocked Users</b>\n\n" +
        "There are currently no users blocked by the rate limiting system.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:back"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    return;
  }

  let message =
    `🚫 <b>Rate Limit Auto-Blocked Users</b>\n` +
    `<i>Users temporarily blocked for spam violations</i>\n\n` +
    `<b>Total Blocked:</b> ${blockedUsers.length}\n\n`;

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
  buttons.push([Markup.button.callback("🔄 Refresh", "ratelimit:refresh")]);
  buttons.push([
    Markup.button.callback("⬅️ Back", "admin_action:back"),
    Markup.button.callback("❌ Close", "admin_action:close"),
  ]);

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});

// Queue stats - directly shows the queue statistics
adminMenuCallbacks.action("admin_action:queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading queue stats...");

  // Update message to show loading
  await safeEditMessageText(
    ctx,
    "📊 <b>Loading Queue Stats...</b>\n\nFetching data...",
    { parse_mode: "HTML" }
  );

  const { getAggregatedQueueStats, getHealthEmoji } = await import(
    "../../middleware/relay/queueStatsAggregator"
  );
  const stats = getAggregatedQueueStats();
  const healthEmoji = getHealthEmoji(stats.overallHealth);
  const healthText = stats.overallHealth.toUpperCase();
  const timestamp = stats.timestamp.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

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

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [Markup.button.callback("🔄 Refresh", "admin_action:queuestats")],
      [
        Markup.button.callback("⬅️ Back", "admin_action:back"),
        Markup.button.callback("❌ Close", "admin_action:close"),
      ],
    ]).reply_markup,
  });
});

// Announce - shows instructions
adminMenuCallbacks.action("admin_action:announce", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "📢 <b>Send Announcement</b>\n\n" +
      "To send an announcement to all active users, use the command:\n" +
      "<code>/announce &lt;message&gt;</code>\n\n" +
      "The announcement will be sent as a pinned message to all users who have been active recently.\n\n" +
      "<b>Example:</b>\n" +
      "<code>/announce Important: Server maintenance tomorrow at 2 PM UTC</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Edit rules - shows instructions to use /editrules
adminMenuCallbacks.action("admin_action:editrules", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "📜 <b>Edit Rules</b>\n\n" +
      "To manage lobby rules, use the command:\n" +
      "<code>/editrules</code>\n\n" +
      "This opens an interactive editor where you can:\n" +
      "• Add new rules\n" +
      "• Toggle rules on/off\n" +
      "• Delete existing rules\n" +
      "• Reorder rules",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Edit welcome - shows instructions to use /editwelcome
adminMenuCallbacks.action("admin_action:editwelcome", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "👋 <b>Edit Welcome Message</b>\n\n" +
      "To manage the welcome message shown to new users, use the command:\n" +
      "<code>/editwelcome</code>\n\n" +
      "This opens an interactive editor where you can customize the message sent when users join.",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear bot log - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearbotlog", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.botLogTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Bot Log Topic Not Configured</b>\n\n" +
        "The bot log topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
    "⚠️ <b>Clear Bot Log Topic</b>\n\n" +
      "This will delete all messages in the bot log topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Bot Log",
            "confirm_clear_botlog"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear approvals - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearapprovals", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.approvalTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Approval Topic Not Configured</b>\n\n" +
        "The approval topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
    "⚠️ <b>Clear Approval Topic</b>\n\n" +
      "This will delete all messages in the approval topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Approvals",
            "confirm_clear_approvals"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear audit - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearaudit", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.auditLogTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Audit Log Topic Not Configured</b>\n\n" +
        "The audit log topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
    "⚠️ <b>Clear Audit Log Topic</b>\n\n" +
      "This will delete all messages in the audit log topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Audit Log",
            "confirm_clear_audit"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear flag - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearflag", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.flagTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Flag Topic Not Configured</b>\n\n" +
        "The flag topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
    "⚠️ <b>Clear Flag Topic</b>\n\n" +
      "This will delete all messages in the flag topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("✅ Yes, Clear Flags", "confirm_clear_flag")],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear queues - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearqueues", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "⚠️ <b>Clear Message Queues</b>\n\n" +
      "This will clear all message processing queues:\n" +
      "• Telegram API queue\n" +
      "• Sender throttle queue\n" +
      "• Media group buffer\n\n" +
      "⚠️ Use this only if messages are stuck in queues!\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear All Queues",
            "confirm_clear_queues"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Confirm clear queues
 */
adminMenuCallbacks.action("confirm_clear_queues", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await safeEditMessageText(ctx, "🔄 Clearing all queues...", {
    parse_mode: "HTML",
  });

  try {
    logger.info(`Admin ${user.alias} is clearing all queues`);

    // Import clear functions
    const { clearQueue } = await import("../../services/rateLimit");
    const { clearAllSenderQueues } = await import(
      "../../middleware/relay/senderThrottle"
    );
    const { clearAllRelayState } = await import("../../middleware/relay");

    // Clear all queues
    clearQueue(); // Rate limit queue
    clearAllSenderQueues(); // Sender throttle queue
    clearAllRelayState(); // Processing messages and media group buffers

    const successMessage =
      "🧹 <b>All Queues Cleared</b>\n\n" +
      "✅ Rate limit queue cleared\n" +
      "✅ Sender throttle queue cleared\n" +
      "✅ Relay state reset\n" +
      "✅ Media group buffers cleared\n\n" +
      "The bot is now in a clean state and ready to process new messages.";

    await safeEditMessageText(ctx, successMessage, { parse_mode: "HTML" });

    // Log to audit
    await auditAdminAction(
      user.alias!,
      "Clear Queues",
      "Manually cleared all message queues and reset bot state via admin menu"
    );

    await safeAnswerCallback(ctx, "✅ Queues cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared all queues`);
  } catch (error) {
    logger.error("Error clearing queues", { error, userId: user.id });
    await safeEditMessageText(
      ctx,
      "❌ Failed to clear queues. Check logs for details.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});
