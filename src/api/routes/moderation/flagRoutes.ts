// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Flag Routes
 * Handles flag listing, resolve, dismiss, warn, and ban actions
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { queryMany, queryOne, query } from "../../../db";
import { getUserById } from "../../../bot/services/user";
import { getDashboardBot } from "../../index";
import { config } from "../../../utils/config";
import * as dynamicSettings from '../../../utils/dynamicSettings';
import {
  issueWarning,
  issueBan,
  getActiveWarningsCount,
} from "../../../bot/services/moderationService";
import { banUser } from "../../../bot/services/user";
import {
  sendWarningNotification,
  sendWarningLobbyNotification,
  sendBanNotification,
  sendBanLobbyNotification,
} from "../../../bot/services/moderationNotificationService";
import { escapeHtml } from "../../../utils/telegram";
import {
  emitFlagResolved,
  emitFlagDismissed,
  emitUserWarned,
  emitUserBanned,
  dashboardSource,
} from "../../../events";

const router = Router({ mergeParams: true });

/**
 * GET /api/moderation/flags
 * Get open flags
 */
router.get("/", async (req: Request, res: Response) => {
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
router.post("/:id/resolve", async (req: Request, res: Response) => {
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
      `\u2705 <b>Flag Resolved</b>\n\n` +
      `<b>Flag ID:</b> #${flagId}\n` +
      `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
      `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
      `<b>Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
      `<b>Action:</b> ${escapeHtml(resolution || "Resolved")}\n` +
      `<b>Resolved by:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}`;

    const adminGroupChatIdForResolve = dynamicSettings.getAdminGroupChatId();
    if (bot && adminGroupChatIdForResolve && flag.notification_message_id) {
      try {
        await bot.api.editMessageText(
          adminGroupChatIdForResolve,
          flag.notification_message_id,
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
          await bot.api.sendMessage(adminGroupChatIdForResolve, resolvedMessage, {
            parse_mode: "HTML",
          });
        } catch (sendError) {
          logger.error("[API] Failed to send fallback flag resolution message", { sendError });
        }
      }
    } else if (bot && adminGroupChatIdForResolve) {
      // No notification_message_id stored, send a new message
      logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
      try {
        await bot.api.sendMessage(adminGroupChatIdForResolve, resolvedMessage, {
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
router.post("/:id/dismiss", async (req: Request, res: Response) => {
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
      `\u2705 <b>Flag Dismissed</b>\n\n` +
      `<b>Flag ID:</b> #${flagId}\n` +
      `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
      `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
      `<b>Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
      `<b>Action:</b> Dismissed\n` +
      `<b>Dismissed by:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}`;

    const adminGroupChatIdForDismiss = dynamicSettings.getAdminGroupChatId();
    if (bot && adminGroupChatIdForDismiss && flag.notification_message_id) {
      try {
        await bot.api.editMessageText(
          adminGroupChatIdForDismiss,
          flag.notification_message_id,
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
          await bot.api.sendMessage(adminGroupChatIdForDismiss, dismissedMessage, {
            parse_mode: "HTML",
          });
        } catch (sendError) {
          logger.error("[API] Failed to send fallback flag dismissal message", { sendError });
        }
      }
    } else if (bot && adminGroupChatIdForDismiss) {
      // No notification_message_id stored, send a new message
      logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
      try {
        await bot.api.sendMessage(adminGroupChatIdForDismiss, dismissedMessage, {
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
router.post("/:id/warn", async (req: Request, res: Response) => {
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

    // Issue the warning (pass messageId for auto-ban evidence)
    const { warning, autoBanned } = await issueWarning(
      targetUser.id,
      req.user!.id,
      warnReason,
      flag.message_id
    );

    const warningCount = await getActiveWarningsCount(targetUser.id);

    // Capture evidence before message deletion
    const { captureEvidence } = await import("../../../bot/services/evidenceService");
    await captureEvidence({ warningId: warning.id, flagId, messageId: flag.message_id });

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
    const { enqueueFlaggedMessageDeletion } = await import("../../../bot/services/flagService");
    enqueueFlaggedMessageDeletion(flagId, req.user!.id, req.user!.alias || "Dashboard Admin", warnReason)
      .catch(err => logger.error("[API] Flag message deletion failed", { err, flagId }));

    // Send notifications via bot
    const bot = getDashboardBot();
    if (bot) {
      // Notify target user
      await sendWarningNotification(
        bot.api,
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
        `\u26a0\ufe0f <b>Flag Resolved - Warning Issued</b>\n\n` +
        `<b>Flag ID:</b> #${flagId}\n` +
        `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
        `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
        `<b>Flag Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
        `<b>Action:</b> Warning issued\n` +
        `<b>Warning Reason:</b> ${escapeHtml(warnReason)}\n` +
        `<b>Warnings:</b> ${warningCount}/3\n` +
        `<b>Moderator:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
        `<b>Date:</b> ${new Date().toLocaleString()}` +
        (autoBanned ? `\n\n\ud83d\udeab <b>User was permanently banned for accumulating 3 warnings</b>` : ``);

      const adminGroupChatIdForWarn = dynamicSettings.getAdminGroupChatId();
      if (adminGroupChatIdForWarn && flag.notification_message_id) {
        try {
          await bot.api.editMessageText(
            adminGroupChatIdForWarn,
            flag.notification_message_id,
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
            await bot.api.sendMessage(
              adminGroupChatIdForWarn,
              resolvedMessage,
              {
                parse_mode: "HTML",
                message_thread_id: dynamicSettings.getFlagTopicId() ? parseInt(dynamicSettings.getFlagTopicId()!, 10) : undefined,
              }
            );
          } catch (sendError) {
            logger.error("[API] Failed to send fallback flag resolution message", {
              sendError,
              flagId,
            });
          }
        }
      } else if (adminGroupChatIdForWarn) {
        // No notification_message_id stored, send a new message
        logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
        try {
          await bot.api.sendMessage(
            adminGroupChatIdForWarn,
            resolvedMessage,
            {
              parse_mode: "HTML",
              message_thread_id: dynamicSettings.getFlagTopicId() ? parseInt(dynamicSettings.getFlagTopicId()!, 10) : undefined,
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
router.post("/:id/ban", async (req: Request, res: Response) => {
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
    const ban = await issueBan(targetUser.id, req.user!.id, banReason);
    await banUser(targetUser.id, banReason);

    // Capture evidence before message deletion
    const { captureEvidence: captureBanEv } = await import("../../../bot/services/evidenceService");
    await captureBanEv({ banId: ban.id, flagId, messageId: flag.message_id });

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
    const { enqueueFlaggedMessageDeletion } = await import("../../../bot/services/flagService");
    enqueueFlaggedMessageDeletion(flagId, req.user!.id, req.user!.alias || "Dashboard Admin", banReason)
      .catch(err => logger.error("[API] Flag message deletion failed", { err, flagId }));

    // Send notifications via bot
    const bot = getDashboardBot();
    if (bot) {
      // Notify target user
      await sendBanNotification(
        bot.api,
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
        `\ud83d\udeab <b>Flag Resolved - User Banned</b>\n\n` +
        `<b>Flag ID:</b> #${flagId}\n` +
        `<b>Flagged by:</b> ${escapeHtml(flag.reporter_alias || "Unknown")}\n` +
        `<b>Sender:</b> ${escapeHtml(flag.sender_alias || "Unknown")}\n` +
        `<b>Flag Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
        `<b>Action:</b> User banned\n` +
        `<b>Ban Reason:</b> ${escapeHtml(banReason)}\n` +
        `<b>Moderator:</b> Dashboard (${escapeHtml(adminAlias)})\n` +
        `<b>Date:</b> ${new Date().toLocaleString()}`;

      const adminGroupChatIdForBan = dynamicSettings.getAdminGroupChatId();
      if (adminGroupChatIdForBan && flag.notification_message_id) {
        try {
          await bot.api.editMessageText(
            adminGroupChatIdForBan,
            flag.notification_message_id,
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
            await bot.api.sendMessage(adminGroupChatIdForBan, bannedMessage, {
              parse_mode: "HTML",
            });
          } catch (sendError) {
            logger.error("[API] Failed to send fallback flag ban message", { sendError });
          }
        }
      } else if (adminGroupChatIdForBan) {
        // No notification_message_id stored, send a new message
        logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
        try {
          await bot.api.sendMessage(adminGroupChatIdForBan, bannedMessage, {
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

export default router;
