/**
 * Approval Flow Module
 *
 * Handles the approval workflow for new users who have submitted
 * their initial media requirements.
 *
 * Supports multiple approval modes:
 * - media: Requires media items (photos/videos)
 * - text: Requires text introduction
 * - instant: Triggers immediately after alias is set
 * - hybrid: Requires both media and text (AND/OR logic)
 */

import { BotContext } from "../auth";
import {
  getUserPendingApprovals,
  getPendingApprovalCount,
} from "../../services/approvalService";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { logger, logError } from "../../../utils/logger";
import { User } from "../../../types/database";
import { settingsManager } from "../../../utils/settingsManager";
import { enqueueApprovalOpsJob } from "../../../queue/index";
import { getActiveUserCount } from "../../services/user";
import { query as dbQuery } from "../../../db";

/**
 * Send approval request to admin group
 *
 * This function enqueues an approval notification job to be processed
 * asynchronously by the worker, which fetches Telegram info and sends
 * the enhanced notification with all context.
 */
export async function sendApprovalRequest(
  ctx: BotContext,
  user: User,
  messageIds: number[]
): Promise<void> {
  logger.debug(
    `sendApprovalRequest called for user ${user.id}, messageIds ${messageIds.join(", ")}`
  );

  try {
    // Check if registration is open (or if user is on allowlist)
    if (!settingsManager.isRegistrationAllowed(user.telegram_id)) {
      logger.info(
        `Blocked approval request for user ${user.id} (${user.alias}) - registration is closed`
      );

      try {
        await sendMessageRateLimited(
          ctx.telegram,
          ctx.chat!.id,
          `🚫 <b>Registration Closed</b>\n\n` +
            `New registrations are currently not being accepted.\n\n` +
            `Your submission cannot be processed at this time. Please check back later or contact an administrator.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify user about closed registration", {
          userId: user.id,
          error: error instanceof Error ? error.message : error,
        });
      }
      return;
    }

    // Check lobby capacity BEFORE creating approval
    // This prevents wasted user effort when lobby is full
    const maxLobbySize = settingsManager.getMaxLobbySize();
    if (maxLobbySize > 0) {
      const [activeCount, pendingCount] = await Promise.all([
        getActiveUserCount(),
        getPendingApprovalCount(),
      ]);

      if (activeCount + pendingCount >= maxLobbySize) {
        logger.info(
          `Blocked approval request for user ${user.id} (${user.alias}) - lobby at capacity ` +
            `(${activeCount} active + ${pendingCount} pending >= ${maxLobbySize} max)`
        );

        try {
          await sendMessageRateLimited(
            ctx.telegram,
            ctx.chat!.id,
            `🚫 <b>Lobby at Capacity</b>\n\n` +
              `The lobby is currently full (${activeCount} active members + ${pendingCount} pending applications).\n\n` +
              `Your application cannot be submitted at this time. Please try again later when space becomes available.\n\n` +
              `<i>Your media has been counted toward your initial requirement. You can reapply once a spot opens.</i>`,
            { parse_mode: "HTML" }
          );
        } catch (error) {
          logger.error("Failed to notify user about lobby capacity", {
            userId: user.id,
            error: error instanceof Error ? error.message : error,
          });
        }
        return;
      }
    }

    // Check if user already has a pending approval to prevent duplicates
    const existingApprovals = await getUserPendingApprovals(user.id);
    if (existingApprovals.length > 0) {
      logger.warn(
        `User ${user.id} already has ${existingApprovals.length} pending approval(s). Skipping duplicate approval request.`,
        { approvalIds: existingApprovals.map((a) => a.id) }
      );
      return;
    }

    // Get approval configuration to determine mode
    const config = settingsManager.getApprovalConfiguration();

    logger.info(
      `Initiating approval request for user ${user.id} (${user.alias}) in ${config.mode} mode`
    );

    // Get introduction text if applicable
    let introText: string | undefined;
    if (config.mode === "text" || config.mode === "hybrid") {
      const { getUserIntroduction } = await import("../../services/introductionService");
      const intro = await getUserIntroduction(user.id);
      introText = intro?.introduction_text;
    }

    // Notify user that submission is pending approval
    try {
      let userMessage = `📤 <b>SUBMITTED FOR APPROVAL</b>\n\n`;

      if (config.mode === "instant") {
        userMessage += `⚡ Your profile has been sent to the admins for review.\n\n`;
      } else if (config.mode === "text") {
        userMessage += `✅ Your introduction has been sent to the admins for review.\n\n`;
      } else if (config.mode === "hybrid") {
        userMessage += `✅ Your submission (media and introduction) has been sent to the admins for review.\n\n`;
      } else {
        userMessage += `✅ Your initial media has been sent to the admins for review.\n\n`;
      }

      userMessage += `You'll be notified once they approve or reject your submission.\n\n`;
      userMessage += `<i>⏳ Please wait for admin review</i>`;

      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
        userMessage,
        { parse_mode: "HTML" }
      );
      logger.debug(`Notified user ${user.id} about pending approval`);
    } catch (error) {
      logger.error("Failed to notify user about approval submission", {
        userId: user.id,
        error: error instanceof Error ? error.message : error,
      });
    }

    // Enqueue approval notification job
    // The worker will:
    // 1. Fetch Telegram account info
    // 2. Create enhanced approval record with all fields
    // 3. Send notification to admin group with full context
    try {
      logger.info(
        `Enqueueing approval notification job for user ${user.id} (${user.alias})`
      );

      const result = await enqueueApprovalOpsJob({
        userId: user.id,
        userTelegramId: user.telegram_id,
        userAlias: user.alias || "No alias",
        userCreatedAt: user.created_at.getTime(),
        operation: "sendApprovalNotification",
        approvalMode: config.mode,
        messageIds: messageIds.length > 0 ? messageIds : undefined,
        introductionText: introText,
        createdAt: Date.now(),
      });

      if (result.success) {
        logger.info(
          `✅ Approval notification job enqueued successfully (job ID: ${result.jobId}) for user ${user.alias} (${user.id})`
        );

        // Clear needs_reapproval flag now that the user has completed their submission.
        // This prevents a loop where the user submits media, triggers approval, but
        // checkUserMessagePermission() still sees needs_reapproval=TRUE and blocks them.
        try {
          await dbQuery(
            `UPDATE users SET needs_reapproval = FALSE WHERE id = $1`,
            [user.id]
          );
          logger.info(
            `Cleared needs_reapproval for user ${user.id} after successful approval submission`
          );
        } catch (clearError) {
          logger.error(
            `Failed to clear needs_reapproval for user ${user.id}`,
            { error: clearError }
          );
        }
      } else {
        throw new Error(
          result.error || "Failed to enqueue approval notification job"
        );
      }
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      const errorStack = error instanceof Error ? error.stack : undefined;

      logger.error(
        "❌ CRITICAL: Failed to enqueue approval notification job",
        {
          userId: user.id,
          userAlias: user.alias,
          userTelegramId: user.telegram_id,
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
            `We couldn't submit your approval request to the admins.\n` +
            `Please try again or contact an administrator directly.`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.error("Failed to notify user about notification error", {
          error: e,
        });
      }

      throw error;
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
