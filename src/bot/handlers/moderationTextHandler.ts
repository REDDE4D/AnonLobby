import { Composer } from "telegraf";
import { BotContext } from "../middleware/auth";
import { logger, logModAction } from "../../utils/logger";
import { escapeHtml } from "../../utils/telegram";
import { sendMessageRateLimited } from "../services/rateLimit";
import {
  getPendingModerationAction,
  clearPendingModerationAction,
  getPendingRejectionAction,
  clearPendingRejectionAction,
} from "./callbacks/shared/utilities";
import {
  issueWarning,
  issueKick,
  issueBan,
  getUserWarnings,
} from "../services/moderationService";
import { getUserById, getUserByAlias, findSimilarAliases, banUser } from "../services/user";
import { config } from "../../utils/config";
import { sendLobbyNotification } from "./moderation/shared";
import { flagWarningSessionsMap, flagBanSessionsMap, deleteFlagPreviewMessage } from "./callbacks/shared/helpers";

export const moderationTextHandler = new Composer<BotContext>();

/**
 * Handle text input for pending moderation actions, rejections, and flag warnings
 */
moderationTextHandler.on("text", async (ctx, next) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;

  // Check for flag warning session first (highest priority)
  if (userId && flagWarningSessionsMap.has(userId)) {
    await handleFlagWarningSession(ctx, user, userId);
    return;
  }

  // Check for flag ban session (second priority)
  if (userId && flagBanSessionsMap.has(userId)) {
    await handleFlagBanSession(ctx, user, userId);
    return;
  }

  // Check for Quick Mod moderation action session (third priority)
  const {
    getModerationActionSession,
    getDurationSelectorSession,
  } = await import("./callbacks/admin/quickModeration");

  if (userId) {
    const modActionSession = getModerationActionSession(userId);
    if (modActionSession && modActionSession.awaitingReason) {
      await handleQuickModModerationAction(ctx, user, modActionSession);
      return;
    }

    const durationSession = getDurationSelectorSession(userId);
    if (durationSession && durationSession.awaitingCustomInput) {
      await handleQuickModCustomDuration(ctx, user, durationSession);
      return;
    }
  }

  // Check for rejection reason edit session (fourth priority)
  const { getRejectionReasonEditSession } = await import(
    "./callbacks/admin/rejectionReasonsMenu"
  );
  if (userId) {
    const rejectionReasonSession = getRejectionReasonEditSession(userId);
    if (rejectionReasonSession) {
      await handleRejectionReasonEdit(ctx, user, rejectionReasonSession);
      return;
    }
  }

  // Check if this user has a pending moderation action
  const pendingAction = getPendingModerationAction(user.telegram_id);
  const pendingRejection = getPendingRejectionAction(user.telegram_id);

  if (!pendingAction && !pendingRejection) {
    // No pending action, pass to next middleware
    return next();
  }

  // Handle pending rejection
  if (pendingRejection) {
    await handlePendingRejection(ctx, user, pendingRejection);
    return;
  }

  // Handle pending moderation action
  if (pendingAction) {
    // User provided a reason for the moderation action
    const reason = ctx.message.text.trim();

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
});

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
  const { getRankEmoji } = await import("../services/rankService");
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

  // Notify target
  try {
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `👢 <b>You Have Been Kicked</b>\n\n` +
        `Reason: ${escapeHtml(reason)}\n\n` +
        `You can rejoin by sending /start`,
      { parse_mode: "HTML" }
    );
  } catch (e) {
    // Ignore
  }

  // Send notification to lobby
  const { getRankEmoji } = await import("../services/rankService");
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

  // Notify target
  try {
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `🚫 <b>You Have Been Banned</b>\n\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Lobby: ${config.lobbyName}\n\n` +
        `You can no longer access this lobby`,
      { parse_mode: "HTML" }
    );
  } catch (e) {
    // Ignore
  }

  // Send notification to lobby
  const { getRankEmoji } = await import("../services/rankService");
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

/**
 * Handle pending rejection with custom reason
 */
async function handlePendingRejection(
  ctx: BotContext,
  moderator: any,
  pendingRejection: {
    approvalId: number;
    userAlias: string;
    userId: number;
  }
): Promise<void> {
  // User provided a reason for the rejection
  const messageText = ctx.message && 'text' in ctx.message ? ctx.message.text : '';
  const reason = messageText.trim();

  if (reason.length === 0) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason or click 'No Reason'.");
    return;
  }

  if (reason.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  try {
    const { updateApprovalStatus, getPendingApproval } = await import(
      "../services/approvalService"
    );
    const { deleteUser } = await import("../services/user");
    const { auditApprovalAction } = await import("../../utils/auditLog");

    // Get approval record
    const approval = await getPendingApproval(pendingRejection.approvalId);
    if (!approval) {
      await ctx.reply("❌ Approval request not found.");
      clearPendingRejectionAction(moderator.telegram_id);
      return;
    }

    if (approval.status !== "pending") {
      await ctx.reply(`❌ Approval already ${approval.status}.`);
      clearPendingRejectionAction(moderator.telegram_id);
      return;
    }

    // Get user
    const targetUser = await getUserById(pendingRejection.userId);
    if (!targetUser) {
      await ctx.reply("❌ User not found.");
      clearPendingRejectionAction(moderator.telegram_id);
      return;
    }

    logger.info(
      `Processing rejection for user ${targetUser.id} (${targetUser.alias}) with reason: ${reason}`
    );

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(
      pendingRejection.approvalId,
      "rejected"
    );
    if (!updatedApproval) {
      await ctx.reply("⚠️ Approval was already processed by another admin.");
      clearPendingRejectionAction(moderator.telegram_id);
      return;
    }

    // Log audit
    const adminAlias =
      moderator.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      targetUser.id,
      "rejected",
      targetUser.alias || undefined,
      targetUser.telegram_id
    );

    // Cleanup approval preview media BEFORE deleting user
    // IMPORTANT: Must cleanup BEFORE user deletion to prevent cascade delete of topic_messages
    // (deleting user → cascades to pending_approvals → cascades to topic_messages)
    // Only deletes the header + media group shown when clicking "View Media"
    const { approvalMediaMessages } = await import("./callbacks/shared/helpers");
    let previewMessageIds = approvalMediaMessages.get(pendingRejection.approvalId);

    logger.info(
      `[CLEANUP DEBUG] Starting cleanup for approval ${pendingRejection.approvalId} (custom reason reject). ` +
      `Cache lookup result: ${previewMessageIds ? `${previewMessageIds.length} messages found` : 'NO MESSAGES FOUND IN CACHE'}`
    );

    // If cache is empty, try to get messages from database (fallback for bot restarts or cache evictions)
    if (!previewMessageIds || previewMessageIds.length === 0) {
      logger.info(`[CLEANUP] Cache empty, falling back to database lookup for approval ${pendingRejection.approvalId}...`);
      const chatId = parseInt(config.adminGroupChatId);

      // Always query by approval_id column across ALL topics (most reliable method)
      // This works regardless of whether messages were saved with approvalTopicId, threadId, or topic_id=0
      const { query } = await import("../../db/index");
      const result = await query(
        `SELECT message_id FROM topic_messages
         WHERE chat_id = $1 AND approval_id = $2
         ORDER BY created_at ASC`,
        [chatId, pendingRejection.approvalId]
      );
      previewMessageIds = result.rows.map((row: any) => row.message_id);

      logger.info(
        `[CLEANUP] Database lookup by approvalId returned ${previewMessageIds.length} messages. ` +
        (previewMessageIds.length > 0 ? `Message IDs: [${previewMessageIds.join(', ')}]` : 'View Media was never clicked.')
      );
    }

    if (previewMessageIds && previewMessageIds.length > 0) {
      const chatId = parseInt(config.adminGroupChatId);
      const successfullyDeleted: number[] = [];
      let totalFailed = 0;

      logger.info(
        `[CLEANUP] Attempting to delete ${previewMessageIds.length} preview media messages for approval ${pendingRejection.approvalId}. ` +
        `Message IDs: [${previewMessageIds.join(', ')}]`
      );

      for (const messageId of previewMessageIds) {
        try {
          await ctx.telegram.deleteMessage(chatId, messageId);
          successfullyDeleted.push(messageId);
          logger.info(`[CLEANUP] ✅ Deleted preview message ${messageId} for rejection`);
        } catch (error) {
          totalFailed++;
          logger.warn(
            `[CLEANUP] ❌ Failed to delete preview message ${messageId}`,
            {
              error: error instanceof Error ? error.message : String(error),
              errorCode: (error as any)?.response?.error_code,
              messageId,
              chatId,
              approvalId: pendingRejection.approvalId,
            }
          );
        }
      }

      approvalMediaMessages.delete(pendingRejection.approvalId);
      logger.info(
        `[CLEANUP] Removed approval ${pendingRejection.approvalId} from cache. ` +
        `Deletion results: ${successfullyDeleted.length} succeeded, ${totalFailed} failed`
      );

      // Remove from topic_messages table if using approval topic
      if (config.approvalTopicId && successfullyDeleted.length > 0) {
        try {
          const { deleteTopicMessages } = await import("../../db/index");
          await deleteTopicMessages(chatId, config.approvalTopicId, successfullyDeleted);
          logger.info(`[CLEANUP] ✅ Deleted ${successfullyDeleted.length} messages from topic_messages table`);
        } catch (error) {
          logger.error("[CLEANUP] ❌ Failed to delete topic messages from database", {
            error,
            approvalId: pendingRejection.approvalId,
          });
        }
      }

      logger.info(`[CLEANUP] ✅ Cleaned up ${successfullyDeleted.length} preview messages for rejected approval ${pendingRejection.approvalId}`);
    } else {
      logger.warn(
        `[CLEANUP] ⚠️ No preview messages found in cache for approval ${pendingRejection.approvalId}. ` +
        `This could mean: (1) "View Media" was never clicked, (2) cache entry was evicted, or (3) already cleaned up`
      );
    }

    // Notify user before deletion
    try {
      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `❌ <b>Application Rejected</b>\n\n` +
          `Reason: ${escapeHtml(reason)}\n\n` +
          `Your initial media submissions were rejected.\n` +
          `You can rejoin and try again by sending /start.`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Notified user ${targetUser.id} of rejection`);
    } catch (e) {
      logger.error("Failed to notify rejected user", {
        userId: targetUser.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Track custom rejection reason usage
    try {
      const { trackRejectionReasonUsage } = await import(
        "../services/rejectionReasonService"
      );
      await trackRejectionReasonUsage(
        null, // reason_id = null for custom reasons
        reason,
        moderator.telegram_id,
        pendingRejection.approvalId,
        targetUser.id,
        true // is_custom = true
      );
      logger.debug("Tracked custom rejection reason usage", {
        approvalId: pendingRejection.approvalId,
        reason,
      });
    } catch (e) {
      // Non-fatal error - log but continue
      logger.warn("Failed to track rejection reason usage", {
        error: e instanceof Error ? e.message : e,
      });
    }

    // Delete user from database (AFTER cleanup to prevent cascade delete)
    try {
      await deleteUser(targetUser.id);
      logger.info(
        `Deleted rejected user ${targetUser.alias} (ID: ${targetUser.id})`
      );
    } catch (e) {
      logger.error("Failed to delete rejected user", {
        userId: targetUser.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Update the original approval notification message in the admin group
    if (approval.notification_message_id) {
      try {
        const chatId = parseInt(config.adminGroupChatId);
        await ctx.telegram.editMessageText(
          chatId,
          approval.notification_message_id,
          undefined,
          `❌ <b>Rejected</b>\n\n` +
            `👤 User: ${escapeHtml(targetUser.alias || "Not set")}\n` +
            `🆔 User ID: ${targetUser.id}\n` +
            `📱 Telegram ID: ${targetUser.telegram_id}\n` +
            `📝 Reason: ${escapeHtml(reason)}\n\n` +
            `Rejected by: @${ctx.from?.username || ctx.from?.id}`,
          { parse_mode: "HTML" }
        );
        logger.debug(`Successfully updated approval notification message ${approval.notification_message_id}`);
      } catch (e) {
        logger.error("Failed to update approval notification message", {
          error: e instanceof Error ? e.message : e,
          errorType: e instanceof Error ? e.constructor.name : typeof e,
          messageId: approval.notification_message_id,
          approvalId: approval.id,
        });
      }
    } else {
      logger.warn(
        `No notification_message_id found for approval ${approval.id}, cannot update original message`
      );
    }

    // Delete the user's text message (the reason they typed)
    try {
      await ctx.deleteMessage();
    } catch (e) {
      logger.debug("Could not delete moderator's reason message", { error: e });
    }

    // Delete the prompt message if we have its ID
    const promptMsgId = (pendingRejection as any).promptMessageId;
    if (promptMsgId) {
      try {
        await ctx.telegram.deleteMessage(ctx.chat!.id, promptMsgId);
      } catch (e) {
        logger.debug("Could not delete rejection prompt message", { error: e });
      }
    }

    logger.info(
      `❌ User ${targetUser.id} (${targetUser.alias}) rejected by ${
        ctx.from?.username || ctx.from?.id
      } with reason: ${reason}`
    );

    // Clear pending action
    clearPendingRejectionAction(moderator.telegram_id);
  } catch (error) {
    logger.error("Error processing rejection from text input", {
      error,
      approvalId: pendingRejection.approvalId,
      moderatorId: moderator.id,
    });

    await ctx.reply("❌ An error occurred while processing the rejection.");
    clearPendingRejectionAction(moderator.telegram_id);
  }
}

/**
 * Handle flag warning session (custom warning reason input)
 */
async function handleFlagWarningSession(
  ctx: BotContext,
  moderator: any,
  userId: number
): Promise<void> {
  const session = flagWarningSessionsMap.get(userId)!;
  const text = ctx.message && 'text' in ctx.message ? ctx.message.text : '';

  // Process the warning
  const targetUser = await getUserByAlias(session.alias);
  if (!targetUser) {
    const suggestions = await findSimilarAliases(session.alias);
    let message = `❌ User "${escapeHtml(session.alias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    flagWarningSessionsMap.delete(userId);
    return;
  }

  // Send progress feedback
  const statusMsg = await ctx.reply("⏳ <b>Processing warning...</b>", { parse_mode: "HTML" });

  try {
    const result = await issueWarning(targetUser.id, moderator.id, text);
    const warningCount = await getUserWarnings(targetUser.id);

    // Update flag status
    const { updateFlagStatus } = await import("../services/flagService");
    await updateFlagStatus(session.flagId, "resolved");

    // Delete preview message if it exists
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, session.flagId);

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `⚠️ <b>Warning Issued</b>\n\n` +
          `Reason: ${text}\n\n` +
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
    const { getRankEmoji } = await import("../services/rankService");
    const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

    await sendLobbyNotification(
      `⚠️ <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(session.alias)}\n` +
        `Action: Warning issued\n` +
        `Reason: ${escapeHtml(text)}\n` +
        `Warnings: ${warningCount.length}/3\n` +
        `Moderator: ${escapeHtml(moderatorDisplayName)}` +
        (result.autoBanned
          ? `\n\n🚫 User was automatically banned for 24 hours for accumulating 3 warnings.`
          : ``),
      moderator.id,
      moderator.alias || "Moderator"
    );

    // Update the notification message if we have the message ID
    if (session.notificationMessageId) {
      const chatId = parseInt(config.adminGroupChatId);
      try {
        const { getFlagById } = await import("../services/flagService");
        const flag = await getFlagById(session.flagId);
        const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;

        await ctx.telegram.editMessageText(
          chatId,
          session.notificationMessageId,
          undefined,
          `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
            `<b>Flag ID:</b> #${session.flagId}\n` +
            `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${escapeHtml(session.alias)}\n` +
            `<b>Flag Reason:</b> ${escapeHtml(flag?.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Warning issued\n` +
            `<b>Warning Reason:</b> ${escapeHtml(text)}\n` +
            `<b>Warnings:</b> ${warningCount.length}/3\n` +
            `<b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}` +
            (result.autoBanned ? `\n\n🚫 <b>User was auto-banned for 24 hours for accumulating 3 warnings</b>` : ``),
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    // Delete the status message
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsg.message_id);
    } catch (e) {
      // Ignore if already deleted
    }

    await ctx.reply(
      `✅ <b>Warning Issued</b>\n\n` +
        `User: ${session.alias}\n` +
        `Reason: ${text}\n` +
        `Warnings: ${warningCount.length}/3\n` +
        `Flag #${session.flagId} resolved.` +
        (result.autoBanned
          ? `\n\n🚫 User was auto-banned for 24 hours for accumulating 3 warnings.`
          : ``),
      { parse_mode: "HTML" }
    );

    logModAction(moderator.telegram_id, targetUser.telegram_id, "warn", text);
    logger.info(
      `Flag ${session.flagId} resolved - custom warning issued to ${session.alias}`
    );

    // Clean up session
    flagWarningSessionsMap.delete(userId);
  } catch (error) {
    logger.error("Error issuing custom warning from flag", { error });
    await ctx.reply("❌ Error issuing warning. Please try again.");
    // Don't delete the session on error, allow retry
  }
}

/**
 * Handle flag ban session (custom ban reason input)
 */
async function handleFlagBanSession(
  ctx: BotContext,
  moderator: any,
  userId: number
): Promise<void> {
  const session = flagBanSessionsMap.get(userId)!;
  const text = ctx.message && 'text' in ctx.message ? ctx.message.text : '';

  if (!text || text.trim().length === 0) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason or click 'Cancel'.");
    return;
  }

  if (text.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  const reason = text.trim();

  // Get the target user
  const targetUser = await getUserById(session.userId);
  if (!targetUser) {
    await ctx.reply("❌ User not found.");
    flagBanSessionsMap.delete(userId);
    return;
  }

  // Send progress feedback
  const statusMsg = await ctx.reply("⏳ <b>Processing ban...</b>", { parse_mode: "HTML" });

  try {
    await issueBan(targetUser.id, moderator.id, reason);
    await banUser(targetUser.id, reason);

    // Update flag status
    const { updateFlagStatus } = await import("../services/flagService");
    await updateFlagStatus(session.flagId, "resolved");

    // Delete preview message if it exists
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, session.flagId);

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `🚫 <b>You Have Been Banned</b>\n\n` +
          `Reason: ${escapeHtml(reason)}\n` +
          `Lobby: ${config.lobbyName}\n\n` +
          `You can no longer access this lobby`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore if user blocked the bot
    }

    // Send notification to lobby
    const { getRankEmoji } = await import("../services/rankService");
    const moderatorRankEmoji = getRankEmoji(moderator.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${moderator.alias || "Moderator"}`;

    await sendLobbyNotification(
      `🚫 <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(session.alias)}\n` +
        `Action: Banned\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Moderator: ${escapeHtml(moderatorDisplayName)}`,
      moderator.id,
      moderator.alias || "Moderator"
    );

    // Update the notification message if we have the message ID
    if (session.notificationMessageId) {
      const chatId = parseInt(config.adminGroupChatId);
      try {
        const { getFlagById } = await import("../services/flagService");
        const flag = await getFlagById(session.flagId);
        const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;

        await ctx.telegram.editMessageText(
          chatId,
          session.notificationMessageId,
          undefined,
          `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
            `<b>Flag ID:</b> #${session.flagId}\n` +
            `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${escapeHtml(session.alias)}\n` +
            `<b>Flag Reason:</b> ${escapeHtml(flag?.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Banned\n` +
            `<b>Ban Reason:</b> ${escapeHtml(reason)}\n` +
            `<b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`,
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${session.notificationMessageId} for flag ${session.flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    // Delete the status message
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsg.message_id);
    } catch (e) {
      // Ignore if already deleted
    }

    await ctx.reply(
      `✅ <b>User Banned</b>\n\n` +
        `User: ${escapeHtml(session.alias)}\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Flag #${session.flagId} resolved.`,
      { parse_mode: "HTML" }
    );

    logModAction(moderator.telegram_id, targetUser.telegram_id, "ban", reason);
    logger.info(
      `Flag ${session.flagId} resolved - ${session.alias} banned with reason: ${reason}`
    );

    // Clean up session
    flagBanSessionsMap.delete(userId);
  } catch (error) {
    logger.error("Error issuing ban from flag", { error });
    await ctx.reply("❌ Error issuing ban. Please try again.");
    // Don't delete the session on error, allow retry
  }
}

/**
 * Handle rejection reason edit session text input
 */
async function handleRejectionReasonEdit(
  ctx: BotContext,
  user: any,
  session: { action: "add" | "edit"; reasonId?: number }
): Promise<void> {
  // Type guard to ensure we have a text message
  if (!ctx.message || !("text" in ctx.message)) {
    await ctx.reply("❌ Please send a text message.");
    return;
  }

  const reasonText = ctx.message.text.trim();

  if (!reasonText) {
    await ctx.reply("❌ Please provide a reason text.");
    return;
  }

  // Validate length
  if (reasonText.length < 3 || reasonText.length > 200) {
    await ctx.reply(
      "❌ Rejection reason must be 3-200 characters.\n\n" +
        `Your text: ${reasonText.length} characters`
    );
    return;
  }

  const {
    clearRejectionReasonEditSession,
  } = await import("./callbacks/admin/rejectionReasonsMenu");
  const {
    createRejectionReason,
    updateRejectionReason,
    getAllRejectionReasons,
    getActiveReasonCount,
  } = await import("../services/rejectionReasonService");

  try {
    if (session.action === "add") {
      // Create new rejection reason
      const newReason = await createRejectionReason(
        reasonText,
        user.telegram_id
      );

      if (!newReason) {
        await ctx.reply(
          "❌ Failed to create rejection reason.\n\n" +
            "Possible causes:\n" +
            "• Active limit reached (10 max)\n" +
            "• Invalid text length\n" +
            "• Database error"
        );
        return;
      }

      await ctx.reply(
        `✅ <b>Rejection Reason Created</b>\n\n` +
          `Text: ${escapeHtml(newReason.reason_text)}\n` +
          `Status: Active`,
        { parse_mode: "HTML" }
      );

      logger.info("Created rejection reason", {
        id: newReason.id,
        text: reasonText,
        createdBy: user.telegram_id,
      });
    } else if (session.action === "edit" && session.reasonId) {
      // Update existing rejection reason
      const updatedReason = await updateRejectionReason(
        session.reasonId,
        reasonText
      );

      if (!updatedReason) {
        await ctx.reply("❌ Failed to update rejection reason.");
        return;
      }

      await ctx.reply(
        `✅ <b>Rejection Reason Updated</b>\n\n` +
          `New text: ${escapeHtml(updatedReason.reason_text)}`,
        { parse_mode: "HTML" }
      );

      logger.info("Updated rejection reason", {
        id: updatedReason.id,
        text: reasonText,
        updatedBy: user.telegram_id,
      });
    }

    // Delete the moderator's text message
    try {
      await ctx.deleteMessage();
    } catch (e) {
      logger.debug("Could not delete moderator's text message", { error: e });
    }

    // Clear the session
    clearRejectionReasonEditSession(user.telegram_id);

    // Show updated rejection reasons menu
    const { Markup } = await import("telegraf");
    const reasons = await getAllRejectionReasons();
    const activeCount = await getActiveReasonCount();

    let message = `📝 <b>Rejection Reasons</b>\n\n`;
    message += `Active: ${activeCount}/10\n\n`;

    if (reasons.length === 0) {
      message += `<i>No rejection reasons configured.</i>\n\n`;
    } else {
      message += `<b>Configured Reasons:</b>\n`;
      for (const reason of reasons) {
        const status = reason.is_active ? "✅" : "❌";
        message += `${status} ${escapeHtml(reason.reason_text)}\n`;
      }
      message += `\n`;
    }

    const buttons: any[][] = [];

    if (activeCount < 10) {
      buttons.push([
        Markup.button.callback("➕ Add New Reason", "rejection_reasons:add"),
      ]);
    }

    if (reasons.length > 0) {
      buttons.push([
        Markup.button.callback("✏️ Manage Reasons", "rejection_reasons:manage"),
        Markup.button.callback("📊 View Statistics", "rejection_reasons:stats"),
      ]);
    }

    buttons.push([Markup.button.callback("🔙 Back", "admin_menu")]);

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Error handling rejection reason edit", {
      error: error instanceof Error ? error.message : error,
      action: session.action,
      reasonId: session.reasonId,
    });
    await ctx.reply("❌ Error saving rejection reason. Please try again.");
  }
}

/**
 * Handle Quick Mod custom duration input
 */
async function handleQuickModCustomDuration(
  ctx: BotContext,
  user: any,
  session: any
): Promise<void> {
  const message = ctx.message;
  if (!message || !("text" in message)) {
    await ctx.reply("❌ Please provide a text message.");
    return;
  }
  const text = message.text.trim();

  if (!text) {
    await ctx.reply("❌ Please provide a duration in minutes.");
    return;
  }

  const duration = parseInt(text, 10);

  if (isNaN(duration) || duration <= 0) {
    await ctx.reply("❌ Invalid duration. Please enter a positive number of minutes.");
    return;
  }

  if (duration > 525600) { // 1 year
    await ctx.reply("❌ Duration too long. Maximum is 525,600 minutes (1 year).");
    return;
  }

  // Import session managers
  const {
    clearDurationSelectorSession,
    setModerationActionSession,
  } = await import("./callbacks/admin/quickModeration");
  const { Markup } = await import("telegraf");

  // Clear duration selector and create moderation action session
  clearDurationSelectorSession(user.telegram_id);

  setModerationActionSession(user.telegram_id, {
    action: "mute",
    targetUserId: session.targetUserId,
    targetAlias: session.targetAlias,
    duration: duration,
    awaitingReason: true,
    sourceCallback: "admin:quickmod",
  });

  await ctx.reply(
    `🔇 <b>Mute ${escapeHtml(session.targetAlias)}</b>\n\n` +
      `Duration: <b>${duration} minutes</b>\n\n` +
      `Please reply with the reason for this mute.\n\n` +
      `<i>Type your reason below (or /cancel to abort):</i>`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("❌ Cancel", "admin:quickmod")],
      ]).reply_markup,
    }
  );
}

/**
 * Handle Quick Mod moderation action reason input
 */
async function handleQuickModModerationAction(
  ctx: BotContext,
  user: any,
  session: any
): Promise<void> {
  const message = ctx.message;
  if (!message || !("text" in message)) {
    await ctx.reply("❌ Please provide a text message.");
    return;
  }
  const reason = message.text.trim();

  if (!reason) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason.");
    return;
  }

  if (reason.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  // Import required functions
  const { clearModerationActionSession } = await import("./callbacks/admin/quickModeration");
  const { auditAdminAction } = await import("../../utils/auditLog");
  const { query, queryOne } = await import("../../db");

  try {
    // Get target user
    const targetUser = await queryOne<any>(
      "SELECT id, alias, telegram_id FROM users WHERE id = $1",
      [session.targetUserId]
    );

    if (!targetUser) {
      await ctx.reply("❌ Target user not found.");
      clearModerationActionSession(user.telegram_id);
      return;
    }

    // Execute moderation action
    switch (session.action) {
      case "warn":
        await issueWarning(
          targetUser.id,
          user.id,
          reason
        );

        await auditAdminAction(
          user.alias,
          `Warned User: ${targetUser.alias}`,
          reason
        );

        // Notify target user
        if (targetUser.telegram_id) {
          try {
            await ctx.telegram.sendMessage(
              targetUser.telegram_id,
              `⚠️ <b>Warning</b>\n\n` +
                `You have received a warning from a moderator.\n\n` +
                `<b>Reason:</b> ${escapeHtml(reason)}\n\n` +
                `<i>Please follow the lobby rules to avoid further action.</i>`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            logger.warn("Failed to send warning notification", { error });
          }
        }

        await ctx.reply(
          `✅ <b>Warning Issued</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;

      case "mute":
        // Insert mute record
        await query(
          `INSERT INTO moderation_actions (user_id, action, moderator_user_id, reason, duration_minutes, created_at)
           VALUES ($1, 'mute', $2, $3, $4, NOW())`,
          [targetUser.id, user.id, reason, session.duration || null]
        );

        const durationText = session.duration
          ? `${session.duration} minutes`
          : "permanent";

        await auditAdminAction(
          user.alias,
          `Muted User: ${targetUser.alias}`,
          `Duration: ${durationText} | Reason: ${reason}`
        );

        // Notify target user
        if (targetUser.telegram_id) {
          try {
            await ctx.telegram.sendMessage(
              targetUser.telegram_id,
              `🔇 <b>You have been muted</b>\n\n` +
                `Duration: ${durationText}\n` +
                `Reason: ${escapeHtml(reason)}\n\n` +
                `<i>You cannot send messages while muted.</i>`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            logger.warn("Failed to send mute notification", { error });
          }
        }

        await ctx.reply(
          `✅ <b>User Muted</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Duration: ${durationText}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;

      case "kick":
        await issueKick(
          targetUser.id,
          user.id,
          reason
        );

        await auditAdminAction(
          user.alias,
          `Kicked User: ${targetUser.alias}`,
          reason
        );

        await ctx.reply(
          `✅ <b>User Kicked</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;

      case "ban":
        await issueBan(
          targetUser.id,
          user.id,
          reason
        );

        const banDurationText = session.duration
          ? `${session.duration} minutes`
          : "permanent";

        await auditAdminAction(
          user.alias,
          `Banned User: ${targetUser.alias}`,
          `Duration: ${banDurationText} | Reason: ${reason}`
        );

        await ctx.reply(
          `✅ <b>User Banned</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Duration: ${banDurationText}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;
    }

    // Clear session
    clearModerationActionSession(user.telegram_id);
  } catch (error) {
    logger.error("Failed to execute Quick Mod action", {
      error,
      action: session.action,
      targetUserId: session.targetUserId,
    });
    await ctx.reply(
      `❌ Failed to ${session.action} user: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }
}
