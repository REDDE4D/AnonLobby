// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import {
  getUserByAlias,
  findSimilarAliases,
} from "../../../services/user";
import { issueKick } from "../../../services/moderationService";
import { markUserForReapproval } from "../../../services/approvalService";
import { escapeHtml } from "../../../../utils/telegram";
import { logModAction, logger } from "../../../../utils/logger";
import { logCriticalError, auditModAction } from "../../../../utils/auditLog";
import {
  isMod,
  extractAliasAndArgs,
  getAliasFromReply,
} from "../shared";
import { canModerate } from "../../../services/roleService";

export const kickCommandHandler = new Composer<BotContext>();

/**
 * /kick command
 */
kickCommandHandler.command("kick", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message!.text.split(" ");

  // Check if this is a reply to a message
  const replyResult = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let reason: string;

  if (replyResult.alias) {
    // Reply-based: all parts after command are the reason
    targetAlias = replyResult.alias;
    reason = parts.slice(1).join(" ") || "No reason provided";
  } else if (replyResult.errorMessage && parts.length < 2) {
    // Reply failed and no arguments provided - user intended reply-based usage
    await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
    return;
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Kick User</b>\n\n" +
          "Usage: `/kick &lt;alias&gt; [reason]` or reply to a message with `/kick [reason]`\n\n" +
          "Kicks a user from the lobby (they can rejoin).",
        { parse_mode: "HTML" }
      );
      return;
    }

    const {
      alias: extractedAlias,
      remainingArgs,
      searchedAlias,
    } = await extractAliasAndArgs(parts.slice(1));

    if (!extractedAlias) {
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

    targetAlias = extractedAlias;
    reason = remainingArgs.join(" ") || "No reason provided";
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

  if (!canModerate(user, targetUser)) {
    await ctx.reply("❌ You cannot moderate users with equal or higher authority.");
    return;
  }

  try {
    await issueKick(targetUser.id, user.id, reason);

    // Mark user as needing re-approval
    await markUserForReapproval(targetUser.id);

    // Get kick count for notification
    const { getUserKicks } = await import("../../../services/moderationService");
    const kicks = await getUserKicks(targetUser.id);
    const kickCount = kicks.length;

    // Send unified kick notification to target user
    const {
      sendKickNotification,
      sendKickLobbyNotification,
    } = await import("../../../services/moderationNotificationService");

    await sendKickNotification(ctx.api, targetUser, user, reason, kickCount);

    // Send unified lobby notification
    await sendKickLobbyNotification(targetAlias, user, reason);

    await ctx.reply(`✅ ${targetAlias} has been kicked.`);

    logModAction(user.telegram_id, targetUser.telegram_id, "kick", reason);

    // Send audit log to admin group
    await auditModAction(
      user.alias || "Moderator",
      targetAlias,
      "Kicked from lobby",
      reason,
      targetUser.id
    );
  } catch (error) {
    logger.error("Error kicking user", { error });
    await logCriticalError(`Failed to kick user ${targetAlias}`, {
      moderator: user.alias,
      targetAlias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});
