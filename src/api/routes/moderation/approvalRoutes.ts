/**
 * Approval Routes
 * Handles approval listing, approve, and reject actions
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { query } from "../../../db";
import {
  getAllPendingApprovals,
  getPendingApproval,
  updateApprovalStatus,
  approveUserWithCapacityCheck,
} from "../../../bot/services/approvalService";
import { getUserById, getRecipientsForRelay, invalidateRecipientCache } from "../../../bot/services/user";
import { getDashboardBot } from "../../index";
import { getMessagesByIds } from "../../../bot/services/mediaService";
import { config } from "../../../utils/config";
import {
  getRejectionReasonById,
  trackRejectionReasonUsage,
} from "../../../bot/services/rejectionReasonService";
import { escapeHtml } from "../../../utils/telegram";
import { getRankEmoji } from "../../../bot/services/rankService";
import {
  relayInitialMediaToLobby,
  sendApprovalWelcomeMessage,
} from "../../../bot/handlers/callbacks/shared/mediaRelay";
import {
  emitApprovalProcessed,
  dashboardSource,
} from "../../../events";

const router = Router({ mergeParams: true });

/**
 * GET /api/moderation/approvals
 * Get pending approvals list
 */
router.get("/", async (_req: Request, res: Response) => {
  try {
    const approvals = await getAllPendingApprovals();

    // Get user info for each approval
    const approvalsWithUsers = await Promise.all(
      approvals.map(async (approval) => {
        const user = await getUserById(approval.user_id);
        return {
          id: approval.id,
          userId: approval.user_id,
          status: approval.status,
          approvalMode: approval.approval_mode,
          introductionText: approval.introduction_text,
          messageIds: approval.message_ids,
          createdAt: approval.created_at,
          user: user
            ? {
                alias: user.alias,
                username: user.username,
                firstName: user.first_name,
                lastName: user.last_name,
                telegramId: user.telegram_id,
              }
            : null,
        };
      })
    );

    res.json({ approvals: approvalsWithUsers });
  } catch (error) {
    logger.error("[API] Error getting approvals", { error });
    res.status(500).json({ error: "Failed to get approvals" });
  }
});

/**
 * POST /api/moderation/approvals/:id/approve
 * Approve a user
 */
router.post("/:id/approve", async (req: Request, res: Response) => {
  try {
    const approvalId = parseInt(req.params.id);

    if (isNaN(approvalId)) {
      res.status(400).json({ error: "Invalid approval ID" });
      return;
    }

    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      res.status(404).json({ error: "Approval not found" });
      return;
    }

    if (approval.status !== "pending") {
      res.status(400).json({ error: "Approval already processed" });
      return;
    }

    // Update approval status with optimistic locking FIRST (race condition protection)
    const updated = await updateApprovalStatus(approvalId, "approved", req.user!.id);
    if (!updated) {
      res.status(400).json({ error: "Failed to approve - may have been processed already" });
      return;
    }

    // Atomically check lobby capacity AND set is_approved flag
    // This prevents race conditions where multiple concurrent approvals exceed capacity
    const approvalResult = await approveUserWithCapacityCheck(approval.user_id);

    if (!approvalResult.success) {
      if (approvalResult.reason === "capacity_full") {
        // Capacity full - revert approval status back to pending
        await query(
          `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
          [approvalId]
        );
        logger.info(`[API] Reverted approval ${approvalId} to pending - lobby at capacity`);

        res.status(400).json({
          error: `Lobby is full (${approvalResult.activeCount}/${approvalResult.maxLobbySize})`,
          reason: "capacity_full",
          activeCount: approvalResult.activeCount,
          maxLobbySize: approvalResult.maxLobbySize,
        });
        return;
      }
      // already_approved - continue to verify
      logger.debug(`[API] User ${approval.user_id} reported as already approved - verifying`);
    } else {
      logger.info(`[API] Set is_approved=TRUE for user ${approval.user_id}`);
    }

    // Also clear needs_reapproval flag
    await query(
      `UPDATE users SET needs_reapproval = FALSE WHERE id = $1`,
      [approval.user_id]
    );

    // Try to notify user via Telegram and edit admin group message
    const bot = getDashboardBot();
    const user = await getUserById(approval.user_id);

    // CRITICAL: Verify the user actually has is_approved = TRUE
    // This catches cases where the approval silently failed
    if (user && !user.is_approved) {
      logger.error(
        `[API] CRITICAL: User ${approval.user_id} does not have is_approved=TRUE after approval! ` +
        `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`
      );

      // Revert the approval status since the user isn't actually approved
      await query(
        `UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`,
        [approvalId]
      );

      res.status(500).json({
        error: "Approval failed to complete - is_approved flag not set",
        reason: "verification_failed",
      });
      return;
    }

    // Invalidate recipient cache so the newly approved user can participate in relay immediately
    invalidateRecipientCache();
    logger.debug(`[API] Invalidated recipient cache after approving user ${approval.user_id}`);

    if (bot && user) {
      // Edit admin group notification message first
      if (approval.notification_message_id && config.adminGroupChatId) {
        try {
          const adminAlias = req.user!.alias || "Dashboard Admin";
          await bot.api.editMessageText(
            config.adminGroupChatId,
            approval.notification_message_id,
            `\u2705 <b>Approved</b>\n\n` +
              `\ud83d\udc64 <b>User:</b> ${escapeHtml(user.alias || "Not set")}\n` +
              `\ud83c\udd94 <b>User ID:</b> ${user.id}\n` +
              `\ud83d\udcf1 <b>Telegram ID:</b> ${user.telegram_id}\n\n` +
              `<b>Approved by:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
              `<b>Date:</b> ${new Date().toLocaleString()}\n\n` +
              `<i>Relaying initial media to lobby...</i>`,
            { parse_mode: "HTML" }
          );
        } catch (editError: any) {
          // Message may have been deleted or bot lacks permission
          const errorCode = editError?.response?.error_code;
          if (errorCode !== 400) {
            logger.warn("[API] Failed to edit approval notification message", {
              editError,
              messageId: approval.notification_message_id,
            });
          }
        }
      }

      // Notify user and relay media ASYNCHRONOUSLY (don't block the HTTP response)
      // This allows the dashboard to respond immediately while media relays in background
      (async () => {
        try {
          // Send welcome message with rules
          await sendApprovalWelcomeMessage(bot.api, user.telegram_id);

          // Relay user's initial media to the lobby
          const messageIds = JSON.parse(approval.message_ids) as number[];
          const messages = await getMessagesByIds(messageIds);

          if (messages.length > 0) {
            const recipients = await getRecipientsForRelay(user.id);
            const rankEmoji = getRankEmoji(user.reputation);

            await relayInitialMediaToLobby(
              bot.api,
              messages,
              user,
              recipients,
              rankEmoji
            );
            logger.info("[API] Initial media relayed for approved user", {
              userId: user.id,
              alias: user.alias,
              mediaCount: messages.length,
              recipientCount: recipients.length,
            });
          }
        } catch (error) {
          logger.error("[API] Failed to relay initial media for approved user", {
            userId: user.id,
            error: error instanceof Error ? error.message : error,
          });
        }
      })().catch((error) => {
        logger.error("[API] Uncaught error in async media relay", {
          error: error instanceof Error ? error.message : error,
          stack: error instanceof Error ? error.stack : undefined,
        });
      });
    }

    logger.info("[API] User approved", {
      approvalId,
      userId: approval.user_id,
      approvedBy: req.user!.telegram_id,
    });

    // Emit dashboard event for real-time updates
    const adminAlias = req.user!.alias || "Dashboard Admin";
    emitApprovalProcessed(
      "approved",
      approvalId,
      approval.user_id,
      user?.alias || "Unknown",
      adminAlias,
      dashboardSource(req.user!.id, adminAlias)
    ).catch((error) => {
      logger.error("[API] Failed to emit approval event", { error });
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error approving user", { error });
    res.status(500).json({ error: "Failed to approve user" });
  }
});

/**
 * POST /api/moderation/approvals/:id/reject
 * Reject a user
 */
router.post("/:id/reject", async (req: Request, res: Response) => {
  try {
    const approvalId = parseInt(req.params.id);
    const { reason, reasonId } = req.body;

    if (isNaN(approvalId)) {
      res.status(400).json({ error: "Invalid approval ID" });
      return;
    }

    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      res.status(404).json({ error: "Approval not found" });
      return;
    }

    if (approval.status !== "pending") {
      res.status(400).json({ error: "Approval already processed" });
      return;
    }

    // If reasonId provided, fetch the preset reason text
    let finalReasonText = reason;
    let presetReason = null;
    if (reasonId && !reason) {
      presetReason = await getRejectionReasonById(reasonId);
      if (presetReason) {
        finalReasonText = presetReason.reason_text;
      }
    }

    // Update approval status
    const updated = await updateApprovalStatus(approvalId, "rejected", req.user!.id);
    if (!updated) {
      res.status(400).json({ error: "Failed to reject - may have been processed already" });
      return;
    }

    // Track rejection reason usage
    if (finalReasonText || reasonId) {
      await trackRejectionReasonUsage(
        reasonId || null,
        finalReasonText || "No reason provided",
        req.user!.telegram_id,
        approvalId,
        approval.user_id,
        !reasonId // isCustom: true if no preset reasonId
      );
    }

    // Try to notify user via Telegram and edit admin group message
    const bot = getDashboardBot();
    const user = await getUserById(approval.user_id);

    if (bot && user) {
      // Notify user
      try {
        const message = finalReasonText
          ? `\u274c Your membership application was rejected.\n\nReason: ${finalReasonText}`
          : "\u274c Your membership application was rejected.";
        await bot.api.sendMessage(user.telegram_id, message);
      } catch (telegramError) {
        logger.warn("[API] Failed to send rejection notification", { telegramError });
      }

      // Edit admin group notification message
      if (approval.notification_message_id && config.adminGroupChatId) {
        try {
          const adminAlias = req.user!.alias || "Dashboard Admin";
          await bot.api.editMessageText(
            config.adminGroupChatId,
            approval.notification_message_id,
            `\u274c <b>Rejected</b>\n\n` +
              `\ud83d\udc64 <b>User:</b> ${escapeHtml(user.alias || "Not set")}\n` +
              `\ud83c\udd94 <b>User ID:</b> ${user.id}\n` +
              `\ud83d\udcf1 <b>Telegram ID:</b> ${user.telegram_id}\n` +
              (finalReasonText ? `\ud83d\udcdd <b>Reason:</b> ${escapeHtml(finalReasonText)}\n` : "") +
              `\n<b>Rejected by:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
              `<b>Date:</b> ${new Date().toLocaleString()}`,
            { parse_mode: "HTML" }
          );
        } catch (editError: any) {
          // Message may have been deleted or bot lacks permission
          const errorCode = editError?.response?.error_code;
          if (errorCode !== 400) {
            logger.warn("[API] Failed to edit rejection notification message", {
              editError,
              messageId: approval.notification_message_id,
            });
          }
        }
      }
    }

    logger.info("[API] User rejected", {
      approvalId,
      userId: approval.user_id,
      reason: finalReasonText,
      reasonId,
      isPreset: !!presetReason,
      rejectedBy: req.user!.telegram_id,
    });

    // Emit dashboard event for real-time updates
    const adminAlias = req.user!.alias || "Dashboard Admin";
    emitApprovalProcessed(
      "rejected",
      approvalId,
      approval.user_id,
      user?.alias || "Unknown",
      adminAlias,
      dashboardSource(req.user!.id, adminAlias),
      finalReasonText
    ).catch((error) => {
      logger.error("[API] Failed to emit rejection event", { error });
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error rejecting user", { error });
    res.status(500).json({ error: "Failed to reject user" });
  }
});

export default router;
