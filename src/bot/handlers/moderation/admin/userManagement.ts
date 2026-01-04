import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import {
  getUserByAlias,
  findSimilarAliases,
  setUserRole,
  setWhitelist,
  UserRole,
} from "../../../services/user";
import { escapeHtml } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import { auditAdminAction, logCriticalError } from "../../../../utils/auditLog";
import { sendMessageRateLimited } from "../../../services/rateLimit";
import { isMod, isAdmin, extractAliasAndArgs } from "../shared";

export const userManagementHandler = new Composer<BotContext>();

/**
 * /promote command - change user role (admin only)
 */
userManagementHandler.command("promote", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  if (parts.length < 3) {
    await ctx.reply(
      "❓ <b>Promote User</b>\n\n" +
        "Usage: `/promote &lt;alias&gt; &lt;role&gt;`\n\n" +
        "Roles: user, mod, admin",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Use extractAliasAndArgs to properly handle multi-word aliases
  const {
    alias: targetAlias,
    remainingArgs,
    searchedAlias,
  } = await extractAliasAndArgs(parts.slice(1));

  if (!targetAlias) {
    const suggestions = searchedAlias
      ? await findSimilarAliases(searchedAlias)
      : [];
    let message = `❌ User not found. Make sure the alias is correct.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  // The first remaining arg should be the role
  const newRole = remainingArgs[0] as UserRole;

  if (!newRole || !["user", "mod", "admin"].includes(newRole)) {
    await ctx.reply(
      "❌ Invalid or missing role.\n\n" +
        "Usage: `/promote &lt;alias&gt; &lt;role&gt;`\n\n" +
        "Roles: user, mod, admin",
      { parse_mode: "HTML" }
    );
    return;
  }

  const targetUser = await getUserByAlias(targetAlias);
  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>`;

      const { createDidYouMeanKeyboard } = await import(
        "../../../../utils/telegram"
      );
      const keyboard = createDidYouMeanKeyboard(
        suggestions,
        "promote",
        newRole
      );

      await ctx.reply(message, {
        parse_mode: "HTML",
        reply_markup: keyboard.reply_markup,
      });
    } else {
      await ctx.reply(message, { parse_mode: "HTML" });
    }
    return;
  }

  try {
    await setUserRole(targetUser.id, newRole);

    await ctx.reply(`✅ ${targetAlias} is now a ${newRole}.`);

    // Notify user
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `🎖️ Your role has been changed to: <b>${newRole}</b>`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      user.alias!,
      `User Promoted: ${targetAlias}`,
      `New role: ${newRole}`
    );

    logger.info(`User ${targetAlias} promoted to ${newRole} by ${user.alias}`);
  } catch (error) {
    logger.error("Error promoting user", { error });
    await logCriticalError(
      `Failed to promote user ${targetAlias} to ${newRole}`,
      {
        admin: user.alias,
        targetAlias,
        newRole,
        error: error instanceof Error ? error.message : String(error),
      }
    ).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /whitelist command - add/remove from whitelist (admin only)
 */
userManagementHandler.command("whitelist", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Whitelist User</b>\n\n" +
        "Usage: `/whitelist &lt;alias&gt;`\n\n" +
        "Adds user to whitelist (bypasses quotas).",
      { parse_mode: "HTML" }
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");

  // Debug logging to investigate encoding issues
  logger.info(`Whitelist command - searching for alias: "${targetAlias}"`, {
    aliasLength: targetAlias.length,
    aliasBytes: Buffer.from(targetAlias).toString("hex"),
    codePoints: Array.from(targetAlias).map((c) => c.codePointAt(0)),
    admin: user.alias,
  });

  // Query all aliases containing similar characters for comparison
  const { queryMany } = await import("../../../../db");
  const allUsers = await queryMany<any>(
    `SELECT alias, encode(alias::bytea, 'hex') as alias_hex FROM users WHERE alias LIKE $1 LIMIT 10`,
    [`%${targetAlias.substring(0, 3)}%`]
  );
  logger.info(`Similar aliases in database:`, {
    count: allUsers.length,
    aliases: allUsers.map((u: any) => ({ alias: u.alias, hex: u.alias_hex })),
  });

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
    await setWhitelist(targetUser.id, true);
    await ctx.reply(`✅ ${targetAlias} has been whitelisted.`);

    await auditAdminAction(
      user.alias!,
      `User Whitelisted: ${targetAlias}`,
      "User can now send media without approval"
    );

    logger.info(`User ${targetAlias} whitelisted by ${user.alias}`);
  } catch (error) {
    logger.error("Error whitelisting user", { error });
    await logCriticalError(`Failed to whitelist user ${targetAlias}`, {
      admin: user.alias,
      targetAlias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /unwhitelist command - remove from whitelist (admin only)
 */
userManagementHandler.command("unwhitelist", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Remove from Whitelist</b>\n\n" +
        "Usage: `/unwhitelist &lt;alias&gt;`\n\n" +
        "Removes user from whitelist.",
      { parse_mode: "HTML" }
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
    await setWhitelist(targetUser.id, false);
    await ctx.reply(`✅ ${targetAlias} has been removed from whitelist.`);

    await auditAdminAction(
      user.alias!,
      `User Unwhitelisted: ${targetAlias}`,
      "Media now requires approval again"
    );

    logger.info(`User ${targetAlias} un-whitelisted by ${user.alias}`);
  } catch (error) {
    logger.error("Error removing from whitelist", { error });
    await ctx.reply("❌ An error occurred.");
  }
});
