// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User Relations Routes
 * Routes for user relationships and related data: blocks, flags, approval-history,
 * telegram-info, introduction, removals, archives
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { getUserById } from "../../../bot/services/user";
import { queryOne, queryMany } from "../../../db";
import { getDashboardBot } from "../../index";
import { config } from "../../../utils/config";
import * as dynamicSettings from "../../../utils/dynamicSettings";

const router = Router({ mergeParams: true });

/**
 * GET /api/users/:id/blocks
 * Get block relationships for a user
 */
router.get("/:id/blocks", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Get users this person blocks and users who block them
    const blockedByRows = await queryMany(
      `SELECT b.blocked_user_id, u.alias, u.telegram_id
       FROM blocks b
       JOIN users u ON u.id = b.blocked_user_id
       WHERE b.blocker_user_id = $1`,
      [userId]
    );

    const blockingRows = await queryMany(
      `SELECT b.blocker_user_id, u.alias, u.telegram_id
       FROM blocks b
       JOIN users u ON u.id = b.blocker_user_id
       WHERE b.blocked_user_id = $1`,
      [userId]
    );

    res.json({
      blocking: blockedByRows.map((r: any) => ({
        userId: r.blocked_user_id,
        alias: r.alias,
        telegramId: r.telegram_id,
      })),
      blockedBy: blockingRows.map((r: any) => ({
        userId: r.blocker_user_id,
        alias: r.alias,
        telegramId: r.telegram_id,
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting user blocks", { error });
    res.status(500).json({ error: "Failed to get user blocks" });
  }
});

/**
 * GET /api/users/:id/flags
 * Get flags created by and against a user
 */
router.get("/:id/flags", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Flags created by this user
    const flagsCreated = await queryMany(
      `SELECT f.id, f.status, f.reason, f.resolution, f.created_at, f.resolved_at,
              u.alias as flagged_alias
       FROM flags f
       LEFT JOIN messages m ON m.id = f.message_id
       LEFT JOIN users u ON u.id = m.sender_user_id
       WHERE f.flagged_by_user_id = $1
       ORDER BY f.created_at DESC
       LIMIT 50`,
      [userId]
    );

    // Flags against this user (user is the sender of the flagged message)
    const flagsAgainst = await queryMany(
      `SELECT f.id, f.status, f.reason, f.resolution, f.created_at, f.resolved_at,
              u.alias as reporter_alias
       FROM flags f
       LEFT JOIN messages m ON m.id = f.message_id
       LEFT JOIN users u ON u.id = f.flagged_by_user_id
       WHERE m.sender_user_id = $1
       ORDER BY f.created_at DESC
       LIMIT 50`,
      [userId]
    );

    res.json({
      flagsCreated: flagsCreated.map((f: any) => ({
        id: f.id,
        status: f.status,
        reason: f.reason,
        resolution: f.resolution,
        flaggedAlias: f.flagged_alias,
        createdAt: f.created_at,
        resolvedAt: f.resolved_at,
      })),
      flagsAgainst: flagsAgainst.map((f: any) => ({
        id: f.id,
        status: f.status,
        reason: f.reason,
        resolution: f.resolution,
        reporterAlias: f.reporter_alias,
        createdAt: f.created_at,
        resolvedAt: f.resolved_at,
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting user flags", { error });
    res.status(500).json({ error: "Failed to get user flags" });
  }
});

/**
 * GET /api/users/:id/approval-history
 * Get approval history for a user
 */
router.get("/:id/approval-history", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const approvals = await queryMany(
      `SELECT pa.id, pa.status, pa.introduction_text, pa.created_at, pa.updated_at,
              pa.reviewed_by_admin_id, u.alias AS moderator_alias
       FROM pending_approvals pa
       LEFT JOIN users u ON u.id = pa.reviewed_by_admin_id
       WHERE pa.user_id = $1
       ORDER BY pa.created_at DESC
       LIMIT 20`,
      [userId]
    );

    res.json({
      approvals: approvals.map((a: any) => ({
        id: a.id,
        status: a.status,
        introductionText: a.introduction_text,
        moderatorAlias: a.moderator_alias || null,
        createdAt: a.created_at,
        updatedAt: a.updated_at,
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting approval history", { error });
    res.status(500).json({ error: "Failed to get approval history" });
  }
});

/**
 * GET /api/users/:id/telegram-info
 * Fetch live Telegram account info (profile photo, bio, premium status)
 */
router.get("/:id/telegram-info", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const bot = getDashboardBot();
    if (!bot) {
      res.status(503).json({ error: "Bot not available" });
      return;
    }

    const result: {
      bio: string | null;
      isPremium: boolean;
      hasPrivateForwards: boolean;
      profilePhotoUrl: string | null;
    } = {
      bio: null,
      isPremium: false,
      hasPrivateForwards: false,
      profilePhotoUrl: null,
    };

    try {
      const chat = await bot.api.getChat(user.telegram_id);
      if ("bio" in chat) result.bio = (chat as any).bio || null;
      if ("has_private_forwards" in chat) result.hasPrivateForwards = !!(chat as any).has_private_forwards;
      if ("is_premium" in chat) result.isPremium = !!(chat as any).is_premium;
    } catch {
      // User may have blocked the bot or deactivated — return partial info
    }

    try {
      const photos = await bot.api.getUserProfilePhotos(user.telegram_id, { offset: 0, limit: 1 });
      if (photos.total_count > 0 && photos.photos[0]?.[0]) {
        const fileId = photos.photos[0][photos.photos[0].length - 1].file_id;
        const file = await bot.api.getFile(fileId);
        if (file.file_path) {
          const telegramApiRoot = dynamicSettings.getTelegramApiRoot() || "https://api.telegram.org";
          const telegramFilesRoot = dynamicSettings.getTelegramFilesRoot();
          if (telegramFilesRoot && file.file_path.startsWith('/')) {
            result.profilePhotoUrl = `${telegramFilesRoot}${file.file_path}`;
          } else if (file.file_path.startsWith('/')) {
            result.profilePhotoUrl = `${telegramApiRoot}${file.file_path}`;
          } else {
            result.profilePhotoUrl = `${telegramApiRoot}/file/bot${config.botToken}/${file.file_path}`;
          }
        }
      }
    } catch {
      // Profile photo not accessible
    }

    res.json(result);
  } catch (error) {
    logger.error("[API] Error getting telegram info", { error });
    res.status(500).json({ error: "Failed to get telegram info" });
  }
});

/**
 * GET /api/users/:id/introduction
 * Get user's latest introduction text
 */
router.get("/:id/introduction", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const intro = await queryOne<any>(
      `SELECT introduction_text, submitted_at, character_count
       FROM user_introductions
       WHERE user_id = $1
       ORDER BY submitted_at DESC LIMIT 1`,
      [userId]
    );

    res.json({
      introduction: intro
        ? {
            text: intro.introduction_text,
            submittedAt: intro.submitted_at,
            characterCount: intro.character_count,
          }
        : null,
    });
  } catch (error) {
    logger.error("[API] Error getting user introduction", { error });
    res.status(500).json({ error: "Failed to get introduction" });
  }
});

/**
 * GET /api/users/:id/removals
 * Get past removal records for this user (by telegram_id)
 */
router.get("/:id/removals", requireAdmin, async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const removals = await queryMany<any>(
      `SELECT id, telegram_id, reason, reason_text, removed_at, can_reapply_at,
              user_alias, user_id, removed_by_admin_alias, acknowledged_at
       FROM user_removals
       WHERE telegram_id = $1
       ORDER BY removed_at DESC`,
      [user.telegram_id]
    );

    res.json({
      removals: removals.map((r: any) => ({
        id: r.id,
        reason: r.reason,
        reasonText: r.reason_text,
        removedAt: r.removed_at,
        canReapplyAt: r.can_reapply_at,
        userAlias: r.user_alias,
        removedByAdminAlias: r.removed_by_admin_alias,
        acknowledgedAt: r.acknowledged_at,
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting user removals", { error });
    res.status(500).json({ error: "Failed to get removals" });
  }
});

/**
 * GET /api/users/:id/archives
 * Get archived user records (past deletions/restorations)
 */
router.get("/:id/archives", requireAdmin, async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Query user_archive_history for full event log (archival + restoration events)
    const archives = await queryMany<any>(
      `SELECT id, alias, role, reputation, event_type, deletion_reason,
              created_at, joined_at, last_active_at,
              deleted_by_admin_id, restored_by_admin_id
       FROM user_archive_history
       WHERE telegram_id = $1
       ORDER BY created_at DESC`,
      [user.telegram_id]
    );

    res.json({
      archives: archives.map((a: any) => ({
        archiveId: a.id,
        alias: a.alias,
        role: a.role,
        reputation: a.reputation,
        eventType: a.event_type,
        deletionReason: a.deletion_reason,
        archivedAt: a.event_type === 'archived' ? a.created_at : null,
        restoredAt: a.event_type === 'restored' ? a.created_at : null,
        joinedAt: a.joined_at,
        lastActiveAt: a.last_active_at,
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting user archives", { error });
    res.status(500).json({ error: "Failed to get archives" });
  }
});

export default router;
