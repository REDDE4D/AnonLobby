/**
 * Settings Menu Callbacks
 * Extracted from adminMenuCallbacks.ts
 * Handles all settings-related actions (categories, editing, viewing)
 */

import { Composer, InlineKeyboard } from "grammy";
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
import { SettingCategory, BotSetting } from "../../../../types/database";
import { auditAdminAction } from "../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";
import {
  CATEGORY_DISPLAY,
  CATEGORY_SUB_GROUPS,
  getSubGroup,
  getSubGroupForKey,
  getSettingLabel,
} from "../../../../utils/settingsMeta";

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
settingsMenuCallbacks.callbackQuery("settings_menu:close", async (ctx) => {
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
  settingsMenuCallbacks.callbackQuery(`settings_menu:${category}`, async (ctx) => {
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    // Clear any active edit session when navigating to category view
    clearSettingEditSession(user.telegram_id);

    const catDisplay = CATEGORY_DISPLAY[category];
    const catMeta = CATEGORY_SUB_GROUPS[category];

    if (catMeta?.hasSubGroups) {
      // Show sub-group navigation buttons
      const keyboard = new InlineKeyboard();

      const subGroupList = catMeta.subGroups
        .map((sg) => `  ${sg.icon} <b>${sg.label}</b> — ${sg.keys.length} setting${sg.keys.length !== 1 ? "s" : ""}`)
        .join("\n");

      for (const sg of catMeta.subGroups) {
        keyboard
          .text(
            `${sg.icon} ${sg.label} (${sg.keys.length})`,
            `settings_sub:${category}:${sg.slug}`
          )
          .style("primary")
          .row();
      }

      keyboard
        .text("⬅️ Back to Menu", "settings_menu:back")
        .text("❌ Close", "settings_menu:close").style("danger");

      await safeEditMessageText(
        ctx,
        `${catDisplay.icon} <b>${catDisplay.label}</b>\n\n` +
          `Select a section:\n\n${subGroupList}`,
        { parse_mode: "HTML", reply_markup: keyboard }
      );
    } else {
      // Flat view for small categories (Moderation, Aliases)
      const settings = await getSettingsByCategory(category as SettingCategory);

      if (settings.length === 0) {
        await safeAnswerCallback(ctx, "No settings found");
        return;
      }

      let message = `${catDisplay.icon} <b>${catDisplay.label}</b>\n\n`;
      const keyboard = new InlineKeyboard();

      for (const setting of settings) {
        const displayValue = formatSettingValueForDisplay(setting);
        const label = getSettingLabel(setting.key);
        message += `<b>${label}:</b> ${displayValue}\n`;
        message += `<i>${setting.description}</i>\n\n`;
        keyboard.text(`✏️ Edit ${label}`, `edit_setting:${setting.key}`).row();
      }

      keyboard
        .text("⬅️ Back to Menu", "settings_menu:back")
        .text("❌ Close", "settings_menu:close").style("danger");

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
    }

    await safeAnswerCallback(ctx);
  });
}

/**
 * Sub-group view - shows settings within a specific sub-group
 */
settingsMenuCallbacks.callbackQuery(/^settings_sub:([^:]+):([^:]+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  clearSettingEditSession(user.telegram_id);

  const category = ctx.match[1];
  const slug = ctx.match[2];

  const catDisplay = CATEGORY_DISPLAY[category];
  const subGroup = getSubGroup(category, slug);

  if (!subGroup || !catDisplay) {
    await safeAnswerCallback(ctx, "❌ Unknown sub-group");
    return;
  }

  // Fetch all settings for the category, then filter by sub-group keys
  const allSettings = await getSettingsByCategory(category as SettingCategory);
  const settings = subGroup.keys
    .map((key) => allSettings.find((s) => s.key === key))
    .filter((s): s is BotSetting => s != null);

  if (settings.length === 0) {
    await safeAnswerCallback(ctx, "No settings found in this section");
    return;
  }

  let message = `${catDisplay.icon} ${catDisplay.label} / ${subGroup.icon} <b>${subGroup.label}</b>\n\n`;
  const keyboard = new InlineKeyboard();

  for (const setting of settings) {
    const displayValue = formatSettingValueForDisplay(setting);
    const label = getSettingLabel(setting.key);
    message += `<b>${label}:</b> ${displayValue}\n`;
    message += `<i>${setting.description}</i>\n\n`;
    keyboard.text(`✏️ Edit ${label}`, `edit_setting:${setting.key}`).row();
  }

  // Back goes to category (sub-group list), not main menu
  keyboard
    .text(`⬅️ Back to ${catDisplay.label}`, `settings_menu:${category}`)
    .text("❌ Close", "settings_menu:close").style("danger");

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Back to main settings menu
 */
settingsMenuCallbacks.callbackQuery("settings_menu:back", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  // Clear any active edit session when navigating back to main menu
  clearSettingEditSession(user.telegram_id);

  const keyboard = new InlineKeyboard()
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
    .text("❌ Close", "settings_menu:close").style("danger");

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
      reply_markup: keyboard,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Edit setting - show current value and prompt for new value
 */
settingsMenuCallbacks.callbackQuery(/^edit_setting:(.+)$/, async (ctx) => {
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

  const label = getSettingLabel(setting.key);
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

  const keyboard = new InlineKeyboard();

  // Add special buttons for boolean settings
  if (setting.type === "boolean") {
    keyboard
      .text("✅ Enable", `set_setting:${key}:true`).style("success")
      .text("❌ Disable", `set_setting:${key}:false`).style("danger")
      .row();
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
      keyboard
        .text(
          `${isCurrent ? "✓ " : ""}${mode.label}`,
          `set_setting:${key}:${mode.value}`
        )
        .row();
    }
  }

  // Add cancel button - navigate back to sub-group if applicable
  const cancelSubGroup = getSubGroupForKey(setting.category, setting.key);
  const cancelCallback = cancelSubGroup
    ? `settings_sub:${setting.category}:${cancelSubGroup}`
    : `settings_menu:${setting.category}`;
  keyboard
    .text("❌ Cancel", cancelCallback)
    .text("🔒 Close", "settings_menu:close").style("danger");

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Set setting value (from button click)
 */
settingsMenuCallbacks.callbackQuery(/^set_setting:([^:]+):(.+)$/, async (ctx) => {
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

    // Navigate back to sub-group if applicable
    const backSubGroup = setting ? getSubGroupForKey(setting.category, setting.key) : null;
    const backCallback = backSubGroup && setting
      ? `settings_sub:${setting.category}:${backSubGroup}`
      : setting
        ? `settings_menu:${setting.category}`
        : "settings_menu:back";

    // Show success message with back/close buttons
    await safeEditMessageText(
      ctx,
      `✅ <b>Setting Updated</b>\n\n` +
        `<b>${key}:</b> ${parsedValue}\n\n` +
        `Setting has been saved successfully.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", backCallback)
          .text("❌ Close", "settings_menu:close").style("danger"),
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

