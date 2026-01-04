import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logCriticalError } from "../../../utils/auditLog";
import { getUserByAlias, getUserById } from "../../services/user";
import {
  issueWarning,
  issueKick,
  issueBan,
  deleteLastWarning,
  deleteLastKick,
  deleteLastBan,
} from "../../services/moderationService";
import { toggleBlock } from "../../services/blockService";
import { escapeHtml } from "../../../utils/telegram";
import { logger, logModAction } from "../../../utils/logger";
import { sendMessageRateLimited } from "../../services/rateLimit";

// Import shared helpers
import {
  safeAnswerCallback,
  hasModerationPermission,
  sendLobbyNotification,
} from "./shared/helpers";

export const moderationCallbacks = new Composer<BotContext>();

/**
 * Handle warn callback - prompts for reason
 */
moderationCallbacks.action(/^warn:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can issue warnings
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized warn attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Prompt for reason with inline keyboard
  const { Markup } = await import("telegraf");
  await ctx.answerCbQuery();
  await ctx.reply(
    `⚠️ <b>Warn User: ${escapeHtml(alias)}</b>\n\n` +
      `Please provide a reason for this warning, or choose an option:`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("No Reason", `warn_confirm:${userId}:none`),
          Markup.button.callback("❌ Cancel", `warn_cancel:${userId}`),
        ],
      ]).reply_markup,
    }
  );

  // Store pending action in a temporary map for text input handling
  const { storePendingModerationAction } = await import("./shared/utilities");
  storePendingModerationAction(user.telegram_id, {
    action: "warn",
    targetUserId: userId,
    targetAlias: alias,
  });
  return;
});

/**
 * Handle warn confirmation with no reason
 */
moderationCallbacks.action(/^warn_confirm:(\d+):none$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";
  const reason = "No reason provided";

  try {
    const result = await issueWarning(targetUser.id, user.id, reason);
    const { getUserWarnings } = await import("../../services/moderationService");
    const warningCount = await getUserWarnings(targetUser.id);

    // Notify target
    try {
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
    } catch (e) {
      // User may have blocked bot
    }

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ <b>MODERATION ACTION</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 <b>User:</b> <code>${escapeHtml(alias)}</code>\n` +
        `⚠️ <b>Action:</b> <i>Warning Issued</i>\n` +
        `📝 <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `📊 <b>Warnings:</b> ${warningCount.length}/3\n` +
        `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}` +
        (result.autoBanned
          ? `\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n🚫 <b>Auto-banned for 24 hours</b>`
          : ``),
      user.id,
      user.alias || "Moderator"
    );

    await safeAnswerCallback(
      ctx,
      `✅ Warning issued to ${alias}` +
        (result.autoBanned ? `. User was auto-banned for 24h for 3 warnings.` : ``)
    );

    // Edit the message to show completion
    const { safeEditMessageText } = await import("./shared/helpers");
    await safeEditMessageText(
      ctx,
      `✅ <b>Warning Issued</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Warnings: ${warningCount.length}/3` +
        (result.autoBanned
          ? `\n\n🚫 User was auto-banned for 24 hours for accumulating 3 warnings.`
          : ``),
      { parse_mode: "HTML" }
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);

    // Clear pending action
    const { clearPendingModerationAction } = await import("./shared/utilities");
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in warn callback", { error });
    await logCriticalError(`Failed to issue warning via callback to ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing warning");
  }
});

/**
 * Handle warn cancellation
 */
moderationCallbacks.action(/^warn_cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  await safeAnswerCallback(ctx, "❌ Warning cancelled");

  const { safeEditMessageText } = await import("./shared/helpers");
  await safeEditMessageText(ctx, `❌ <b>Warning Cancelled</b>\n\nNo action taken.`, {
    parse_mode: "HTML",
  });

  // Clear pending action
  const { clearPendingModerationAction } = await import("./shared/utilities");
  clearPendingModerationAction(user.telegram_id);
});

/**
 * Handle kick callback - prompts for reason
 */
moderationCallbacks.action(/^kick:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can kick users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized kick attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Prompt for reason with inline keyboard
  const { Markup } = await import("telegraf");
  await ctx.answerCbQuery();
  await ctx.reply(
    `👢 <b>Kick User: ${escapeHtml(alias)}</b>\n\n` +
      `Please provide a reason for this kick, or choose an option:`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("No Reason", `kick_confirm:${userId}:none`),
          Markup.button.callback("❌ Cancel", `kick_cancel:${userId}`),
        ],
      ]).reply_markup,
    }
  );

  // Store pending action in a temporary map for text input handling
  const { storePendingModerationAction } = await import("./shared/utilities");
  storePendingModerationAction(user.telegram_id, {
    action: "kick",
    targetUserId: userId,
    targetAlias: alias,
  });
  return;
});

/**
 * Handle kick confirmation with no reason
 */
moderationCallbacks.action(/^kick_confirm:(\d+):none$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";
  const reason = "No reason provided";

  try {
    await issueKick(targetUser.id, user.id, reason);

    // Get kick count for warning message
    const { getUserKicks } = await import("../../services/moderationService");
    const kicks = await getUserKicks(targetUser.id);
    const kickCount = kicks.length;

    // Notify target with enhanced information
    try {
      const moderatorAlias = user.alias || "Moderator";
      const ordinalSuffix = (n: number) => {
        const s = ["th", "st", "nd", "rd"];
        const v = n % 100;
        return n + (s[(v - 20) % 10] || s[v] || s[0]);
      };

      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `👢 <b>You Have Been Kicked</b>\n\n` +
          `<b>Moderator:</b> ${escapeHtml(moderatorAlias)}\n` +
          `<b>Reason:</b> ${escapeHtml(reason)}\n` +
          `<b>Date:</b> ${new Date().toLocaleString()}\n` +
          (kickCount > 1
            ? `\n⚠️ <b>Warning:</b> This is your ${ordinalSuffix(
                kickCount
              )} kick. Repeated violations may result in a permanent ban.\n`
            : "") +
          `\nYou can rejoin by sending /start`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore
    }

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ <b>MODERATION ACTION</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 <b>User:</b> <code>${escapeHtml(alias)}</code>\n` +
        `👢 <b>Action:</b> <i>Kicked</i>\n` +
        `📝 <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`,
      user.id,
      user.alias || "Moderator"
    );

    await safeAnswerCallback(ctx, `✅ ${alias} has been kicked`);

    // Edit the message to show completion
    const { safeEditMessageText } = await import("./shared/helpers");
    await safeEditMessageText(
      ctx,
      `✅ <b>User Kicked</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Reason: ${escapeHtml(reason)}`,
      { parse_mode: "HTML" }
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "kick", reason);

    // Clear pending action
    const { clearPendingModerationAction } = await import("./shared/utilities");
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in kick callback", { error });
    await logCriticalError(`Failed to kick user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing kick");
  }
});

/**
 * Handle kick cancellation
 */
moderationCallbacks.action(/^kick_cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  await safeAnswerCallback(ctx, "❌ Kick cancelled");

  const { safeEditMessageText } = await import("./shared/helpers");
  await safeEditMessageText(ctx, `❌ <b>Kick Cancelled</b>\n\nNo action taken.`, {
    parse_mode: "HTML",
  });

  // Clear pending action
  const { clearPendingModerationAction } = await import("./shared/utilities");
  clearPendingModerationAction(user.telegram_id);
});

/**
 * Handle ban callback - prompts for reason
 */
moderationCallbacks.action(/^ban:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can ban users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized ban attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Prompt for reason with inline keyboard
  const { Markup } = await import("telegraf");
  await ctx.answerCbQuery();
  await ctx.reply(
    `🚫 <b>Ban User: ${escapeHtml(alias)}</b>\n\n` +
      `Please provide a reason for this ban, or choose an option:`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("No Reason", `ban_confirm:${userId}:none`),
          Markup.button.callback("❌ Cancel", `ban_cancel:${userId}`),
        ],
      ]).reply_markup,
    }
  );

  // Store pending action in a temporary map for text input handling
  const { storePendingModerationAction } = await import("./shared/utilities");
  storePendingModerationAction(user.telegram_id, {
    action: "ban",
    targetUserId: userId,
    targetAlias: alias,
  });
  return;
});

/**
 * Handle ban confirmation with no reason
 */
moderationCallbacks.action(/^ban_confirm:(\d+):none$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";
  const reason = "No reason provided";

  try {
    await issueBan(targetUser.id, user.id, reason);

    // Notify target with enhanced information
    try {
      const moderatorAlias = user.alias || "Moderator";

      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `🚫 <b>You Have Been Banned</b>\n\n` +
          `<b>Moderator:</b> ${escapeHtml(moderatorAlias)}\n` +
          `<b>Reason:</b> ${escapeHtml(reason)}\n` +
          `<b>Date:</b> ${new Date().toLocaleString()}\n\n` +
          `This ban is permanent. Please contact an administrator if you believe this was a mistake.`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore
    }

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `⚖️ <b>MODERATION ACTION</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `👤 <b>User:</b> <code>${escapeHtml(alias)}</code>\n` +
        `🚫 <b>Action:</b> <i>Banned</i>\n` +
        `📝 <b>Reason:</b> ${escapeHtml(reason)}\n` +
        `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`,
      user.id,
      user.alias || "Moderator"
    );

    await safeAnswerCallback(ctx, `✅ ${alias} has been banned`);

    // Edit the message to show completion
    const { safeEditMessageText } = await import("./shared/helpers");
    await safeEditMessageText(
      ctx,
      `✅ <b>User Banned</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Reason: ${escapeHtml(reason)}`,
      { parse_mode: "HTML" }
    );

    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);

    // Clear pending action
    const { clearPendingModerationAction } = await import("./shared/utilities");
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in ban callback", { error });
    await logCriticalError(`Failed to ban user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing ban");
  }
});

/**
 * Handle ban cancellation
 */
moderationCallbacks.action(/^ban_cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  await safeAnswerCallback(ctx, "❌ Ban cancelled");

  const { safeEditMessageText } = await import("./shared/helpers");
  await safeEditMessageText(ctx, `❌ <b>Ban Cancelled</b>\n\nNo action taken.`, {
    parse_mode: "HTML",
  });

  // Clear pending action
  const { clearPendingModerationAction } = await import("./shared/utilities");
  clearPendingModerationAction(user.telegram_id);
});

/**
 * Handle mute callback - prompts for duration and reason
 */
moderationCallbacks.action(/^mute:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can mute users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized mute attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  await ctx.answerCbQuery();

  await ctx.reply(
    `🔇 <b>Mute User: ${alias}</b>\n\n` +
      `Please use the command:\n` +
      `<code>/mute ${alias} &lt;duration&gt; [reason]</code>\n\n` +
      `Duration examples:\n` +
      `• <code>/mute ${alias} 5m spam</code>\n` +
      `• <code>/mute ${alias} 2h harassment</code>\n` +
      `• <code>/mute ${alias} 1d inappropriate content</code>\n` +
      `• <code>/mute ${alias} 1w repeated violations</code>`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle unmute callback
 */
moderationCallbacks.action(/^unmute:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can unmute users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized unmute attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  try {
    const { getUserActiveMute, unmuteUser } = await import(
      "../../services/moderationService"
    );

    // Check if user is muted
    const activeMute = await getUserActiveMute(targetUser.id);
    if (!activeMute) {
      await safeAnswerCallback(ctx, `${alias} is not currently muted`);
      return;
    }

    const success = await unmuteUser(targetUser.id);

    if (success) {
      // Notify target user
      try {
        await sendMessageRateLimited(
          ctx.telegram,
          targetUser.telegram_id,
          `🔊 <b>You Have Been Unmuted</b>\n\n` +
            `You can now send messages to the lobby again.`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        // Ignore
      }

      // Send notification to lobby
      const { getRankEmoji } = await import("../../services/rankService");
      const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
      const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

      await sendLobbyNotification(
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `⚖️ <b>MODERATION ACTION</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `👤 <b>User:</b> <code>${escapeHtml(alias)}</code>\n` +
          `🔊 <b>Action:</b> <i>Unmuted</i>\n` +
          `✅ <b>Status:</b> Can send messages again\n` +
          `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`,
        user.id,
        user.alias || "Moderator"
      );

      await safeAnswerCallback(ctx, `✅ ${alias} has been unmuted`);
      logModAction(user.telegram_id, targetUser.telegram_id, "unmute");
    } else {
      await safeAnswerCallback(ctx, `❌ Failed to unmute ${alias}`);
    }
  } catch (error) {
    logger.error("Error in unmute callback", { error });
    await logCriticalError(`Failed to unmute user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error unmuting user");
  }
});

/**
 * Handle block/unblock callback
 */
moderationCallbacks.action(/^block:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  if (targetUser.id === user.id) {
    await safeAnswerCallback(ctx, "❌ Cannot block yourself");
    return;
  }

  try {
    const nowBlocked = await toggleBlock(user.id, targetUser.id);

    if (nowBlocked) {
      await safeAnswerCallback(ctx, `🚷 Blocked ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `✅ Unblocked ${alias}`);
    }
  } catch (error) {
    logger.error("Error in block callback", { error });
    await logCriticalError(`Failed to toggle block via callback for ${alias}`, {
      user: user.alias,
      targetAlias: alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error toggling block");
  }
});

/**
 * Handle delete warning callback
 */
moderationCallbacks.action(/^delwarn:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastWarning(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Warning deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No warnings found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delwarn callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting warning");
  }
});

/**
 * Handle delete kick callback
 */
moderationCallbacks.action(/^delkick:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastKick(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Kick deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No kicks found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delkick callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting kick");
  }
});

/**
 * Handle delete ban callback
 */
moderationCallbacks.action(/^delban:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastBan(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Ban deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No bans found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delban callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting ban");
  }
});
