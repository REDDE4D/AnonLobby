import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import * as dynamicSettings from "../../../utils/dynamicSettings";
import { logger } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";

export const informationCommands = new Composer<BotContext>();

/**
 * /test command
 */
informationCommands.command("test", async (ctx) => {
  const user = ctx.dbUser!;
  await ctx.reply(
    `✅ <b>Bot is working!</b>\n\n` +
      `👤 Your alias: ${escapeHtml(user.alias || "Not set")}\n` +
      `🆔 User ID: ${user.id}\n` +
      `📊 Status: ${user.is_banned ? "Banned" : "Active"}`,
    { parse_mode: "HTML" }
  );
});

/**
 * /rules command
 */
informationCommands.command("rules", async (ctx) => {
  const { getActiveRules, formatRulesMessage } = await import(
    "../../services/rulesService"
  );

  const rules = await getActiveRules();
  const message = formatRulesMessage(rules);

  await ctx.reply(message, { parse_mode: "HTML" });
});

/**
 * /welcome command
 */
informationCommands.command("welcome", async (ctx) => {
  const { getActiveWelcomeMessage, formatWelcomeMessage } = await import(
    "../../services/welcomeService"
  );

  const welcomeMessage = await getActiveWelcomeMessage();
  const message = formatWelcomeMessage(welcomeMessage);

  await ctx.reply(message, { parse_mode: "HTML" });
});

/**
 * /version command - display bot version
 */
informationCommands.command("version", async (ctx) => {
  // Dynamic import to avoid TypeScript compilation issues with JSON modules
  const { readFile } = await import("fs/promises");
  const { join } = await import("path");
  const lobbyName = dynamicSettings.getLobbyName();

  try {
    const packageJsonPath = join(__dirname, "../../../../package.json");
    const packageJsonContent = await readFile(packageJsonPath, "utf-8");
    const packageJson = JSON.parse(packageJsonContent);
    const version = packageJson.version;
    const name = packageJson.name;

    await ctx.reply(
      `🤖 <b>${lobbyName} Bot</b>\n\n` +
        `<b>Version:</b> ${version}\n` +
        `<b>Package:</b> ${name}\n\n` +
        `<i>Running smoothly! 🚀</i>`,
      { parse_mode: "HTML" }
    );
  } catch (error) {
    logger.error("Error reading package.json", { error });
    await ctx.reply(
      `🤖 <b>${lobbyName} Bot</b>\n\n` +
        `<i>Version information unavailable</i>`,
      { parse_mode: "HTML" }
    );
  }
});
