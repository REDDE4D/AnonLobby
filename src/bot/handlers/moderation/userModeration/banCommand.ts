// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import {
  getUserByAlias,
  unbanUser,
  findSimilarAliases,
} from "../../../services/user";
import { executeBan } from "../../../services/moderationService";
import { escapeHtml } from "../../../../utils/telegram";
import { logModAction, logger } from "../../../../utils/logger";
import { logCriticalError, auditModAction } from "../../../../utils/auditLog";
import {
  isMod,
  extractAliasAndArgs,
  getAliasFromReply,
} from "../shared";
import { canModerate } from "../../../services/roleService";

export const banCommandHandler = new Composer<BotContext>();

/**
 * /ban command
 */
banCommandHandler.command("ban", async (ctx) => {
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
  let targetUser: any = null;
  let reason: string;
  let isPreemptiveBan = false;

  if (replyResult.alias) {
    // Reply-based: all parts after command are the reason
    targetAlias = replyResult.alias;
    const replyReason = parts.slice(1).join(" ").trim();
    if (!replyReason) {
      await ctx.reply("❌ A ban reason is required. Usage: reply to a message with `/ban &lt;reason&gt;`", { parse_mode: "HTML" });
      return;
    }
    reason = replyReason;
  } else if (replyResult.errorMessage && parts.length < 2) {
    // Reply failed and no arguments provided - user intended reply-based usage
    await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
    return;
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Ban User</b>\n\n" +
          "Usage: `/ban &lt;alias|@username|telegram_id&gt; [reason]` or reply to a message with `/ban [reason]`\n\n" +
          "Permanently bans a user from the lobby.\n\n" +
          "You can ban by:\n" +
          "• Alias: `/ban JohnDoe spamming`\n" +
          "• Username: `/ban @johndoe spamming`\n" +
          "• Telegram ID: `/ban 123456789 preemptive ban`",
        { parse_mode: "HTML" }
      );
      return;
    }

    const identifier = parts[1];

    // Check if it's a numeric Telegram ID (preemptive ban)
    if (/^\d+$/.test(identifier)) {
      const telegramId = parseInt(identifier);
      reason = parts.slice(2).join(" ").trim();
      if (!reason) {
        await ctx.reply("❌ A ban reason is required. Usage: `/ban &lt;telegram_id&gt; &lt;reason&gt;`", { parse_mode: "HTML" });
        return;
      }

      // Import getUserByTelegramId
      const { getUserByTelegramId } = await import("../../../services/user");

      // Check if user exists by Telegram ID
      targetUser = await getUserByTelegramId(telegramId);

      if (!targetUser) {
        // User doesn't exist yet - create a preban archive record
        // This stores the ban in archived_users instead of creating an active user record,
        // preventing prebanned users from polluting the active users list and the checkblocked scan
        try {
          const tempAlias = `PreBanned_${telegramId}`;
          const { createPrebanArchive } = await import("../../../services/userArchiveService");

          const archiveId = await createPrebanArchive(
            telegramId,
            reason,
            user.id
          );

          if (!archiveId) {
            await ctx.reply(`❌ Failed to create preemptive ban record for Telegram ID ${telegramId}.`);
            return;
          }

          isPreemptiveBan = true;
          targetAlias = tempAlias;

          // Send confirmation and audit log directly, then return
          // (skip the normal ban flow below since user isn't in the users table)
          await ctx.reply(
            `✅ ${tempAlias} has been banned. (Preemptive ban for Telegram ID ${telegramId})`
          );

          logModAction(user.telegram_id, telegramId, "ban", reason);

          await auditModAction(
            user.alias || "Moderator",
            tempAlias,
            "Preemptively banned",
            reason
          );

          logger.info(`Created preemptive ban archive for Telegram ID ${telegramId}`);
          return;
        } catch (error) {
          logger.error("Error creating preemptive ban record", { error, telegramId });
          await ctx.reply(
            `❌ Failed to create preemptive ban record for Telegram ID ${telegramId}.`
          );
          return;
        }
      } else {
        targetAlias = targetUser.alias || `TelegramID_${telegramId}`;
      }
    } else if (identifier.startsWith("@")) {
      // Username-based ban
      const username = identifier.slice(1);
      reason = parts.slice(2).join(" ") || "No reason provided";

      const { getUserByUsername } = await import("../../../services/user");
      targetUser = await getUserByUsername(username);

      if (!targetUser) {
        await ctx.reply(
          `❌ No user with username @${escapeHtml(username)} found.\n\n` +
            `Use a Telegram ID for preemptive bans: \`/ban 123456789 reason\``,
          { parse_mode: "HTML" }
        );
        return;
      }
      targetAlias = targetUser.alias || `@${username}`;
    } else {
      // Standard alias-based ban
      const {
        alias: extractedAlias,
        remainingArgs,
        searchedAlias,
      } = await extractAliasAndArgs(parts.slice(1));

      if (!extractedAlias) {
        const suggestions = searchedAlias
          ? await findSimilarAliases(searchedAlias)
          : [];
        let message = `❌ User not found. Make sure the alias is correct or use a numeric Telegram ID.`;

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
  }

  // Get target user if not already loaded (for alias-based bans)
  if (!targetUser && targetAlias) {
    targetUser = await getUserByAlias(targetAlias);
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
  }

  // Safety check - targetAlias and targetUser should always be set by this point
  if (!targetAlias || !targetUser) {
    await ctx.reply("❌ Failed to identify target user.");
    return;
  }

  if (!canModerate(user, targetUser)) {
    await ctx.reply("❌ You cannot moderate users with equal or higher authority.");
    return;
  }

  try {
    const ban = await executeBan(targetUser.id, reason, user.id);

    // Capture evidence for the ban
    const { captureEvidence } = await import("../../../services/evidenceService");
    await captureEvidence({ banId: ban.id, messageId: replyResult.originalMessage?.id });

    // Send unified ban notification to target user (skip if preemptive ban)
    const {
      sendBanNotification,
      sendBanLobbyNotification,
    } = await import("../../../services/moderationNotificationService");

    if (!isPreemptiveBan) {
      await sendBanNotification(ctx.api, targetUser, user, reason);
    }

    // Send unified lobby notification
    await sendBanLobbyNotification(targetAlias, user, reason);

    await ctx.reply(
      `✅ ${targetAlias} has been banned.${
        isPreemptiveBan
          ? ` (Preemptive ban for Telegram ID ${targetUser.telegram_id})`
          : ""
      }`
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);

    // Send audit log to admin group
    await auditModAction(
      user.alias || "Moderator",
      targetAlias,
      isPreemptiveBan ? "Preemptively banned" : "Permanently banned",
      reason,
      targetUser.id
    );
  } catch (error) {
    logger.error("Error banning user", { error });
    await logCriticalError(`Failed to ban user ${targetAlias}`, {
      moderator: user.alias,
      targetAlias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /unban command
 * Supports unbanning by alias or Telegram ID (for prebanned users)
 */
banCommandHandler.command("unban", async (ctx) => {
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
      "❓ <b>Unban User</b>\n\n" +
        "Usage: `/unban &lt;alias|@username|telegram_id&gt;`\n\n" +
        "Removes a ban from a user.\n" +
        "Use a Telegram ID to unban preemptively banned users.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const identifier = parts.slice(1).join(" ");

  // Check if it's a numeric Telegram ID (for prebanned users)
  if (/^\d+$/.test(identifier)) {
    const telegramId = parseInt(identifier);

    // First check active users
    const { getUserByTelegramId } = await import("../../../services/user");
    const targetUser = await getUserByTelegramId(telegramId);

    if (targetUser) {
      // User exists in active table - standard unban
      try {
        await unbanUser(targetUser.id);
        const displayAlias = targetUser.alias || `TelegramID_${telegramId}`;
        await ctx.reply(`✅ ${displayAlias} has been unbanned.`);
        logModAction(user.telegram_id, targetUser.telegram_id, "unban");
        await auditModAction(
          user.alias || "Moderator",
          displayAlias,
          "Unbanned",
          undefined,
          targetUser.id
        );
        // Sync lobby topics for the unbanned user
        const { syncTopicsIfEnabled } = await import("../../../services/topicService");
        await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
      } catch (error) {
        logger.error("Error unbanning user", { error });
        await ctx.reply("❌ An error occurred.");
      }
      return;
    }

    // Check for preban in archive
    const {
      findActivePreban,
      markArchiveAsRestored,
      findArchivedUser,
      isBanArchiveReason,
      restoreArchivedBan,
    } = await import("../../../services/userArchiveService");
    const preban = await findActivePreban(telegramId);

    if (preban) {
      try {
        await markArchiveAsRestored(preban.archiveId);
        await ctx.reply(`✅ Preemptive ban for Telegram ID ${telegramId} has been removed.`);
        logModAction(user.telegram_id, telegramId, "unban");
        await auditModAction(
          user.alias || "Moderator",
          `PreBanned_${telegramId}`,
          "Preemptive ban removed",
          undefined
        );
      } catch (error) {
        logger.error("Error removing preban", { error, telegramId });
        await ctx.reply("❌ An error occurred.");
      }
      return;
    }

    // Fall back to ban-archived users (executeBan archives with reason='admin_manual',
    // which the active users-table lookups above miss).
    const archived = await findArchivedUser(telegramId);
    if (archived && isBanArchiveReason(archived.deletionReason)) {
      try {
        const restored = await restoreArchivedBan(archived, user.id);
        if (!restored) {
          await ctx.reply("❌ Failed to restore archived user.");
          return;
        }
        const displayAlias = restored.alias || `TelegramID_${telegramId}`;
        await ctx.reply(`✅ ${displayAlias} has been unbanned and restored.`);
        logModAction(user.telegram_id, telegramId, "unban");
        await auditModAction(
          user.alias || "Moderator",
          displayAlias,
          "Unbanned (archive restored)",
          undefined,
          restored.id
        );
        try {
          await ctx.api.sendMessage(
            telegramId,
            `✅ You have been unbanned. Send /start to rejoin the lobby.`
          );
        } catch {
          // User may have blocked the bot — not critical
        }
      } catch (error) {
        logger.error("Error restoring archived banned user", { error, telegramId });
        await ctx.reply("❌ An error occurred.");
      }
      return;
    }

    await ctx.reply(`❌ No banned user found with Telegram ID ${telegramId}.`, { parse_mode: "HTML" });
    return;
  }

  // Username-based unban
  if (identifier.startsWith("@")) {
    const username = identifier.slice(1);
    const { getUserByUsername } = await import("../../../services/user");
    const targetUser = await getUserByUsername(username);

    if (!targetUser) {
      // Fall back to archive — covers users blocked-during-approval whose
      // executeBan archived them with reason='admin_manual'.
      const {
        findArchivedUserByUsername,
        isBanArchiveReason,
        restoreArchivedBan,
      } = await import("../../../services/userArchiveService");
      const archived = await findArchivedUserByUsername(username);
      if (archived && isBanArchiveReason(archived.deletionReason)) {
        try {
          const restored = await restoreArchivedBan(archived, user.id);
          if (!restored) {
            await ctx.reply("❌ Failed to restore archived user.");
            return;
          }
          const displayAlias = restored.alias || `@${username}`;
          await ctx.reply(`✅ ${displayAlias} has been unbanned and restored.`);
          logModAction(user.telegram_id, restored.telegram_id, "unban");
          await auditModAction(
            user.alias || "Moderator",
            displayAlias,
            "Unbanned (archive restored)",
            undefined,
            restored.id
          );
          try {
            await ctx.api.sendMessage(
              restored.telegram_id,
              `✅ You have been unbanned. Send /start to rejoin the lobby.`
            );
          } catch {
            // User may have blocked the bot — not critical
          }
        } catch (error) {
          logger.error("Error restoring archived banned user by username", {
            error,
            username,
          });
          await ctx.reply("❌ An error occurred.");
        }
        return;
      }

      await ctx.reply(
        `❌ No user with username @${escapeHtml(username)} found.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    try {
      await unbanUser(targetUser.id);
      const displayAlias = targetUser.alias || `@${username}`;
      await ctx.reply(`✅ ${displayAlias} has been unbanned.`);
      logModAction(user.telegram_id, targetUser.telegram_id, "unban");
      await auditModAction(
        user.alias || "Moderator",
        displayAlias,
        "Unbanned",
        undefined,
        targetUser.id
      );
      // Sync lobby topics for the unbanned user
      const { syncTopicsIfEnabled } = await import("../../../services/topicService");
      await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
    } catch (error) {
      logger.error("Error unbanning user", { error });
      await ctx.reply("❌ An error occurred.");
    }
    return;
  }

  // Standard alias-based unban
  const targetAlias = identifier;
  const targetUser = await getUserByAlias(targetAlias);
  if (!targetUser) {
    // Try archive before falling back to did-you-mean suggestions —
    // covers users blocked-during-approval (executeBan → admin_manual archive).
    const {
      findArchivedUserByAlias,
      isBanArchiveReason,
      restoreArchivedBan,
    } = await import("../../../services/userArchiveService");
    const archived = await findArchivedUserByAlias(targetAlias);
    if (archived && isBanArchiveReason(archived.deletionReason)) {
      try {
        const restored = await restoreArchivedBan(archived, user.id);
        if (!restored) {
          await ctx.reply("❌ Failed to restore archived user.");
          return;
        }
        await ctx.reply(`✅ ${targetAlias} has been unbanned and restored.`);
        logModAction(user.telegram_id, restored.telegram_id, "unban");
        await auditModAction(
          user.alias || "Moderator",
          targetAlias,
          "Unbanned (archive restored)",
          undefined,
          restored.id
        );
        try {
          await ctx.api.sendMessage(
            restored.telegram_id,
            `✅ You have been unbanned. Send /start to rejoin the lobby.`
          );
        } catch {
          // User may have blocked the bot — not critical
        }
      } catch (error) {
        logger.error("Error restoring archived banned user by alias", {
          error,
          alias: targetAlias,
        });
        await ctx.reply("❌ An error occurred.");
      }
      return;
    }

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
    await unbanUser(targetUser.id);

    await ctx.reply(`✅ ${targetAlias} has been unbanned.`);

    logModAction(user.telegram_id, targetUser.telegram_id, "unban");

    // Send audit log to admin group
    await auditModAction(
      user.alias || "Moderator",
      targetAlias,
      "Unbanned",
      undefined,
      targetUser.id
    );

    // Sync lobby topics for the unbanned user
    const { syncTopicsIfEnabled } = await import("../../../services/topicService");
    await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
  } catch (error) {
    logger.error("Error unbanning user", { error });
    await logCriticalError(`Failed to unban user ${targetAlias}`, {
      moderator: user.alias,
      targetAlias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});
