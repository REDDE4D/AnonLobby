import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { auditApprovalAction } from "../../../utils/auditLog";
import { escapeHtml } from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import {
  getPendingApproval,
  updateApprovalStatus,
} from "../../services/approvalService";
import { getUserById } from "../../services/user";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
  approvalMediaMessages,
} from "./shared/helpers";
import {
  getTimeAgo,
  storePendingRejectionAction,
  clearPendingRejectionAction,
} from "./shared/utilities";
import {
  relayInitialMediaToLobby,
  sendApprovalWelcomeMessage,
} from "./shared/mediaRelay";

export const approvalCallbacks = new Composer<BotContext>();

async function cleanupApprovalMedia(
  ctx: BotContext,
  approvalId: number
): Promise<void> {
  // Get admin group chat ID from config
  const { config } = await import("../../../utils/config");
  const chatId = parseInt(config.adminGroupChatId);

  // Track successfully deleted messages for database cleanup
  const successfullyDeleted: number[] = [];
  let totalDeleted = 0;
  let totalFailed = 0;

  // NOTE: We do NOT delete the approval notification message (with approve/reject buttons)
  // This is kept in the topic as an audit trail of the approval/rejection decision

  // Delete ONLY the preview media messages (header + media group shown when clicking "View Media")
  let previewMessageIds = approvalMediaMessages.get(approvalId);

  logger.info(
    `[CLEANUP DEBUG] Starting cleanup for approval ${approvalId}. ` +
    `Cache lookup result: ${previewMessageIds ? `${previewMessageIds.length} messages found` : 'NO MESSAGES FOUND IN CACHE'}`
  );

  // If cache is empty, try to get messages from database (fallback for bot restarts or cache evictions)
  if (!previewMessageIds || previewMessageIds.length === 0) {
    logger.info(`[CLEANUP] Cache empty, falling back to database lookup for approval ${approvalId}...`);

    // Always query by approval_id column across ALL topics (most reliable method)
    // This works regardless of whether messages were saved with approvalTopicId, threadId, or topic_id=0
    const { query } = await import("../../../db/index");
    const result = await query(
      `SELECT message_id FROM topic_messages
       WHERE chat_id = $1 AND approval_id = $2
       ORDER BY created_at ASC`,
      [chatId, approvalId]
    );
    previewMessageIds = result.rows.map((row: any) => row.message_id);

    logger.info(
      `[CLEANUP] Database lookup by approvalId returned ${previewMessageIds.length} messages. ` +
      (previewMessageIds.length > 0 ? `Message IDs: [${previewMessageIds.join(', ')}]` : 'View Media was never clicked.')
    );
  }

  if (previewMessageIds && previewMessageIds.length > 0) {
    logger.info(
      `[CLEANUP] Attempting to delete ${previewMessageIds.length} preview media messages for approval ${approvalId}. ` +
      `Message IDs: [${previewMessageIds.join(', ')}]`
    );

    for (const messageId of previewMessageIds) {
      try {
        logger.debug(`[CLEANUP] Deleting message ${messageId} from chat ${chatId}...`);
        await ctx.telegram.deleteMessage(chatId, messageId);
        successfullyDeleted.push(messageId);
        totalDeleted++;
        logger.info(`[CLEANUP] ✅ Successfully deleted preview media message ${messageId} from approval ${approvalId}`);
      } catch (error) {
        const errorCode = (error as any)?.response?.error_code;
        const errorDescription = (error as any)?.response?.description || '';

        // Message already deleted is not a failure - it's acceptable
        if (errorCode === 400 && errorDescription.toLowerCase().includes('message to delete not found')) {
          logger.debug(
            `[CLEANUP] Message ${messageId} already deleted (acceptable)`,
            { messageId, chatId, approvalId }
          );
          continue; // Don't increment totalFailed for this case
        }

        // Other errors are critical failures
        totalFailed++;
        logger.warn(
          `[CLEANUP] ❌ Failed to delete preview message ${messageId} from chat ${chatId}`,
          {
            error: error instanceof Error ? error.message : String(error),
            errorCode,
            errorDescription,
            messageId,
            chatId,
            approvalId,
          }
        );
      }
    }

    // Remove from cache after attempting deletion
    approvalMediaMessages.delete(approvalId);
    logger.info(
      `[CLEANUP] Removed approval ${approvalId} from approvalMediaMessages cache. ` +
      `Deletion results: ${totalDeleted} succeeded, ${totalFailed} failed`
    );
  }

  // Remove from topic_messages table if using approval topic
  if (config.approvalTopicId && successfullyDeleted.length > 0) {
    try {
      logger.debug(`[CLEANUP] Deleting ${successfullyDeleted.length} messages from topic_messages table...`);
      const { deleteTopicMessages } = await import("../../../db/index");
      await deleteTopicMessages(chatId, config.approvalTopicId, successfullyDeleted);
      logger.info(`[CLEANUP] ✅ Deleted ${successfullyDeleted.length} messages from topic_messages database table`);
    } catch (error) {
      logger.error("[CLEANUP] ❌ Failed to delete topic messages from database", {
        error,
        approvalId,
        count: successfullyDeleted.length,
      });
    }
  }

  if (totalDeleted > 0) {
    logger.info(
      `[CLEANUP] ✅ Cleanup complete for approval ${approvalId}: ${totalDeleted} messages deleted, ${totalFailed} failed`
    );
  } else if (previewMessageIds && previewMessageIds.length > 0) {
    logger.error(
      `[CLEANUP] ❌ CRITICAL: Cleanup for approval ${approvalId} found ${previewMessageIds.length} messages but failed to delete ANY of them!`,
      {
        approvalId,
        chatId,
        messageCount: previewMessageIds.length,
        messageIds: previewMessageIds,
      }
    );
  } else {
    logger.info(
      `[CLEANUP] No messages to cleanup for approval ${approvalId}. ` +
      `This likely means "View Media" was never clicked, which is normal.`
    );
  }
}

/**
 * Handle approve user callback
 * Format: approve:approvalId
 */
approvalCallbacks.action(/^approve:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can approve users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized approval attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  logger.debug(
    `Approve callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`
  );

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      logger.warn(`Approval ${approvalId} not found`);
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      logger.warn(`Approval ${approvalId} already ${approval.status}`);
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const user = await getUserById(approval.user_id);
    if (!user) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing approval for user ${user.id} (${user.alias})`);

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(approvalId, "approved");
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to approved`);

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      user.id,
      "approved",
      user.alias || undefined,
      user.telegram_id
    );

    // Update the message IMMEDIATELY (before relaying media)
    try {
      logger.debug(
        `Editing approval message, chat=${ctx.chat?.id}, message=${ctx.callbackQuery?.message?.message_id}`
      );

      await safeEditMessageText(
        ctx,
        `✅ <b>Approved</b>\n\n` +
          `👤 User: ${escapeHtml(user.alias || "Not set")}\n` +
          `🆔 User ID: ${user.id}\n` +
          `📱 Telegram ID: ${user.telegram_id}\n\n` +
          `Approved by: @${ctx.from?.username || ctx.from?.id}\n\n` +
          `<i>Relaying initial media to lobby...</i>`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Successfully edited approval message`);
    } catch (e) {
      logger.error("Failed to edit approval message", {
        error: e instanceof Error ? e.message : e,
        errorType: e instanceof Error ? e.constructor.name : typeof e,
        chatId: ctx.chat?.id,
        messageId: ctx.callbackQuery?.message?.message_id,
      });
    }

    // Answer callback IMMEDIATELY
    await safeAnswerCallback(ctx, "✅ User approved");
    logger.info(
      `✅ User ${user.id} (${user.alias}) approved by ${
        ctx.from?.username || ctx.from?.id
      }`
    );

    // Cleanup media messages
    await cleanupApprovalMedia(ctx, approvalId);

    // Notify user and relay media ASYNCHRONOUSLY (don't block the callback response)
    // This allows the next approval to be processed immediately
    (async () => {
      try {
        // Send welcome message with rules
        await sendApprovalWelcomeMessage(ctx.telegram, user.telegram_id);

        // Relay user's initial media to the lobby
        const { getMessagesByIds } = await import(
          "../../services/mediaService"
        );
        const { getRecipientsForRelay } = await import("../../services/user");
        const { getRankEmoji } = await import("../../services/rankService");

        const messageIds = JSON.parse(approval.message_ids) as number[];
        const messages = await getMessagesByIds(messageIds);

        if (messages.length > 0) {
          const recipients = await getRecipientsForRelay(user.id);
          const rankEmoji = getRankEmoji(user.reputation);

          await relayInitialMediaToLobby(
            ctx.telegram,
            messages,
            user,
            recipients,
            rankEmoji
          );
        }
      } catch (error) {
        logger.error("Failed to relay initial media for approved user", {
          userId: user.id,
          error: error instanceof Error ? error.message : error,
        });
      }
    })().catch((error) => {
      logger.error("Uncaught error in async media relay", {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
      });
    });
  } catch (error) {
    logger.error("Error in approve callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error approving user");
  }
});

/**
 * Handle block user callback - permanently bans user
 * Format: block:approvalId
 */
approvalCallbacks.action(/^block:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can block users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized block attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  logger.debug(
    `Block callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`
  );

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      logger.warn(`Approval ${approvalId} not found`);
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      logger.warn(`Approval ${approvalId} already ${approval.status}`);
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const targetUser = await getUserById(approval.user_id);
    if (!targetUser) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing block for user ${targetUser.id} (${targetUser.alias})`);

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(approvalId, "rejected");
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to rejected (blocked)`);

    // Ban the user (instead of deleting like reject does)
    const { banUser } = await import("../../services/user");
    await banUser(targetUser.id, "Blocked during approval process");

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      targetUser.id,
      "rejected",
      targetUser.alias || undefined,
      targetUser.telegram_id
    );

    // Cleanup media messages
    await cleanupApprovalMedia(ctx, approvalId);

    // Notify user
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `🚫 <b>You Have Been Blocked</b>\n\n` +
          `Your application was rejected and you have been permanently blocked from this lobby.\n\n` +
          `If you believe this was a mistake, please contact an administrator.`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Notified user ${targetUser.id} of block`);
    } catch (e) {
      logger.error("Failed to notify blocked user", {
        userId: targetUser.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Update the original approval notification message
    if (approval.notification_message_id) {
      try {
        const { config } = await import("../../../utils/config");
        const chatId = parseInt(config.adminGroupChatId);

        await ctx.telegram.editMessageText(
          chatId,
          approval.notification_message_id,
          undefined,
          `🚫 <b>Blocked</b>\n\n` +
            `👤 User: ${escapeHtml(targetUser.alias || "Not set")}\n` +
            `🆔 User ID: ${targetUser.id}\n` +
            `📱 Telegram ID: ${targetUser.telegram_id}\n` +
            `🚫 Status: Permanently Banned\n\n` +
            `Blocked by: @${ctx.from?.username || ctx.from?.id}`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.error("Failed to update original approval notification message", {
          error: e instanceof Error ? e.message : e,
        });
      }
    }

    await safeAnswerCallback(ctx, "🚫 User blocked");
    logger.info(
      `🚫 User ${targetUser.id} (${targetUser.alias}) blocked by ${
        ctx.from?.username || ctx.from?.id
      }`
    );
  } catch (error) {
    logger.error("Error in block callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error blocking user");
  }
});

/**
 * Handle reject user callback - prompts for reason
 * Format: reject:approvalId
 */
approvalCallbacks.action(/^reject:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can reject users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized rejection attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  logger.debug(
    `Reject callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`
  );

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      logger.warn(`Approval ${approvalId} not found`);
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      logger.warn(`Approval ${approvalId} already ${approval.status}`);
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const targetUser = await getUserById(approval.user_id);
    if (!targetUser) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    const alias = targetUser.alias || "Unknown";

    // Update the original approval message to show it's being processed
    const callbackMessage = ctx.callbackQuery?.message;
    const originalText =
      callbackMessage && "text" in callbackMessage ? callbackMessage.text : "";

    if (callbackMessage && "message_id" in callbackMessage) {
      try {
        await safeEditMessageText(
          ctx,
          originalText + `\n\n⏳ <b>Rejection in progress...</b>\n` +
            `Awaiting reason from @${ctx.from?.username || ctx.from?.id}`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.warn("Failed to update approval message during rejection", {
          error: e instanceof Error ? e.message : e,
          approvalId,
        });
      }
    }

    // Get predefined rejection reasons
    const { getActiveRejectionReasons } = await import(
      "../../services/rejectionReasonService"
    );
    const predefinedReasons = await getActiveRejectionReasons();

    // Build dynamic keyboard with preset reasons
    const { Markup } = await import("telegraf");
    const buttons: any[][] = [];

    // Add buttons for predefined reasons (max 10)
    for (const reason of predefinedReasons) {
      buttons.push([
        Markup.button.callback(
          escapeHtml(reason.reason_text),
          `reject_preset:${approvalId}:${reason.id}`
        ),
      ]);
    }

    // Add custom reason, no reason, and cancel buttons
    buttons.push([
      Markup.button.callback("✏️ Custom Reason", `reject_custom:${approvalId}`),
    ]);
    buttons.push([
      Markup.button.callback("No Reason", `reject_confirm:${approvalId}:none`),
      Markup.button.callback("❌ Cancel", `reject_cancel:${approvalId}`),
    ]);

    await safeAnswerCallback(ctx);
    const promptMsg = await ctx.reply(
      `❌ <b>Reject User: ${escapeHtml(alias)}</b>\n\n` +
        `Select a rejection reason:`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
      }
    );

    // Store pending action in a temporary map for text input handling
    storePendingRejectionAction(user.telegram_id, {
      approvalId,
      userAlias: alias,
      userId: targetUser.id,
      promptMessageId: promptMsg.message_id, // Store message ID so we can delete it later
    });
    logger.info(
      `Stored pending rejection for user ${user.telegram_id}, approval ${approvalId}`
    );
    return;
  } catch (error) {
    logger.error("Error in reject callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error rejecting user");
  }
});

/**
 * Handle preset rejection reason selection
 * Format: reject_preset:approvalId:reasonId
 */
approvalCallbacks.action(/^reject_preset:(\d+):(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const reasonId = parseInt(ctx.match[2]);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  try {
    // Get the rejection reason from database
    const { getRejectionReasonById } = await import(
      "../../services/rejectionReasonService"
    );
    const rejectionReason = await getRejectionReasonById(reasonId);

    if (!rejectionReason) {
      await safeAnswerCallback(ctx, "❌ Rejection reason not found");
      logger.warn("Rejection reason not found", { reasonId, approvalId });
      return;
    }

    const reason = rejectionReason.reason_text;

    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const targetUser = await getUserById(approval.user_id);
    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(
      `Processing preset rejection for user ${targetUser.id} (${targetUser.alias}) with reason: ${reason}`
    );

    // Update approval status with optimistic locking
    const updatedApproval = await updateApprovalStatus(approvalId, "rejected");
    if (!updatedApproval) {
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }

    // Track usage statistics
    const { trackRejectionReasonUsage } = await import(
      "../../services/rejectionReasonService"
    );
    await trackRejectionReasonUsage(
      reasonId,
      reason,
      user.telegram_id,
      approvalId,
      targetUser.id,
      false // is_custom = false
    );

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      targetUser.id,
      "rejected",
      targetUser.alias || undefined,
      targetUser.telegram_id
    );

    // Cleanup media messages BEFORE deleting user
    await cleanupApprovalMedia(ctx, approvalId);

    // Notify user before deletion
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `❌ <b>Application Rejected</b>\n\n` +
          `Reason: ${reason}\n\n` +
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

    // Delete user from database
    const { deleteUser } = await import("../../services/user");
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

    // Update the original approval notification message
    if (approval.notification_message_id) {
      try {
        const { config } = await import("../../../utils/config");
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
      } catch (e) {
        logger.error("Failed to update original approval notification message", {
          error: e instanceof Error ? e.message : e,
        });
      }
    }

    // Delete the reason prompt message
    const callbackMessage = ctx.callbackQuery?.message;
    if (
      callbackMessage &&
      "message_id" in callbackMessage &&
      "chat" in callbackMessage
    ) {
      try {
        await ctx.telegram.deleteMessage(
          callbackMessage.chat.id,
          callbackMessage.message_id
        );
      } catch (e) {
        logger.debug("Failed to delete reason prompt message", { error: e });
      }
    }

    // Clear pending action
    clearPendingRejectionAction(user.telegram_id);

    await safeAnswerCallback(ctx, "❌ User rejected");
    logger.info(
      `Successfully rejected user ${targetUser.id} with preset reason ${reasonId}`
    );
  } catch (error) {
    logger.error("Error in preset rejection callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
      reasonId,
    });
    await safeAnswerCallback(ctx, "❌ Error rejecting user");
  }
});

/**
 * Handle custom rejection reason trigger
 * Format: reject_custom:approvalId
 */
approvalCallbacks.action(/^reject_custom:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  try {
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    const targetUser = await getUserById(approval.user_id);
    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    const alias = targetUser.alias || "Unknown";

    // Update message to show custom reason prompt
    const { Markup } = await import("telegraf");
    await safeEditMessageText(
      ctx,
      `✏️ <b>Custom Rejection Reason</b>\n\n` +
        `👤 User: ${escapeHtml(alias)}\n\n` +
        `Please type your custom rejection reason in this chat.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("❌ Cancel", `reject_cancel:${approvalId}`)],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx, "Type custom reason");
    logger.info(
      `Custom rejection triggered for approval ${approvalId} by user ${user.telegram_id}`
    );
    // Pending action already stored, text handler will catch input
  } catch (error) {
    logger.error("Error in custom rejection callback", {
      error: error instanceof Error ? error.message : error,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error");
  }
});

/**
 * Handle reject confirmation with reason
 * Format: reject_confirm:approvalId:reason
 */
approvalCallbacks.action(/^reject_confirm:(\d+):(.+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const reasonParam = ctx.match[2];
  const reason = reasonParam === "none" ? "No reason provided" : reasonParam;
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const targetUser = await getUserById(approval.user_id);
    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing rejection for user ${targetUser.id} (${targetUser.alias}) with reason: ${reason}`);

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(approvalId, "rejected");
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to rejected`);

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      targetUser.id,
      "rejected",
      targetUser.alias || undefined,
      targetUser.telegram_id
    );

    // Cleanup media messages BEFORE deleting user
    // IMPORTANT: Must cleanup BEFORE user deletion to prevent cascade delete of topic_messages
    // (deleting user → cascades to pending_approvals → cascades to topic_messages)
    await cleanupApprovalMedia(ctx, approvalId);

    // Notify user before deletion
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `❌ <b>Application Rejected</b>\n\n` +
          `Reason: ${reason}\n\n` +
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

    // Delete user from database (AFTER cleanup to prevent cascade delete)
    const { deleteUser } = await import("../../services/user");
    try {
      await deleteUser(targetUser.id);
      logger.info(`Deleted rejected user ${targetUser.alias} (ID: ${targetUser.id})`);
    } catch (e) {
      logger.error("Failed to delete rejected user", {
        userId: targetUser.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Update the original approval notification message in the admin group
    if (approval.notification_message_id) {
      try {
        const { config } = await import("../../../utils/config");
        const chatId = parseInt(config.adminGroupChatId);
        logger.debug(
          `Editing original approval notification message, chat=${chatId}, message=${approval.notification_message_id}`
        );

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
        logger.debug(`Successfully updated original approval notification message ${approval.notification_message_id}`);
      } catch (e) {
        logger.error("Failed to update original approval notification message", {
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

    // Delete the "reason prompt" message where the button was clicked (in admin's private chat)
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
      try {
        await ctx.telegram.deleteMessage(
          callbackMessage.chat.id,
          callbackMessage.message_id
        );
        logger.debug(`Successfully deleted reason prompt message`);
      } catch (e) {
        logger.error("Failed to delete reason prompt message", {
          error: e instanceof Error ? e.message : e,
        });
      }
    }

    await safeAnswerCallback(ctx, "❌ User rejected");
    logger.info(
      `❌ User ${targetUser.id} (${targetUser.alias}) rejected by ${
        ctx.from?.username || ctx.from?.id
      } with reason: ${reason}`
    );

    // Clear pending action
    clearPendingRejectionAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in reject confirmation callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error rejecting user");
  }
});

/**
 * Handle reject cancellation
 */
approvalCallbacks.action(/^reject_cancel:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  try {
    // Get the approval to restore the original message
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      await safeEditMessageText(ctx, `❌ <b>Rejection Cancelled</b>\n\nApproval not found.`, {
        parse_mode: "HTML",
      });
      clearPendingRejectionAction(user.telegram_id);
      return;
    }

    // Get target user info to restore the original message
    const targetUser = await getUserById(approval.user_id);
    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      await safeEditMessageText(ctx, `❌ <b>Rejection Cancelled</b>\n\nUser not found.`, {
        parse_mode: "HTML",
      });
      clearPendingRejectionAction(user.telegram_id);
      return;
    }

    // Restore the original approval notification message (remove "Rejection in progress..." text)
    if (approval.notification_message_id) {
      try {
        const { config } = await import("../../../utils/config");
        const chatId = parseInt(config.adminGroupChatId);
        const messageIds = JSON.parse(approval.message_ids);

        await ctx.telegram.editMessageText(
          chatId,
          approval.notification_message_id,
          undefined,
          `🔔 <b>New User Approval Request</b>\n\n` +
            `👤 Alias: ${escapeHtml(targetUser.alias || "Not set")}\n` +
            `🆔 User ID: ${targetUser.id}\n` +
            `📱 Telegram ID: ${targetUser.telegram_id}\n` +
            `📊 Media Count: ${messageIds.length}\n` +
            `⏰ Submitted: ${new Date(approval.created_at).toLocaleString()}`,
          { parse_mode: "HTML" }
        );
        logger.debug(`Restored original approval notification message ${approval.notification_message_id}`);
      } catch (e) {
        logger.error("Failed to restore original approval notification message", {
          error: e instanceof Error ? e.message : e,
          messageId: approval.notification_message_id,
          approvalId: approval.id,
        });
      }
    }

    await safeAnswerCallback(ctx, "❌ Rejection cancelled");

    // Restore the prompt message with buttons
    const { Markup } = await import("telegraf");
    await safeEditMessageText(ctx, `❌ <b>Rejection Cancelled</b>\n\nNo action taken.`, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("✅ Approve", `approve:${approvalId}`),
          Markup.button.callback("❌ Reject", `reject:${approvalId}`),
        ],
      ]).reply_markup,
    });

    // Clear pending action
    clearPendingRejectionAction(user.telegram_id);
  } catch (error) {
    logger.error("Error in reject cancellation callback", {
      error: error instanceof Error ? error.message : error,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error cancelling rejection");
  }
});

/**
 * Handle remove single approval callback
 * Format: remove_approval:approvalId
 */
approvalCallbacks.action(/^remove_approval:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can remove approvals
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized removal attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  try {
    const { deletePendingApproval, getPendingApproval } = await import(
      "../../services/approvalService"
    );
    const { getUserById } = await import("../../services/user");

    // Get approval before deleting
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    const approvalUser = await getUserById(approval.user_id);
    const userAlias = approvalUser?.alias || `User #${approval.user_id}`;

    // Delete the approval
    const deleted = await deletePendingApproval(approvalId);
    if (deleted) {
      await safeAnswerCallback(ctx, `✅ Removed approval for ${userAlias}`);
      logger.info(`Approval ${approvalId} removed by ${user.alias}`);

      // Update the message to remove the deleted approval from the list
      await ctx.answerCbQuery();

      // Refresh the list
      const { getAllPendingApprovals } = await import(
        "../../services/approvalService"
      );
      const { Markup } = await import("telegraf");
      const { escapeHtml } = await import("../../../utils/telegram");

      const pendingApprovals = await getAllPendingApprovals();

      if (pendingApprovals.length === 0) {
        const { Markup } = await import("telegraf");
        await safeEditMessageText(
          ctx,
          "✅ No pending approval requests found.",
          {
            parse_mode: "HTML",
            reply_markup: Markup.inlineKeyboard([
              [
                Markup.button.callback("⬅️ Back", "admin_action:pending"),
                Markup.button.callback("❌ Close", "admin_action:close"),
              ],
            ]).reply_markup,
          }
        );
        return;
      }

      let message = `📋 <b>Pending Approval Requests</b>\n\n`;
      message += `Found ${pendingApprovals.length} pending approval${
        pendingApprovals.length > 1 ? "s" : ""
      }:\n\n`;

      const buttons = [];

      for (const approval of pendingApprovals) {
        const aUser = await getUserById(approval.user_id);
        const aUserAlias = aUser?.alias || `User #${approval.user_id}`;
        const messageIds = JSON.parse(approval.message_ids);
        const timeAgo = getTimeAgo(approval.created_at);

        message += `• ${escapeHtml(aUserAlias)} - ${
          messageIds.length
        } media (${timeAgo})\n`;

        buttons.push([
          Markup.button.callback(
            `🗑️ Remove ${aUserAlias}`,
            `remove_approval:${approval.id}`
          ),
        ]);
      }

      buttons.push([
        Markup.button.callback("✅ Accept All", "approve_all_approvals"),
        Markup.button.callback("🗑️ Remove All", "remove_all_approvals"),
      ]);

      buttons.push([
        Markup.button.callback("⭅️ Back", "admin_action:pending"),
        Markup.button.callback("❌ Close", "admin_action:close"),
      ]);

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
      });
    } else {
      await safeAnswerCallback(ctx, "❌ Failed to remove approval");
    }
  } catch (error) {
    logger.error("Error removing approval", { error, approvalId });
    await safeAnswerCallback(ctx, "❌ Error removing approval");
  }
});

/**
 * Handle remove all approvals callback
 */
approvalCallbacks.action("remove_all_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can remove all approvals
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized remove all attempt", {
      userId: user.id,
      role: user.role,
    });
    return;
  }

  try {
    const { getAllPendingApprovals, deletePendingApproval } = await import(
      "../../services/approvalService"
    );

    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await safeAnswerCallback(ctx, "✅ No pending approvals to remove");
      const { Markup } = await import("telegraf");
      await safeEditMessageText(ctx, "✅ No pending approval requests found.", {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      });
      return;
    }

    let deletedCount = 0;
    for (const approval of pendingApprovals) {
      const deleted = await deletePendingApproval(approval.id);
      if (deleted) {
        deletedCount++;
      }
    }

    await safeAnswerCallback(
      ctx,
      `✅ Removed ${deletedCount} approval${deletedCount > 1 ? "s" : ""}`
    );
    logger.info(
      `All ${deletedCount} pending approvals removed by ${user.alias}`
    );

    const { Markup } = await import("telegraf");
    await safeEditMessageText(
      ctx,
      `✅ <b>All Pending Approvals Removed</b>\n\n` +
        `${deletedCount} approval request${
          deletedCount > 1 ? "s" : ""
        } removed by @${ctx.from?.username || ctx.from?.id}`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
  } catch (error) {
    logger.error("Error removing all approvals", { error });
    await safeAnswerCallback(ctx, "❌ Error removing approvals");
  }
});

/**
 * Handle approve all approvals callback
 */
approvalCallbacks.action("approve_all_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  // Authorization check: mods and admins can approve all approvals
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized approve all attempt", {
      userId: user.id,
      role: user.role,
    });
    return;
  }

  try {
    const { getAllPendingApprovals } = await import(
      "../../services/approvalService"
    );

    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await safeAnswerCallback(ctx, "✅ No pending approvals to accept");
      const { Markup } = await import("telegraf");
      await safeEditMessageText(ctx, "✅ No pending approval requests found.", {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      });
      return;
    }

    // Update message to show progress
    const { Markup } = await import("telegraf");
    await safeEditMessageText(
      ctx,
      `⏳ <b>Approving All Users...</b>\n\n` +
        `Processing ${pendingApprovals.length} approval${
          pendingApprovals.length > 1 ? "s" : ""
        }...\n\n` +
        `<i>This may take a moment.</i>`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "⏳ Processing...");

    let approvedCount = 0;
    let failedCount = 0;
    const failedUsers: string[] = [];

    // Process each approval
    for (const approval of pendingApprovals) {
      try {
        // Use the same logic as the individual approve callback
        const approvalUser = await getUserById(approval.user_id);
        if (!approvalUser) {
          logger.warn(
            `User ${approval.user_id} not found for approval ${approval.id}`
          );
          failedCount++;
          failedUsers.push(`User #${approval.user_id}`);
          continue;
        }

        // Update approval status with optimistic locking
        const updatedApproval = await updateApprovalStatus(
          approval.id,
          "approved"
        );
        if (!updatedApproval) {
          // Already processed
          logger.warn(
            `Approval ${approval.id} was already processed (race condition)`
          );
          continue;
        }

        // Log audit
        await auditApprovalAction(
          user.alias!,
          approvalUser.id,
          "approved",
          approvalUser.alias || undefined,
          approvalUser.telegram_id
        );

        approvedCount++;

        // Notify user and relay media asynchronously (don't block)
        (async () => {
          try {
            // Send welcome message with rules
            await sendApprovalWelcomeMessage(
              ctx.telegram,
              approvalUser.telegram_id
            );

            // Relay user's initial media to the lobby
            const { getMessagesByIds } = await import(
              "../../services/mediaService"
            );
            const { getRecipientsForRelay } = await import(
              "../../services/user"
            );
            const { getRankEmoji } = await import("../../services/rankService");

            const messageIds = JSON.parse(approval.message_ids) as number[];
            const messages = await getMessagesByIds(messageIds);

            if (messages.length > 0) {
              const recipients = await getRecipientsForRelay(approvalUser.id);
              const rankEmoji = getRankEmoji(approvalUser.reputation);

              await relayInitialMediaToLobby(
                ctx.telegram,
                messages,
                approvalUser,
                recipients,
                rankEmoji
              );
            }
          } catch (error) {
            logger.error("Failed to relay initial media for approved user", {
              userId: approvalUser.id,
              error: error instanceof Error ? error.message : error,
            });
          }
        })().catch((error) => {
          logger.error("Uncaught error in async media relay", {
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
          });
        });
      } catch (error) {
        logger.error("Error approving user in bulk approve", {
          error: error instanceof Error ? error.message : error,
          approvalId: approval.id,
        });
        failedCount++;
        const approvalUser = await getUserById(approval.user_id);
        failedUsers.push(
          approvalUser?.alias || `User #${approval.user_id}`
        );
      }
    }

    logger.info(
      `Bulk approve completed: ${approvedCount} approved, ${failedCount} failed by ${user.alias}`
    );

    // Build success message
    let message = `✅ <b>Bulk Approval Complete</b>\n\n`;
    message += `✅ Approved: ${approvedCount} user${
      approvedCount !== 1 ? "s" : ""
    }\n`;
    if (failedCount > 0) {
      message += `❌ Failed: ${failedCount} user${failedCount !== 1 ? "s" : ""}\n\n`;
      if (failedUsers.length > 0) {
        message += `<b>Failed users:</b>\n`;
        failedUsers.forEach((userAlias) => {
          message += `• ${escapeHtml(userAlias)}\n`;
        });
      }
    }
    message += `\nApproved by: @${ctx.from?.username || ctx.from?.id}`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:pending"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });
  } catch (error) {
    logger.error("Error in approve all callback", { error });
    await safeAnswerCallback(ctx, "❌ Error approving users");

    const { Markup } = await import("telegraf");
    await safeEditMessageText(
      ctx,
      `❌ <b>Bulk Approval Failed</b>\n\n` +
        `An error occurred while approving users.\n\n` +
        `Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:pending"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
  }
});

