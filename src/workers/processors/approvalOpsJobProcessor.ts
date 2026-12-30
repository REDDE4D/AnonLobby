// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Approval Operations Job Processor
 *
 * Processes approval operation jobs enqueued by the main bot.
 * This allows approval notifications with Telegram info fetching
 * to run in the background without blocking the main bot process.
 *
 * Supported operations:
 * - sendApprovalNotification: Create approval record and send notification
 */

import { Job } from "bullmq";
import { ApprovalOpsJobData } from "../../queue/jobSchemas";
import { getWorkerBotClient } from "../shared/botClient";
import { logger, logError } from "../../utils/logger";
import { logCriticalError } from "../../utils/auditLog";
import { escapeHtml } from "../../utils/telegram";
import { config } from "../../utils/config";
import * as dynamicSettings from '../../utils/dynamicSettings';
import {
  formatNotificationHeader,
  formatFooter,
  formatTimestamp,
  NotificationTypes,
  FieldEmojis,
} from "../../utils/notificationFormatting";
import { settingsManager } from "../../utils/settingsManager";
import { sendNotificationToStaffPrivateChats } from "../../utils/notificationRouting";

/**
 * Process an approval operation job
 *
 * @param job - BullMQ job containing ApprovalOpsJobData
 */
export async function processApprovalOpsJob(
  job: Job<ApprovalOpsJobData>
): Promise<void> {
  const data = job.data;

  logger.info(
    `[WORKER] Processing approval ops job ${job.id} for user ${data.userAlias} (${data.userId}), operation: ${data.operation}`
  );

  try {
    switch (data.operation) {
      case "sendApprovalNotification":
        await processSendApprovalNotificationOperation(job);
        break;
      default:
        throw new Error(`Unknown approval operation: ${data.operation}`);
    }

    logger.info(
      `[WORKER] Successfully completed approval ops job ${job.id} for user ${data.userAlias}`
    );
  } catch (error) {
    logError(error as Error, {
      jobId: job.id,
      userId: data.userId,
      operation: data.operation,
    });

    // Log critical error to bot log topic for admin visibility
    await logCriticalError(
      `Worker failed to process approval operation ${data.operation} for user ${data.userAlias}`,
      {
        jobId: job.id,
        userId: data.userId,
        userAlias: data.userAlias,
        operation: data.operation,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("[WORKER] Failed to log approval ops error to botlog", {
        logErr,
      });
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  }
}

/**
 * Process send approval notification operation
 * Fetches Telegram info, creates approval record, and sends notification
 */
async function processSendApprovalNotificationOperation(
  job: Job<ApprovalOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  try {
    logger.info(
      `Processing approval notification for user ${data.userAlias} (${data.userId})`
    );

    // Fetch Telegram account info
    const { fetchTelegramAccountInfo } = await import(
      "../../bot/services/telegramInfoService"
    );
    const telegramInfo = await fetchTelegramAccountInfo(
      telegram,
      data.userTelegramId,
      new Date(data.userCreatedAt)
    );

    logger.debug(`Fetched Telegram info for user ${data.userId}`, {
      telegramInfo,
    });

    // Get introduction text if applicable
    let introText: string | undefined = data.introductionText;
    if (!introText && (data.approvalMode === "text" || data.approvalMode === "hybrid")) {
      const { getUserIntroduction } = await import(
        "../../bot/services/introductionService"
      );
      const intro = await getUserIntroduction(data.userId);
      introText = intro?.introduction_text;
    }

    // Create enhanced approval record
    const { createPendingApprovalEnhanced } = await import(
      "../../bot/services/approvalService"
    );

    const approval = await createPendingApprovalEnhanced({
      userId: data.userId,
      messageIds: data.messageIds || [],
      approvalMode: data.approvalMode,
      introductionText: introText,
      telegramAccountAgeDays: telegramInfo.accountAgeDays,
      telegramUsername: telegramInfo.username,
      telegramIsPremium: telegramInfo.isPremium,
      telegramLanguageCode: telegramInfo.languageCode,
    });

    // If approval already exists, skip notification
    if (!approval) {
      logger.info(
        `Duplicate approval prevented for user ${data.userId} - skipping notification`
      );
      return;
    }

    logger.info(`Created approval record #${approval.id} for user ${data.userId}`);

    // Build notification message
    const timestamp = formatTimestamp(new Date());
    let notificationMessage = `${formatNotificationHeader(NotificationTypes.APPROVAL_REQUEST.emoji, NotificationTypes.APPROVAL_REQUEST.title)}\n\n`;
    notificationMessage += `${FieldEmojis.user} <b>User:</b> ${escapeHtml(data.userAlias)} <code>(ID: ${data.userId})</code>\n`;
    notificationMessage += `${FieldEmojis.alias} <b>Telegram ID:</b> <code>${data.userTelegramId}</code>\n`;

    // Telegram account info section
    if (telegramInfo.username || telegramInfo.isPremium || telegramInfo.accountAgeDays !== undefined || telegramInfo.languageCode) {
      notificationMessage += `\n<b>Account Info:</b>\n`;

      const infoParts: string[] = [];
      if (telegramInfo.username) {
        infoParts.push(`@${telegramInfo.username}`);
      }
      if (telegramInfo.isPremium) {
        infoParts.push(`⭐ Premium`);
      }
      if (telegramInfo.accountAgeDays !== undefined) {
        infoParts.push(`~${telegramInfo.accountAgeDays} days old`);
      }
      if (telegramInfo.languageCode) {
        infoParts.push(`Lang: ${telegramInfo.languageCode}`);
      }

      notificationMessage += `${infoParts.join(" • ")}\n`;
    }

    // Mode badge
    const modeBadges = {
      media: "📸",
      text: "✍️",
      instant: "⚡",
      hybrid: "🔀",
    };
    const modeBadge = modeBadges[data.approvalMode] || "❓";

    notificationMessage += `\n<b>Mode:</b> ${modeBadge} ${data.approvalMode.charAt(0).toUpperCase() + data.approvalMode.slice(1)}`;

    // Add media count for media/hybrid modes
    if ((data.approvalMode === "media" || data.approvalMode === "hybrid") && data.messageIds && data.messageIds.length > 0) {
      notificationMessage += ` (${data.messageIds.length} media items)`;
    }

    notificationMessage += `\n${FieldEmojis.timestamp} <b>Submitted:</b> ${timestamp}\n`;
    notificationMessage += `<b>Approval ID:</b> <code>#${approval.id}</code>\n`;

    // Introduction preview for text/hybrid modes
    if (introText) {
      const previewLength = 200;
      const preview = introText.length > previewLength
        ? introText.substring(0, previewLength) + "..."
        : introText;
      notificationMessage += `\n<b>Introduction:</b>\n<i>${escapeHtml(preview)}</i>\n`;
    }

    notificationMessage += `\n${formatFooter(FieldEmojis.review, 'Review submissions and approve or reject below.')}`;

    // Create keyboard
    const { createApprovalKeyboard } = await import("../../utils/telegram");
    const keyboard = createApprovalKeyboard(data.userId, approval.id.toString());

    // Determine routing: admin_group (default), private_topics, or both
    const approvalRouting = settingsManager.getTopicsEnabled()
      ? settingsManager.getTopicsApprovalRouting()
      : "admin_group";

    // Send notification to admin group unless routing is private_topics only
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    const approvalTopicId = dynamicSettings.getApprovalTopicId();
    if (approvalRouting === "admin_group" || approvalRouting === "both") {
      if (adminGroupChatId) {
        const sendOptions: any = {
          parse_mode: "HTML",
          reply_markup: keyboard,
        };

        if (approvalTopicId) {
          sendOptions.message_thread_id = parseInt(approvalTopicId, 10);
        }

        const result = await telegram.sendMessage(
          Number(adminGroupChatId),
          notificationMessage,
          sendOptions
        );

        // Update approval with notification message ID
        const { updateApprovalNotificationMessageId } = await import(
          "../../bot/services/approvalService"
        );
        await updateApprovalNotificationMessageId(approval.id, result.message_id);

        // Track in topic messages if applicable
        if (approvalTopicId) {
          const { saveTopicMessage } = await import("../../db");
          await saveTopicMessage(
            result.message_id,
            Number(adminGroupChatId),
            parseInt(approvalTopicId, 10),
            "approval"
          );
        }

        logger.info(
          `Sent approval notification for user ${data.userAlias} (approval #${approval.id})`
        );
      } else {
        logger.warn(
          `Cannot send approval notification to admin group - adminGroupChatId not configured`
        );
      }
    }

    // Send to admin private chats if routing includes private_topics
    if (approvalRouting === "private_topics" || approvalRouting === "both") {
      sendNotificationToStaffPrivateChats(
        telegram,
        notificationMessage,
        { notificationType: "approval", reply_markup: keyboard, trackingEntityId: approval.id }
      ).catch((err) => {
        logger.error("Failed to send approval notification to private chats", {
          error: err,
        });
      });
    }
  } catch (error) {
    logger.error("Error sending approval notification", {
      userId: data.userId,
      error: error instanceof Error ? error.message : error,
    });

    throw error;
  }
}
