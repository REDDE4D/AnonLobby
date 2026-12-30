// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Approval Processor
 * Recreates approval notifications for all pending approvals
 */

import { Job } from "bullmq";
import { AdminOpsJobData } from "../../../queue/jobSchemas";
import { getWorkerBotClient } from "../../shared/botClient";
import { logger } from "../../../utils/logger";
import { auditAdminAction } from "../../../utils/auditLog";
import { escapeHtml, createApprovalKeyboard } from "../../../utils/telegram";
import * as dynamicSettings from '../../../utils/dynamicSettings';
import { sendMessageRateLimited } from "../../../bot/services/rateLimit";
import {
  getAllPendingApprovals,
  updateApprovalNotificationMessageId,
} from "../../../bot/services/approvalService";
import { getUserById } from "../../../bot/services/user";
import { saveTopicMessage } from "../../../db";
import {
  formatNotificationHeader,
  formatFooter,
  formatTimestamp,
  NotificationTypes,
  FieldEmojis,
} from "../../../utils/notificationFormatting";
import { settingsManager } from "../../../utils/settingsManager";
import { sendNotificationToStaffPrivateChats } from "../../../utils/notificationRouting";

/**
 * Process recreate approvals operation
 * Recreates approval notifications for all pending approvals
 */
export async function processRecreateApprovalsOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  try {
    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await telegram.sendMessage(
        data.adminChatId,
        "✅ No pending approval requests found.",
        { parse_mode: "HTML" }
      );
      return;
    }

    await telegram.sendMessage(
      data.adminChatId,
      `🔄 <b>Recreating Approval Notifications</b>\n\n` +
        `Found ${pendingApprovals.length} pending approval${
          pendingApprovals.length > 1 ? "s" : ""
        }.\n\n` +
        `<i>Sending approval notifications to admin group...</i>`,
      { parse_mode: "HTML" }
    );

    let successCount = 0;
    let failedCount = 0;
    const failedApprovals: string[] = [];

    // Per-iteration delay keeps the burst under Telegram's per-group send limit
    // (~20 msg/min). Without this, we'd flood the rate limiter, exhaust its
    // retries, and the resulting rejections would be misreported as routing failures.
    const PER_APPROVAL_DELAY_MS = 3000;
    let iterationIndex = 0;

    for (const approval of pendingApprovals) {
      if (iterationIndex > 0) {
        await new Promise((resolve) => setTimeout(resolve, PER_APPROVAL_DELAY_MS));
      }
      iterationIndex++;

      // Tracks the most recent failure reason for this approval so we can
      // surface it to the admin (instead of always saying "no valid routing target").
      let lastSendError: string | null = null;
      try {
        const approvalUser = await getUserById(approval.user_id);
        if (!approvalUser) {
          logger.warn(
            `User ${approval.user_id} not found for approval ${approval.id}`
          );
          failedCount++;
          failedApprovals.push(
            `Approval #${approval.id} (User #${approval.user_id})`
          );
          continue;
        }

        const messageIds = JSON.parse(approval.message_ids);
        const timestamp = formatTimestamp(new Date());

        const notificationMessage =
          `${formatNotificationHeader(NotificationTypes.APPROVAL_REQUEST.emoji, NotificationTypes.APPROVAL_REQUEST.title)}\n\n` +
          `${FieldEmojis.user} <b>User:</b> ${approvalUser.alias || "Not set"} <code>(ID: ${approvalUser.id})</code>\n` +
          `${FieldEmojis.alias} <b>Telegram ID:</b> <code>${approvalUser.telegram_id}</code>\n` +
          `${FieldEmojis.statistics} <b>Media submitted:</b> ${messageIds.length} items\n` +
          `${FieldEmojis.timestamp} <b>Submitted:</b> ${timestamp}\n` +
          `<b>Approval ID:</b> <code>#${approval.id}</code>\n\n` +
          `${formatFooter(FieldEmojis.review, 'Review submissions and approve or reject below.')}\n\n` +
          `⚠️ <i>Recreated by worker</i>`;

        const keyboard = createApprovalKeyboard(
          approvalUser.id,
          approval.id.toString()
        );

        // Determine routing: admin_group (default), private_topics, or both
        const approvalRouting = settingsManager.getTopicsEnabled()
          ? settingsManager.getTopicsApprovalRouting()
          : "admin_group";

        let sent = false;

        // Send to admin group unless routing is private_topics only
        const dynamicAdminGroupChatId = dynamicSettings.getAdminGroupChatId();
        const dynamicApprovalTopicId = dynamicSettings.getApprovalTopicId();
        if (approvalRouting === "admin_group" || approvalRouting === "both") {
          const adminGroupChatId = data.data?.adminGroupChatId || dynamicAdminGroupChatId;
          if (adminGroupChatId) {
            try {
              const sendOptions: any = {
                parse_mode: "HTML",
                reply_markup: keyboard,
              };

              if (dynamicApprovalTopicId) {
                sendOptions.message_thread_id = parseInt(dynamicApprovalTopicId, 10);
              }

              const targetAdminGroupId = Number(adminGroupChatId);

              const result = await sendMessageRateLimited(
                telegram,
                targetAdminGroupId,
                notificationMessage,
                sendOptions
              );

              await updateApprovalNotificationMessageId(approval.id, result.message_id);

              // Track in topic messages
              if (dynamicApprovalTopicId && dynamicAdminGroupChatId) {
                await saveTopicMessage(
                  result.message_id,
                  Number(dynamicAdminGroupChatId),
                  parseInt(dynamicApprovalTopicId, 10),
                  "approval"
                );
              }
              sent = true;
            } catch (adminGroupError) {
              lastSendError =
                adminGroupError instanceof Error
                  ? adminGroupError.message
                  : String(adminGroupError);
              logger.error(`Failed to send approval #${approval.id} to admin group`, {
                error: lastSendError,
              });
            }
          } else {
            logger.warn(
              `Cannot send approval notification to admin group - adminGroupChatId not configured`
            );
          }
        }

        // Send to admin private chats if routing includes private_topics
        if (approvalRouting === "private_topics" || approvalRouting === "both") {
          await sendNotificationToStaffPrivateChats(
            telegram,
            notificationMessage,
            { notificationType: "approval", reply_markup: keyboard, trackingEntityId: approval.id }
          );
          sent = true;
        }

        if (!sent) {
          const reason = lastSendError
            ? `send failed: ${lastSendError}`
            : "no valid routing target";
          logger.warn(
            `Approval #${approval.id} not sent anywhere - routing=${approvalRouting}, reason=${reason}`
          );
          failedCount++;
          failedApprovals.push(`Approval #${approval.id} (${reason})`);
          continue;
        }

        successCount++;
        logger.info(
          `Recreated approval notification for approval ${approval.id} (user: ${approvalUser.alias})`
        );
      } catch (error) {
        logger.error("Error recreating approval notification", {
          approvalId: approval.id,
          error: error instanceof Error ? error.message : error,
        });
        failedCount++;
        failedApprovals.push(`Approval #${approval.id}`);
      }
    }

    let message = `✅ <b>Approval Notifications Recreated</b>\n\n`;
    message += `✅ Successfully recreated: ${successCount}\n`;
    if (failedCount > 0) {
      message += `❌ Failed: ${failedCount}\n\n`;
      if (failedApprovals.length > 0) {
        message += `<b>Failed approvals:</b>\n`;
        failedApprovals.forEach((approval) => {
          message += `• ${escapeHtml(approval)}\n`;
        });
      }
    }

    await telegram.sendMessage(data.adminChatId, message, {
      parse_mode: "HTML",
    });

    await auditAdminAction(
      data.adminAlias,
      "Recreated Approval Notifications",
      `Recreated ${successCount} approval notification${
        successCount !== 1 ? "s" : ""
      }`
    );

    logger.info(
      `Recreated ${successCount} approval notifications by admin ${data.adminAlias}`
    );
  } catch (error) {
    logger.error("Error in recreateApprovals operation", { error });

    try {
      await telegram.sendMessage(
        data.adminChatId,
        "❌ An error occurred while recreating approvals.",
        { parse_mode: "HTML" }
      );
    } catch (sendError) {
      logger.error("Failed to send error message to admin", { sendError });
    }

    throw error;
  }
}
