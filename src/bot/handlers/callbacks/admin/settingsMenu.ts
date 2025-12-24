/**
 * Settings Menu Callbacks
 * Extracted from adminMenuCallbacks.ts
 * Handles all settings-related actions (categories, editing, viewing)
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import {
  getSettingsByCategory,
  updateSetting,
  formatSettingValueForDisplay,
  getSetting,
} from "../../../services/settingsService";
import { settingsManager } from "../../../../utils/settingsManager";
import { SettingCategory } from "../../../../types/database";
import { auditAdminAction } from "../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";

export const settingsMenuCallbacks = new Composer<BotContext>();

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
 * Export session accessors for external use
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
 * Close settings menu
 */
settingsMenuCallbacks.action("settings_menu:close", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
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
 * Category view handlers - show settings in each category
 */
const categoryHandlers = [
  "quotas",
  "moderation",
  "relay",
  "aliases",
  "rate_limits",
  "approval",
  "system",
] as const;

for (const category of categoryHandlers) {
  settingsMenuCallbacks.action(`settings_menu:${category}`, async (ctx) => {
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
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
      approval: "✅ Approval Settings",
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
settingsMenuCallbacks.action("settings_menu:back", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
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
      Markup.button.callback("✅ Approval", "settings_menu:approval"),
    ],
    [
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
      "✅ <b>Approval</b> - Approval modes and requirements\n" +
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
settingsMenuCallbacks.action(/^edit_setting:(.+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const key = ctx.match[1];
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
settingsMenuCallbacks.action(/^set_setting:([^:]+):(.+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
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
 * Warnings Management View
 */
settingsMenuCallbacks.action(
  /^settings_menu:warnings(?::(\d+))?$/,
  async (ctx) => {
    const user = ctx.dbUser!;

    if (user.role !== "admin") {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    const page = ctx.match[1] ? parseInt(ctx.match[1]) : 0;
    const pageSize = 10;

    const { queryMany } = await import("../../../../db");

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
 * View individual user's warnings
 */
settingsMenuCallbacks.action(/^view_warnings:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const userId = parseInt(ctx.match[1]);

  const { queryOne, queryMany } = await import("../../../../db");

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
settingsMenuCallbacks.action(/^clear_warnings:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const userId = parseInt(ctx.match[1]);

  const { query, queryOne } = await import("../../../../db");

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
