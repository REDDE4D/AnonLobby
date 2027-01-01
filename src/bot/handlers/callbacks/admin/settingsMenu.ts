// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
import { adminHomeView } from "../../../views/adminMenu";
import { auditAdminAction } from "../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";
import {
  CATEGORY_DISPLAY,
  CATEGORY_SUB_GROUPS,
  getSubGroup,
  getSubGroupForKey,
  getSettingLabel,
} from "../../../../utils/settingsMeta";
import {
  TAXONOMY,
  getCategoriesForGrouping,
  findCategoryById,
  Grouping,
} from "../settings/taxonomy";

export const settingsMenuCallbacks = new Composer<BotContext>();

// Session storage for setting editing
interface SettingEditSession {
  key: string;
  category: SettingCategory;
  currentValue: any;
  backCallback: string;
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
 * Dynamically registered for all categories defined in the taxonomy.
 */
const allCategoryIds = TAXONOMY.flatMap((g) => g.categories.map((c) => c.id));

const shortcutParents: Record<string, string> = {
  j: "admin_menu:joining",
  l: "admin_menu:lobby",
  u: "lobby_setup:open",
};

function settingParent(setting: BotSetting, origin: string | undefined) {
  const subGroup = getSubGroupForKey(setting.category, setting.key);
  if (origin && shortcutParents[origin]) return shortcutParents[origin];
  if (origin === "fa") return `settings_menu:${setting.category}:a`;
  if (origin === "sj" && subGroup) return `settings_sub:${setting.category}:${subGroup}:j`;
  return subGroup
    ? `settings_sub:${setting.category}:${subGroup}${origin === "su" ? ":u" : origin === "sa" ? ":a" : ""}`
    : `settings_menu:${setting.category}`;
}

const sectionForCategory: Record<string, string> = {
  approval: "joining",
  appeals: "joining",
  hub: "joining",
  aliases: "chat",
  moderation: "chat",
  quotas: "chat",
  rate_limits: "chat",
  relay: "chat",
};

for (const category of allCategoryIds) {
  settingsMenuCallbacks.callbackQuery([`settings_menu:${category}`, `settings_menu:${category}:u`, `settings_menu:${category}:a`], async (ctx) => {
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    // Clear any active edit session when navigating to category view
    clearSettingEditSession(user.telegram_id);

    const taxonomyEntry = findCategoryById(category)?.entry;
    const catLabel = taxonomyEntry?.label ?? category;
    const catIcon = taxonomyEntry?.icon ?? "⚙️";
    const catDisplay = { label: catLabel, icon: catIcon };
    const catMeta = CATEGORY_SUB_GROUPS[category];

    // Determine back button destination (parent grouping)
    const parentGrouping = findCategoryById(category)?.grouping;
    const section = sectionForCategory[category];
    const origin = ctx.callbackQuery.data.split(":")[2];
    const backCallback = origin === "u" ? shortcutParents.u
      : origin === "a" ? `settings_grouping:${parentGrouping}`
      : section ? `admin_menu:${section}`
      : parentGrouping ? `settings_grouping:${parentGrouping}` : "settings_menu:back";

    if (catMeta?.hasSubGroups) {
      // Show sub-group navigation buttons
      const keyboard = new InlineKeyboard();

      const subGroupList = catMeta.subGroups
        .map((sg) => `  ${sg.icon} <b>${sg.label}</b> — ${sg.keys.length} setting${sg.keys.length !== 1 ? "s" : ""}`)
        .join("\n");

      for (const sg of catMeta.subGroups) {
        keyboard
          .text(
            sg.label,
            `settings_sub:${category}:${sg.slug}${origin ? `:${origin}` : ""}`
          )
          .style("primary")
          .row();
      }

      keyboard
        .text(category === "topics" ? "⬅️ Back" : "Back", backCallback)
        .text(category === "topics" ? "❌ Close" : "Close", "settings_menu:close").style("danger");

      await safeEditMessageText(
        ctx,
        `${catDisplay.icon} <b>${catDisplay.label}</b>\n\n` +
          `Select a section:\n\n${subGroupList}`,
        { parse_mode: "HTML", reply_markup: keyboard }
      );
    } else {
      // Flat view for categories without sub-groups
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
        const restartFlag = setting.requires_restart ? "⚠️ " : "";
        message += `<b>${restartFlag}${label}:</b> ${displayValue}\n`;
        message += `<i>${setting.description}</i>\n\n`;
        keyboard.text(category === "topics" ? `✏️ Edit ${label}` : label, `edit_setting:${setting.key}${origin === "a" ? ":fa" : ""}`).row();
      }

      keyboard
        .text(category === "topics" ? "⬅️ Back" : "Back", backCallback)
        .text(category === "topics" ? "❌ Close" : "Close", "settings_menu:close").style("danger");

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
settingsMenuCallbacks.callbackQuery(/^settings_sub:([^:]+):([^:]+)(?::([jua]))?$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  clearSettingEditSession(user.telegram_id);

  const category = ctx.match[1];
  const slug = ctx.match[2];
  const origin = ctx.match[3];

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
    const restartFlag = setting.requires_restart ? "⚠️ " : "";
    message += `<b>${restartFlag}${label}:</b> ${displayValue}\n`;
    message += `<i>${setting.description}</i>\n\n`;
    keyboard.text(label, `edit_setting:${setting.key}${origin ? `:s${origin}` : ""}`).row();
  }

  // Back goes to category (sub-group list), not main menu
  keyboard
    .text("Back", origin === "j" ? shortcutParents.j : `settings_menu:${category}${origin ? `:${origin}` : ""}`)
    .text("Close", "settings_menu:close").style("danger");

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Back to main settings menu (root)
 */
settingsMenuCallbacks.callbackQuery("settings_menu:back", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  // Clear any active edit session when navigating back to main menu
  clearSettingEditSession(user.telegram_id);

  await safeAnswerCallback(ctx);
  const { text, keyboard } = await adminHomeView();
  await safeEditMessageText(ctx, text, { parse_mode: "HTML", reply_markup: keyboard });
});

/**
 * Grouping view — shows two-column category buttons for a given grouping
 */
settingsMenuCallbacks.callbackQuery(/^settings_grouping:(lobby|operator)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  clearSettingEditSession(user.telegram_id);

  const grouping = ctx.match[1] as Grouping;
  const categories = getCategoriesForGrouping(grouping);
  const groupingLabel = grouping === "lobby" ? "🏛️ Lobby behavior" : "⚙️ Operator / Infra";

  const keyboard = new InlineKeyboard();
  for (let i = 0; i < categories.length; i += 2) {
    const a = categories[i];
    const b = categories[i + 1];
    keyboard.text(`${a.icon} ${a.label}`, `settings_menu:${a.id}:a`).style("primary");
    if (b) keyboard.text(`${b.icon} ${b.label}`, `settings_menu:${b.id}:a`).style("primary");
    keyboard.row();
  }
  keyboard
    .text("Back", grouping === "operator" ? "admin_menu:system" : "settings_menu:back")
    .text("Close", "settings_menu:close").style("danger");

  await safeEditMessageText(
    ctx,
    `${groupingLabel}\n\nSelect a category:`,
    { parse_mode: "HTML", reply_markup: keyboard }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Edit setting - show current value and prompt for new value
 */
settingsMenuCallbacks.callbackQuery(/^edit_setting:([^:]+)(?::(j|l|u|sj|su|sa|fa))?$/, async (ctx) => {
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

  const origin = ctx.match[2];
  const backCallback = settingParent(setting, origin);
  const suffix = origin ? `:${origin}` : "";

  // Store session for text input handling
  settingEditSessions.set(user.telegram_id, {
    key: setting.key,
    category: setting.category,
    currentValue: setting.value,
    backCallback,
  });

  const label = getSettingLabel(setting.key);
  const displayValue = formatSettingValueForDisplay(setting);

  let constraints = "";
  if (setting.min_value !== null || setting.max_value !== null) {
    constraints = `\n<b>Valid range:</b> ${setting.min_value ?? "any"} to ${
      setting.max_value ?? "any"
    }`;
  }

  const approvalModes = [
    { value: "media", label: "Required media", detail: "New members send the required media to qualify." },
    { value: "text", label: "Introduction", detail: "New members submit an introduction for review." },
    { value: "instant", label: "Instant approval", detail: "New members qualify immediately." },
    { value: "hybrid", label: "Introduction and media options", detail: "The introduction and media policy determines what new members must submit." },
  ];
  const currentMode = key === "approval_mode" ? approvalModes.find(mode => mode.value === setting.value) : undefined;
  const message = currentMode
    ? `<b>${label}</b>\n\nCurrent choice: <b>${currentMode.label}</b>\n\n${currentMode.detail}`
    : `<b>Edit ${label}</b>\n\n` +
    `<b>Current value:</b> ${displayValue}\n` +
    `${constraints}\n\n` +
    `<i>${setting.description}</i>\n\n` +
    (setting.type === "boolean" ? "Choose On or Off, or send a value." : "Send the new value.");

  const keyboard = new InlineKeyboard();

  // Add special buttons for boolean settings
  if (setting.type === "boolean") {
    keyboard
      .text("On", `set_setting:${key}:true${suffix}`).style("success")
      .text("Off", `set_setting:${key}:false${suffix}`).style("danger")
      .row();
  }

  // Add special buttons for approval_mode setting
  if (setting.key === "approval_mode") {
    for (const mode of approvalModes) {
      const isCurrent = setting.value === mode.value;
      keyboard
        .text(
          `${isCurrent ? "✓ " : ""}${mode.label}`,
          `set_setting:${key}:${mode.value}${suffix}`
        )
        .row();
    }
  }

  if (key === "approval_mode") {
    keyboard.text("Back", backCallback);
  } else {
    keyboard.text("Cancel", backCallback).text("Close", "settings_menu:close");
  }

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Set setting value (from button click)
 */
settingsMenuCallbacks.callbackQuery(/^set_setting:([^:]+):([^:]+)(?::(j|l|u|sj|su|sa|fa))?$/, async (ctx) => {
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

    clearSettingEditSession(user.telegram_id);
    const backCallback = setting ? settingParent(setting, ctx.match[3]) : "settings_menu:back";

    const restartNote = setting?.requires_restart
      ? `\n\n⚠️ <b>This change requires a bot restart to take effect.</b>`
      : "";

    // Show success message with back/close buttons
    await safeEditMessageText(
      ctx,
      `✅ <b>Setting Updated</b>\n\n` +
        `<b>${getSettingLabel(key)}:</b> ${setting ? formatSettingValueForDisplay(setting) : parsedValue}` +
        restartNote +
        `\n\nSetting has been saved successfully.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("Back", backCallback)
          .text("Close", "settings_menu:close").style("danger"),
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

