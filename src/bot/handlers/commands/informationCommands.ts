// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import * as dynamicSettings from "../../../utils/dynamicSettings";
import { getProjectVersion, projectRevision, PROJECT_CREDITS, PROJECT_REPOSITORY } from "../../../utils/projectInfo";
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
  const lobbyName = escapeHtml(dynamicSettings.getLobbyName());
  const version = escapeHtml(getProjectVersion());
  const revision = projectRevision
    ? `\n<b>Build:</b> <a href="${PROJECT_REPOSITORY}/commit/${projectRevision}">${projectRevision.slice(0, 7)}</a>`
    : "";
  await ctx.reply(
    `<b>${lobbyName}</b> · AnonLobby\n<b>Version:</b> ${version}${revision}\n\n` +
      `<a href="${PROJECT_REPOSITORY}">Official GitHub repository</a>\n${PROJECT_CREDITS}`,
    { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
  );
});
