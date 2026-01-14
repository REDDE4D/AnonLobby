import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { getUserByAlias, setUserRole, setWhitelist } from "../../services/user";
import { unbanUser } from "../../services/user/banManagement";
import { issueWarning, issueKick, issueBan, issueMute, unmuteUser, getActiveWarningsCount } from "../../services/moderationService";
import { deleteLastWarning, deleteLastKick, deleteLastBan } from "../../services/moderationService";
import { escapeHtml } from "../../../utils/telegram";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { auditAdminAction, logCriticalError } from "../../../utils/auditLog";

export const didYouMeanCallbacks = new Composer<BotContext>();

/**
 * Safely answer a callback query, handling timeout errors gracefully
 */
async function safeAnswerCallback(
  ctx: BotContext,
  text?: string,
  showAlert = false
): Promise<void> {
  try {
    await ctx.answerCbQuery(text, { show_alert: showAlert });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (
      errorMessage.includes("query is too old") ||
      errorMessage.includes("query ID is invalid")
    ) {
      logger.debug("Callback query expired, skipping answer");
      return;
    }
    throw error;
  }
}

/**
 * Parse duration string (e.g., "5m", "2h", "1d", "1w") to minutes
 */
function parseDuration(durationStr: string): number {
  const match = durationStr.match(/^(\d+)([mhdw])$/);

  if (!match) {
    return 60; // Default to 1 hour if invalid format
  }

  const amount = parseInt(match[1]);
  const unit = match[2];

  switch (unit) {
    case "m":
      return amount;
    case "h":
      return amount * 60;
    case "d":
      return amount * 60 * 24;
    case "w":
      return amount * 60 * 24 * 7;
    default:
      return 60; // Default to 1 hour
  }
}

/**
 * Cancel "did you mean" action
 */
didYouMeanCallbacks.action("didyoumean:cancel", async (ctx) => {
  try {
    await ctx.deleteMessage();
  } catch (error) {
    // Message might already be deleted
    logger.debug("Failed to delete did you mean message", { error });
  }

  await safeAnswerCallback(ctx, "Cancelled");
});

/**
 * Handle "did you mean" callback for all commands
 * Format: didyoumean:<command>:<alias>[:<additionalArgs>]
 */
didYouMeanCallbacks.action(/^didyoumean:([^:]+):([^:]+)(?::(.+))?$/, async (ctx) => {
  const user = ctx.dbUser!;
  const command = ctx.match[1];
  const alias = ctx.match[2];
  const additionalArgs = ctx.match[3];

  // Delete the suggestion message
  try {
    await ctx.deleteMessage();
  } catch (error) {
    logger.debug("Failed to delete suggestion message", { error });
  }

  // Get the target user
  const targetUser = await getUserByAlias(alias);

  if (!targetUser) {
    await ctx.reply(
      `❌ User with alias "${escapeHtml(alias)}" not found anymore.`,
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  try {
    // Execute the command based on type
    switch (command) {
      case "promote":
        {
          const role = additionalArgs as "user" | "mod" | "admin";
          if (!["user", "mod", "admin"].includes(role)) {
            await ctx.reply("❌ Invalid role");
            return;
          }

          await setUserRole(targetUser.id, role);
          await ctx.reply(`✅ ${escapeHtml(alias)} is now a ${role}.`);

          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `🎖️ Your role has been changed to: <b>${role}</b>`,
            { parse_mode: "HTML" }
          );

          await auditAdminAction(
            user.alias!,
            `User Promoted: ${alias}`,
            `New role: ${role}`
          );
        }
        break;

      case "whitelist":
        {
          await setWhitelist(targetUser.id, true);
          await ctx.reply(`✅ ${escapeHtml(alias)} has been added to whitelist.`);

          await auditAdminAction(
            user.alias!,
            `User Whitelisted: ${alias}`,
            "Media auto-approved without review"
          );
        }
        break;

      case "unwhitelist":
        {
          await setWhitelist(targetUser.id, false);
          await ctx.reply(`✅ ${escapeHtml(alias)} has been removed from whitelist.`);

          await auditAdminAction(
            user.alias!,
            `User Unwhitelisted: ${alias}`,
            "Media now requires approval again"
          );
        }
        break;

      case "warn":
        {
          const reason = additionalArgs || "No reason provided";
          await issueWarning(targetUser.id, user.id, reason);

          const warningCount = await getActiveWarningsCount(targetUser.id);

          await ctx.reply(
            `⚠️ ${escapeHtml(alias)} has been warned.\nReason: ${escapeHtml(reason)}\nTotal warnings: ${warningCount}`
          );

          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `⚠️ You have received a warning.\n<b>Reason:</b> ${escapeHtml(reason)}\n\nTotal warnings: ${warningCount}`,
            { parse_mode: "HTML" }
          );

          await auditAdminAction(
            user.alias!,
            `User Warned: ${alias}`,
            `Reason: ${reason} (Total: ${warningCount})`
          );
        }
        break;

      case "kick":
        {
          const reason = additionalArgs || "No reason provided";
          await issueKick(targetUser.id, user.id, reason);

          await ctx.reply(`👢 ${escapeHtml(alias)} has been kicked.\nReason: ${escapeHtml(reason)}`);

          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `👢 You have been kicked from the lobby.\n<b>Reason:</b> ${escapeHtml(reason)}\n\nYou can rejoin anytime.`,
            { parse_mode: "HTML" }
          );

          await auditAdminAction(
            user.alias!,
            `User Kicked: ${alias}`,
            `Reason: ${reason}`
          );
        }
        break;

      case "ban":
        {
          const reason = additionalArgs || "No reason provided";
          await issueBan(targetUser.id, user.id, reason);

          await ctx.reply(`🚫 ${escapeHtml(alias)} has been permanently banned.\nReason: ${escapeHtml(reason)}`);

          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `🚫 You have been permanently banned from the lobby.\n<b>Reason:</b> ${escapeHtml(reason)}`,
            { parse_mode: "HTML" }
          );

          await auditAdminAction(
            user.alias!,
            `User Banned: ${alias}`,
            `Reason: ${reason}`
          );
        }
        break;

      case "unban":
        {
          await unbanUser(targetUser.id);

          await ctx.reply(`✅ ${escapeHtml(alias)} has been unbanned.`);

          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `✅ You have been unbanned from the lobby. Welcome back!`,
            { parse_mode: "HTML" }
          );

          await auditAdminAction(
            user.alias!,
            `User Unbanned: ${alias}`,
            "Ban removed"
          );
        }
        break;

      case "mute":
        {
          // Parse duration and reason from additionalArgs
          // Format: "duration::reason" (using :: to separate because reason might contain :)
          const parts = (additionalArgs || "").split("::");
          const durationStr = parts[0] || "1h";
          const reason = parts[1] || "No reason provided";

          // Parse duration string to minutes
          const durationMinutes = parseDuration(durationStr);

          await issueMute(targetUser.id, user.id, reason, durationMinutes);

          // Invalidate cache so user stops sending messages immediately
          const { invalidateRecipientCache: invalidateRecipientCacheMute } = await import(
            "../../services/user/recipientFilter"
          );
          invalidateRecipientCacheMute();

          await ctx.reply(`🔇 ${escapeHtml(alias)} has been muted for ${escapeHtml(durationStr)}.\nReason: ${escapeHtml(reason)}`);

          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `🔇 You have been muted for ${durationStr}.\n<b>Reason:</b> ${escapeHtml(reason)}`,
            { parse_mode: "HTML" }
          );

          await auditAdminAction(
            user.alias!,
            `User Muted: ${alias}`,
            `Duration: ${durationStr}, Reason: ${reason}`
          );
        }
        break;

      case "unmute":
        {
          await unmuteUser(targetUser.id);

          // Invalidate cache so user can send messages immediately
          const { invalidateRecipientCache } = await import(
            "../../services/user/recipientFilter"
          );
          invalidateRecipientCache();

          await ctx.reply(`🔊 ${escapeHtml(alias)} has been unmuted.`);

          await sendMessageRateLimited(
            ctx.telegram,
            targetUser.telegram_id,
            `🔊 You have been unmuted. You can send messages again.`,
            { parse_mode: "HTML" }
          );

          await auditAdminAction(
            user.alias!,
            `User Unmuted: ${alias}`,
            "Mute removed"
          );
        }
        break;

      case "delwarn":
        {
          await deleteLastWarning(targetUser.id);

          await ctx.reply(`✅ Last warning deleted for ${escapeHtml(alias)}.`);

          await auditAdminAction(
            user.alias!,
            `Warning Deleted: ${alias}`,
            "Last warning removed from record"
          );
        }
        break;

      case "delkick":
        {
          await deleteLastKick(targetUser.id);

          await ctx.reply(`✅ Last kick deleted for ${escapeHtml(alias)}.`);

          await auditAdminAction(
            user.alias!,
            `Kick Record Deleted: ${alias}`,
            "Last kick removed from record"
          );
        }
        break;

      case "delban":
        {
          await deleteLastBan(targetUser.id);

          await ctx.reply(`✅ Last ban deleted for ${escapeHtml(alias)}.`);

          await auditAdminAction(
            user.alias!,
            `Ban Record Deleted: ${alias}`,
            "Last ban removed from record"
          );
        }
        break;

      case "user":
        {
          // Get user info and display - just show basic info, suggest full command
          await ctx.reply(
            `👤 <b>User Information: ${escapeHtml(alias)}</b>\n\n` +
            `ID: <code>${targetUser.telegram_id}</code>\n` +
            `Alias: ${escapeHtml(alias)}\n` +
            `Role: ${targetUser.role}\n` +
            `Reputation: ${targetUser.reputation}\n\n` +
            `Use <code>/user ${escapeHtml(alias)}</code> for full details.`,
            { parse_mode: "HTML" }
          );
        }
        break;

      case "msglink":
        {
          // This would need access to the message ID from the original command
          // For now, show an error
          await ctx.reply(
            `❌ Message link generation via button not supported yet. Please use the command directly.`
          );
        }
        break;

      default:
        await ctx.reply(`❌ Unknown command: ${command}`);
        logger.warn(`Unknown did-you-mean command: ${command}`);
    }

    await safeAnswerCallback(ctx, "✅ Command executed", false);
  } catch (error) {
    logger.error(`Failed to execute did-you-mean command: ${command}`, {
      error,
      alias,
      command,
    });

    await logCriticalError(`Failed to execute ${command} via did-you-mean`, {
      command,
      alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});

    await ctx.reply(
      `❌ An error occurred while executing the command. Check the logs for details.`
    );

    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});
