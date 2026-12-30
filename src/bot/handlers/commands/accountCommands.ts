// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import * as dynamicSettings from "../../../utils/dynamicSettings";

export const accountCommands = new Composer<BotContext>();

/**
 * /leave command - permanently leave the lobby
 */
accountCommands.command("leave", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("❌ You haven't joined the lobby yet. Use /start to join.");
    return;
  }

  // Import InlineKeyboard for inline keyboard
  const { InlineKeyboard } = await import("grammy");

  // Send confirmation message with inline buttons
  await ctx.reply(
    `⚠️ <b>Leave ${dynamicSettings.getLobbyName()}</b>\n\n` +
      `Are you sure you want to permanently leave the lobby?\n\n` +
      `<b>This action will:</b>\n` +
      `• Delete your account and all your data\n` +
      `• Remove all your messages from the lobby\n` +
      `• Clear your reputation and statistics\n` +
      `• Cannot be undone\n\n` +
      `You can always rejoin later by using /start again.`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("✅ Yes, Leave", "confirm_leave")
        .text("❌ Cancel", "cancel_leave"),
    }
  );
});
