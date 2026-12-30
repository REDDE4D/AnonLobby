// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation Commands
 * Admin-only commands for federation status and management.
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import {
  isInFederation,
  getFederationInfo,
} from "../../../services/federationService";
import { hasPermission } from "../../../services/roleService";
import { escapeHtml } from "../../../../utils/telegram";

export const federationCommandsHandler = new Composer<BotContext>();

/**
 * /federationstatus - Show federation info (admin only)
 */
federationCommandsHandler.command("federationstatus", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasPermission(user, "manage_settings")) {
    return;
  }

  if (!isInFederation()) {
    await ctx.reply("ℹ️ This bot is not part of a federation.", {
      parse_mode: "HTML",
    });
    return;
  }

  const federation = await getFederationInfo();
  if (!federation) {
    await ctx.reply("⚠️ Failed to fetch federation info.", {
      parse_mode: "HTML",
    });
    return;
  }

  let message =
    `🌐 <b>Federation Status</b>\n\n` +
    `<b>Name:</b> ${escapeHtml(federation.name)}\n` +
    `<b>Bots:</b> ${federation.botIds.length}\n\n`;

  for (const bot of federation.bots) {
    const statusEmoji =
      bot.status === "connected" ? "🟢" :
      bot.status === "disconnected" ? "🔴" :
      bot.status === "error" ? "⚠️" : "⚪";

    message += `${statusEmoji} <b>${escapeHtml(bot.name)}</b>`;
    if (bot.telegramBotUsername) {
      message += ` (@${escapeHtml(bot.telegramBotUsername)})`;
    }
    if (bot.lobbyName) {
      message += ` — ${escapeHtml(bot.lobbyName)}`;
    }
    message += `\n`;
  }

  message += `\n<b>Settings:</b>\n`;
  message += `• Auto-sync bans: ${federation.settings.autoSyncBans ? "✅" : "❌"}\n`;
  message += `• Global aliases: ${federation.settings.globalAliases ? "✅" : "❌"}\n`;
  message += `• Auto-balance: ${federation.settings.autoBalance ? "✅" : "❌"}\n`;
  message += `• Shared admin group: ${federation.settings.sharedAdminGroup ? "✅" : "❌"}\n`;

  await ctx.reply(message, { parse_mode: "HTML" });
});
