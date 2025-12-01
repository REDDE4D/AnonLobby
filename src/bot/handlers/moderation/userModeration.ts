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
import { escapeHtml } from "../../../utils/telegram";
import { logModAction, logger } from "../../../utils/logger";
import { auditModAction, logCriticalError } from "../../../utils/auditLog";
import { config } from "../../../utils/config";
import { sendMessageRateLimited } from "../../services/rateLimit";
import {
  sendLobbyNotification,
  isMod,
  extractAliasAndArgs,
  getAliasFromReply,
} from "./shared";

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
      `⚠️ <b>WARNING ISSUED</b>\n\n` +
        `<b>Reason:</b> <i>${reason}</i>\n` +
        `<b>Total Warnings:</b> ${warningCount.length}/3\n` +
        (result.autoBanned
          ? `\n🚫 <b>AUTO-BAN TRIGGERED</b>\n` +
            `You have been automatically banned for 24 hours for accumulating 3 warnings. You may return after the ban expires.\n`
          : ``) +
        `\n<i>📖 Please review the rules with /rules</i>`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      ctx.telegram,
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ <b>MODERATION ACTION</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 <b>User:</b> <code>${escapeHtml(targetAlias)}</code>\n` +
        `⚠️ <b>Action:</b> <i>Warning Issued</i>\n` +
        `📝 <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `📊 <b>Warnings:</b> ${warningCount.length}/3\n` +
        `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}` +
        (result.autoBanned
          ? `\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n🚫 <b>Auto-banned for 24 hours</b>`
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
      `👢 <b>YOU HAVE BEEN KICKED</b>\n\n` +
        `<b>Reason:</b> <i>${reason}</i>\n\n` +
        `<i>↩️ You can rejoin by sending /start</i>`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      ctx.telegram,
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ <b>MODERATION ACTION</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 <b>User:</b> <code>${escapeHtml(targetAlias)}</code>\n` +
        `👢 <b>Action:</b> <i>Kicked</i>\n` +
        `📝 <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`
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
        "❓ <b>Ban User</b>\n\n" +
          "Usage: `/ban <alias> [reason]` or reply to a message with `/ban [reason]`\n\n" +
          "Permanently bans a user from the lobby.",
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
      `🚫 <b>YOU HAVE BEEN BANNED</b>\n\n` +
        `<b>Reason:</b> <i>${reason}</i>\n` +
        `<b>Lobby:</b> ${config.lobbyName}\n\n` +
        `<i>⛔ You can no longer access this lobby</i>`,
      { parse_mode: "HTML" }
    );

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      ctx.telegram,
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ <b>MODERATION ACTION</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 <b>User:</b> <code>${escapeHtml(targetAlias)}</code>\n` +
        `🚫 <b>Action:</b> <i>Banned</i>\n` +
        `📝 <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`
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
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      ctx.telegram,
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ <b>MODERATION ACTION</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 <b>User:</b> <code>${escapeHtml(targetAlias)}</code>\n` +
        `🔇 <b>Action:</b> <i>Muted</i>\n` +
        `⏱️ <b>Duration:</b> ${durationDisplay}\n` +
        `📝 <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`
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
      // Notify target user
      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `🔊 <b>You Have Been Unmuted</b>\n\n` +
          `You can now send messages to the lobby again.`,
        { parse_mode: "HTML" }
      );

      // Send notification to lobby
      const { getRankEmoji } = await import("../../services/rankService");
      const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
      const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

      await sendLobbyNotification(
        ctx.telegram,
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `⚖️ <b>MODERATION ACTION</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `👤 <b>User:</b> <code>${escapeHtml(targetAlias)}</code>\n` +
          `🔊 <b>Action:</b> <i>Unmuted</i>\n` +
          `✅ <b>Status:</b> Can send messages again\n` +
          `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`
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
