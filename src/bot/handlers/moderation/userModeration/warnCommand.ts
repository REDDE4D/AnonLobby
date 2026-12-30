// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import {
  getUserByAlias,
  findSimilarAliases,
} from "../../../services/user";
import {
  issueWarning,
  getUserWarnings,
} from "../../../services/moderationService";
import { escapeHtml } from "../../../../utils/telegram";
import { logModAction, logger } from "../../../../utils/logger";
import { logCriticalError, auditModAction } from "../../../../utils/auditLog";
import {
  isMod,
  extractAliasAndArgs,
  getAliasFromReply,
} from "../shared";
import { canModerate } from "../../../services/roleService";

export const warnCommandHandler = new Composer<BotContext>();

/**
 * /warn command
 */
warnCommandHandler.command("warn", async (ctx) => {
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
        "❓ <b>Warn User</b>\n\n" +
          "Usage: `/warn &lt;alias&gt; [reason]` or reply to a message with `/warn [reason]`\n\n" +
          "Issues a warning to a user.",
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
    const result = await issueWarning(targetUser.id, user.id, reason, replyResult.originalMessage?.id);
    const warningCount = await getUserWarnings(targetUser.id);

    // Capture evidence for the warning
    const { captureEvidence } = await import("../../../services/evidenceService");
    await captureEvidence({ warningId: result.warning.id, messageId: replyResult.originalMessage?.id });

    // Send unified warning notification to target user
    const {
      sendWarningNotification,
      sendWarningLobbyNotification,
    } = await import("../../../services/moderationNotificationService");

    await sendWarningNotification(
      ctx.api,
      targetUser,
      user,
      reason,
      result.warning.id,
      result.autoBanned,
      replyResult.originalMessage || null
    );

    // Invalidate cache so user stops receiving messages immediately
    const { invalidateRecipientCache } = await import("../../../services/user/recipientFilter");
    invalidateRecipientCache();

    // Send unified lobby notification
    await sendWarningLobbyNotification(
      targetAlias,
      user,
      reason,
      warningCount.length,
      result.autoBanned
    );

    await ctx.reply(
      `✅ Warning issued to ${targetAlias}.` +
        (result.autoBanned
          ? ` User was automatically permanently banned for accumulating 3 warnings.`
          : ``)
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);

    // Send audit log to admin group
    await auditModAction(
      user.alias || "Moderator",
      targetAlias,
      result.autoBanned ? "Warning issued (auto-banned)" : "Warning issued",
      reason,
      targetUser.id
    );
  } catch (error) {
    logger.error("Error issuing warning", { error });
    await logCriticalError(`Failed to issue warning to ${targetAlias}`, {
      moderator: user.alias,
      targetAlias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});
