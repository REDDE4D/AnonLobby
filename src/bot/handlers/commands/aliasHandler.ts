import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { setUserAlias, validateAlias, isAliasTaken } from "../../services/user";
import { getRankEmoji } from "../../services/rankService";
import { settingsManager } from "../../../utils/settingsManager";
import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { escapeHtml } from "../../../utils/telegram";

export const aliasHandler = new Composer<BotContext>();

// Track users in alias input mode
// Using LRUCache with 30-minute TTL to prevent memory leaks for abandoned setups
const aliasInputMode = new LRUCache<number, boolean>({
  maxSize: 1000,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});

// Start automatic cleanup
aliasInputMode.startAutoCleanup();

/**
 * Export function to get the alias input mode cache
 * This allows other modules to set users into alias input mode
 */
export function getAliasInputMode(): LRUCache<number, boolean> {
  return aliasInputMode;
}

/**
 * Handle alias input from users
 */
aliasHandler.on("text", async (ctx, next) => {
  const user = ctx.dbUser!;

  // Check if user is in alias input mode
  if (!aliasInputMode.has(user.telegram_id)) {
    return next();
  }

  const text = ctx.message.text;

  // Skip if it's a command
  if (text.startsWith("/")) {
    return next();
  }

  // Validate alias
  const validation = validateAlias(text);
  if (!validation.valid) {
    await ctx.reply(`❌ ${validation.error}\n\nPlease try another alias:`);
    return;
  }

  // Check if alias is taken
  const taken = await isAliasTaken(text, user.id);
  if (taken) {
    await ctx.reply(
      `❌ The alias "${text}" is already taken.\n\nPlease choose a different alias:`
    );
    return;
  }

  // Set alias
  try {
    // Check if user already had an alias (changing vs first-time setting)
    const isChangingAlias = user.alias !== null;

    await setUserAlias(user.id, text);
    aliasInputMode.delete(user.telegram_id);

    const rankEmoji = getRankEmoji(user.reputation);

    // Different messages for first-time vs changing alias
    if (isChangingAlias) {
      // User is changing their existing alias
      await ctx.reply(
        `✅ <b>Alias Changed!</b>\n\n` +
          `Your new alias: ${rankEmoji} ${escapeHtml(text)}\n\n` +
          `Your alias has been successfully updated. Everyone in the lobby will now see your new alias.`,
        { parse_mode: "HTML" }
      );
      logger.info(`User ${user.telegram_id} changed alias`);
    } else {
      // User is setting alias for the first time
      await ctx.reply(
        `✅ <b>Alias Set!</b>\n\n` +
          `Your alias: ${rankEmoji} ${escapeHtml(text)}\n\n` +
          `<b>Next Steps:</b>\n` +
          `📸 Send ${settingsManager.getInitialMediaRequirement()} media items within the next ${settingsManager.getInitialMediaWindowMinutes()} minutes to fully join the lobby.\n\n` +
          `Media can be:\n` +
          `• Photos 🖼️\n` +
          `• Videos 🎥\n` +
          `• Documents 📄\n` +
          `• Audio 🎵\n` +
          `• Voice messages 🎤\n` +
          `• Animations 🎞️\n\n` +
          `After that, you'll need to send ${settingsManager.getWeeklyMediaRequirement()} media per week to stay active.\n\n` +
          `Type /help for more information!`,
        { parse_mode: "HTML" }
      );
      logger.info(`User ${user.telegram_id} set alias`);
    }
  } catch (error) {
    logger.error("Error setting alias", { error, userId: user.id });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});
