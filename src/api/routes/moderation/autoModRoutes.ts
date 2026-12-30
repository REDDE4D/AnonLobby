// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Auto-Moderation Routes
 * Handles ban-by-identifier and preban endpoints
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { requireAuthOrApiKey } from "../../middleware/authMiddleware";
import { requireMod, canModerateUser } from "../../middleware/roleMiddleware";
import { getUserByTelegramId, getUserByAlias, getUserByUsername, invalidateRecipientCache, tempBanUser } from "../../../bot/services/user";
import { getDashboardBot } from "../../index";
import {
  issueBan,
} from "../../../bot/services/moderationService";
import { banUser } from "../../../bot/services/user";
import {
  sendBanNotification,
  sendBanLobbyNotification,
} from "../../../bot/services/moderationNotificationService";
import {
  emitUserBanned,
  dashboardSource,
} from "../../../events";

const router = Router({ mergeParams: true });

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
        // Numeric -> Telegram ID
        user = await getUserByTelegramId(parseInt(trimmed));
      } else if (trimmed.startsWith("@")) {
        // @ prefix -> username
        user = await getUserByUsername(trimmed.slice(1));
      } else {
        // Otherwise -> alias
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
          await sendBanNotification(bot.api, user, req.user!, banReason);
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
        "../../../bot/services/userArchiveService"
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
