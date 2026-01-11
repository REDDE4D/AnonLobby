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
    `• <b>Content Restrictions</b> - Control who can send messages/media\n` +
    `• <b>Ratings Settings</b> - Configure media rating system\n` +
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
        Markup.button.callback("🚫 Content Restrictions", "control:restrictions"),
      ],
      [
        Markup.button.callback("📊 Ratings", "control:ratings"),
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
 * Content Restrictions Panel
 */
systemControlCallbacks.action("control:restrictions", async (ctx) => {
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
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            `${messagesRestricted ? "✅ Enable" : "🔒 Disable"} Messages`,
            "control:toggle_messages"
          ),
        ],
        [
          Markup.button.callback(
            `${mediaRestricted ? "✅ Enable" : "🔒 Disable"} Media`,
            "control:toggle_media"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "settings_menu:control"),
          Markup.button.callback("❌ Close", "settings_menu:close"),
        ],
      ]).reply_markup,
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
systemControlCallbacks.action("control:toggle_messages", async (ctx) => {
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
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback(
              `${newValue ? "✅ Enable" : "🔒 Disable"} Messages`,
              "control:toggle_messages"
            ),
          ],
          [
            Markup.button.callback(
              `${mediaRestricted ? "✅ Enable" : "🔒 Disable"} Media`,
              "control:toggle_media"
            ),
          ],
          [
            Markup.button.callback("⬅️ Back", "settings_menu:control"),
            Markup.button.callback("❌ Close", "settings_menu:close"),
          ],
        ]).reply_markup,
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
systemControlCallbacks.action("control:toggle_media", async (ctx) => {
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
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback(
              `${messagesRestricted ? "✅ Enable" : "🔒 Disable"} Messages`,
              "control:toggle_messages"
            ),
          ],
          [
            Markup.button.callback(
              `${newValue ? "✅ Enable" : "🔒 Disable"} Media`,
              "control:toggle_media"
            ),
          ],
          [
            Markup.button.callback("⬅️ Back", "settings_menu:control"),
            Markup.button.callback("❌ Close", "settings_menu:close"),
          ],
        ]).reply_markup,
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
systemControlCallbacks.action("control:ratings", async (ctx) => {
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
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            `${ratingsEnabled ? "❌ Disable" : "✅ Enable"} Ratings`,
            "control:toggle_ratings"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "settings_menu:control"),
          Markup.button.callback("❌ Close", "settings_menu:close"),
        ],
      ]).reply_markup,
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
systemControlCallbacks.action("control:toggle_ratings", async (ctx) => {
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
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            `${newValue ? "❌ Disable" : "✅ Enable"} Ratings`,
            "control:toggle_ratings"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "settings_menu:control"),
          Markup.button.callback("❌ Close", "settings_menu:close"),
        ],
      ]).reply_markup,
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
systemControlCallbacks.action("control:queuestats", async (ctx) => {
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

  const { getAggregatedBullMQStats } = await import(
    "../../../services/bullmqStatsAggregator"
  );
  const { formatBullMQStatsMessage } = await import("../shared/utilities");

  try {
    const stats = await getAggregatedBullMQStats();
    const message = formatBullMQStatsMessage(stats as any);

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
