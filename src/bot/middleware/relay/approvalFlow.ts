/**
 * Approval Flow Module
 *
 * Handles the approval workflow for new users who have submitted
 * their initial media requirements.
 */

import { BotContext } from "../auth";
import {
  createPendingApproval,
  getUserPendingApprovals,
} from "../../services/approvalService";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { createApprovalKeyboard } from "../../../utils/telegram";
import { logger, logError } from "../../../utils/logger";
import { User } from "../../../types/database";
import { InlineKeyboardMarkup } from "telegraf/types";
import { config } from "../../../utils/config";
import { settingsManager } from "../../../utils/settingsManager";

/**
 * Send approval request to admin group
 */
export async function sendApprovalRequest(
  ctx: BotContext,
  user: User,
  messageIds: number[]
): Promise<void> {
  logger.debug(
    `sendApprovalRequest called for user ${
      user.id
    }, messageIds ${messageIds.join(", ")}`
  );

  try {
    // Check if user already has a pending approval to prevent duplicates
    const existingApprovals = await getUserPendingApprovals(user.id);
    if (existingApprovals.length > 0) {
      logger.warn(
        `User ${user.id} already has ${existingApprovals.length} pending approval(s). Skipping duplicate approval request.`,
        { approvalIds: existingApprovals.map((a) => a.id) }
      );
      return;
    }

    // Create pending approval
    const approval = await createPendingApproval(user.id, messageIds);

    // If approval is null, it means a duplicate was prevented by the database constraint
    // This happens during race conditions when multiple messages trigger approval simultaneously
    if (!approval) {
      logger.warn(
        `Database prevented duplicate approval for user ${user.id} (unique constraint). ` +
          `Another concurrent process already created the approval.`
      );
      return;
    }

    logger.info(
      `✅ Created pending approval ${approval.id} for user ${user.id} (alias: ${user.alias}) with ${messageIds.length} media items`
    );

    // Notify user that submission is pending approval
    try {
      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
        `📤 <b>SUBMITTED FOR APPROVAL</b>\n\n` +
          `✅ Your initial media has been sent to the admins for review.\n\n` +
          `You'll be notified once they approve or reject your submission.\n\n` +
          `<i>⏳ Please wait for admin review</i>`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Notified user ${user.id} about pending approval`);
    } catch (error) {
      logger.error("Failed to notify user about approval submission", {
        userId: user.id,
        error: error instanceof Error ? error.message : error,
      });
    }

    // Send notification to admin group - this is critical, so we log any errors
    try {
      logger.info(
        `📤 Attempting to send approval notification to admin group chat ID: ${config.adminGroupChatId}`
      );
      logger.debug(
        `Admin notification details: userId=${user.id}, alias=${user.alias}, approvalId=${approval.id}`
      );

      const notificationMessage =
        `🔔 <b>NEW USER APPROVAL REQUEST</b>\n\n` +
        `<b>User:</b> ${user.alias || "Not set"}\n` +
        `<b>User ID:</b> <code>${user.id}</code>\n` +
        `<b>Telegram ID:</b> <code>${user.telegram_id}</code>\n\n` +
        `<b>Status:</b> ✅ Requirements Met (${settingsManager.getInitialMediaRequirement()}/${settingsManager.getInitialMediaRequirement()} media)\n` +
        `<b>Approval ID:</b> <code>#${approval.id}</code>\n\n` +
        `<i>👁️ Click "View Media" to review • ⚖️ Approve or reject below</i>`;

      logger.debug(
        `Notification message length: ${notificationMessage.length} chars`
      );

      const keyboard = createApprovalKeyboard(user.id, approval.id.toString());
      logger.debug(
        `Created approval keyboard with ${keyboard.reply_markup.inline_keyboard.length} rows`
      );

      const sendOptions: {
        parse_mode: "HTML";
        reply_markup: InlineKeyboardMarkup;
        message_thread_id?: number;
      } = {
        parse_mode: "HTML",
        reply_markup: keyboard.reply_markup,
      };

      // If using a forum/topics group, specify the topic ID
      if (config.approvalTopicId) {
        sendOptions.message_thread_id = config.approvalTopicId;
        logger.debug(`Using approval topic ID: ${config.approvalTopicId}`);
      }

      const result = await sendMessageRateLimited(
        ctx.telegram,
        Number(config.adminGroupChatId),
        notificationMessage,
        sendOptions
      );

      // Store the notification message ID in the approval record
      // This allows us to edit the message later to show approval/rejection status
      // NOTE: We still won't delete this message - it serves as an audit trail
      // Only the preview media (from "View Media" button) will be cleaned up after approval/rejection
      const { updateApprovalNotificationMessageId } = await import(
        "../../services/approvalService"
      );
      await updateApprovalNotificationMessageId(approval.id, result.message_id);

      logger.debug(
        `Approval notification sent with message ID ${result.message_id} for approval ${approval.id}`
      );

      // Track the approval message in topic_messages table for topic cleanup commands
      if (config.approvalTopicId) {
        const { saveTopicMessage } = await import("../../../db/index");
        await saveTopicMessage(
          result.message_id,
          Number(config.adminGroupChatId),
          config.approvalTopicId,
          "approval"
        );
      }

      logger.info(
        `✅ SUCCESS: Approval notification sent to admin group! Message ID: ${result.message_id}`
      );
      logger.info(
        `Approval request #${approval.id} sent for user ${user.alias} (${user.id})`
      );
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      const errorStack = error instanceof Error ? error.stack : undefined;

      logger.error(
        "❌ CRITICAL: Failed to send approval notification to admin group",
        {
          userId: user.id,
          userAlias: user.alias,
          userTelegramId: user.telegram_id,
          approvalId: approval.id,
          adminGroupChatId: config.adminGroupChatId,
          errorMessage: errorMsg,
          errorStack: errorStack,
          errorType:
            error instanceof Error ? error.constructor.name : typeof error,
        }
      );

      // Notify user that there was an error
      try {
        await sendMessageRateLimited(
          ctx.telegram,
          ctx.chat!.id,
          `⚠️ <b>Error</b>\n\n` +
            `Your submission was recorded (Approval #${approval.id}), but we couldn't notify the admins.\n` +
            `Please contact an administrator directly and provide this approval ID.`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.error("Failed to notify user about notification error", {
          error: e,
        });
      }
    }
  } catch (error) {
    logger.error("Failed to create approval request", {
      userId: user.id,
      messageIds: messageIds,
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
    });
    logError(error as Error, { userId: user.id });
  }
}
