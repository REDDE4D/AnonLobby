// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import {
  getUserByAlias,
  findSimilarAliases,
} from "../../../services/user";
import {
  issueMute,
  unmuteUser,
  getUserActiveMute,
} from "../../../services/moderationService";
import { escapeHtml } from "../../../../utils/telegram";
import { logModAction, logger } from "../../../../utils/logger";
import { logCriticalError, auditModAction } from "../../../../utils/auditLog";
import { sendMessageRateLimited } from "../../../services/rateLimit";
import {
  sendLobbyNotification,
  isMod,
  extractAliasAndArgs,
  getAliasFromReply,
} from "../shared";
import { canModerate } from "../../../services/roleService";
import {
  formatNotificationHeader,
  formatModerator,
  formatUserRef,
  formatFooter,
  formatTimestamp,
  NotificationTypes,
  ActionEmojis,
  FieldEmojis,
} from "../../../../utils/notificationFormatting";

export const muteCommandHandler = new Composer<BotContext>();

/**
 * /mute command - Mute a user for a specified duration
 */
muteCommandHandler.command("mute", async (ctx) => {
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
  let durationMinutes: number;
  let reason: string;

  if (replyResult.alias) {
    // Reply-based: first arg is duration, rest is reason
    if (parts.length < 2) {
      await ctx.reply(
        "❓ <b>Mute User</b>\n\n" +
          "Usage: Reply to a message with `/mute &lt;duration&gt; [reason]`\n\n" +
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
  } else if (replyResult.errorMessage && parts.length < 2) {
    // Reply failed and no arguments provided - user intended reply-based usage
    await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
    return;
  } else {
    // Traditional command usage
    if (parts.length < 3) {
      await ctx.reply(
        "❓ <b>Mute User</b>\n\n" +
          "Usage: `/mute &lt;alias&gt; &lt;duration&gt; [reason]` or reply to a message with `/mute &lt;duration&gt; [reason]`\n\n" +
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
    const { invalidateRecipientCache } = await import("../../../services/user/recipientFilter");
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
      ctx.api,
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
muteCommandHandler.command("unmute", async (ctx) => {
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
      const { invalidateRecipientCache } = await import("../../../services/user/recipientFilter");
      invalidateRecipientCache();

      // Notify target user
      const moderatorDisplay = formatModerator(user.alias || "Moderator", user.reputation || 0);
      const timestamp = formatTimestamp(new Date());

      await sendMessageRateLimited(
        ctx.api,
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
