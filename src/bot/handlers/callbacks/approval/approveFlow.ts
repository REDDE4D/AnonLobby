import { Composer } from "telegraf";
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
  safeEditMessageText,
  hasModerationPermission,
} from "../shared/helpers";
import {
  relayInitialMediaToLobby,
  sendApprovalWelcomeMessage,
} from "../shared/mediaRelay";
import { cleanupApprovalMedia } from "./helpers";

export const approveFlow = new Composer<BotContext>();

/**
 * Handle approve user callback
 * Format: approve:approvalId
 */
approveFlow.action(/^approve:(\d+)$/, async (ctx) => {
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

    // Update approval status with optimistic locking FIRST (race condition protection)
    // This must be done before getting the user to handle cases where the user
    // was deleted by another admin action (e.g., reject or block flow)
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

    // Get user AFTER locking the approval
    const user = await getUserById(approval.user_id);
    if (!user) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing approval for user ${user.id} (${user.alias})`);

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
          "../../../services/mediaService"
        );
        const { getRecipientsForRelay } = await import("../../../services/user");
        const { getRankEmoji } = await import("../../../services/rankService");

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
