// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { auditApprovalAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import * as dynamicSettings from '../../../../utils/dynamicSettings';
import {
  getPendingApproval,
  updateApprovalStatus,
  setApprovalRejectionReason,
} from "../../../services/approvalService";
import { getUserById } from "../../../services/user";
import {
  safeAnswerCallback,
  hasModerationPermission,
  blockReasonSessionsMap,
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

    // Start a block reason session - ask moderator to provide a reason
    blockReasonSessionsMap.set(ctx.from!.id, { approvalId });

    await safeAnswerCallback(ctx, "🚫 Please type a reason for blocking", true);

    await ctx.api.sendMessage(
      ctx.from!.id,
      `🚫 <b>Block User</b>\n\n` +
        `Please type your reason for blocking this user (approval #${approvalId}).\n\n` +
        `Type <code>/cancel</code> to cancel.`,
      { parse_mode: "HTML" }
    );

    logger.info(`Block reason session started for approval ${approvalId}`, {
      moderatorId: ctx.from!.id,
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

/**
 * Execute the block after reason is provided
 * Called from the text input session handler
 */
export async function executeApprovalBlock(
  ctx: BotContext,
  moderator: any,
  approvalId: number,
  reason: string
): Promise<void> {
  const approval = await getPendingApproval(approvalId);
  if (!approval) {
    await ctx.reply("❌ Approval request not found or already processed.");
    return;
  }

  if (approval.status !== "pending") {
    await ctx.reply(`⚠️ Approval already ${approval.status}.`);
    return;
  }

  // Update approval status with optimistic locking
  const updatedApproval = await updateApprovalStatus(approvalId, "rejected", moderator.id);
  if (!updatedApproval) {
    await ctx.reply("⚠️ Already processed by another admin.");
    return;
  }

  // Snapshot the block reason onto the approval for the dashboard history view
  await setApprovalRejectionReason(approvalId, null, reason)
    .catch((e) => logger.warn("Failed to set approval block reason", { e, approvalId }));

  const targetUser = await getUserById(approval.user_id);
  if (!targetUser) {
    await ctx.reply("❌ User not found.");
    return;
  }

  // Ban the user
  const { executeBan } = await import("../../../services/moderationService");
  const ban = await executeBan(targetUser.id, reason, moderator.id);
  const { captureEvidence } = await import("../../../services/evidenceService");
  await captureEvidence({ banId: ban.id });

  // Log audit
  const adminAlias = moderator.alias || `User ${moderator.telegram_id}`;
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
        `<b>Reason:</b> ${escapeHtml(reason)}\n\n` +
        `If you believe this was a mistake, please contact an administrator.`,
      { parse_mode: "HTML" }
    );
  } catch (e) {
    logger.error("Failed to notify blocked user", {
      userId: targetUser.id,
      error: e instanceof Error ? e.message : e,
    });
  }

  // Build the resolved notification text
  const blockedText =
    `🚫 <b>Blocked</b>\n\n` +
    `👤 User: ${escapeHtml(targetUser.alias || "Not set")}\n` +
    `🆔 User ID: ${targetUser.id}\n` +
    `📱 Telegram ID: ${targetUser.telegram_id}\n` +
    `🚫 Status: Permanently Banned\n` +
    `📝 Reason: ${escapeHtml(reason)}\n\n` +
    `Blocked by: ${escapeHtml(adminAlias)}`;

  // Update the original approval notification message
  if (approval.notification_message_id) {
    try {
      const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
      if (adminGroupChatId) {
        const chatId = parseInt(adminGroupChatId, 10);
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

  await ctx.reply(
    `🚫 <b>User Blocked</b>\n\n` +
      `User: ${escapeHtml(targetUser.alias || "Not set")}\n` +
      `Reason: ${escapeHtml(reason)}`,
    { parse_mode: "HTML" }
  );

  logger.info(
    `🚫 User ${targetUser.id} (${targetUser.alias}) blocked by ${adminAlias} with reason: ${reason}`
  );

  // Emit dashboard event
  emitApprovalProcessed(
    "blocked",
    approvalId,
    targetUser.id,
    targetUser.alias || "Unknown",
    adminAlias,
    telegramSource(moderator.id, moderator.alias || "Unknown"),
    reason
  ).catch((error) => {
    logger.error("Failed to emit block event", { error });
  });
}
