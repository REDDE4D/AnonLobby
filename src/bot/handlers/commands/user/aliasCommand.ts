// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { canChangeAlias } from "../../../services/user";
import { escapeHtml } from "../../../../utils/telegram";
import { getAliasInputMode } from "../aliasHandler";

export const aliasCommand = new Composer<BotContext>();

/**
 * /alias command
 */
aliasCommand.command("alias", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  // Check cooldown (7 days)
  const cooldownCheck = canChangeAlias(user);
  if (!cooldownCheck.canChange) {
    const lastChanged = user.alias_changed_at
      ? new Date(user.alias_changed_at)
      : new Date();
    const availableAt = new Date(
      lastChanged.getTime() + 7 * 24 * 60 * 60 * 1000
    );
    const daysRemaining = Math.ceil(
      (availableAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)
    );

    await ctx.reply(
      `⏳ <b>Alias Change Cooldown</b>\n\n` +
        `You can only change your alias every 7 days.\n\n` +
        `<b>Current alias:</b> ${escapeHtml(user.alias)}\n` +
        `<b>Last changed:</b> ${lastChanged.toLocaleDateString()}\n` +
        `<b>Available on:</b> ${availableAt.toLocaleDateString()} (${daysRemaining} day${
          daysRemaining === 1 ? "" : "s"
        } remaining)`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const aliasInputMode = getAliasInputMode();
  aliasInputMode.set(user.telegram_id, true);

  await ctx.reply(
    `🔄 <b>Change Alias</b>\n\n` +
      `Current alias: ${escapeHtml(user.alias)}\n\n` +
      `Send your new alias:\n` +
      `• 3-24 characters\n` +
      `• Can include emoji and spaces\n` +
      `• Must be unique`,
    { parse_mode: "HTML" }
  );
});
