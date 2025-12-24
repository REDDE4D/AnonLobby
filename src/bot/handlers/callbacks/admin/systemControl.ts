/**
 * System Control Callbacks
 * Extracted from adminMenuCallbacks.ts
 * Handles system operations: restart, reload config, maintenance mode, queue stats
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { settingsManager } from "../../../../utils/settingsManager";
import { updateSetting } from "../../../services/settingsService";
import { auditAdminAction } from "../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";
import { formatQueueStatsMessage } from "../shared/utilities";

export const systemControlCallbacks = new Composer<BotContext>();

/**
 * System Control Panel - reload config or restart bot
 */
systemControlCallbacks.action("settings_menu:control", async (ctx) => {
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
systemControlCallbacks.action("control:reload", async (ctx) => {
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
systemControlCallbacks.action("control:restart", async (ctx) => {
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
systemControlCallbacks.action("control:restart:confirm", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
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
systemControlCallbacks.action("control:maintenance", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../services/settingsService");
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
systemControlCallbacks.action("control:queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedQueueStats } = await import(
    "../../../middleware/relay/queueStatsAggregator"
  );

  try {
    const stats = getAggregatedQueueStats();
    const message = formatQueueStatsMessage(stats as any);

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
systemControlCallbacks.action("control:queuestats:refresh", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedQueueStats } = await import(
    "../../../middleware/relay/queueStatsAggregator"
  );

  try {
    const stats = getAggregatedQueueStats();
    const message = formatQueueStatsMessage(stats as any);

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
