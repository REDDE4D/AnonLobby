import { BotContext } from "../../middleware/auth";
import { logger, logModAction } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import { sendMessageRateLimited } from "../../services/rateLimit";
import {
  getPendingModerationAction,
  clearPendingModerationAction,
} from "../callbacks/shared/utilities";
import {
  issueWarning,
  issueKick,
  issueBan,
  getUserWarnings,
} from "../../services/moderationService";
import { getUserById, banUser } from "../../services/user";
import { config } from "../../../utils/config";
import { sendLobbyNotification } from "../moderation/shared";

/**
 * Handle pending moderation action (warn/kick/ban reason input)
 */
export async function handlePendingModerationAction(
  ctx: BotContext,
  user: any
): Promise<void> {
  const pendingAction = getPendingModerationAction(user.telegram_id);

  if (!pendingAction) {
    return;
  }

  // User provided a reason for the moderation action
  const reason = ctx.message && 'text' in ctx.message ? ctx.message.text.trim() : '';

  if (reason.length === 0) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason or click 'No Reason'.");
    return;
  }

  if (reason.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  // Get target user
  const targetUser = await getUserById(pendingAction.targetUserId);
  if (!targetUser) {
    await ctx.reply("❌ Target user not found.");
    clearPendingModerationAction(user.telegram_id);
    return;
  }

  const alias = targetUser.alias || "Unknown";

  try {
    // Process the action based on type
    switch (pendingAction.action) {
      case "warn":
        await processWarning(ctx, user, targetUser, alias, reason);
        break;
      case "kick":
        await processKick(ctx, user, targetUser, alias, reason);
        break;
      case "ban":
        await processBan(ctx, user, targetUser, alias, reason);
        break;
    }

    // Clear the pending action
    clearPendingModerationAction(user.telegram_id);
  } catch (error) {
    logger.error("Error processing moderation action from text input", {
      error,
      action: pendingAction.action,
      targetUserId: pendingAction.targetUserId,
      moderatorId: user.id,
    });

    await ctx.reply("❌ An error occurred while processing the action.");
    clearPendingModerationAction(user.telegram_id);
  }
}

/**
 * Process a warning with custom reason
 */
async function processWarning(
  ctx: BotContext,
  moderator: any,
  targetUser: any,
  alias: string,
  reason: string
): Promise<void> {
  const result = await issueWarning(targetUser.id, moderator.id, reason);
  const warningCount = await getUserWarnings(targetUser.id);

  // Notify target
  try {
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `⚠️ <b>Warning Issued</b>\n\n` +
        `Reason: ${escapeHtml(reason)}\n\n` +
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
  const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
  const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

  await sendLobbyNotification(
    `⚠️ <b>Moderation Action</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Action: Warning issued\n` +
      `Reason: ${escapeHtml(reason)}\n` +
      `Warnings: ${warningCount.length}/3\n` +
      `Moderator: ${escapeHtml(moderatorDisplayName)}` +
      (result.autoBanned
        ? `\n\n🚫 User was automatically banned for 24 hours for accumulating 3 warnings.`
        : ``),
    moderator.id,
    moderator.alias || "Moderator"
  );

  await ctx.reply(
    `✅ <b>Warning Issued</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Reason: ${escapeHtml(reason)}\n` +
      `Warnings: ${warningCount.length}/3` +
      (result.autoBanned
        ? `\n\n🚫 User was auto-banned for 24 hours for accumulating 3 warnings.`
        : ``),
    { parse_mode: "HTML" }
  );

  logModAction(moderator.telegram_id, targetUser.telegram_id, "warn", reason);
}

/**
 * Process a kick with custom reason
 */
async function processKick(
  ctx: BotContext,
  moderator: any,
  targetUser: any,
  alias: string,
  reason: string
): Promise<void> {
  await issueKick(targetUser.id, moderator.id, reason);

  // Get kick count for warning message
  const { getUserKicks } = await import("../../services/moderationService");
  const kicks = await getUserKicks(targetUser.id);
  const kickCount = kicks.length;

  // Notify target with enhanced information
  try {
    const moderatorAlias = moderator.alias || "Moderator";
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
  const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
  const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

  await sendLobbyNotification(
    `👢 <b>Moderation Action</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Action: Kicked\n` +
      `Reason: ${escapeHtml(reason)}\n` +
      `Moderator: ${escapeHtml(moderatorDisplayName)}`,
    moderator.id,
    moderator.alias || "Moderator"
  );

  await ctx.reply(
    `✅ <b>User Kicked</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Reason: ${escapeHtml(reason)}`,
    { parse_mode: "HTML" }
  );

  logModAction(moderator.telegram_id, targetUser.telegram_id, "kick", reason);
}

/**
 * Process a ban with custom reason
 */
async function processBan(
  ctx: BotContext,
  moderator: any,
  targetUser: any,
  alias: string,
  reason: string
): Promise<void> {
  await issueBan(targetUser.id, moderator.id, reason);
  await banUser(targetUser.id, reason);

  // Notify target with enhanced information
  try {
    const moderatorAlias = moderator.alias || "Moderator";

    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `🚫 <b>You Have Been Banned</b>\n\n` +
        `<b>Moderator:</b> ${escapeHtml(moderatorAlias)}\n` +
        `<b>Reason:</b> ${escapeHtml(reason)}\n` +
        `<b>Date:</b> ${new Date().toLocaleString()}\n` +
        `<b>Lobby:</b> ${config.lobbyName}\n\n` +
        `This ban is permanent. Please contact an administrator if you believe this was a mistake.`,
      { parse_mode: "HTML" }
    );
  } catch (e) {
    // Ignore
  }

  // Send notification to lobby
  const { getRankEmoji } = await import("../../services/rankService");
  const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
  const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

  await sendLobbyNotification(
    `🚫 <b>Moderation Action</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Action: Banned\n` +
      `Reason: ${escapeHtml(reason)}\n` +
      `Moderator: ${escapeHtml(moderatorDisplayName)}`,
    moderator.id,
    moderator.alias || "Moderator"
  );

  await ctx.reply(
    `✅ <b>User Banned</b>\n\n` +
      `User: ${escapeHtml(alias)}\n` +
      `Reason: ${escapeHtml(reason)}`,
    { parse_mode: "HTML" }
  );

  logModAction(moderator.telegram_id, targetUser.telegram_id, "ban", reason);
}
