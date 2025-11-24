import { Composer } from "telegraf";
import { BotContext } from "../middleware/auth";
import { logger } from "../../utils/logger";
import {
  getSettingEditSession,
  clearSettingEditSession,
} from "./callbacks/adminMenuCallbacks";
import { updateSetting } from "../services/settingsService";
import { settingsManager } from "../../utils/settingsManager";
import { auditAdminAction } from "../../utils/auditLog";

/**
 * Text handler for admin setting edits
 * This middleware intercepts text messages when a user has an active setting edit session
 * and processes the input as a setting value update.
 *
 * IMPORTANT: This must be placed BEFORE the relay middleware in the middleware chain
 * to prevent setting values from being relayed to the lobby.
 */
export const settingsTextHandler = new Composer<BotContext>();

settingsTextHandler.on("text", async (ctx, next) => {
  const user = ctx.dbUser!;

  // Check if user has an active setting edit session
  const session = getSettingEditSession(user.telegram_id);

  if (!session) {
    // No active session, pass to next middleware (relay)
    return next();
  }

  // User has an active session, process the setting update
  try {
    const inputValue = ctx.message.text.trim();

    // Parse the value based on type
    let parsedValue: any;

    const { getSetting } = await import("../services/settingsService");
    const setting = await getSetting(session.key);

    if (!setting) {
      await ctx.reply("❌ Setting not found. Please try again with /settings");
      clearSettingEditSession(user.telegram_id);
      return;
    }

    // Parse based on setting type
    if (setting.type === "boolean") {
      const lowerValue = inputValue.toLowerCase();
      if (
        lowerValue === "true" ||
        lowerValue === "yes" ||
        lowerValue === "1" ||
        lowerValue === "enable" ||
        lowerValue === "enabled"
      ) {
        parsedValue = true;
      } else if (
        lowerValue === "false" ||
        lowerValue === "no" ||
        lowerValue === "0" ||
        lowerValue === "disable" ||
        lowerValue === "disabled"
      ) {
        parsedValue = false;
      } else {
        await ctx.reply(
          "❌ Invalid boolean value. Please use: true/false, yes/no, enable/disable, or 1/0"
        );
        return;
      }
    } else if (setting.type === "number") {
      parsedValue = parseFloat(inputValue);
      if (isNaN(parsedValue)) {
        await ctx.reply(
          "❌ Invalid number. Please enter a valid numeric value."
        );
        return;
      }
    } else if (setting.type === "json") {
      try {
        parsedValue = JSON.parse(inputValue);
      } catch (error) {
        await ctx.reply(
          "❌ Invalid JSON. Please enter a valid JSON string.\n\n" +
            `Error: ${error instanceof Error ? error.message : "Unknown error"}`
        );
        return;
      }
    } else {
      // String type
      parsedValue = inputValue;
    }

    // Update the setting
    await updateSetting(session.key, parsedValue, user.telegram_id);

    // Refresh settings manager cache
    await settingsManager.refresh();

    // Clear the session
    clearSettingEditSession(user.telegram_id);

    // Log the action
    await auditAdminAction(
      user.alias!,
      `Setting Updated: ${session.key}`,
      `New value: ${parsedValue}`
    );

    const label = session.key
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ");

    await ctx.reply(
      `✅ <b>Setting Updated Successfully</b>\n\n` +
        `<b>${label}:</b> ${parsedValue}\n\n` +
        `Use /settings to return to the settings menu.`,
      { parse_mode: "HTML" }
    );

    logger.info(
      `Setting '${session.key}' updated to '${parsedValue}' by ${user.alias} via text input`
    );
  } catch (error) {
    logger.error("Failed to update setting via text input", {
      session,
      error,
    });

    await ctx.reply(
      `❌ <b>Failed to update setting</b>\n\n` +
        `Error: ${
          error instanceof Error ? error.message : "Unknown error"
        }\n\n` +
        `Please try again with /settings`,
      { parse_mode: "HTML" }
    );

    // Clear the session on error
    clearSettingEditSession(user.telegram_id);
  }
});
