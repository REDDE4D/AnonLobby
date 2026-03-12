import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { auditApprovalAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import {
  getPendingApproval,
  updateApprovalStatus,
} from "../../../services/approvalService";
import { getUserById } from "../../../services/user";
import {
  safeAnswerCallback,
  hasModerationPermission,
} from "../shared/helpers";
import { cleanupApprovalMedia } from "./helpers";
import { emitApprovalProcessed, telegramSource } from "../../../../events";
import { editNotificationInStaffPrivateChats } from "../../../../utils/notificationRouting";

export const blockFlow = new Composer<BotContext>();

/**
 * Handle block user callback - permanently bans user
 * Format: block_approval:approvalId
 */
blockFlow.callbackQuery(/^block_approval:(\d+)$/, async (ctx) => {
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

    // Update approval status with optimistic locking FIRST (race condition protection)
    // This must be done before getting the user to handle cases where the user
    // was deleted by another admin action (e.g., reject flow)
    const updatedApproval = await updateApprovalStatus(approvalId, "rejected", ctx.dbUser!.id);
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to rejected (blocked)`);

    // Get user AFTER locking the approval
    const targetUser = await getUserById(approval.user_id);
    if (!targetUser) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing block for user ${targetUser.id} (${targetUser.alias})`);

    // Ban the user (instead of deleting like reject does)
    const { banUser } = await import("../../../services/user");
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
      await ctx.api.sendMessage(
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

    // Build the resolved notification text for reuse
    const blockedText =
      `🚫 <b>Blocked</b>\n\n` +
      `👤 User: ${escapeHtml(targetUser.alias || "Not set")}\n` +
      `🆔 User ID: ${targetUser.id}\n` +
      `📱 Telegram ID: ${targetUser.telegram_id}\n` +
      `🚫 Status: Permanently Banned\n\n` +
      `Blocked by: @${ctx.from?.username || ctx.from?.id}`;

    // Update the original approval notification message
    if (approval.notification_message_id) {
      try {
        const { config } = await import("../../../../utils/config");
        if (config.adminGroupChatId) {
          const chatId = parseInt(config.adminGroupChatId, 10);
          await ctx.api.editMessageText(
            chatId,
            approval.notification_message_id,
            blockedText,
            { parse_mode: "HTML" }
          );
        }
      } catch (e) {
        logger.error("Failed to update original approval notification message", {
          error: e instanceof Error ? e.message : e,
        });
      }
    }

    // Update approval notification in all staff private topics
    editNotificationInStaffPrivateChats(ctx.api, "approval", approvalId, blockedText).catch((err) => {
      logger.error("Failed to edit staff approval notifications", { error: err });
    });

    await safeAnswerCallback(ctx, "🚫 User blocked");
    logger.info(
      `🚫 User ${targetUser.id} (${targetUser.alias}) blocked by ${
        ctx.from?.username || ctx.from?.id
      }`
    );

    // Emit dashboard event for real-time updates
    emitApprovalProcessed(
      "blocked",
      approvalId,
      targetUser.id,
      targetUser.alias || "Unknown",
      adminAlias,
      telegramSource(user.id, user.alias || "Unknown"),
      "Blocked during approval process"
    ).catch((error) => {
      logger.error("Failed to emit block event", { error });
    });
  } catch (error) {
    logger.error("Error in block callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error blocking user");
  }
});
