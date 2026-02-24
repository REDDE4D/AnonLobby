/**
 * Moderation Routes
 * Handles approvals, flags, and moderation actions
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireMod, requireAdmin, canModerateUser } from "../middleware/roleMiddleware";
import { queryMany, queryOne, query } from "../../db";
import {
  getAllPendingApprovals,
  getPendingApproval,
  updateApprovalStatus,
  approveUserWithCapacityCheck,
} from "../../bot/services/approvalService";
import { getUserById, getUserByTelegramId, getUserByAlias, getUserByUsername, getRecipientsForRelay, invalidateRecipientCache, tempBanUser } from "../../bot/services/user";
import { getDashboardBot } from "../index";
import { getMessagesByIds, getFileDataForMessage } from "../../bot/services/mediaService";
import { config } from "../../utils/config";
import {
  getActiveRejectionReasons,
  getAllRejectionReasons,
  trackRejectionReasonUsage,
  getRejectionReasonById,
  createRejectionReason,
  updateRejectionReason,
  toggleRejectionReasonStatus,
  deleteRejectionReason,
  getRejectionReasonStats,
  getUnmappedCustomReasons,
  computeSimilaritySuggestions,
  mapCustomReasonToPreset,
} from "../../bot/services/rejectionReasonService";
import {
  issueWarning,
  issueBan,
  getActiveWarningsCount,
} from "../../bot/services/moderationService";
import { banUser } from "../../bot/services/user";
import {
  sendWarningNotification,
  sendWarningLobbyNotification,
  sendBanNotification,
  sendBanLobbyNotification,
} from "../../bot/services/moderationNotificationService";
import { escapeHtml } from "../../utils/telegram";
import { getRankEmoji } from "../../bot/services/rankService";
import {
  relayInitialMediaToLobby,
  sendApprovalWelcomeMessage,
} from "../../bot/handlers/callbacks/shared/mediaRelay";
import {
  getBlockedMedia,
  blockMedia,
  unblockMedia,
} from "../../bot/services/blockedMediaService";
import { LRUCache } from "lru-cache";
import https from "https";
import http from "http";
import {
  emitApprovalProcessed,
  emitFlagResolved,
  emitFlagDismissed,
  emitUserWarned,
  emitUserBanned,
  dashboardSource,
} from "../../events";

// Cache for Telegram file paths (10 min TTL)
// Shorter TTL reduces likelihood of serving stale paths that have expired at Telegram
const filePathCache = new LRUCache<string, string>({
  max: 500,
  ttl: 1000 * 60 * 10, // 10 minutes
});

const router = Router();

// All routes require authentication (session or API key) and moderator role
router.use(requireAuthOrApiKey);
router.use(requireMod);

/**
 * GET /api/moderation/approvals
 * Get pending approvals list
 */
router.get("/approvals", async (_req: Request, res: Response) => {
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
router.post("/approvals/:id/approve", async (req: Request, res: Response) => {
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
    const updated = await updateApprovalStatus(approvalId, "approved");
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
      if (approval.notification_message_id) {
        try {
          const adminAlias = req.user!.alias || "Dashboard Admin";
          await bot.telegram.editMessageText(
            config.adminGroupChatId,
            approval.notification_message_id,
            undefined,
            `✅ <b>Approved</b>\n\n` +
              `👤 <b>User:</b> ${escapeHtml(user.alias || "Not set")}\n` +
              `🆔 <b>User ID:</b> ${user.id}\n` +
              `📱 <b>Telegram ID:</b> ${user.telegram_id}\n\n` +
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
          await sendApprovalWelcomeMessage(bot.telegram, user.telegram_id);

          // Relay user's initial media to the lobby
          const messageIds = JSON.parse(approval.message_ids) as number[];
          const messages = await getMessagesByIds(messageIds);

          if (messages.length > 0) {
            const recipients = await getRecipientsForRelay(user.id);
            const rankEmoji = getRankEmoji(user.reputation);

            await relayInitialMediaToLobby(
              bot.telegram,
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
router.post("/approvals/:id/reject", async (req: Request, res: Response) => {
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
    const updated = await updateApprovalStatus(approvalId, "rejected");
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
          ? `❌ Your membership application was rejected.\n\nReason: ${finalReasonText}`
          : "❌ Your membership application was rejected.";
        await bot.telegram.sendMessage(user.telegram_id, message);
      } catch (telegramError) {
        logger.warn("[API] Failed to send rejection notification", { telegramError });
      }

      // Edit admin group notification message
      if (approval.notification_message_id) {
        try {
          const adminAlias = req.user!.alias || "Dashboard Admin";
          await bot.telegram.editMessageText(
            config.adminGroupChatId,
            approval.notification_message_id,
            undefined,
            `❌ <b>Rejected</b>\n\n` +
              `👤 <b>User:</b> ${escapeHtml(user.alias || "Not set")}\n` +
              `🆔 <b>User ID:</b> ${user.id}\n` +
              `📱 <b>Telegram ID:</b> ${user.telegram_id}\n` +
              (finalReasonText ? `📝 <b>Reason:</b> ${escapeHtml(finalReasonText)}\n` : "") +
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

/**
 * GET /api/moderation/flags
 * Get open flags
 */
router.get("/flags", async (req: Request, res: Response) => {
  try {
    const status = (req.query.status as string) || "open";
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);

    const flags = await queryMany<any>(
      `SELECT f.*,
              u1.alias as reporter_alias,
              u2.alias as flagged_alias,
              m.sender_user_id as flagged_user_id,
              m.type as message_type,
              m.caption as message_caption,
              m.file_id as message_file_id,
              m.created_at as message_created_at,
              fi.file_id as telegram_file_id,
              fi.mime_type as file_type,
              fi.width as file_width,
              fi.height as file_height,
              fi.duration as file_duration,
              fi.file_size as file_size,
              fi.mime_type as mime_type
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       LEFT JOIN files fi ON m.file_id = fi.id
       WHERE f.status = $1
       ORDER BY f.created_at DESC
       LIMIT $2`,
      [status, limit]
    );

    res.json({
      flags: flags.map((f) => ({
        id: f.id,
        reporterUserId: f.flagged_by_user_id,
        reporterAlias: f.reporter_alias,
        flaggedUserId: f.flagged_user_id,
        flaggedAlias: f.flagged_alias,
        messageId: f.message_id,
        reason: f.reason,
        status: f.status,
        createdAt: f.created_at,
        resolvedAt: f.resolved_at,
        // Flagged message content
        message: {
          type: f.message_type,
          caption: f.message_caption,
          createdAt: f.message_created_at,
          fileId: f.telegram_file_id,
          fileType: f.file_type,
          width: f.file_width,
          height: f.file_height,
          duration: f.file_duration,
          fileSize: f.file_size,
          mimeType: f.mime_type,
        },
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting flags", { error });
    res.status(500).json({ error: "Failed to get flags" });
  }
});

/**
 * POST /api/moderation/flags/:id/resolve
 * Resolve a flag
 */
router.post("/flags/:id/resolve", async (req: Request, res: Response) => {
  try {
    const flagId = parseInt(req.params.id);
    const { resolution } = req.body;

    if (isNaN(flagId)) {
      res.status(400).json({ error: "Invalid flag ID" });
      return;
    }

    // Get flag with all needed data for notification update
    const flag = await queryOne<any>(
      `SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`,
      [flagId]
    );

    if (!flag) {
      res.status(404).json({ error: "Flag not found" });
      return;
    }

    if (flag.status !== "open") {
      res.status(400).json({ error: "Flag already resolved" });
      return;
    }

    // Get user info with fallbacks for API key auth (user may not exist in this bot's database)
    const resolvedByUserId = req.user?.id || null;
    const adminAlias = req.user?.alias || "Dashboard Admin";

    await query(
      `UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`,
      [resolution || "Resolved via dashboard", resolvedByUserId, flagId]
    );

    // Edit admin group notification message
    const bot = getDashboardBot();
    const resolvedMessage =
      `✅ <b>Flag Resolved</b>\n\n` +
      `<b>Flag ID:</b> #${flagId}\n` +
      `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
      `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
      `<b>Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
      `<b>Action:</b> ${escapeHtml(resolution || "Resolved")}\n` +
      `<b>Resolved by:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}`;

    if (bot && flag.notification_message_id) {
      try {
        await bot.telegram.editMessageText(
          config.adminGroupChatId,
          flag.notification_message_id,
          undefined,
          resolvedMessage,
          { parse_mode: "HTML" }
        );
        logger.info("[API] Successfully edited flag notification message", {
          flagId,
          messageId: flag.notification_message_id,
        });
      } catch (editError: any) {
        logger.warn("[API] Failed to edit flag notification message, sending new message", {
          editError: editError?.message || editError,
          errorCode: editError?.response?.error_code,
          messageId: flag.notification_message_id,
        });
        // Fallback: Send a new message if edit fails
        try {
          await bot.telegram.sendMessage(config.adminGroupChatId, resolvedMessage, {
            parse_mode: "HTML",
          });
        } catch (sendError) {
          logger.error("[API] Failed to send fallback flag resolution message", { sendError });
        }
      }
    } else if (bot) {
      // No notification_message_id stored, send a new message
      logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
      try {
        await bot.telegram.sendMessage(config.adminGroupChatId, resolvedMessage, {
          parse_mode: "HTML",
        });
      } catch (sendError) {
        logger.error("[API] Failed to send flag resolution message", { sendError });
      }
    }

    logger.info("[API] Flag resolved", {
      flagId,
      resolution,
      resolvedBy: req.user?.telegram_id || "dashboard",
    });

    // Emit dashboard event for real-time updates
    emitFlagResolved(
      flagId,
      resolution || "Resolved via dashboard",
      adminAlias,
      dashboardSource(resolvedByUserId || 0, adminAlias)
    ).catch((error) => {
      logger.error("[API] Failed to emit flag resolved event", { error });
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error resolving flag", { error });
    res.status(500).json({ error: "Failed to resolve flag" });
  }
});

/**
 * POST /api/moderation/flags/:id/dismiss
 * Dismiss a flag
 */
router.post("/flags/:id/dismiss", async (req: Request, res: Response) => {
  try {
    const flagId = parseInt(req.params.id);

    if (isNaN(flagId)) {
      res.status(400).json({ error: "Invalid flag ID" });
      return;
    }

    // Get flag with all needed data for notification update
    const flag = await queryOne<any>(
      `SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`,
      [flagId]
    );

    if (!flag) {
      res.status(404).json({ error: "Flag not found" });
      return;
    }

    if (flag.status !== "open") {
      res.status(400).json({ error: "Flag already resolved" });
      return;
    }

    // Get user info with fallbacks for API key auth (user may not exist in this bot's database)
    const dismissedByUserId = req.user?.id || null;
    const adminAlias = req.user?.alias || "Dashboard Admin";

    await query(
      `UPDATE flags
       SET status = 'dismissed',
           resolution = 'Dismissed via dashboard',
           resolved_by_user_id = $1,
           resolved_at = NOW()
       WHERE id = $2`,
      [dismissedByUserId, flagId]
    );

    // Edit admin group notification message
    const bot = getDashboardBot();
    const dismissedMessage =
      `✅ <b>Flag Dismissed</b>\n\n` +
      `<b>Flag ID:</b> #${flagId}\n` +
      `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
      `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
      `<b>Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
      `<b>Action:</b> Dismissed\n` +
      `<b>Dismissed by:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}`;

    if (bot && flag.notification_message_id) {
      try {
        await bot.telegram.editMessageText(
          config.adminGroupChatId,
          flag.notification_message_id,
          undefined,
          dismissedMessage,
          { parse_mode: "HTML" }
        );
        logger.info("[API] Successfully edited flag notification message", {
          flagId,
          messageId: flag.notification_message_id,
        });
      } catch (editError: any) {
        logger.warn("[API] Failed to edit flag notification message, sending new message", {
          editError: editError?.message || editError,
          errorCode: editError?.response?.error_code,
          messageId: flag.notification_message_id,
        });
        // Fallback: Send a new message if edit fails
        try {
          await bot.telegram.sendMessage(config.adminGroupChatId, dismissedMessage, {
            parse_mode: "HTML",
          });
        } catch (sendError) {
          logger.error("[API] Failed to send fallback flag dismissal message", { sendError });
        }
      }
    } else if (bot) {
      // No notification_message_id stored, send a new message
      logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
      try {
        await bot.telegram.sendMessage(config.adminGroupChatId, dismissedMessage, {
          parse_mode: "HTML",
        });
      } catch (sendError) {
        logger.error("[API] Failed to send flag dismissal message", { sendError });
      }
    }

    logger.info("[API] Flag dismissed", {
      flagId,
      dismissedBy: req.user?.telegram_id || "dashboard",
    });

    // Emit dashboard event for real-time updates
    emitFlagDismissed(
      flagId,
      adminAlias,
      dashboardSource(dismissedByUserId || 0, adminAlias)
    ).catch((error) => {
      logger.error("[API] Failed to emit flag dismissed event", { error });
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error dismissing flag", { error });
    res.status(500).json({ error: "Failed to dismiss flag" });
  }
});

/**
 * POST /api/moderation/flags/:id/warn
 * Issue a warning to the flagged user
 */
router.post("/flags/:id/warn", async (req: Request, res: Response) => {
  try {
    const flagId = parseInt(req.params.id);
    const { reason } = req.body;

    if (isNaN(flagId)) {
      res.status(400).json({ error: "Invalid flag ID" });
      return;
    }

    // Warn requires user context for moderation record
    if (!req.user) {
      res.status(401).json({ error: "Authentication required for this action" });
      return;
    }

    // Get flag with all needed data
    const flag = await queryOne<any>(
      `SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`,
      [flagId]
    );

    if (!flag) {
      res.status(404).json({ error: "Flag not found" });
      return;
    }

    if (flag.status !== "open") {
      res.status(400).json({ error: "Flag already resolved" });
      return;
    }

    if (!flag.sender_user_id) {
      res.status(400).json({ error: "Cannot find user to warn" });
      return;
    }

    // Get the target user
    const targetUser = await getUserById(flag.sender_user_id);
    if (!targetUser) {
      res.status(404).json({ error: "Target user not found" });
      return;
    }

    const warnReason = reason || "Content flagged as inappropriate";

    // Issue the warning
    const { warning, autoBanned } = await issueWarning(
      targetUser.id,
      req.user!.id,
      warnReason
    );

    const warningCount = await getActiveWarningsCount(targetUser.id);

    // Update flag status
    await query(
      `UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`,
      [`Warning issued: ${warnReason}`, req.user!.id, flagId]
    );

    // Delete flagged message from all recipients (fire-and-forget)
    const { enqueueFlaggedMessageDeletion } = await import("../../bot/services/flagService");
    enqueueFlaggedMessageDeletion(flagId, req.user!.id, req.user!.alias || "Dashboard Admin", warnReason)
      .catch(err => logger.error("[API] Flag message deletion failed", { err, flagId }));

    // Send notifications via bot
    const bot = getDashboardBot();
    if (bot) {
      // Notify target user
      await sendWarningNotification(
        bot.telegram,
        targetUser,
        req.user!,
        warnReason,
        warning.id,
        autoBanned
      );

      // Send notification to lobby
      await sendWarningLobbyNotification(
        targetUser.alias || "Unknown",
        req.user!,
        warnReason,
        warningCount,
        autoBanned
      );

      // Edit admin group notification message
      const adminAlias = req.user!.alias || "Dashboard Admin";
      const resolvedMessage =
        `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
        `<b>Flag ID:</b> #${flagId}\n` +
        `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
        `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
        `<b>Flag Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
        `<b>Action:</b> Warning issued\n` +
        `<b>Warning Reason:</b> ${escapeHtml(warnReason)}\n` +
        `<b>Warnings:</b> ${warningCount}/3\n` +
        `<b>Moderator:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
        `<b>Date:</b> ${new Date().toLocaleString()}` +
        (autoBanned ? `\n\n🚫 <b>User was permanently banned for accumulating 3 warnings</b>` : ``);

      if (flag.notification_message_id) {
        try {
          await bot.telegram.editMessageText(
            config.adminGroupChatId,
            flag.notification_message_id,
            undefined,
            resolvedMessage,
            { parse_mode: "HTML" }
          );
          logger.info("[API] Successfully edited flag notification message", {
            flagId,
            messageId: flag.notification_message_id,
          });
        } catch (editError: any) {
          const errorCode = editError?.response?.error_code;
          const errorDesc = editError?.response?.description || '';
          logger.warn("[API] Failed to edit flag notification message, sending new message", {
            editError: errorDesc,
            errorCode,
            messageId: flag.notification_message_id,
            flagId,
          });

          // Fallback: Send a new message if edit fails (message too old or deleted)
          try {
            await bot.telegram.sendMessage(
              config.adminGroupChatId,
              resolvedMessage,
              {
                parse_mode: "HTML",
                message_thread_id: config.flagTopicId ? config.flagTopicId : undefined,
              }
            );
          } catch (sendError) {
            logger.error("[API] Failed to send fallback flag resolution message", {
              sendError,
              flagId,
            });
          }
        }
      } else {
        // No notification_message_id stored, send a new message
        logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
        try {
          await bot.telegram.sendMessage(
            config.adminGroupChatId,
            resolvedMessage,
            {
              parse_mode: "HTML",
              message_thread_id: config.flagTopicId ? config.flagTopicId : undefined,
            }
          );
        } catch (sendError) {
          logger.error("[API] Failed to send flag resolution message", {
            sendError,
            flagId,
          });
        }
      }
    }

    logger.info("[API] Flag resolved with warning", {
      flagId,
      targetUserId: targetUser.id,
      warningId: warning.id,
      autoBanned,
      warningCount,
      issuedBy: req.user!.telegram_id,
    });

    // Emit dashboard events for real-time updates
    const adminAlias = req.user!.alias || "Dashboard Admin";

    // Emit flag resolved event
    emitFlagResolved(
      flagId,
      `Warning issued: ${warnReason}`,
      adminAlias,
      dashboardSource(req.user!.id, adminAlias)
    ).catch((error) => {
      logger.error("[API] Failed to emit flag resolved event", { error });
    });

    // Emit user warned event
    emitUserWarned(
      targetUser.id,
      targetUser.alias || "Unknown",
      adminAlias,
      warnReason,
      warningCount,
      dashboardSource(req.user!.id, adminAlias)
    ).catch((error) => {
      logger.error("[API] Failed to emit user warned event", { error });
    });

    res.json({
      success: true,
      warningId: warning.id,
      warningCount,
      autoBanned,
    });
  } catch (error) {
    logger.error("[API] Error warning user from flag", { error });
    res.status(500).json({ error: "Failed to issue warning" });
  }
});

/**
 * POST /api/moderation/flags/:id/ban
 * Ban the flagged user
 */
router.post("/flags/:id/ban", async (req: Request, res: Response) => {
  try {
    const flagId = parseInt(req.params.id);
    const { reason } = req.body;

    if (isNaN(flagId)) {
      res.status(400).json({ error: "Invalid flag ID" });
      return;
    }

    // Ban requires user context for moderation record
    if (!req.user) {
      res.status(401).json({ error: "Authentication required for this action" });
      return;
    }

    // Get flag with all needed data
    const flag = await queryOne<any>(
      `SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`,
      [flagId]
    );

    if (!flag) {
      res.status(404).json({ error: "Flag not found" });
      return;
    }

    if (flag.status !== "open") {
      res.status(400).json({ error: "Flag already resolved" });
      return;
    }

    if (!flag.sender_user_id) {
      res.status(400).json({ error: "Cannot find user to ban" });
      return;
    }

    // Get the target user
    const targetUser = await getUserById(flag.sender_user_id);
    if (!targetUser) {
      res.status(404).json({ error: "Target user not found" });
      return;
    }

    const banReason = reason || "Content flagged as inappropriate - banned";

    // Issue the ban
    await issueBan(targetUser.id, req.user!.id, banReason);
    await banUser(targetUser.id, banReason);

    // Update flag status
    await query(
      `UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`,
      [`User banned: ${banReason}`, req.user!.id, flagId]
    );

    // Delete flagged message from all recipients (fire-and-forget)
    const { enqueueFlaggedMessageDeletion } = await import("../../bot/services/flagService");
    enqueueFlaggedMessageDeletion(flagId, req.user!.id, req.user!.alias || "Dashboard Admin", banReason)
      .catch(err => logger.error("[API] Flag message deletion failed", { err, flagId }));

    // Send notifications via bot
    const bot = getDashboardBot();
    if (bot) {
      // Notify target user
      await sendBanNotification(
        bot.telegram,
        targetUser,
        req.user!,
        banReason
      );

      // Send notification to lobby
      await sendBanLobbyNotification(
        targetUser.alias || "Unknown",
        req.user!,
        banReason
      );

      // Edit admin group notification message
      const adminAlias = req.user!.alias || "Dashboard Admin";
      const bannedMessage =
        `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
        `<b>Flag ID:</b> #${flagId}\n` +
        `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
        `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
        `<b>Flag Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
        `<b>Action:</b> User banned\n` +
        `<b>Ban Reason:</b> ${escapeHtml(banReason)}\n` +
        `<b>Moderator:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
        `<b>Date:</b> ${new Date().toLocaleString()}`;

      if (flag.notification_message_id) {
        try {
          await bot.telegram.editMessageText(
            config.adminGroupChatId,
            flag.notification_message_id,
            undefined,
            bannedMessage,
            { parse_mode: "HTML" }
          );
          logger.info("[API] Successfully edited flag notification message", {
            flagId,
            messageId: flag.notification_message_id,
          });
        } catch (editError: any) {
          logger.warn("[API] Failed to edit flag notification message, sending new message", {
            editError: editError?.message || editError,
            errorCode: editError?.response?.error_code,
            messageId: flag.notification_message_id,
          });
          // Fallback: Send a new message if edit fails
          try {
            await bot.telegram.sendMessage(config.adminGroupChatId, bannedMessage, {
              parse_mode: "HTML",
            });
          } catch (sendError) {
            logger.error("[API] Failed to send fallback flag ban message", { sendError });
          }
        }
      } else {
        // No notification_message_id stored, send a new message
        logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
        try {
          await bot.telegram.sendMessage(config.adminGroupChatId, bannedMessage, {
            parse_mode: "HTML",
          });
        } catch (sendError) {
          logger.error("[API] Failed to send flag ban message", { sendError });
        }
      }
    }

    logger.info("[API] Flag resolved with ban", {
      flagId,
      targetUserId: targetUser.id,
      banReason,
      issuedBy: req.user!.telegram_id,
    });

    // Emit dashboard events for real-time updates
    const adminAlias = req.user!.alias || "Dashboard Admin";

    // Emit flag resolved event
    emitFlagResolved(
      flagId,
      `User banned: ${banReason}`,
      adminAlias,
      dashboardSource(req.user!.id, adminAlias)
    ).catch((error) => {
      logger.error("[API] Failed to emit flag resolved event", { error });
    });

    // Emit user banned event
    emitUserBanned(
      targetUser.id,
      targetUser.alias || "Unknown",
      adminAlias,
      banReason,
      dashboardSource(req.user!.id, adminAlias)
    ).catch((error) => {
      logger.error("[API] Failed to emit user banned event", { error });
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error banning user from flag", { error });
    res.status(500).json({ error: "Failed to ban user" });
  }
});

/**
 * GET /api/moderation/actions
 * Get moderation actions with pagination, filtering, and sorting
 */
router.get("/actions", async (req: Request, res: Response) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);

    // Filtering
    const actionType = req.query.actionType as string | undefined;
    const moderatorId = req.query.moderatorId as string | undefined;
    const dateFrom = req.query.dateFrom as string | undefined;
    const dateTo = req.query.dateTo as string | undefined;
    const userSearch = req.query.userSearch as string | undefined;

    // Sorting - only allow specific fields
    const allowedSortFields = ["created_at", "type", "user_alias", "moderator_alias"];
    let sortField = "created_at";
    let sortDirection = "DESC";

    if (req.query.sortField && allowedSortFields.includes(req.query.sortField as string)) {
      sortField = req.query.sortField as string;
    }
    if (req.query.sortDirection === "asc" || req.query.sortDirection === "desc") {
      sortDirection = (req.query.sortDirection as string).toUpperCase();
    }

    // Build where conditions for each table
    const buildWhereConditions = (tableAlias: string, isDeleted: boolean = true) => {
      const conditions: string[] = [];
      const params: (string | number)[] = [];
      let paramIndex = 1;

      if (isDeleted) {
        conditions.push(`${tableAlias}.is_deleted = FALSE`);
      }

      if (dateFrom) {
        conditions.push(`${tableAlias}.created_at >= $${paramIndex}`);
        params.push(dateFrom);
        paramIndex++;
      }
      if (dateTo) {
        conditions.push(`${tableAlias}.created_at <= $${paramIndex}`);
        params.push(dateTo);
        paramIndex++;
      }
      if (moderatorId) {
        conditions.push(`${tableAlias}.issued_by_user_id = $${paramIndex}`);
        params.push(parseInt(moderatorId));
        paramIndex++;
      }

      return { conditions, params, paramIndex };
    };

    // Determine which tables to query based on action type filter
    const actionTypes = actionType ? [actionType] : ["warning", "kick", "ban", "mute"];

    // Build the union query dynamically
    const unionParts: string[] = [];
    const allParams: (string | number)[] = [];
    let globalParamIndex = 1;

    // Add user search params at the start (will be used by all subqueries)
    if (userSearch) {
      allParams.push(`%${userSearch}%`);
      globalParamIndex++;
    }

    for (const type of actionTypes) {
      const tableConfig: Record<string, { table: string; alias: string; hasIsDeleted: boolean }> = {
        warning: { table: "warnings", alias: "w", hasIsDeleted: true },
        kick: { table: "kicks", alias: "k", hasIsDeleted: true },
        ban: { table: "bans", alias: "b", hasIsDeleted: true },
        mute: { table: "mutes", alias: "mt", hasIsDeleted: false },
      };

      const config = tableConfig[type];
      if (!config) continue;

      const { conditions } = buildWhereConditions(config.alias, config.hasIsDeleted);

      // Handle date filters
      if (dateFrom) {
        conditions.push(`${config.alias}.created_at >= $${globalParamIndex}`);
        if (unionParts.length === 0) {
          allParams.push(dateFrom);
          globalParamIndex++;
        }
      }
      if (dateTo) {
        conditions.push(`${config.alias}.created_at <= $${globalParamIndex}`);
        if (unionParts.length === 0 || (unionParts.length > 0 && !allParams.includes(dateTo))) {
          allParams.push(dateTo);
          globalParamIndex++;
        }
      }
      if (moderatorId) {
        conditions.push(`${config.alias}.issued_by_user_id = $${globalParamIndex}`);
        if (unionParts.length === 0 || (unionParts.length > 0 && !allParams.includes(parseInt(moderatorId)))) {
          allParams.push(parseInt(moderatorId));
          globalParamIndex++;
        }
      }
      if (userSearch) {
        conditions.push(`u.alias ILIKE $1`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      unionParts.push(`
        SELECT
          '${type}' as type,
          ${config.alias}.id,
          ${config.alias}.user_id,
          u.alias as user_alias,
          ${config.alias}.reason,
          ${config.alias}.created_at,
          ${config.alias}.issued_by_user_id,
          m.alias as moderator_alias
        FROM ${config.table} ${config.alias}
        LEFT JOIN users u ON ${config.alias}.user_id = u.id
        LEFT JOIN users m ON ${config.alias}.issued_by_user_id = m.id
        ${whereClause}
      `);
    }

    if (unionParts.length === 0) {
      res.json({ actions: [], total: 0, hasMore: false });
      return;
    }

    // Count total
    const countQuery = `SELECT COUNT(*) FROM (${unionParts.join(" UNION ALL ")}) as combined`;
    const countResult = await queryOne<{ count: string }>(countQuery, allParams);
    const total = parseInt(countResult?.count || "0");

    // Main query with pagination
    const mainQuery = `
      SELECT * FROM (${unionParts.join(" UNION ALL ")}) as combined
      ORDER BY ${sortField} ${sortDirection}${sortField !== "created_at" ? ", created_at DESC" : ""} NULLS LAST
      LIMIT ${limit}
      OFFSET ${offset}
    `;

    const actions = await queryMany<any>(mainQuery, allParams);

    res.json({
      actions: actions.map((a) => ({
        type: a.type,
        id: a.id,
        uniqueId: `${a.type}-${a.id}`,
        userId: a.user_id,
        userAlias: a.user_alias,
        reason: a.reason,
        createdAt: a.created_at,
        moderatorId: a.issued_by_user_id,
        moderatorAlias: a.moderator_alias,
      })),
      total,
      hasMore: offset + actions.length < total,
    });
  } catch (error) {
    logger.error("[API] Error getting moderation actions", { error });
    res.status(500).json({ error: "Failed to get moderation actions" });
  }
});

/**
 * GET /api/moderation/moderators
 * Get list of moderators for filter dropdown
 */
router.get("/moderators", async (_req: Request, res: Response) => {
  try {
    const moderators = await queryMany<any>(`
      SELECT DISTINCT u.id, u.alias
      FROM users u
      WHERE u.role IN ('mod', 'admin')
      ORDER BY u.alias
    `);

    res.json({
      moderators: moderators.map((m) => ({
        id: m.id,
        alias: m.alias,
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting moderators", { error });
    res.status(500).json({ error: "Failed to get moderators" });
  }
});

/**
 * GET /api/moderation/rejection-reasons
 * Get rejection reasons (all for admin, active only for mods)
 */
router.get("/rejection-reasons", async (req: Request, res: Response) => {
  try {
    const includeAll = req.query.all === "true";
    const reasons = includeAll
      ? await getAllRejectionReasons()
      : await getActiveRejectionReasons();
    res.json({
      reasons: reasons.map((r) => ({
        id: r.id,
        text: r.reason_text,
        isActive: r.is_active,
        displayOrder: r.display_order,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting rejection reasons", { error });
    res.status(500).json({ error: "Failed to get rejection reasons" });
  }
});

/**
 * GET /api/moderation/rejection-reasons/stats
 * Get rejection reason usage statistics
 */
router.get(
  "/rejection-reasons/stats",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const stats = await getRejectionReasonStats();
      res.json({ stats });
    } catch (error) {
      logger.error("[API] Error getting rejection reason stats", { error });
      res.status(500).json({ error: "Failed to get stats" });
    }
  }
);

/**
 * GET /api/moderation/rejection-reasons/unmapped-custom
 * Get all unmapped custom rejection reasons with similarity suggestions
 */
router.get(
  "/rejection-reasons/unmapped-custom",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const [unmapped, allReasons] = await Promise.all([
        getUnmappedCustomReasons(),
        getAllRejectionReasons(),
      ]);

      const result = unmapped.map((custom) => ({
        reasonText: custom.reason_text,
        usageCount: custom.usage_count,
        firstUsedAt: custom.first_used_at,
        lastUsedAt: custom.last_used_at,
        suggestions: computeSimilaritySuggestions(custom.reason_text, allReasons),
      }));

      res.json({ unmappedReasons: result });
    } catch (error) {
      logger.error("[API] Error getting unmapped custom reasons", { error });
      res.status(500).json({ error: "Failed to get unmapped custom reasons" });
    }
  }
);

/**
 * POST /api/moderation/rejection-reasons/map-custom
 * Map all usage records of a custom reason text to a preset reason
 */
router.post(
  "/rejection-reasons/map-custom",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { customText, presetReasonId } = req.body;

      if (!customText || typeof customText !== "string") {
        res.status(400).json({ error: "customText is required" });
        return;
      }
      if (!presetReasonId || typeof presetReasonId !== "number") {
        res.status(400).json({ error: "presetReasonId is required" });
        return;
      }

      const updatedCount = await mapCustomReasonToPreset(
        customText,
        presetReasonId
      );

      logger.info("[API] Mapped custom rejection reason", {
        customText,
        presetReasonId,
        updatedCount,
        mappedBy: req.user?.telegram_id,
      });

      res.json({ success: true, updatedCount });
    } catch (error) {
      if ((error as Error).message === "Preset reason not found") {
        res.status(404).json({ error: "Preset reason not found" });
        return;
      }
      logger.error("[API] Error mapping custom rejection reason", { error });
      res.status(500).json({ error: "Failed to map custom rejection reason" });
    }
  }
);

/**
 * POST /api/moderation/rejection-reasons
 * Create a new rejection reason
 */
router.post(
  "/rejection-reasons",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { text } = req.body;
      if (!text) {
        res.status(400).json({ error: "Text is required" });
        return;
      }

      const adminTelegramId = req.user?.telegram_id ?? 0;
      const reason = await createRejectionReason(text, adminTelegramId);

      if (!reason) {
        res
          .status(400)
          .json({
            error:
              "Failed to create reason. Text must be 3-200 chars and max 10 active reasons.",
          });
        return;
      }

      res.json({
        id: reason.id,
        text: reason.reason_text,
        isActive: reason.is_active,
        displayOrder: reason.display_order,
        createdAt: reason.created_at,
        updatedAt: reason.updated_at,
      });
    } catch (error) {
      logger.error("[API] Error creating rejection reason", { error });
      res.status(500).json({ error: "Failed to create rejection reason" });
    }
  }
);

/**
 * PUT /api/moderation/rejection-reasons/:id
 * Update a rejection reason
 */
router.put(
  "/rejection-reasons/:id",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { text } = req.body;

      if (!text) {
        res.status(400).json({ error: "Text is required" });
        return;
      }

      const reason = await updateRejectionReason(Number(id), text);
      if (!reason) {
        res
          .status(400)
          .json({ error: "Failed to update. Text must be 3-200 chars." });
        return;
      }

      res.json({
        id: reason.id,
        text: reason.reason_text,
        isActive: reason.is_active,
        displayOrder: reason.display_order,
        createdAt: reason.created_at,
        updatedAt: reason.updated_at,
      });
    } catch (error) {
      logger.error("[API] Error updating rejection reason", { error });
      res.status(500).json({ error: "Failed to update rejection reason" });
    }
  }
);

/**
 * PATCH /api/moderation/rejection-reasons/:id/toggle
 * Toggle rejection reason active/inactive
 */
router.patch(
  "/rejection-reasons/:id/toggle",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const reason = await toggleRejectionReasonStatus(Number(id));

      if (!reason) {
        res
          .status(400)
          .json({
            error:
              "Failed to toggle. Reason not found or max 10 active limit reached.",
          });
        return;
      }

      res.json({
        id: reason.id,
        text: reason.reason_text,
        isActive: reason.is_active,
        displayOrder: reason.display_order,
        createdAt: reason.created_at,
        updatedAt: reason.updated_at,
      });
    } catch (error) {
      logger.error("[API] Error toggling rejection reason", { error });
      res.status(500).json({ error: "Failed to toggle rejection reason" });
    }
  }
);

/**
 * DELETE /api/moderation/rejection-reasons/:id
 * Delete a rejection reason (only if unused)
 */
router.delete(
  "/rejection-reasons/:id",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await deleteRejectionReason(Number(id));

      if (!deleted) {
        res
          .status(400)
          .json({
            error:
              "Cannot delete. Reason not found or has been used in rejections.",
          });
        return;
      }

      res.json({ success: true });
    } catch (error) {
      logger.error("[API] Error deleting rejection reason", { error });
      res.status(500).json({ error: "Failed to delete rejection reason" });
    }
  }
);

/**
 * GET /api/moderation/approvals/:id/media
 * Get media information for an approval's submission
 */
router.get("/approvals/:id/media", async (req: Request, res: Response) => {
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

    // Parse message_ids from JSON array
    let messageIds: number[] = [];
    try {
      messageIds = JSON.parse(approval.message_ids || "[]");
    } catch {
      messageIds = [];
    }

    if (messageIds.length === 0) {
      res.json({ media: [] });
      return;
    }

    // Fetch messages
    const messages = await getMessagesByIds(messageIds);

    // Get file data for each message
    const mediaItems = await Promise.all(
      messages.map(async (message) => {
        const fileData = await getFileDataForMessage(message);

        if (!fileData || !fileData.file_id) {
          return null;
        }

        return {
          id: message.id,
          type: message.type,
          caption: message.caption,
          fileId: fileData.file_id,
          fileUniqueId: fileData.file_unique_id,
          width: fileData.width,
          height: fileData.height,
          duration: fileData.duration,
          fileSize: fileData.file_size,
          mimeType: fileData.mime_type,
          fileName: fileData.file_name,
          thumbnail: fileData.thumbnail || fileData.thumb,
          createdAt: message.created_at,
        };
      })
    );

    // Filter out null items (text messages)
    const validMedia = mediaItems.filter((item) => item !== null);

    res.json({ media: validMedia });
  } catch (error) {
    logger.error("[API] Error getting approval media", { error });
    res.status(500).json({ error: "Failed to get approval media" });
  }
});

/**
 * Helper to get file path from Telegram, with caching
 * Returns the file path or throws an error
 */
async function getFilePathFromTelegram(
  bot: ReturnType<typeof getDashboardBot>,
  fileId: string,
  thumbnail: boolean,
  skipCache: boolean = false
): Promise<string> {
  const cacheKey = `${fileId}:${thumbnail}`;

  // Check cache first (unless skipping)
  if (!skipCache) {
    const cachedPath = filePathCache.get(cacheKey);
    if (cachedPath) {
      return cachedPath;
    }
  }

  // Get file info from Telegram
  logger.debug("[API] Fetching file from Telegram", { fileId, skipCache });
  const file = await bot!.telegram.getFile(fileId);
  const filePath = file.file_path;

  if (filePath) {
    filePathCache.set(cacheKey, filePath);
    logger.debug("[API] File path cached", { fileId, filePath });
  }

  if (!filePath) {
    throw new Error("File path not found");
  }

  return filePath;
}

/**
 * GET /api/moderation/media/:fileId
 * Proxy endpoint to fetch media from Telegram
 * Streams the file content to the client
 */
router.get("/media/:fileId", async (req: Request, res: Response) => {
  try {
    const { fileId } = req.params;
    const thumbnail = req.query.thumbnail === "true";

    // Log the incoming request for debugging
    logger.debug("[API] Media proxy request", { fileId, thumbnail });

    if (!fileId) {
      logger.warn("[API] Media request missing fileId");
      res.status(400).json({ error: "File ID required" });
      return;
    }

    const bot = getDashboardBot();
    if (!bot) {
      logger.error("[API] Bot service unavailable for media request");
      res.status(503).json({ error: "Bot service unavailable" });
      return;
    }

    const cacheKey = `${fileId}:${thumbnail}`;
    let filePath: string;

    try {
      filePath = await getFilePathFromTelegram(bot, fileId, thumbnail, false);
    } catch (telegramError: any) {
      logger.error("[API] Telegram getFile error", {
        fileId,
        errorCode: telegramError.response?.error_code,
        description: telegramError.response?.description,
        error: telegramError.message,
      });
      // Handle expired/invalid file IDs
      if (telegramError.response?.error_code === 400) {
        // Clear cache for this file
        filePathCache.delete(cacheKey);
        res.status(410).json({ error: "File no longer available" });
        return;
      }
      throw telegramError;
    }

    // Construct file URL based on configuration
    const telegramApiRoot = config.telegramApiRoot || "https://api.telegram.org";
    const isOfficialApi = telegramApiRoot === "https://api.telegram.org";

    // Self-hosted Bot API with TELEGRAM_LOCAL=1 returns absolute file paths
    // (e.g., /var/lib/telegram-bot-api/...) but disables the /file/ HTTP endpoint.
    // In this case, use telegramFilesRoot (nginx) to serve the files.
    let telegramFileUrl: string;
    if (isOfficialApi) {
      // Official API: https://api.telegram.org/file/bot<token>/<file_path>
      telegramFileUrl = `${telegramApiRoot}/file/bot${config.botToken}/${filePath}`;
    } else if (config.telegramFilesRoot && filePath.startsWith('/')) {
      // Self-hosted local mode with nginx: files served from telegramFilesRoot
      // nginx expects the full path including /var/lib/telegram-bot-api prefix
      telegramFileUrl = `${config.telegramFilesRoot}${filePath}`;
    } else if (filePath.startsWith('/')) {
      // Self-hosted API with absolute path (non-local mode): http://host:port/<absolute_path>
      telegramFileUrl = `${telegramApiRoot}${filePath}`;
    } else {
      // Self-hosted API with relative path (fallback)
      telegramFileUrl = `${telegramApiRoot}/file/bot${config.botToken}/${filePath}`;
    }

    // Set cache headers
    res.setHeader("Cache-Control", "public, max-age=3600"); // 1 hour

    // Determine content type from file extension
    const ext = filePath.split(".").pop()?.toLowerCase();
    const contentTypeMap: Record<string, string> = {
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
      gif: "image/gif",
      webp: "image/webp",
      mp4: "video/mp4",
      webm: "video/webm",
      ogg: "audio/ogg",
      oga: "audio/ogg",
      mp3: "audio/mpeg",
      m4a: "audio/mp4",
      pdf: "application/pdf",
    };

    if (ext && contentTypeMap[ext]) {
      res.setHeader("Content-Type", contentTypeMap[ext]);
    }

    // Stream file from Telegram to client
    const protocol = telegramFileUrl.startsWith("https") ? https : http;
    logger.debug("[API] Proxying media file", { fileId, url: telegramFileUrl.replace(config.botToken, "***") });

    const proxyReq = protocol.get(telegramFileUrl, (proxyRes) => {
      // Check for non-200 status from Telegram
      if (proxyRes.statusCode && proxyRes.statusCode >= 400) {
        logger.warn("[API] Telegram file fetch failed", {
          fileId,
          statusCode: proxyRes.statusCode,
        });

        // Clear cache on 404/410 - the file path may have expired
        // This ensures the next request will fetch a fresh path from Telegram
        if (proxyRes.statusCode === 404 || proxyRes.statusCode === 410) {
          filePathCache.delete(cacheKey);
          logger.debug("[API] Cleared stale file path from cache", { fileId, cacheKey });
        }

        if (!res.headersSent) {
          // Convert 404/410 from Telegram to 410 Gone (file expired/unavailable)
          if (proxyRes.statusCode === 404 || proxyRes.statusCode === 410) {
            res.status(410).json({ error: "File expired or no longer available" });
          } else {
            res.status(proxyRes.statusCode).json({ error: "Failed to fetch file from Telegram" });
          }
        }
        return;
      }

      // Forward relevant headers
      if (proxyRes.headers["content-length"]) {
        res.setHeader("Content-Length", proxyRes.headers["content-length"]);
      }
      if (proxyRes.headers["content-type"] && !res.getHeader("Content-Type")) {
        res.setHeader("Content-Type", proxyRes.headers["content-type"]);
      }

      res.status(proxyRes.statusCode || 200);
      proxyRes.pipe(res);
    });

    proxyReq.on("error", (proxyError) => {
      logger.error("[API] Error proxying media file", { proxyError, fileId });
      if (!res.headersSent) {
        res.status(502).json({ error: "Failed to fetch media" });
      }
    });

    // Handle client disconnect
    req.on("close", () => {
      proxyReq.destroy();
    });
  } catch (error) {
    logger.error("[API] Error getting media file", {
      error,
      fileId: req.params.fileId,
      message: (error as Error).message,
      stack: (error as Error).stack,
    });
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to get media file" });
    }
  }
});

/**
 * GET /api/moderation/media/:fileId/debug
 * Debug endpoint to check media file info without streaming
 */
router.get("/media/:fileId/debug", async (req: Request, res: Response) => {
  try {
    const { fileId } = req.params;

    const bot = getDashboardBot();
    if (!bot) {
      res.json({
        error: "Bot service unavailable",
        botAvailable: false,
      });
      return;
    }

    try {
      const file = await bot.telegram.getFile(fileId);
      const telegramApiRoot = config.telegramApiRoot || "https://api.telegram.org";
      const isOfficialApi = telegramApiRoot === "https://api.telegram.org";
      const filePath = file.file_path || "";

      // Construct URL same way as the actual endpoint
      let telegramFileUrl: string;
      if (isOfficialApi) {
        telegramFileUrl = `${telegramApiRoot}/file/bot***/${filePath}`;
      } else if (config.telegramFilesRoot && filePath.startsWith('/')) {
        telegramFileUrl = `${config.telegramFilesRoot}${filePath}`;
      } else if (filePath.startsWith('/')) {
        telegramFileUrl = `${telegramApiRoot}${filePath}`;
      } else {
        telegramFileUrl = `${telegramApiRoot}/file/bot***/${filePath}`;
      }

      res.json({
        botAvailable: true,
        fileId,
        filePath: file.file_path,
        fileSize: file.file_size,
        telegramApiRoot,
        telegramFilesRoot: config.telegramFilesRoot,
        isOfficialApi,
        constructedUrl: telegramFileUrl,
        success: true,
      });
    } catch (telegramError: any) {
      res.json({
        botAvailable: true,
        fileId,
        error: telegramError.message,
        errorCode: telegramError.response?.error_code,
        errorDescription: telegramError.response?.description,
        success: false,
      });
    }
  } catch (error) {
    res.status(500).json({
      error: "Debug endpoint error",
      message: (error as Error).message,
    });
  }
});

/**
 * GET /api/moderation/blocked-media
 * Get all currently blocked media
 */
router.get(
  "/blocked-media",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const blocked = await getBlockedMedia();
      res.json({
        media: blocked.map((m) => ({
          id: m.id,
          fileUniqueId: m.file_unique_id,
          blockedByUserId: m.blocked_by_user_id,
          blockedAt: m.blocked_at,
          reason: m.reason,
        })),
      });
    } catch (error) {
      logger.error("[API] Error getting blocked media", { error });
      res.status(500).json({ error: "Failed to get blocked media" });
    }
  }
);

/**
 * POST /api/moderation/blocked-media
 * Block a media file globally
 */
router.post(
  "/blocked-media",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { fileUniqueId, reason } = req.body;

      if (!fileUniqueId) {
        res.status(400).json({ error: "fileUniqueId is required" });
        return;
      }

      const adminId = req.user?.id ?? 0;
      const blocked = await blockMedia(fileUniqueId, adminId, reason);

      res.json({
        id: blocked.id,
        fileUniqueId: blocked.file_unique_id,
        blockedByUserId: blocked.blocked_by_user_id,
        blockedAt: blocked.blocked_at,
        reason: blocked.reason,
      });
    } catch (error) {
      logger.error("[API] Error blocking media", { error });
      res.status(500).json({ error: "Failed to block media" });
    }
  }
);

/**
 * DELETE /api/moderation/blocked-media/:id
 * Unblock a media file
 */
router.delete(
  "/blocked-media/:id",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;

      // Get the blocked media record to find the file_unique_id
      const record = await queryOne<{
        file_unique_id: string;
      }>(
        "SELECT file_unique_id FROM blocked_media WHERE id = $1 AND unblocked_at IS NULL",
        [Number(id)]
      );

      if (!record) {
        res.status(404).json({ error: "Blocked media record not found" });
        return;
      }

      const adminId = req.user?.id ?? 0;
      const unblocked = await unblockMedia(record.file_unique_id, adminId);

      if (!unblocked) {
        res.status(400).json({ error: "Media was not blocked" });
        return;
      }

      res.json({ success: true });
    } catch (error) {
      logger.error("[API] Error unblocking media", { error });
      res.status(500).json({ error: "Failed to unblock media" });
    }
  }
);

/**
 * POST /api/moderation/ban-by-identifier
 * Ban an existing user by alias, @username, or Telegram ID
 */
router.post(
  "/ban-by-identifier",
  requireAuthOrApiKey,
  requireMod,
  async (req: Request, res: Response) => {
    try {
      const { identifier, reason, durationHours } = req.body;

      if (!identifier || typeof identifier !== "string") {
        res.status(400).json({ error: "Identifier is required" });
        return;
      }

      const trimmed = identifier.trim();
      let user: any = null;

      // Resolve identifier to a user
      if (/^\d+$/.test(trimmed)) {
        // Numeric → Telegram ID
        user = await getUserByTelegramId(parseInt(trimmed));
      } else if (trimmed.startsWith("@")) {
        // @ prefix → username
        user = await getUserByUsername(trimmed.slice(1));
      } else {
        // Otherwise → alias
        user = await getUserByAlias(trimmed);
      }

      if (!user) {
        res.status(404).json({ error: "User not found" });
        return;
      }

      if (user.is_banned) {
        res.status(400).json({ error: "User is already banned" });
        return;
      }

      if (!canModerateUser(req.user!.role_id, user.role_id)) {
        res.status(403).json({ error: "Cannot ban users with equal or higher role" });
        return;
      }

      const banReason = reason || "Banned via dashboard";

      // Issue ban record + set flag
      await issueBan(user.id, req.user!.id, banReason);
      if (durationHours && durationHours > 0) {
        await tempBanUser(user.id, durationHours, banReason);
      } else {
        await banUser(user.id, banReason);
      }

      // Send notifications
      try {
        const bot = getDashboardBot();
        if (bot) {
          await sendBanNotification(bot.telegram, user, req.user!, banReason);
          await sendBanLobbyNotification(user.alias || trimmed, req.user!, banReason);
        }
      } catch (notifErr) {
        logger.warn("[API] Failed to send ban notifications", { error: notifErr });
      }

      // Invalidate recipient cache
      await invalidateRecipientCache();

      // Emit dashboard event
      await emitUserBanned(
        user.id,
        user.alias || trimmed,
        req.user!.alias || "Admin",
        banReason,
        dashboardSource(req.user!.id, req.user!.alias || "Admin")
      );

      logger.info("[API] User banned by identifier", {
        identifier: trimmed,
        userId: user.id,
        reason: banReason,
        durationHours,
        bannedBy: req.user!.telegram_id,
      });

      res.json({
        success: true,
        user: {
          id: user.id,
          alias: user.alias,
          telegramId: user.telegram_id,
          username: user.username,
        },
      });
    } catch (error) {
      logger.error("[API] Error banning by identifier", { error });
      res.status(500).json({ error: "Failed to ban user" });
    }
  }
);

/**
 * POST /api/moderation/preban
 * Preban a Telegram ID that hasn't joined yet (stored in archive)
 */
router.post(
  "/preban",
  requireAuthOrApiKey,
  requireMod,
  async (req: Request, res: Response) => {
    try {
      const { telegramId, reason } = req.body;

      if (!telegramId || typeof telegramId !== "number") {
        res.status(400).json({ error: "telegramId (number) is required" });
        return;
      }

      if (!reason || typeof reason !== "string") {
        res.status(400).json({ error: "reason is required" });
        return;
      }

      // Check if user already exists in active table
      const existing = await getUserByTelegramId(telegramId);
      if (existing) {
        res.status(400).json({
          error: "User already exists. Use the regular ban endpoint instead.",
          userId: existing.id,
        });
        return;
      }

      // Check if there's already an active preban
      const { findActivePreban, createPrebanArchive } = await import(
        "../../bot/services/userArchiveService"
      );
      const existingPreban = await findActivePreban(telegramId);
      if (existingPreban) {
        res.status(400).json({ error: "This Telegram ID is already prebanned" });
        return;
      }

      const archiveId = await createPrebanArchive(telegramId, reason, req.user!.id);

      if (!archiveId) {
        res.status(500).json({ error: "Failed to create preban record" });
        return;
      }

      logger.info("[API] User prebanned", {
        telegramId,
        reason,
        archiveId,
        bannedBy: req.user!.telegram_id,
      });

      res.json({
        success: true,
        archiveId,
        alias: `PreBanned_${telegramId}`,
      });
    } catch (error) {
      logger.error("[API] Error prebanning user", { error });
      res.status(500).json({ error: "Failed to preban user" });
    }
  }
);

export default router;
