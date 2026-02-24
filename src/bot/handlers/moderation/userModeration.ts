import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  banUser,
  unbanUser,
  findSimilarAliases,
} from "../../services/user";
import {
  issueWarning,
  issueKick,
  issueBan,
  issueMute,
  unmuteUser,
  getUserActiveMute,
  getUserWarnings,
} from "../../services/moderationService";
import { markUserForReapproval } from "../../services/approvalService";
import { escapeHtml } from "../../../utils/telegram";
import { logModAction, logger } from "../../../utils/logger";
import { logCriticalError, auditModAction } from "../../../utils/auditLog";
import { sendMessageRateLimited } from "../../services/rateLimit";
import {
  sendLobbyNotification,
  isMod,
  extractAliasAndArgs,
  getAliasFromReply,
} from "./shared";
import { canModerate } from "../../services/roleService";
import {
  formatNotificationHeader,
  formatModerator,
  formatUserRef,
  formatFooter,
  formatTimestamp,
  NotificationTypes,
  ActionEmojis,
  FieldEmojis,
} from "../../../utils/notificationFormatting";

export const userModerationHandler = new Composer<BotContext>();

/**
 * /warn command
 */
userModerationHandler.command("warn", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const replyResult = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let reason: string;

  if (replyResult.alias) {
    // Reply-based: all parts after command are the reason
    targetAlias = replyResult.alias;
    reason = parts.slice(1).join(" ") || "No reason provided";
  } else if (replyResult.errorMessage) {
    // Reply failed with specific error - show it to user
    await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
    return;
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Warn User</b>\n\n" +
          "Usage: `/warn <alias> [reason]` or reply to a message with `/warn [reason]`\n\n" +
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
    const result = await issueWarning(targetUser.id, user.id, reason);
    const warningCount = await getUserWarnings(targetUser.id);

    // Send unified warning notification to target user
    const {
      sendWarningNotification,
      sendWarningLobbyNotification,
    } = await import("../../services/moderationNotificationService");

    await sendWarningNotification(
      ctx.telegram,
      targetUser,
      user,
      reason,
      result.warning.id,
      result.autoBanned
    );

    // Invalidate cache so user stops receiving messages immediately
    const { invalidateRecipientCache } = await import("../../services/user/recipientFilter");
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

/**
 * /kick command
 */
userModerationHandler.command("kick", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const replyResult = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let reason: string;

  if (replyResult.alias) {
    // Reply-based: all parts after command are the reason
    targetAlias = replyResult.alias;
    reason = parts.slice(1).join(" ") || "No reason provided";
  } else if (replyResult.errorMessage) {
    // Reply failed with specific error - show it to user
    await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
    return;
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Kick User</b>\n\n" +
          "Usage: `/kick <alias> [reason]` or reply to a message with `/kick [reason]`\n\n" +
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
    const { getUserKicks } = await import("../../services/moderationService");
    const kicks = await getUserKicks(targetUser.id);
    const kickCount = kicks.length;

    // Send unified kick notification to target user
    const {
      sendKickNotification,
      sendKickLobbyNotification,
    } = await import("../../services/moderationNotificationService");

    await sendKickNotification(ctx.telegram, targetUser, user, reason, kickCount);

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

/**
 * /ban command
 */
userModerationHandler.command("ban", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const replyResult = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let targetUser: any = null;
  let reason: string;
  let isPreemptiveBan = false;

  if (replyResult.alias) {
    // Reply-based: all parts after command are the reason
    targetAlias = replyResult.alias;
    reason = parts.slice(1).join(" ") || "No reason provided";
  } else if (replyResult.errorMessage) {
    // Reply failed with specific error - show it to user
    await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
    return;
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Ban User</b>\n\n" +
          "Usage: `/ban <alias|@username|telegram_id> [reason]` or reply to a message with `/ban [reason]`\n\n" +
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
      reason = parts.slice(2).join(" ") || "No reason provided";

      // Import getUserByTelegramId
      const { getUserByTelegramId } = await import("../../services/user");

      // Check if user exists by Telegram ID
      targetUser = await getUserByTelegramId(telegramId);

      if (!targetUser) {
        // User doesn't exist yet - create a preban archive record
        // This stores the ban in archived_users instead of creating an active user record,
        // preventing prebanned users from polluting the active users list and the checkblocked scan
        try {
          const tempAlias = `PreBanned_${telegramId}`;
          const { createPrebanArchive } = await import("../../services/userArchiveService");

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

      const { getUserByUsername } = await import("../../services/user");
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
    await issueBan(targetUser.id, user.id, reason);
    await banUser(targetUser.id, reason);

    // Send unified ban notification to target user (skip if preemptive ban)
    const {
      sendBanNotification,
      sendBanLobbyNotification,
    } = await import("../../services/moderationNotificationService");

    if (!isPreemptiveBan) {
      await sendBanNotification(ctx.telegram, targetUser, user, reason);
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
userModerationHandler.command("unban", async (ctx) => {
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
      "❓ <b>Unban User</b>\n\n" +
        "Usage: `/unban <alias|@username|telegram_id>`\n\n" +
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
    const { getUserByTelegramId } = await import("../../services/user");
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
      } catch (error) {
        logger.error("Error unbanning user", { error });
        await ctx.reply("❌ An error occurred.");
      }
      return;
    }

    // Check for preban in archive
    const { findActivePreban, markArchiveAsRestored } = await import("../../services/userArchiveService");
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

    await ctx.reply(`❌ No banned user found with Telegram ID ${telegramId}.`, { parse_mode: "HTML" });
    return;
  }

  // Username-based unban
  if (identifier.startsWith("@")) {
    const username = identifier.slice(1);
    const { getUserByUsername } = await import("../../services/user");
    const targetUser = await getUserByUsername(username);

    if (!targetUser) {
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

/**
 * /mute command - Mute a user for a specified duration
 */
userModerationHandler.command("mute", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const replyResult = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let durationMinutes: number;
  let reason: string;

  if (replyResult.alias) {
    // Reply-based: first arg is duration, rest is reason
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Mute User</b>\n\n" +
          "Usage: Reply to a message with `/mute <duration> [reason]`\n\n" +
          "Duration examples:\n" +
          "• `5m` - 5 minutes\n" +
          "• `2h` - 2 hours\n" +
          "• `1d` - 1 day\n" +
          "• `1w` - 1 week\n\n" +
          "Example: Reply to a message with `/mute 1h spamming`",
        { parse_mode: "HTML" }
      );
      return;
    }

    targetAlias = replyResult.alias;
    const durationStr = parts[1];
    const durationMatch = durationStr.match(/^(\d+)([mhdw])$/);

    if (!durationMatch) {
      await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
      return;
    }

    const amount = parseInt(durationMatch[1]);
    const unit = durationMatch[2];

    switch (unit) {
      case "m":
        durationMinutes = amount;
        break;
      case "h":
        durationMinutes = amount * 60;
        break;
      case "d":
        durationMinutes = amount * 60 * 24;
        break;
      case "w":
        durationMinutes = amount * 60 * 24 * 7;
        break;
      default:
        await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
        return;
    }

    reason = parts.slice(2).join(" ") || "No reason provided";
  } else if (replyResult.errorMessage) {
    // Reply failed with specific error - show it to user
    await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
    return;
  } else {
    // Traditional command usage
    if (parts.length < 3) {
      await ctx.reply(
        "❓ <b>Mute User</b>\n\n" +
          "Usage: `/mute <alias> <duration> [reason]` or reply to a message with `/mute <duration> [reason]`\n\n" +
          "Duration examples:\n" +
          "• `5m` - 5 minutes\n" +
          "• `2h` - 2 hours\n" +
          "• `1d` - 1 day\n" +
          "• `1w` - 1 week\n\n" +
          "Example: `/mute JohnDoe 1h spamming`",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Parse duration (format: 5m, 2h, 1d, 1w)
    const durationStr = parts[parts.length - 1];
    const durationMatch = durationStr.match(/^(\d+)([mhdw])$/);

    let reasonStartIndex: number;

    if (durationMatch) {
      // Duration is the last argument
      const amount = parseInt(durationMatch[1]);
      const unit = durationMatch[2];

      switch (unit) {
        case "m":
          durationMinutes = amount;
          break;
        case "h":
          durationMinutes = amount * 60;
          break;
        case "d":
          durationMinutes = amount * 60 * 24;
          break;
        case "w":
          durationMinutes = amount * 60 * 24 * 7;
          break;
        default:
          await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
          return;
      }
      reasonStartIndex = parts.length - 1;
    } else {
      // Try parsing the second-to-last argument as duration
      const secondDurationStr = parts[parts.length - 2];
      const secondDurationMatch = secondDurationStr.match(/^(\d+)([mhdw])$/);

      if (secondDurationMatch) {
        const amount = parseInt(secondDurationMatch[1]);
        const unit = secondDurationMatch[2];

        switch (unit) {
          case "m":
            durationMinutes = amount;
            break;
          case "h":
            durationMinutes = amount * 60;
            break;
          case "d":
            durationMinutes = amount * 60 * 24;
            break;
          case "w":
            durationMinutes = amount * 60 * 24 * 7;
            break;
          default:
            await ctx.reply(
              "❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w"
            );
            return;
        }
        reasonStartIndex = parts.length - 2;
      } else {
        await ctx.reply("❌ Invalid duration format. Use: 5m, 2h, 1d, or 1w");
        return;
      }
    }

    // Extract alias and reason
    const {
      alias: extractedAlias,
      remainingArgs,
      searchedAlias,
    } = await extractAliasAndArgs(parts.slice(1, reasonStartIndex));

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
    const mute = await issueMute(
      targetUser.id,
      user.id,
      reason,
      durationMinutes
    );

    // Invalidate cache so user stops sending messages immediately
    const { invalidateRecipientCache } = await import("../../services/user/recipientFilter");
    invalidateRecipientCache();

    // Format duration for display
    let durationDisplay: string;
    if (durationMinutes < 60) {
      durationDisplay = `${durationMinutes} minute${
        durationMinutes !== 1 ? "s" : ""
      }`;
    } else if (durationMinutes < 60 * 24) {
      const hours = Math.floor(durationMinutes / 60);
      durationDisplay = `${hours} hour${hours !== 1 ? "s" : ""}`;
    } else if (durationMinutes < 60 * 24 * 7) {
      const days = Math.floor(durationMinutes / (60 * 24));
      durationDisplay = `${days} day${days !== 1 ? "s" : ""}`;
    } else {
      const weeks = Math.floor(durationMinutes / (60 * 24 * 7));
      durationDisplay = `${weeks} week${weeks !== 1 ? "s" : ""}`;
    }

    // Notify target user
    const moderatorDisplay = formatModerator(user.alias || "Moderator", user.reputation || 0);
    const timestamp = formatTimestamp(new Date());
    const expiresAt = formatTimestamp(new Date(mute.muted_until));

    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `${NotificationTypes.MUTE.emoji} <b>${NotificationTypes.MUTE.title}</b>\n\n` +
        `<b>Reason:</b> <i>${escapeHtml(reason)}</i>\n` +
        `${FieldEmojis.duration} <b>Duration:</b> ${durationDisplay}\n` +
        `<b>Expires:</b> ${expiresAt}\n` +
        `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n\n` +
        `<i>You cannot send messages until the mute expires.</i>`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    await sendLobbyNotification(
      `${formatNotificationHeader(NotificationTypes.MODERATION_ACTION.emoji, NotificationTypes.MODERATION_ACTION.title)}\n\n` +
        `${FieldEmojis.user} <b>User:</b> ${formatUserRef(targetAlias)}\n` +
        `${ActionEmojis.mute} <b>Action:</b> <i>Muted</i>\n` +
        `${FieldEmojis.duration} <b>Duration:</b> ${durationDisplay}\n` +
        `${FieldEmojis.reason} <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
        `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
        `${formatFooter(FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`,
      user.id,
      user.alias || "Moderator"
    );

    await ctx.reply(
      `✅ ${targetAlias} has been muted for ${durationDisplay}.\nExpires: ${new Date(
        mute.muted_until
      ).toLocaleString()}`
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "mute", reason);

    // Send audit log to admin group
    await auditModAction(
      user.alias || "Moderator",
      targetAlias,
      `Muted for ${durationDisplay}`,
      reason,
      targetUser.id
    );
  } catch (error) {
    logger.error("Error muting user", { error });
    await logCriticalError(`Failed to mute user ${targetAlias}`, {
      moderator: user.alias,
      targetAlias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /unmute command - Remove active mute from a user
 */
userModerationHandler.command("unmute", async (ctx) => {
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
      "❓ <b>Unmute User</b>\n\n" +
        "Usage: `/unmute <alias>`\n\n" +
        "Removes an active mute from a user."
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
    // Check if user is muted
    const activeMute = await getUserActiveMute(targetUser.id);
    if (!activeMute) {
      await ctx.reply(`❌ ${targetAlias} is not currently muted.`);
      return;
    }

    const success = await unmuteUser(targetUser.id);

    if (success) {
      // Invalidate cache so user can send messages immediately
      const { invalidateRecipientCache } = await import("../../services/user/recipientFilter");
      invalidateRecipientCache();

      // Notify target user
      const moderatorDisplay = formatModerator(user.alias || "Moderator", user.reputation || 0);
      const timestamp = formatTimestamp(new Date());

      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `${NotificationTypes.UNMUTE.emoji} <b>${NotificationTypes.UNMUTE.title}</b>\n\n` +
          `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
          `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
          `<i>You can now send messages to the lobby again.</i>`,
        { parse_mode: "HTML" }
      );

      // Send notification to lobby
      await sendLobbyNotification(
        `${formatNotificationHeader(NotificationTypes.MODERATION_ACTION.emoji, NotificationTypes.MODERATION_ACTION.title)}\n\n` +
          `${FieldEmojis.user} <b>User:</b> ${formatUserRef(targetAlias)}\n` +
          `${ActionEmojis.unmute} <b>Action:</b> <i>Unmuted</i>\n` +
          `${FieldEmojis.moderator} <b>Moderator:</b> ${moderatorDisplay}\n` +
          `${FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
          `${formatFooter(FieldEmojis.help, 'Moderation actions are taken to maintain community standards.')}`,
        user.id,
        user.alias || "Moderator"
      );

      await ctx.reply(`✅ ${targetAlias} has been unmuted.`);

      logModAction(user.telegram_id, targetUser.telegram_id, "unmute");

      // Send audit log to admin group
      await auditModAction(
        user.alias || "Moderator",
        targetAlias,
        "Unmuted",
        undefined,
        targetUser.id
      );
    } else {
      await ctx.reply(`❌ Failed to unmute ${targetAlias}.`);
    }
  } catch (error) {
    logger.error("Error unmuting user", { error });
    await logCriticalError(`Failed to unmute user ${targetAlias}`, {
      moderator: user.alias,
      targetAlias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});
