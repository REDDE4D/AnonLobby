import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  findSimilarAliases,
  setUserRole,
  setWhitelist,
  UserRole,
} from "../../services/user";
import { escapeHtml } from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import { auditAdminAction, logCriticalError } from "../../../utils/auditLog";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { isMod, isAdmin } from "./shared";

export const adminCommandsHandler = new Composer<BotContext>();

/**
 * /promote command - change user role (admin only)
 */
adminCommandsHandler.command("promote", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  if (parts.length < 3) {
    await ctx.reply(
      "❓ <b>Promote User</b>\n\n" +
        "Usage: `/promote <alias> <role>`\n\n" +
        "Roles: user, mod, admin"
    );
    return;
  }

  // Last word is the role, everything else is the alias
  const newRole = parts[parts.length - 1] as UserRole;
  const targetAlias = parts.slice(1, -1).join(" ");

  if (!["user", "mod", "admin"].includes(newRole)) {
    await ctx.reply("❌ Invalid role. Must be: user, mod, or admin");
    return;
  }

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
adminCommandsHandler.command("whitelist", async (ctx) => {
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
        "Usage: `/whitelist <alias>`\n\n" +
        "Adds user to whitelist (bypasses quotas)."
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
adminCommandsHandler.command("unwhitelist", async (ctx) => {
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
        "Usage: `/unwhitelist <alias>`\n\n" +
        "Removes user from whitelist."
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
