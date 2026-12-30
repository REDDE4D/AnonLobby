// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { auditApprovalAction, auditAdminAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import {
  getPendingApproval,
  updateApprovalStatus,
  approveUserWithCapacityCheck,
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
import { emitApprovalProcessed, telegramSource } from "../../../../events";
import { editNotificationInStaffPrivateChats } from "../../../../utils/notificationRouting";

export const approveFlow = new Composer<BotContext>();

/**
 * Handle approve user callback
 * Format: approve:approvalId
 */
approveFlow.callbackQuery(/^approve:(\d+)$/, async (ctx) => {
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
    // This must be done before the capacity check to handle cases where the user
    // was deleted by another admin action (e.g., reject or block flow)
    const updatedApproval = await updateApprovalStatus(approvalId, "approved", ctx.dbUser!.id);
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to approved`);

    // Atomically check lobby capacity AND set is_approved flag
    // This prevents race conditions where multiple concurrent approvals exceed capacity
    const approvalResult = await approveUserWithCapacityCheck(approval.user_id);

    if (!approvalResult.success) {
      if (approvalResult.reason === "capacity_full") {
        // Capacity full - revert approval status back to pending
        const { query } = await import("../../../../db");
        await query(
          `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
          [approvalId]
        );
        logger.info(`Reverted approval ${approvalId} to pending - lobby at capacity`);

        await safeAnswerCallback(
          ctx,
          `❌ Lobby is full (${approvalResult.activeCount}/${approvalResult.maxLobbySize})`
        );
        await safeEditMessageText(
          ctx,
          `⚠️ <b>Cannot Approve</b>\n\n` +
            `Lobby is full (${approvalResult.activeCount}/${approvalResult.maxLobbySize} users).\n` +
            `Cannot approve new members until space is available.\n\n` +
            `<i>This approval will remain pending.</i>`,
          { parse_mode: "HTML" }
        );

        // Emit failure event to dashboard
        emitApprovalProcessed(
          "failed",
          approvalId,
          approval.user_id,
          "Unknown",
          ctx.dbUser?.alias || "Admin",
          telegramSource(ctx.dbUser!.id, ctx.dbUser!.alias || "Unknown")
        ).catch((error) => {
          logger.error("Failed to emit approval failure event", { error });
        });

        return;
      }
      // already_approved - verify the user is actually approved before continuing
      logger.debug(`User ${approval.user_id} reported as already approved - verifying`);
    } else {
      logger.info(`[APPROVAL] Set is_approved=TRUE for user ${approval.user_id}`);
    }

    // Get user AFTER attempting to set is_approved
    const user = await getUserById(approval.user_id);
    if (!user) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    // CRITICAL: Verify the user actually has is_approved = TRUE
    // This catches cases where the approval silently failed
    if (!user.is_approved) {
      logger.error(
        `[APPROVAL] CRITICAL: User ${user.id} (${user.alias}) does not have is_approved=TRUE after approval! ` +
        `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`
      );

      // Revert the approval status since the user isn't actually approved
      const { query } = await import("../../../../db");
      await query(
        `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
        [approvalId]
      );

      await safeAnswerCallback(ctx, "❌ Error: Approval failed to complete");
      await safeEditMessageText(
        ctx,
        `⚠️ <b>Approval Error</b>\n\n` +
          `Failed to complete approval for user ${user.id}.\n` +
          `The user's is_approved flag was not set correctly.\n\n` +
          `<i>This approval has been reverted to pending. Please try again or check logs.</i>`,
        { parse_mode: "HTML" }
      );

      // Emit failure event to dashboard
      emitApprovalProcessed(
        "failed",
        approvalId,
        user.id,
        user.alias || "Unknown",
        ctx.dbUser?.alias || "Admin",
        telegramSource(ctx.dbUser!.id, ctx.dbUser!.alias || "Unknown")
      ).catch((error) => {
        logger.error("Failed to emit approval failure event", { error });
      });

      return;
    }

    logger.info(`Processing approval for user ${user.id} (${user.alias}) - is_approved verified`);

    // Invalidate recipient cache so the newly approved user can participate in relay immediately
    const { invalidateRecipientCache } = await import("../../../services/user");
    invalidateRecipientCache();
    logger.debug(`Invalidated recipient cache after approving user ${user.id}`);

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

    // Update approval notification in all staff private topics
    editNotificationInStaffPrivateChats(
      ctx.api,
      "approval",
      approvalId,
      `✅ <b>Approved</b>\n\n` +
        `👤 User: ${escapeHtml(user.alias || "Not set")}\n` +
        `🆔 User ID: ${user.id}\n` +
        `📱 Telegram ID: ${user.telegram_id}\n\n` +
        `Approved by: @${ctx.from?.username || ctx.from?.id}`
    ).catch((err) => {
      logger.error("Failed to edit staff approval notifications", { error: err });
    });

    // Answer callback IMMEDIATELY
    await safeAnswerCallback(ctx, "✅ User approved");
    logger.info(
      `✅ User ${user.id} (${user.alias}) approved by ${
        ctx.from?.username || ctx.from?.id
      }`
    );

    // Emit dashboard event for real-time updates
    emitApprovalProcessed(
      "approved",
      approvalId,
      user.id,
      user.alias || "Unknown",
      adminAlias,
      telegramSource(ctx.dbUser!.id, ctx.dbUser!.alias || "Unknown")
    ).catch((error) => {
      logger.error("Failed to emit approval event", { error });
    });

    // Cleanup media messages
    await cleanupApprovalMedia(ctx, approvalId);

    // Notify user and relay media ASYNCHRONOUSLY (don't block the callback response)
    // This allows the next approval to be processed immediately
    (async () => {
      try {
        // Send welcome message with rules
        await sendApprovalWelcomeMessage(ctx.api, user.telegram_id);

        // Sync lobby topics for the newly approved user (if topics enabled)
        // Retry up to 3 times with backoff to handle transient failures
        const { settingsManager } = await import("../../../../utils/settingsManager");
        if (settingsManager.getTopicsEnabled()) {
          const topicService = await import("../../../services/topicService");
          const { roleCache } = await import("../../../services/roleService");
          const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
          const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;

          let topicSyncSuccess = false;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff, user.is_whitelisted ?? false);
              logger.info(`Synced lobby topics for approved user ${user.id}`);
              topicSyncSuccess = true;
              break;
            } catch (topicError) {
              logger.error(`Failed to sync topics for approved user (attempt ${attempt}/3)`, {
                userId: user.id,
                error: topicError instanceof Error ? topicError.message : topicError,
              });
              if (attempt < 3) {
                await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
              }
            }
          }

          if (!topicSyncSuccess) {
            await auditAdminAction(
              adminAlias,
              `Topic Sync Failed`,
              `Failed to sync lobby topics for approved user ${user.alias || user.id} after 3 attempts. Topics may need manual resync.`
            );
          }
        }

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

          // Determine default topic for initial media relay
          let defaultTopicId: number | null = null;
          if (settingsManager.getTopicsEnabled()) {
            defaultTopicId = settingsManager.getDefaultRelayTopicId();
            if (!defaultTopicId) {
              const topicService = await import("../../../services/topicService");
              const topics = await topicService.getAllTopics();
              const defaultTopic = topics.find((t) => !t.is_admin_only && !t.is_closed);
              defaultTopicId = defaultTopic?.id ?? null;
            }
          }

          await relayInitialMediaToLobby(
            ctx.api,
            messages,
            user,
            recipients,
            rankEmoji,
            defaultTopicId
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
