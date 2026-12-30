// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  findSimilarAliases,
} from "../../services/user";
import {
  deleteLastWarning,
  deleteLastKick,
  deleteLastBan,
} from "../../services/moderationService";
import { escapeHtml } from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import { auditModAction } from "../../../utils/auditLog";
import { isMod } from "./shared";

export const moderationHistoryHandler = new Composer<BotContext>();

/**
 * /delwarn command
 */
moderationHistoryHandler.command("delwarn", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message!.text.split(" ");
  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Delete Warning</b>\n\n" +
        "Usage: `/delwarn <alias>`\n\n" +
        "Deletes the most recent warning for a user."
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");
  const targetUser = await getUserByAlias(targetAlias);

  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  try {
    const success = await deleteLastWarning(targetUser.id);

    if (success) {
      await ctx.reply(`✅ Warning deleted for ${targetAlias}.`);
      await auditModAction(
        user.alias!,
        targetAlias,
        "Warning Deleted",
        "Warning record removed"
      );
    } else {
      await ctx.reply(`❌ No active warnings found for ${targetAlias}.`);
    }
  } catch (error) {
    logger.error("Error deleting warning", { error });
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /delkick command
 */
moderationHistoryHandler.command("delkick", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message!.text.split(" ");
  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Delete Kick</b>\n\n" +
        "Usage: `/delkick <alias>`\n\n" +
        "Deletes the most recent kick for a user."
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");
  const targetUser = await getUserByAlias(targetAlias);

  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  try {
    const success = await deleteLastKick(targetUser.id);

    if (success) {
      await ctx.reply(`✅ Last kick deleted for ${targetAlias}.`);
      await auditModAction(
        user.alias!,
        targetAlias,
        "Kick Deleted",
        "Kick record removed"
      );
    } else {
      await ctx.reply(`❌ No active kicks found for ${targetAlias}.`);
    }
  } catch (error) {
    logger.error("Error deleting kick", { error });
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /delban command
 */
moderationHistoryHandler.command("delban", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message!.text.split(" ");
  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Delete Ban</b>\n\n" +
        "Usage: `/delban <alias>`\n\n" +
        "Deletes the most recent ban record for a user (different from unban)."
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");
  const targetUser = await getUserByAlias(targetAlias);

  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  try {
    const success = await deleteLastBan(targetUser.id);

    if (success) {
      await ctx.reply(`✅ Last ban record deleted for ${targetAlias}.`);
      await auditModAction(
        user.alias!,
        targetAlias,
        "Ban Deleted",
        "Ban record removed"
      );
    } else {
      await ctx.reply(`❌ No active ban records found for ${targetAlias}.`);
    }
  } catch (error) {
    logger.error("Error deleting ban", { error });
    await ctx.reply("❌ An error occurred.");
  }
});
