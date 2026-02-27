/**
 * Restriction Control Callbacks
 * Handles: Content restriction toggles (messages and media)
 * Callback prefixes: control:restrictions*, control:toggle_messages*, control:toggle_media*
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../../middleware/auth";
import { logger } from "../../../../../utils/logger";
import { settingsManager } from "../../../../../utils/settingsManager";
import { updateSetting } from "../../../../services/settingsService";
import { auditAdminAction } from "../../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../../shared/helpers";

export const restrictionControlCallbacks = new Composer<BotContext>();

/**
 * Content Restrictions Panel
 */
restrictionControlCallbacks.callbackQuery("control:restrictions", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../../services/settingsService");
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
restrictionControlCallbacks.callbackQuery("control:toggle_messages", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../../services/settingsService");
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
restrictionControlCallbacks.callbackQuery("control:toggle_media", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../../services/settingsService");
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
