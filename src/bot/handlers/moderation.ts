import { Composer } from "telegraf";
import { BotContext } from "../middleware/auth";
import {
  getUserByAlias,
  getUserById,
  banUser,
  unbanUser,
  setUserRole,
  setWhitelist,
  getAllUsers,
  getActiveMembersForList,
  getInactiveMembersForList,
  getBannedMembers,
  UserRole,
  findSimilarAliases,
} from "../services/user";
import {
  issueWarning,
  issueKick,
  issueBan,
  deleteLastWarning,
  deleteLastKick,
  deleteLastBan,
  issueMute,
  unmuteUser,
  getUserActiveMute,
  getUserWarnings,
} from "../services/moderationService";
import { getUserInfoForMod } from "../services/statsService";
import {
  createUserInfoKeyboard,
  createMemberListKeyboard,
  escapeHtml,
} from "../../utils/telegram";
import { logModAction, logger } from "../../utils/logger";
import {
  auditModAction,
  auditAdminAction,
  logCriticalError,
} from "../../utils/auditLog";
import { config } from "../../utils/config";
import { sendMessageRateLimited } from "../services/rateLimit";
import {
  createProgressBar,
  createCompletionStatus,
  shouldUpdateProgress,
} from "../../utils/progressBar";

export const moderationHandler = new Composer<BotContext>();

/**
 * Send a moderation notification to all lobby members
 */
async function sendLobbyNotification(
  telegram: any,
  message: string,
  ctx?: BotContext,
  statusMessage?: { chat_id: number; message_id: number }
): Promise<void> {
  try {
    const allUsers = await getAllUsers();
    const activeUsers = allUsers.filter((u) => u.alias && !u.is_banned);

    let sentCount = 0;
    let failedCount = 0;
    let lastUpdate = 0;
    const startTime = Date.now();

    for (const recipient of activeUsers) {
      try {
        await sendMessageRateLimited(telegram, recipient.telegram_id, message, {
          parse_mode: "HTML",
        });
        sentCount++;
      } catch (error) {
        logger.error("Failed to send lobby notification", {
          error,
          recipientId: recipient.id,
        });
        failedCount++;
      }

      const totalProcessed = sentCount + failedCount;

      // Update progress with visual progress bar
      if (
        ctx &&
        statusMessage &&
        shouldUpdateProgress(totalProcessed, activeUsers.length, lastUpdate)
      ) {
        lastUpdate = totalProcessed;
        try {
          const progressBar = createProgressBar(
            totalProcessed,
            activeUsers.length,
            15,
            true,
            startTime
          );

          await telegram.editMessageText(
            statusMessage.chat_id,
            statusMessage.message_id,
            undefined,
            `📢 <b>Sending Notification to All Users...</b>\n\n${progressBar}`,
            { parse_mode: "HTML" }
          );
        } catch (error) {
          // Ignore edit errors (message might be too old)
        }
      }
    }

    // Send final completion status
    if (ctx && statusMessage) {
      try {
        const completionStatus = createCompletionStatus(
          sentCount,
          failedCount,
          activeUsers.length
        );
        const duration = Math.round((Date.now() - startTime) / 1000);

        await telegram.editMessageText(
          statusMessage.chat_id,
          statusMessage.message_id,
          undefined,
          `📢 <b>Notification Sent</b>\n\n${completionStatus}\nCompleted in ${duration}s`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        // Ignore edit errors
      }
    }
  } catch (error) {
    logger.error("Failed to send lobby notifications", { error });
  }
}

/**
 * Check if user is mod or admin
 */
function isMod(ctx: BotContext): boolean {
  return ctx.dbUser?.role === "mod" || ctx.dbUser?.role === "admin";
}

/**
 * Helper function to extract alias and remaining args from command
 * Tries to match the longest possible alias from the database
 */
async function extractAliasAndArgs(parts: string[]): Promise<{
  alias: string | null;
  remainingArgs: string[];
  searchedAlias?: string;
}> {
  // Try matching from longest to shortest (greedy matching)
  for (let i = parts.length; i >= 1; i--) {
    const potentialAlias = parts.slice(0, i).join(" ");
    const user = await getUserByAlias(potentialAlias);
    if (user) {
      return {
        alias: potentialAlias,
        remainingArgs: parts.slice(i),
      };
    }
  }

  // No match found - return the full search term for suggestion purposes
  const searchedAlias = parts.join(" ");
  return { alias: null, remainingArgs: [], searchedAlias };
}

/**
 * Helper function to extract alias from a replied message
 * Allows admins/mods to use commands by replying to relayed messages
 */
async function getAliasFromReply(ctx: BotContext): Promise<string | null> {
  const user = ctx.dbUser!;
  const replyMsg = (ctx.message as any).reply_to_message;

  if (!replyMsg) {
    return null;
  }

  // Get the database message ID from the mapping
  const { getOriginalMessageId } = await import(
    "../middleware/relay/messageMapper"
  );

  // getOriginalMessageId now queries database as fallback
  const dbMessageId = await getOriginalMessageId(
    user.telegram_id,
    replyMsg.message_id,
    user.id
  );

  if (!dbMessageId) {
    logger.debug("Could not find message mapping for reply", {
      recipientTelegramId: user.telegram_id,
      replyToMessageId: replyMsg.message_id,
    });
    return null;
  }

  // Get the original message and sender
  const { getMessageById } = await import("../services/mediaService");
  const originalMessage = await getMessageById(dbMessageId);

  if (!originalMessage) {
    logger.debug("Could not find original message", {
      dbMessageId,
    });
    return null;
  }

  const sender = await getUserById(originalMessage.sender_user_id);

  if (!sender?.alias) {
    logger.debug("Could not find sender or sender has no alias", {
      senderUserId: originalMessage.sender_user_id,
    });
    return null;
  }

  logger.debug("Successfully extracted alias from reply", {
    alias: sender.alias,
    dbMessageId,
    senderUserId: sender.id,
  });

  return sender.alias;
}

/**
 * Check if user is admin
 */
function isAdmin(ctx: BotContext): boolean {
  return ctx.dbUser?.role === "admin";
}

/**
 * /user command - show user info with moderation actions
 */
moderationHandler.command("user", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const args = ctx.message.text.split(" ").slice(1);

  // Check if this is a reply to a message
  let targetAlias: string | null = null;
  if (args.length === 0) {
    targetAlias = await getAliasFromReply(ctx);
  } else {
    targetAlias = args.join(" ");
  }

  if (!targetAlias) {
    await ctx.reply(
      "❓ <b>User Info</b>\n\n" +
        "Usage: `/user <alias>` or reply to a message with `/user`\n\n" +
        "Shows detailed information about a user with moderation actions."
    );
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

  const userInfo = await getUserInfoForMod(targetUser.id);
  if (!userInfo) {
    await ctx.reply("❌ Could not retrieve user information.");
    return;
  }

  await ctx.reply(userInfo, {
    parse_mode: "HTML",
    reply_markup: createUserInfoKeyboard(targetUser.id).reply_markup,
  });
});

/**
 * /warn command
 */
moderationHandler.command("warn", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const aliasFromReply = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let reason: string;

  if (aliasFromReply) {
    // Reply-based: all parts after command are the reason
    targetAlias = aliasFromReply;
    reason = parts.slice(1).join(" ") || "No reason provided";
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Warn User</b>\n\n" +
          "Usage: `/warn <alias> [reason]` or reply to a message with `/warn [reason]`\n\n" +
          "Issues a warning to a user."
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

  if (targetUser.role === "mod" || targetUser.role === "admin") {
    if (user.role !== "admin") {
      await ctx.reply("❌ You cannot warn moderators or admins.");
      return;
    }
  }

  try {
    const result = await issueWarning(targetUser.id, user.id, reason);
    const warningCount = await getUserWarnings(targetUser.id);

    // Notify target user
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `⚠️ <b>Warning Issued</b>\n\n` +
        `Reason: ${reason}\n\n` +
        `Warnings: ${warningCount.length}/3\n\n` +
        (result.autoBanned
          ? `🚫 You have been automatically banned for 24 hours for accumulating 3 warnings. You may return after the ban expires.\n\n`
          : ``) +
        `Please review the rules with /rules`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    await sendLobbyNotification(
      ctx.telegram,
      `⚠️ <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(targetAlias)}\n` +
        `Action: Warning issued\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Warnings: ${warningCount.length}/3` +
        (result.autoBanned
          ? `\n\n🚫 User was automatically banned for 24 hours for accumulating 3 warnings.`
          : ``)
    );

    await ctx.reply(
      `✅ Warning issued to ${targetAlias}.` +
        (result.autoBanned
          ? ` User was automatically banned for 24 hours for accumulating 3 warnings.`
          : ``)
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);
    await auditModAction(user.alias!, targetAlias, "Warning Issued", reason);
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
moderationHandler.command("kick", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const aliasFromReply = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let reason: string;

  if (aliasFromReply) {
    // Reply-based: all parts after command are the reason
    targetAlias = aliasFromReply;
    reason = parts.slice(1).join(" ") || "No reason provided";
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Kick User</b>\n\n" +
          "Usage: `/kick <alias> [reason]` or reply to a message with `/kick [reason]`\n\n" +
          "Kicks a user from the lobby (they can rejoin)."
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

  if (targetUser.role === "mod" || targetUser.role === "admin") {
    if (user.role !== "admin") {
      await ctx.reply("❌ You cannot kick moderators or admins.");
      return;
    }
  }

  try {
    await issueKick(targetUser.id, user.id, reason);

    // Notify target user
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `👢 <b>You Have Been Kicked</b>\n\n` +
        `Reason: ${reason}\n\n` +
        `You can rejoin by sending /start`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    await sendLobbyNotification(
      ctx.telegram,
      `👢 <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(targetAlias)}\n` +
        `Action: Kicked\n` +
        `Reason: ${escapeHtml(reason)}`
    );

    await ctx.reply(`✅ ${targetAlias} has been kicked.`);

    logModAction(user.telegram_id, targetUser.telegram_id, "kick", reason);
    await auditModAction(user.alias!, targetAlias, "User Kicked", reason);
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
moderationHandler.command("ban", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const aliasFromReply = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let reason: string;

  if (aliasFromReply) {
    // Reply-based: all parts after command are the reason
    targetAlias = aliasFromReply;
    reason = parts.slice(1).join(" ") || "No reason provided";
  } else {
    // Traditional command usage
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Ban User</b>\n\n" +
          "Usage: `/ban <alias> [reason]` or reply to a message with `/ban [reason]`\n\n" +
          "Permanently bans a user from the lobby."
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

  if (targetUser.role === "mod" || targetUser.role === "admin") {
    if (user.role !== "admin") {
      await ctx.reply("❌ You cannot ban moderators or admins.");
      return;
    }
  }

  try {
    await issueBan(targetUser.id, user.id, reason);
    await banUser(targetUser.id, reason);

    // Notify target user
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `🚫 <b>You Have Been Banned</b>\n\n` +
        `Reason: ${reason}\n\n` +
        `You can no longer access ${config.lobbyName}.`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    await sendLobbyNotification(
      ctx.telegram,
      `🚫 <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(targetAlias)}\n` +
        `Action: Banned\n` +
        `Reason: ${escapeHtml(reason)}`
    );

    await ctx.reply(`✅ ${targetAlias} has been banned.`);

    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);
    await auditModAction(user.alias!, targetAlias, "User Banned", reason);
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
 */
moderationHandler.command("unban", async (ctx) => {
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
        "Usage: `/unban <alias>`\n\n" +
        "Removes a ban from a user."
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
    await unbanUser(targetUser.id);

    await ctx.reply(`✅ ${targetAlias} has been unbanned.`);

    logModAction(user.telegram_id, targetUser.telegram_id, "unban");
    await auditModAction(
      user.alias!,
      targetAlias,
      "User Unbanned",
      "Ban lifted"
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
moderationHandler.command("mute", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  // Check if this is a reply to a message
  const aliasFromReply = await getAliasFromReply(ctx);
  let targetAlias: string | null = null;
  let durationMinutes: number;
  let reason: string;

  if (aliasFromReply) {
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

    targetAlias = aliasFromReply;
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

  if (targetUser.role === "mod" || targetUser.role === "admin") {
    if (user.role !== "admin") {
      await ctx.reply("❌ You cannot mute moderators or admins.");
      return;
    }
  }

  try {
    const mute = await issueMute(
      targetUser.id,
      user.id,
      reason,
      durationMinutes
    );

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
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `🔇 <b>You Have Been Muted</b>\n\n` +
        `Duration: ${durationDisplay}\n` +
        `Reason: ${reason}\n\n` +
        `You will not be able to send messages until ${new Date(
          mute.muted_until
        ).toLocaleString()}.`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    await sendLobbyNotification(
      ctx.telegram,
      `🔇 <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(targetAlias)}\n` +
        `Action: Muted\n` +
        `Duration: ${durationDisplay}\n` +
        `Reason: ${escapeHtml(reason)}`
    );

    await ctx.reply(
      `✅ ${targetAlias} has been muted for ${durationDisplay}.\nExpires: ${new Date(
        mute.muted_until
      ).toLocaleString()}`
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "mute", reason);
    await auditModAction(
      user.alias!,
      targetAlias,
      "User Muted",
      `${durationDisplay} - ${reason}`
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
moderationHandler.command("unmute", async (ctx) => {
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
      // Notify target user
      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `🔊 <b>You Have Been Unmuted</b>\n\n` +
          `You can now send messages to the lobby again.`,
        { parse_mode: "HTML" }
      );

      // Send notification to lobby
      await sendLobbyNotification(
        ctx.telegram,
        `🔊 <b>Moderation Action</b>\n\n` +
          `User: ${escapeHtml(targetAlias)}\n` +
          `Action: Unmuted\n` +
          `User can now send messages again`
      );

      await ctx.reply(`✅ ${targetAlias} has been unmuted.`);

      logModAction(user.telegram_id, targetUser.telegram_id, "unmute");
      await auditModAction(
        user.alias!,
        targetAlias,
        "User Unmuted",
        "Mute removed"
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

/**
 * /delwarn command
 */
moderationHandler.command("delwarn", async (ctx) => {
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
moderationHandler.command("delkick", async (ctx) => {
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
moderationHandler.command("delban", async (ctx) => {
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

/**
 * Helper function to get member counts for all tabs
 */
async function getMemberCounts(): Promise<{
  active: number;
  inactive: number;
  banned: number;
}> {
  const [activeMembers, inactiveMembers, bannedMembers] = await Promise.all([
    getActiveMembersForList(),
    getInactiveMembersForList(),
    getBannedMembers(),
  ]);

  return {
    active: activeMembers.length,
    inactive: inactiveMembers.length,
    banned: bannedMembers.length,
  };
}

/**
 * Helper function to get members by tab type
 */
async function getMembersByTab(tab: "active" | "inactive" | "banned") {
  let members;
  switch (tab) {
    case "active":
      members = await getActiveMembersForList();
      break;
    case "inactive":
      members = await getInactiveMembersForList();
      break;
    case "banned":
      members = await getBannedMembers();
      break;
  }

  return members
    .filter((u) => u.alias !== null)
    .map((u) => ({ alias: u.alias! }))
    .sort((a, b) => a.alias.localeCompare(b.alias)); // Sort alphabetically
}

/**
 * /members command - paginated member list with tabs (admin only)
 */
moderationHandler.command("members", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const currentTab: "active" | "inactive" | "banned" = "active"; // Default tab
  const page = 0;

  // Get members for current tab
  const users = await getMembersByTab(currentTab);

  const totalPages = Math.ceil(users.length / 10);

  if (users.length === 0) {
    await ctx.reply("No members found in this category.");
    return;
  }

  const { Markup } = await import("telegraf");
  const keyboard = createMemberListKeyboard(
    users,
    page,
    totalPages,
    currentTab
  );

  // Create tab buttons
  const tabButtons = await createTabButtons(currentTab);

  // Create letter range buttons (all in one row since we have at most 5)
  const letterGroups = getLetterGroups(users);
  const letterButtons =
    letterGroups.length > 0
      ? [
          letterGroups.map((lg) =>
            Markup.button.callback(
              lg.label,
              `jump_to_letter:${currentTab}:${lg.page}`
            )
          ),
        ]
      : [];

  // Tab label for header
  const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);

  // Add all buttons together
  const allButtons = [
    tabButtons,
    ...letterButtons,
    ...keyboard.reply_markup.inline_keyboard,
    [Markup.button.callback("🔍 Search Members", "search_members")],
  ];

  await ctx.reply(
    `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
      `Quick jump by letter or click an alias:`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: allButtons,
      },
    }
  );
});

/**
 * Helper function to create tab buttons for members list
 */
async function createTabButtons(currentTab: "active" | "inactive" | "banned") {
  const { Markup } = await import("telegraf");
  const counts = await getMemberCounts();

  return [
    Markup.button.callback(
      `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
      `members_tab:active:0`
    ),
    Markup.button.callback(
      `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`,
      `members_tab:inactive:0`
    ),
    Markup.button.callback(
      `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
      `members_tab:banned:0`
    ),
  ];
}

/**
 * Helper function to get letter range groups for quick navigation
 */
function getLetterGroups(
  users: Array<{ alias: string }>
): Array<{ label: string; page: number }> {
  // Define letter ranges
  const ranges = [
    { label: "A-E", start: "A", end: "E" },
    { label: "F-J", start: "F", end: "J" },
    { label: "K-O", start: "K", end: "O" },
    { label: "P-T", start: "P", end: "T" },
    { label: "U-Z", start: "U", end: "Z" },
  ];

  const rangeGroups: Array<{ label: string; page: number }> = [];

  ranges.forEach((range) => {
    // Find the first user whose alias starts with a letter in this range
    for (let i = 0; i < users.length; i++) {
      const firstLetter = users[i].alias[0].toUpperCase();
      if (firstLetter >= range.start && firstLetter <= range.end) {
        rangeGroups.push({
          label: range.label,
          page: Math.floor(i / 10),
        });
        break; // Only add the first occurrence of this range
      }
    }
  });

  return rangeGroups;
}

/**
 * /announce command - send announcement to all users (admin only)
 */
moderationHandler.command("announce", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ").slice(1);

  if (parts.length === 0) {
    await ctx.reply(
      "❓ <b>Announce</b>\n\n" +
        "Usage: `/announce <message>`\n\n" +
        "Sends an announcement to all active lobby members.\n" +
        "The message will be formatted beautifully and pinned in each user's chat.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const announcement = parts.join(" ");
  // Only get users with aliases (active lobby members)
  const users = await getAllUsers();
  const activeUsers = users.filter((u) => u.alias && !u.is_banned);

  let sentCount = 0;
  let failCount = 0;
  let pinnedCount = 0;

  // Send initial status message
  const statusMsg = await ctx.reply(
    "📢 <b>Sending Announcement...</b>\n\n" +
      "This may take a moment. Please wait...",
    { parse_mode: "HTML" }
  );

  try {
    // Create visually attractive announcement message
    const formattedAnnouncement =
      `╔════════════════════════╗\n` +
      `   🔔 <b>ANNOUNCEMENT</b> 🔔\n` +
      `╚════════════════════════╝\n\n` +
      `<b>📣 From: ${config.lobbyName}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `${announcement}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>📌 This message has been pinned for your attention</i>`;

    let lastUpdatePercent = 0;

    for (const u of activeUsers) {
      try {
        const sentMessage = await sendMessageRateLimited(
          ctx.telegram,
          u.telegram_id,
          formattedAnnouncement,
          { parse_mode: "HTML" }
        );
        sentCount++;

        // Update progress every 10%
        const currentPercent = Math.floor(
          (sentCount / activeUsers.length) * 100
        );
        if (currentPercent >= lastUpdatePercent + 10) {
          lastUpdatePercent = currentPercent;
          try {
            await ctx.telegram.editMessageText(
              ctx.chat!.id,
              statusMsg.message_id,
              undefined,
              `📢 <b>Sending Announcement...</b>\n\n` +
                `Progress: ${sentCount}/${activeUsers.length} (${currentPercent}%)\n` +
                `Pinned: ${pinnedCount}\n` +
                `Failed: ${failCount}`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            // Ignore edit errors (message might be too old)
          }
        }

        // Try to pin the message in the user's chat
        try {
          await ctx.telegram.pinChatMessage(
            u.telegram_id,
            sentMessage.message_id,
            { disable_notification: true }
          );
          pinnedCount++;
        } catch (pinError) {
          // Pinning may fail if user hasn't started chat with bot or disabled notifications
          logger.debug(`Could not pin message for user ${u.id}`, { pinError });
        }
      } catch (error) {
        failCount++;
        logger.debug(`Failed to send announcement to user ${u.id}`, { error });
      }
    }

    // Update status message with final results
    await ctx.telegram.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      undefined,
      `✅ <b>Announcement Delivered!</b>\n\n` +
        `📊 <b>Statistics:</b>\n` +
        `  • Total active users: ${activeUsers.length}\n` +
        `  • Successfully sent: ${sentCount}\n` +
        `  • Pinned in chats: ${pinnedCount}\n` +
        `  • Failed: ${failCount}`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      user.alias!,
      "Announcement Sent",
      announcement.substring(0, 100) + (announcement.length > 100 ? "..." : "")
    );

    logger.info(`Announcement sent by ${user.telegram_id}`, {
      sentCount,
      pinnedCount,
      failCount,
      activeUsers: activeUsers.length,
    });
  } catch (error) {
    logger.error("Error sending announcement", { error });
    await ctx.reply("❌ An error occurred while sending the announcement.");
  }
});

/**
 * /promote command - change user role (admin only)
 */
moderationHandler.command("promote", async (ctx) => {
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
moderationHandler.command("whitelist", async (ctx) => {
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
moderationHandler.command("unwhitelist", async (ctx) => {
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

/**
 * /flags command - View open flags (mod/admin only)
 */
moderationHandler.command("flags", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  try {
    const { getOpenFlags } = await import("../services/flagService");
    const { getMessageById } = await import("../services/mediaService");
    const { getUserById } = await import("../services/user");

    const flags = await getOpenFlags();

    if (flags.length === 0) {
      await ctx.reply("✅ No open flags!");
      return;
    }

    let message = `🚩 <b>Open Flags</b> (${flags.length} total)\n\n`;

    for (const flag of flags.slice(0, 10)) {
      // Limit to 10 most recent
      const dbMessage = await getMessageById(flag.message_id);
      const flagger = await getUserById(flag.flagged_by_user_id);

      if (dbMessage) {
        const sender = await getUserById(dbMessage.sender_user_id);
        message +=
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>Flag #${flag.id}</b>\n` +
          `📝 Reason: ${escapeHtml(flag.reason || "No reason")}\n` +
          `👤 Flagged by: ${escapeHtml(flagger?.alias || "Unknown")}\n` +
          `📤 From: ${escapeHtml(sender?.alias || "Unknown")}\n` +
          `📊 Type: ${dbMessage.type}\n` +
          `📅 ${new Date(flag.created_at).toLocaleDateString()}\n\n`;
      } else {
        message +=
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>Flag #${flag.id}</b>\n` +
          `❌ Message not found\n\n`;
      }
    }

    if (flags.length > 10) {
      message += `\n... and ${flags.length - 10} more flags`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });
  } catch (error) {
    logger.error("Error retrieving flags", { error });
    await ctx.reply("❌ An error occurred while retrieving flags.");
  }
});

/**
 * /editrules command - Manage lobby rules (admin only)
 */
moderationHandler.command("editrules", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const { getAllRules } = await import("../services/rulesService");
  const { Markup } = await import("telegraf");

  const rules = await getAllRules();

  let message = "📜 <b>Edit Lobby Rules</b>\n\n";
  message += "Click on a rule to edit it, or add a new rule:\n\n";

  const buttons = [];

  for (const rule of rules) {
    const status = rule.is_active ? "✅" : "❌";
    buttons.push([
      Markup.button.callback(
        `${status} ${rule.icon} ${rule.title}`,
        `edit_rule:${rule.id}`
      ),
    ]);
  }

  buttons.push([Markup.button.callback("➕ Add New Rule", "add_rule")]);

  await ctx.reply(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});

/**
 * /delete command - Delete a message from the lobby (admin only)
 */
moderationHandler.command("delete", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  let senderAlias = "Unknown";
  let reason = "Unknown";

  // Check if user is replying to a message
  const replyMsg = (ctx.message as any).reply_to_message;
  if (!replyMsg) {
    await ctx.reply(
      "❓ <b>Delete Message</b>\n\n" +
        "Reply to a message you want to delete, then use:\n\n" +
        "<code>/delete [optional reason]</code>\n\n" +
        "This will:\n" +
        "• Mark the message as deleted in the database\n" +
        "• Attempt to delete it from all users' chats\n\n" +
        "Note: Messages older than 48 hours cannot be deleted from Telegram.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Get the database message ID from the mapping
  const { getOriginalMessageId } = await import(
    "../middleware/relay/messageMapper"
  );

  // getOriginalMessageId now queries database as fallback
  const dbMessageId = await getOriginalMessageId(
    user.telegram_id,
    replyMsg.message_id,
    user.id
  );

  if (!dbMessageId) {
    await ctx.reply(
      "❌ Cannot delete this message (too old or not from lobby)."
    );
    return;
  }

  try {
    const { deleteMessage, getMessageById } = await import(
      "../services/mediaService"
    );
    const { getUserById } = await import("../services/user");
    const { queryMany } = await import("../../db");

    // Get the message details
    const message = await getMessageById(dbMessageId);
    if (!message) {
      await ctx.reply("❌ Message not found in database.");
      return;
    }

    // Get all message IDs to delete (including media group if applicable)
    let messageIdsToDelete: number[] = [];
    if (message.media_group_id) {
      const { getMessagesByMediaGroup } = await import(
        "../services/mediaService"
      );
      const groupMessages = await getMessagesByMediaGroup(
        message.media_group_id
      );
      messageIdsToDelete = groupMessages.map((m) => m.id);
    } else {
      messageIdsToDelete = [dbMessageId];
    }

    // Get all relayed messages for deletion
    const relayedMessages = await queryMany<{
      recipient_user_id: number;
      telegram_id: number;
      telegram_message_id: number;
    }>(
      `SELECT rm.recipient_user_id, u.telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = ANY($1)`,
      [messageIdsToDelete]
    );

    // Mark messages as deleted in database
    const { deleteMediaGroup } = await import("../services/mediaService");
    let deletedCount = 0;

    if (message.media_group_id) {
      deletedCount = await deleteMediaGroup(message.media_group_id, user.id);
    } else {
      const success = await deleteMessage(dbMessageId, user.id);
      deletedCount = success ? 1 : 0;
    }

    if (deletedCount === 0) {
      await ctx.reply("❌ Failed to mark message as deleted.");
      return;
    }

    // Get sender info
    const sender = await getUserById(message.sender_user_id);
    senderAlias = sender?.alias || "Unknown";

    // Try to delete from sender's chat (best effort)
    // Note: Messages older than 48h cannot be deleted by Telegram API
    try {
      await ctx.telegram.deleteMessage(
        sender!.telegram_id,
        message.original_message_id
      );
      logger.info(
        `Deleted message ${message.original_message_id} from sender ${
          sender!.telegram_id
        }`
      );
    } catch (error) {
      logger.warn(
        `Could not delete message ${message.original_message_id} from sender`,
        { error }
      );
    }

    // Delete all relayed messages from recipients' chats
    let successfulDeletions = 0;
    let failedDeletions = 0;

    for (const relayed of relayedMessages) {
      try {
        await ctx.telegram.deleteMessage(
          relayed.telegram_id,
          relayed.telegram_message_id
        );
        successfulDeletions++;
        logger.info(
          `Deleted relayed message ${relayed.telegram_message_id} from user ${relayed.telegram_id}`
        );
      } catch (error) {
        failedDeletions++;
        logger.warn(
          `Could not delete relayed message ${relayed.telegram_message_id} from user ${relayed.telegram_id}`,
          { error }
        );
      }
    }

    // Extract reason from command
    const messageText = (ctx.message as any).text || "";
    reason = messageText.replace("/delete", "").trim() || "Deleted by admin";

    await ctx.reply(
      `✅ <b>Message Deleted</b>\n\n` +
        `📤 From: ${senderAlias}\n` +
        `📊 Type: ${message.type}\n` +
        `🔢 Messages marked as deleted: ${deletedCount}\n` +
        `🗑️ Deleted from recipients: ${successfulDeletions}/${relayedMessages.length}\n` +
        `📝 Reason: ${reason}\n\n` +
        `<i>Note: ${
          failedDeletions > 0
            ? `${failedDeletions} message(s) could not be deleted (likely older than 48 hours or already deleted)`
            : "All messages successfully deleted from users' chats"
        }</i>`,
      { parse_mode: "HTML" }
    );

    // Log the action
    await auditModAction(
      user.alias!,
      senderAlias,
      "Message Deleted",
      `${reason} (${deletedCount} message${deletedCount > 1 ? "s" : ""})`
    );

    logger.info(
      `Admin ${user.id} (${user.alias}) deleted message(s) ${dbMessageId} from ${senderAlias}`,
      { reason, deletedCount }
    );
  } catch (error) {
    logger.error("Error deleting message", { error, userId: user.id });
    await logCriticalError(`Failed to delete message from ${senderAlias}`, {
      admin: user.alias,
      senderAlias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred while deleting the message.");
  }
});

/**
 * /msglink command - Generate a deep link to a message for a specific user (admin only)
 */
moderationHandler.command("msglink", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  // Check if user is replying to a message
  const replyMsg = (ctx.message as any).reply_to_message;
  if (!replyMsg) {
    await ctx.reply(
      "❓ <b>Generate Message Link</b>\n\n" +
        "Reply to a message and use:\n\n" +
        "<code>/msglink &lt;user alias&gt;</code>\n\n" +
        "This will generate a deep link to that specific message for the specified user.\n\n" +
        "Example:\n" +
        "1. Reply to a message\n" +
        "2. Type: <code>/msglink JohnDoe</code>\n" +
        "3. Share the link with JohnDoe",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Get target user alias from command
  const parts = ctx.message.text.split(" ");
  if (parts.length < 2) {
    await ctx.reply(
      "❌ Please specify the user alias.\n\n" +
        "Usage: <code>/msglink &lt;user alias&gt;</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");

  // Get target user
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

  // Get the database message ID from the mapping
  const { getOriginalMessageId } = await import(
    "../middleware/relay/messageMapper"
  );

  // getOriginalMessageId now queries database as fallback
  const dbMessageId = await getOriginalMessageId(
    user.telegram_id,
    replyMsg.message_id,
    user.id
  );

  if (!dbMessageId) {
    await ctx.reply("❌ Cannot find this message (too old or not from lobby).");
    return;
  }

  try {
    // Get the relayed message ID for the target user
    const { getRelayedMessageId } = await import(
      "../middleware/relay/messageMapper"
    );
    const relayedMessageId = await getRelayedMessageId(
      dbMessageId,
      targetUser.id
    );

    if (!relayedMessageId) {
      await ctx.reply(
        `❌ This message was not relayed to ${escapeHtml(
          targetAlias
        )} (they may have been blocked or the message was deleted).`
      );
      return;
    }

    // Get message info
    const { getMessageById } = await import("../services/mediaService");
    const message = await getMessageById(dbMessageId);

    if (!message) {
      await ctx.reply("❌ Message not found in database.");
      return;
    }

    const sender = await getUserById(message.sender_user_id);
    const senderAlias = sender?.alias || "Unknown";

    // Create a deep link with encoded parameters
    // Format: base64(messageId:userId)
    const linkData = `${dbMessageId}:${targetUser.id}`;
    const encodedData = Buffer.from(linkData).toString("base64url");
    const botUsername = (await ctx.telegram.getMe()).username;
    const deepLink = `https://t.me/${botUsername}?start=msg_${encodedData}`;

    await ctx.reply(
      `🔗 <b>Message Link Generated</b>\n\n` +
        `👤 For user: ${escapeHtml(targetAlias)}\n` +
        `📤 From: ${escapeHtml(senderAlias)}\n` +
        `📊 Type: ${message.type}\n` +
        `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n\n` +
        `<b>Deep Link:</b>\n` +
        `<code>${deepLink}</code>\n\n` +
        `<b>How to use:</b>\n` +
        `Send this link to ${escapeHtml(
          targetAlias
        )}. When they click it, the bot will forward/quote the message to them.\n\n` +
        `<i>💡 Tip: The link only works for the specific user and will show the message in context.</i>`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      user.alias!,
      `Message Link Generated`,
      `For ${targetAlias}, Message ID: ${dbMessageId}, Link: ${deepLink}`
    );

    logger.info(
      `Admin ${user.alias} generated message link for ${targetAlias}`,
      {
        dbMessageId,
        relayedMessageId,
        targetUserId: targetUser.id,
        deepLink,
      }
    );
  } catch (error) {
    logger.error("Error generating message link", { error, userId: user.id });
    await logCriticalError(
      `Failed to generate message link for ${targetAlias}`,
      {
        admin: user.alias,
        targetAlias,
        error: error instanceof Error ? error.message : String(error),
      }
    ).catch(() => {});
    await ctx.reply("❌ An error occurred while generating the message link.");
  }
});

/**
 * /checkblocked command - Test for blocked/deleted users (admin only)
 */
moderationHandler.command("checkblocked", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  // Send initial status message
  const statusMsg = await ctx.reply(
    "🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n" +
      "This may take a moment. Please wait...",
    { parse_mode: "HTML" }
  );

  try {
    const allUsers = await getAllUsers();
    const blockedOrDeleted: Array<{
      name: string;
      username: string | null;
      telegramId: number;
      alias: string | null;
      status: "blocked" | "deleted" | "deactivated" | "unreachable";
    }> = [];

    let checked = 0;
    let lastUpdate = 0;
    const startTime = Date.now();

    // Test each user
    for (const testUser of allUsers) {
      checked++;

      // Update progress with visual progress bar
      if (shouldUpdateProgress(checked, allUsers.length, lastUpdate)) {
        lastUpdate = checked;
        try {
          const progressBar = createProgressBar(
            checked,
            allUsers.length,
            15,
            true,
            startTime
          );

          await ctx.telegram.editMessageText(
            ctx.chat!.id,
            statusMsg.message_id,
            undefined,
            `🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n` +
              `${progressBar}\n` +
              `Found: ${blockedOrDeleted.length} inaccessible`,
            { parse_mode: "HTML" }
          );
        } catch (error) {
          // Ignore edit errors (message might be too old)
        }
      }

      try {
        // Try to send a test message (chat action) - this catches more issues than getChat()
        // Use sendChatAction as it's lightweight and reveals delivery issues
        await ctx.telegram.sendChatAction(testUser.telegram_id, "typing");

        // Small delay after successful test to avoid rate limits
        await new Promise((resolve) => setTimeout(resolve, 50));
      } catch (error: any) {
        // Determine the type of error
        let status: "blocked" | "deleted" | "deactivated" | "unreachable" =
          "blocked";

        const errorMsg = error?.message?.toLowerCase() || "";
        const errorDescription =
          error?.response?.description?.toLowerCase() || "";

        if (
          errorMsg.includes("user is deactivated") ||
          errorDescription.includes("user is deactivated")
        ) {
          status = "deactivated";
        } else if (
          errorMsg.includes("user not found") ||
          errorMsg.includes("chat not found") ||
          errorDescription.includes("user not found") ||
          errorDescription.includes("chat not found")
        ) {
          status = "deleted";
        } else if (
          errorMsg.includes("bot was blocked") ||
          errorMsg.includes("user is deactivated") ||
          errorDescription.includes("bot was blocked")
        ) {
          status = "blocked";
        } else {
          // Other delivery failures (network, privacy settings, etc.)
          status = "unreachable";
        }

        // Construct name from available data
        const nameParts = [];
        if (testUser.first_name) nameParts.push(testUser.first_name);
        if (testUser.last_name) nameParts.push(testUser.last_name);
        const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";

        blockedOrDeleted.push({
          name,
          username: testUser.username || null,
          telegramId: testUser.telegram_id,
          alias: testUser.alias,
          status,
        });

        logger.info(`Found ${status} user`, {
          telegramId: testUser.telegram_id,
          name,
          alias: testUser.alias,
          error: errorMsg || errorDescription,
        });
      }

      // Small delay to avoid rate limits
      if (checked % 20 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    // Generate report
    let report = `🔍 <b>Blocked/Deleted Users Report</b>\n`;
    report += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    report += `Checked: ${allUsers.length} users\n`;
    report += `Found: ${blockedOrDeleted.length} inaccessible\n\n`;

    if (blockedOrDeleted.length === 0) {
      report += `✅ All users are accessible!`;
    } else {
      // Group by status
      const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
      const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
      const deactivated = blockedOrDeleted.filter(
        (u) => u.status === "deactivated"
      );
      const unreachable = blockedOrDeleted.filter(
        (u) => u.status === "unreachable"
      );

      if (blocked.length > 0) {
        report += `🚫 <b>Blocked Bot (${blocked.length})</b>\n`;
        blocked.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (deleted.length > 0) {
        report += `❌ <b>Deleted Account (${deleted.length})</b>\n`;
        deleted.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (deactivated.length > 0) {
        report += `⚠️ <b>Deactivated Account (${deactivated.length})</b>\n`;
        deactivated.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (unreachable.length > 0) {
        report += `📵 <b>Unreachable (${unreachable.length})</b>\n`;
        report += `<i>Privacy settings, network issues, or other delivery problems</i>\n`;
        unreachable.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
      }
    }

    // Delete status message and send final report
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsg.message_id);
    } catch (error) {
      // Ignore delete errors
    }

    // Split report if it's too long (Telegram has a 4096 character limit)
    if (report.length > 4000) {
      const parts = [];
      let currentPart = "";
      const lines = report.split("\n");

      for (const line of lines) {
        if (currentPart.length + line.length + 1 > 4000) {
          parts.push(currentPart);
          currentPart = line + "\n";
        } else {
          currentPart += line + "\n";
        }
      }
      if (currentPart) parts.push(currentPart);

      // Send each part
      for (let i = 0; i < parts.length; i++) {
        await ctx.reply(
          i === 0
            ? parts[i]
            : `<b>Blocked/Deleted Users (continued ${i + 1}/${
                parts.length
              })</b>\n\n${parts[i]}`,
          { parse_mode: "HTML" }
        );
      }
    } else {
      await ctx.reply(report, { parse_mode: "HTML" });
    }

    // Log the action
    await auditAdminAction(
      user.alias!,
      "Checked Blocked/Deleted Users",
      `Found ${blockedOrDeleted.length} inaccessible out of ${allUsers.length} users`
    );

    logger.info(`Admin ${user.alias} checked for blocked/deleted users`, {
      totalUsers: allUsers.length,
      blockedOrDeletedCount: blockedOrDeleted.length,
    });
  } catch (error) {
    logger.error("Error checking blocked/deleted users", { error });
    await logCriticalError("Failed to check blocked/deleted users", {
      admin: user.alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});

    await ctx.reply(
      "❌ An error occurred while checking users. Check the logs for details.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /editwelcome command - Manage welcome message (admin only)
 */
moderationHandler.command("editwelcome", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const { getActiveWelcomeMessage } = await import(
    "../services/welcomeService"
  );
  const { Markup } = await import("telegraf");

  const welcomeMessage = await getActiveWelcomeMessage();

  let message = "👋 <b>Edit Welcome Message</b>\n\n";

  if (welcomeMessage) {
    message += `<b>Current Welcome Message:</b>\n${welcomeMessage.message}\n\n`;
    message += "Click below to edit the welcome message:";
  } else {
    message +=
      "No welcome message configured yet.\n\nClick below to create one:";
  }

  const buttons = [];

  if (welcomeMessage) {
    buttons.push([
      Markup.button.callback(
        "✏️ Edit Message",
        `edit_welcome:${welcomeMessage.id}`
      ),
    ]);
  } else {
    buttons.push([
      Markup.button.callback("➕ Add Welcome Message", "add_welcome"),
    ]);
  }

  await ctx.reply(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});

/**
 * /clearbotlog command - Clear all messages in bot log topic (admin only)
 */
moderationHandler.command("clearbotlog", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.botLogTopicId) {
    await ctx.reply("❌ Bot log topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Bot Log Topic</b>\n\n" +
      "This will delete all messages in the bot log topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Bot Log",
            "confirm_clear_botlog"
          ),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /clearapprovals command - Clear all messages in approval topic (admin only)
 */
moderationHandler.command("clearapprovals", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.approvalTopicId) {
    await ctx.reply("❌ Approval topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Approval Topic</b>\n\n" +
      "This will delete all messages in the approval topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Approvals",
            "confirm_clear_approvals"
          ),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /clearaudit command - Clear all messages in audit log topic (admin only)
 */
moderationHandler.command("clearaudit", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.auditLogTopicId) {
    await ctx.reply("❌ Audit log topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Audit Log Topic</b>\n\n" +
      "This will delete all messages in the audit log topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Audit Log",
            "confirm_clear_audit"
          ),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /clearflag command - Clear all messages in flag topic (admin only)
 */
moderationHandler.command("clearflag", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.flagTopicId) {
    await ctx.reply("❌ Flag topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Flag Topic</b>\n\n" +
      "This will delete all messages in the flag topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("✅ Yes, Clear Flags", "confirm_clear_flag"),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /queuestats - Show sender queue and rate limit queue statistics (admin only)
 */
moderationHandler.command("queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  // Admin only
  if (user.role !== "admin") {
    await ctx.reply("⛔ This command is only available to administrators.");
    return;
  }

  try {
    // Import queue stats functions
    const { getAllSenderQueueStats } = await import(
      "../middleware/relay/senderThrottle"
    );
    const { getQueueStats } = await import("../services/rateLimit");

    // Get sender queue stats
    const senderStats = getAllSenderQueueStats();

    // Get rate limit queue stats
    const rateLimitStats = getQueueStats();

    const statsMessage =
      "📊 <b>Queue Statistics</b>\n\n" +
      "<b>Sender Throttle Queue:</b>\n" +
      `• Active senders: ${senderStats.totalSenders}\n` +
      `• Messages queued: ${senderStats.totalQueued}\n` +
      `• Currently processing: ${senderStats.processing}\n\n` +
      "<b>Rate Limit Queue:</b>\n" +
      `• Total messages queued: ${rateLimitStats.queueLength}\n` +
      `• Active user queues: ${rateLimitStats.activeUsers}\n` +
      `• Currently processing: ${rateLimitStats.processingUsers}\n` +
      `• Tracked chats: ${rateLimitStats.trackedChats}\n\n` +
      "The sender throttle prevents relay storms by queuing rapid messages from individual users.\n" +
      "The rate limit queue manages outbound Telegram API calls to respect rate limits.";

    await ctx.reply(statsMessage, { parse_mode: "HTML" });

    logger.info(`Admin ${user.alias} checked queue statistics`, {
      senderStats,
      rateLimitStats,
    });
  } catch (error) {
    logger.error("Error getting queue statistics", { error });
    await ctx.reply("❌ Failed to retrieve queue statistics.");
  }
});

// Clear all queues (emergency recovery command)
moderationHandler.command("clearqueues", async (ctx) => {
  const user = ctx.dbUser!;

  // Admin only
  if (user.role !== "admin") {
    await ctx.reply("⛔ This command is only available to administrators.");
    return;
  }

  try {
    logger.info(`Admin ${user.alias} is clearing all queues`);

    // Import clear functions
    const { clearQueue } = await import("../services/rateLimit");
    const { clearAllSenderQueues } = await import(
      "../middleware/relay/senderThrottle"
    );
    const { clearAllRelayState } = await import("../middleware/relay");

    // Clear all queues
    clearQueue(); // Rate limit queue
    clearAllSenderQueues(); // Sender throttle queue
    clearAllRelayState(); // Processing messages and media group buffers

    const successMessage =
      "🧹 <b>All Queues Cleared</b>\n\n" +
      "✅ Rate limit queue cleared\n" +
      "✅ Sender throttle queue cleared\n" +
      "✅ Relay state reset\n" +
      "✅ Media group buffers cleared\n\n" +
      "The bot is now in a clean state and ready to process new messages.";

    await ctx.reply(successMessage, { parse_mode: "HTML" });

    // Log to audit
    const { auditAdminAction } = await import("../../utils/auditLog");
    await auditAdminAction(
      user.alias!,
      "Clear Queues",
      "Manually cleared all message queues and reset bot state"
    );

    logger.info(`Admin ${user.alias} successfully cleared all queues`);
  } catch (error) {
    logger.error("Error clearing queues", { error });
    await ctx.reply("❌ Failed to clear queues. Check logs for details.");
  }
});
