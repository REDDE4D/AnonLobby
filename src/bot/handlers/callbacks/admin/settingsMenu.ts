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

  // Clear any active edit session when closing the menu
  clearSettingEditSession(user.telegram_id);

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

    // Clear any active edit session when navigating to category view
    clearSettingEditSession(user.telegram_id);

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

  // Clear any active edit session when navigating back to main menu
  clearSettingEditSession(user.telegram_id);

  const keyboard = Markup.inlineKeyboard([
    [
      Markup.button.callback("⚙️ Quotas", "settings_menu:quotas"),
      Markup.button.callback("🛡️ Moderation", "settings_menu:moderation"),
    ],
    [
      Markup.button.callback("📨 Relay", "settings_menu:relay"),
      Markup.button.callback("👤 Aliases", "settings_menu:aliases"),
    ],
    [
      Markup.button.callback("⚡ Rate Limits", "settings_menu:rate_limits"),
      Markup.button.callback("✅ Approval", "settings_menu:approval"),
    ],
    [
      Markup.button.callback("🔧 System", "settings_menu:system"),
      Markup.button.callback("📝 Rejections", "settings_menu:rejection_reasons"),
    ],
    [Markup.button.callback("❌ Close", "settings_menu:close")],
  ]);

  await safeEditMessageText(
    ctx,
    "⚙️ <b>Settings</b>\n\n" +
      "Configure bot behavior:\n" +
      "• <b>Quotas & Moderation</b> - Requirements and thresholds\n" +
      "• <b>Relay & Aliases</b> - Message handling and display\n" +
      "• <b>Rate Limits & Approval</b> - Limits and registration\n" +
      "• <b>System & Rejections</b> - Cache and rejection messages",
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

  // Add special buttons for approval_mode setting
  if (setting.key === "approval_mode") {
    const modes = [
      { value: "media", label: "📸 Media" },
      { value: "text", label: "✍️ Text" },
      { value: "instant", label: "⚡ Instant" },
      { value: "hybrid", label: "🔀 Hybrid" },
    ];

    for (const mode of modes) {
      const isCurrent = setting.value === mode.value;
      buttons.push([
        Markup.button.callback(
          `${isCurrent ? "✓ " : ""}${mode.label}`,
          `set_setting:${key}:${mode.value}`
        ),
      ]);
    }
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

