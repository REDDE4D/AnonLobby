// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Archive Routes
 * Routes for archived user operations: list, detail, cooldown, restore, media-activity
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { query, queryOne, queryMany } from "../../../db";
import * as dynamicSettings from "../../../utils/dynamicSettings";

const router = Router({ mergeParams: true });

/**
 * Restore a single archived user by archiveId.
 *
 * Returns the restored user summary on success, or `{ error }` on expected
 * failures (archive row missing, or `restoreArchivedUserByAdmin` returned
 * null). Telegram notify and topic-sync failures are caught internally and
 * logged — they do not propagate.
 *
 * Throws only on unexpected errors from the DB layer or other unhandled
 * rejections; callers should wrap the call in try/catch.
 */
async function restoreOneArchivedUser(
  archiveId: number,
  adminId: number,
  adminTelegramId: number | bigint | string | undefined
): Promise<
  | { error: string }
  | { id: number; alias: string; reputation: number }
> {
  const archived = await queryOne<any>(
    `SELECT archive_id, id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
            profile_bio, custom_reactions, archived_at, deletion_reason, joined_at,
            first_name, last_name, username, language_code
     FROM archived_users
     WHERE archive_id = $1`,
    [archiveId]
  );
  if (!archived) {
    return { error: "Archived user not found" };
  }
  const { restoreArchivedUserByAdmin } = await import(
    "../../../bot/services/userArchiveService"
  );
  const archivedUserData = {
    archiveId: archived.archive_id,
    originalId: archived.id,
    telegramId: archived.telegram_id,
    alias: archived.alias,
    role: archived.role,
    reputation: archived.reputation,
    isWhitelisted: archived.is_whitelisted,
    profileBio: archived.profile_bio,
    customReactions: archived.custom_reactions,
    archivedAt: archived.archived_at,
    deletionReason: archived.deletion_reason,
    joinedAt: archived.joined_at,
    firstName: archived.first_name,
    lastName: archived.last_name,
    username: archived.username,
    languageCode: archived.language_code,
    roleId: archived.role_id ?? null,
  };
  const restoredUser = await restoreArchivedUserByAdmin(archivedUserData, adminId);
  if (!restoredUser) {
    return { error: "Failed to restore user" };
  }
  // Best-effort: notify via Telegram + sync topics
  try {
    const { getDashboardBot } = await import("../../index");
    const bot = getDashboardBot();
    if (bot) {
      await bot.api.sendMessage(
        archived.telegram_id,
        `✅ <b>Account Restored</b>\n\n` +
          `Your account has been restored by an administrator.\n\n` +
          `Welcome back to <b>${dynamicSettings.getLobbyName()}</b>! You can start chatting again right away.`,
        { parse_mode: "HTML" }
      );
      const { syncTopicsIfEnabled } = await import("../../../bot/services/topicService");
      await syncTopicsIfEnabled(
        bot.api,
        archived.telegram_id,
        restoredUser.id,
        restoredUser.role_id,
        restoredUser.is_whitelisted
      );
    }
  } catch (notifyError) {
    logger.warn("[API] Failed to notify restored user via Telegram", {
      telegramId: archived.telegram_id,
      error: notifyError,
    });
  }
  logger.info("[API] Archived user restored", {
    archiveId,
    restoredUserId: restoredUser.id,
    alias: archived.alias,
    restoredBy: adminTelegramId ?? "api-key",
  });
  return {
    id: restoredUser.id,
    alias: restoredUser.alias,
    reputation: restoredUser.reputation,
  };
}

/**
 * GET /api/users/archived
 * List archived users with pagination and filtering
 * NOTE: This route MUST be defined before /:id to prevent Express matching "archived" as an ID
 */
router.get("/", requireAdmin, async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const offset = (page - 1) * limit;
    const search = req.query.search as string;
    const reason = req.query.reason as string;
    const sortField = req.query.sortField as string;
    const sortDirection = req.query.sortDirection as string;
    const federationTransferred = req.query.federationTransferred === "true";

    // Build query conditions (all entries in archived_users are active — no restored_at filter needed)
    let whereConditions: string[] = [];
    const params: any[] = [];
    let paramIndex = 1;

    // Search by alias, username, or telegram_id
    if (search) {
      whereConditions.push(
        `(LOWER(a.alias) LIKE $${paramIndex} OR LOWER(a.username) LIKE $${paramIndex} OR CAST(a.telegram_id AS TEXT) LIKE $${paramIndex})`
      );
      params.push(`%${search.toLowerCase()}%`);
      paramIndex++;
    }

    // Filter by deletion reason
    if (reason) {
      whereConditions.push(`a.deletion_reason = $${paramIndex}`);
      params.push(reason);
      paramIndex++;
    }

    if (federationTransferred) {
      whereConditions.push("a.deletion_reason = 'federation_transfer'");
    }

    const whereClause = whereConditions.length > 0 ? whereConditions.join(" AND ") : "TRUE";

    // Validate and build ORDER BY clause
    const allowedSortFields: Record<string, string> = {
      alias: "a.alias",
      archivedAt: "a.archived_at",
      reputation: "a.reputation",
      deletionReason: "a.deletion_reason",
      telegramId: "a.telegram_id",
    };

    let orderByClause = "a.archived_at DESC NULLS LAST";
    if (sortField && allowedSortFields[sortField]) {
      const direction = sortDirection === "asc" ? "ASC" : "DESC";
      const nullsLast = direction === "DESC" ? "NULLS LAST" : "NULLS FIRST";
      orderByClause = `${allowedSortFields[sortField]} ${direction} ${nullsLast}`;
    }

    // Get total count
    const countResult = await queryOne<{ count: string }>(
      `SELECT COUNT(*) as count FROM archived_users a
       LEFT JOIN users u ON u.telegram_id = a.telegram_id
       WHERE ${whereClause}`,
      params
    );
    const total = parseInt(countResult?.count || "0");

    // Get archived users
    const users = await queryMany<any>(
      `SELECT
        a.archive_id, a.id as original_id, a.telegram_id, a.username, a.first_name, a.last_name, a.alias,
        a.role, a.reputation, a.is_whitelisted, a.deletion_reason, a.deleted_by_admin_id,
        a.archived_at, a.joined_at, a.last_active_at,
        u.federation_transferred_to
      FROM archived_users a
      LEFT JOIN users u ON u.telegram_id = a.telegram_id
      WHERE ${whereClause}
      ORDER BY ${orderByClause}
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, limit, offset]
    );

    // Get unique deletion reasons for filter dropdown
    const reasonsResult = await queryMany<{ deletion_reason: string }>(
      `SELECT DISTINCT deletion_reason FROM archived_users WHERE deletion_reason IS NOT NULL ORDER BY deletion_reason`
    );
    const reasons = reasonsResult.map((r) => r.deletion_reason);

    res.json({
      users: users.map((u) => ({
        archiveId: u.archive_id,
        originalId: u.original_id,
        telegramId: u.telegram_id,
        username: u.username,
        firstName: u.first_name,
        lastName: u.last_name,
        alias: u.alias,
        role: u.role,
        reputation: u.reputation,
        isWhitelisted: u.is_whitelisted,
        deletionReason: u.deletion_reason,
        deletedByAdminId: u.deleted_by_admin_id,
        archivedAt: u.archived_at,
        joinedAt: u.joined_at,
        lastActiveAt: u.last_active_at,
        federationTransferredTo: u.federation_transferred_to,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      reasons,
    });
  } catch (error) {
    logger.error("[API] Error listing archived users", { error });
    res.status(500).json({ error: "Failed to list archived users" });
  }
});

/**
 * GET /api/users/archived/integrity
 * Find users that exist in both users (active) and archived_users tables
 */
router.get(
  "/integrity",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const conflicts = await queryMany<{
        user_id: number;
        telegram_id: string;
        user_alias: string | null;
        user_role: string;
        user_created_at: string;
        user_last_active_at: string | null;
        user_is_banned: boolean;
        archive_id: number;
        archive_alias: string | null;
        archived_at: string;
        deletion_reason: string;
      }>(
        `SELECT
           u.id AS user_id,
           u.telegram_id::text,
           u.alias AS user_alias,
           u.role AS user_role,
           u.created_at AS user_created_at,
           u.last_active_at AS user_last_active_at,
           u.is_banned AS user_is_banned,
           au.archive_id,
           au.alias AS archive_alias,
           au.archived_at,
           au.deletion_reason
         FROM archived_users au
         JOIN users u ON u.telegram_id = au.telegram_id AND u.is_archived = FALSE
         ORDER BY au.archived_at DESC`
      );

      res.json({
        count: conflicts.length,
        conflicts: conflicts.map((c) => ({
          userId: c.user_id,
          telegramId: c.telegram_id,
          userAlias: c.user_alias,
          userRole: c.user_role,
          userCreatedAt: c.user_created_at,
          userLastActiveAt: c.user_last_active_at,
          userIsBanned: c.user_is_banned,
          archiveId: c.archive_id,
          archiveAlias: c.archive_alias,
          archivedAt: c.archived_at,
          deletionReason: c.deletion_reason,
        })),
      });
    } catch (error) {
      logger.error("[API] Error checking archive integrity", { error });
      res.status(500).json({ error: "Failed to check archive integrity" });
    }
  }
);

/**
 * POST /api/users/archived/integrity/resolve/:archiveId
 * Resolve a conflict by removing the stale archived_users entry
 */
router.post(
  "/integrity/resolve/:archiveId",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const archiveId = parseInt(req.params.archiveId);
      if (isNaN(archiveId)) {
        res.status(400).json({ error: "Invalid archive ID" });
        return;
      }

      const conflict = await queryOne<{
        archive_id: number;
        telegram_id: string;
        alias: string | null;
      }>(
        `SELECT au.archive_id, au.telegram_id::text, au.alias
         FROM archived_users au
         JOIN users u ON u.telegram_id = au.telegram_id AND u.is_archived = FALSE
         WHERE au.archive_id = $1`,
        [archiveId]
      );

      if (!conflict) {
        res.status(404).json({ error: "Conflict not found or already resolved" });
        return;
      }

      await query(`DELETE FROM archived_users WHERE archive_id = $1`, [archiveId]);

      await query(
        `INSERT INTO user_archive_history (telegram_id, alias, event_type, created_at)
         VALUES ($1, $2, 'restored', NOW())
         ON CONFLICT DO NOTHING`,
        [BigInt(conflict.telegram_id), conflict.alias]
      );

      logger.info("[API] Resolved archive integrity conflict", {
        archiveId,
        telegramId: conflict.telegram_id,
      });

      res.json({ success: true });
    } catch (error) {
      logger.error("[API] Error resolving archive integrity conflict", { error });
      res.status(500).json({ error: "Failed to resolve conflict" });
    }
  }
);

/**
 * POST /api/users/archived/integrity/resolve-all
 * Resolve all conflicts by removing stale archived_users entries
 */
router.post(
  "/integrity/resolve-all",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const conflicts = await queryMany<{
        telegram_id: string;
        alias: string | null;
      }>(
        `SELECT au.telegram_id::text, au.alias
         FROM archived_users au
         JOIN users u ON u.telegram_id = au.telegram_id AND u.is_archived = FALSE`
      );

      if (conflicts.length === 0) {
        res.json({ success: true, resolved: 0 });
        return;
      }

      const result = await query(
        `DELETE FROM archived_users
         WHERE telegram_id IN (
           SELECT telegram_id FROM users WHERE is_archived = FALSE
         )`
      );

      for (const c of conflicts) {
        await query(
          `INSERT INTO user_archive_history (telegram_id, alias, event_type, created_at)
           VALUES ($1, $2, 'restored', NOW())
           ON CONFLICT DO NOTHING`,
          [BigInt(c.telegram_id), c.alias]
        );
      }

      logger.info("[API] Resolved all archive integrity conflicts", {
        resolved: result.rowCount,
      });

      res.json({ success: true, resolved: result.rowCount });
    } catch (error) {
      logger.error("[API] Error resolving all archive integrity conflicts", {
        error,
      });
      res.status(500).json({ error: "Failed to resolve conflicts" });
    }
  }
);

/**
 * GET /api/users/archived/:archiveId
 * Get a single archived user's details (admin only)
 */
router.get("/:archiveId", requireAdmin, async (req: Request, res: Response) => {
  try {
    const archiveId = parseInt(req.params.archiveId);

    if (isNaN(archiveId)) {
      res.status(400).json({ error: "Invalid archive ID" });
      return;
    }

    const archived = await queryOne<any>(
      `SELECT
        archive_id, id as original_id, telegram_id, username, first_name, last_name, alias,
        role, role_id, reputation, is_whitelisted, deletion_reason, deleted_by_admin_id,
        archived_at, joined_at, last_active_at, created_at,
        initial_media_count, weekly_media_count, last_media_at,
        is_banned, ban_reason, banned_until,
        has_submitted_intro, intro_submitted_at,
        profile_bio, custom_reactions, language_code,
        pinned_messages_used_this_week, alias_changed_at
      FROM archived_users
      WHERE archive_id = $1`,
      [archiveId]
    );

    if (!archived) {
      res.status(404).json({ error: "Archived user not found" });
      return;
    }

    res.json({
      archiveId: archived.archive_id,
      originalId: archived.original_id,
      telegramId: archived.telegram_id,
      username: archived.username,
      firstName: archived.first_name,
      lastName: archived.last_name,
      alias: archived.alias,
      role: archived.role,
      roleId: archived.role_id,
      reputation: archived.reputation,
      isWhitelisted: archived.is_whitelisted,
      deletionReason: archived.deletion_reason,
      deletedByAdminId: archived.deleted_by_admin_id,
      archivedAt: archived.archived_at,
      joinedAt: archived.joined_at,
      lastActiveAt: archived.last_active_at,
      createdAt: archived.created_at,
      initialMediaCount: archived.initial_media_count,
      weeklyMediaCount: archived.weekly_media_count,
      lastMediaAt: archived.last_media_at,
      isBanned: archived.is_banned,
      banReason: archived.ban_reason,
      bannedUntil: archived.banned_until,
      hasSubmittedIntro: archived.has_submitted_intro,
      introSubmittedAt: archived.intro_submitted_at,
      profileBio: archived.profile_bio,
      customReactions: archived.custom_reactions,
      languageCode: archived.language_code,
      pinnedMessagesUsedThisWeek: archived.pinned_messages_used_this_week,
      aliasChangedAt: archived.alias_changed_at,
    });
  } catch (error) {
    logger.error("[API] Error getting archived user", { error });
    res.status(500).json({ error: "Failed to get archived user" });
  }
});

/**
 * GET /api/users/archived/:archiveId/cooldown
 * Get cooldown/removal info for an archived user (admin only)
 */
router.get("/:archiveId/cooldown", requireAdmin, async (req: Request, res: Response) => {
  try {
    const archiveId = parseInt(req.params.archiveId);

    if (isNaN(archiveId)) {
      res.status(400).json({ error: "Invalid archive ID" });
      return;
    }

    // Get the archived user's telegram_id
    const archived = await queryOne<{ telegram_id: number }>(
      `SELECT telegram_id FROM archived_users WHERE archive_id = $1`,
      [archiveId]
    );

    if (!archived) {
      res.status(404).json({ error: "Archived user not found" });
      return;
    }

    // Get the most recent removal record for this user
    const removal = await queryOne<any>(
      `SELECT id, telegram_id, reason, reason_text, removed_at, can_reapply_at,
              user_alias, removed_by_admin_alias, acknowledged_at
       FROM user_removals
       WHERE telegram_id = $1
       ORDER BY removed_at DESC
       LIMIT 1`,
      [archived.telegram_id]
    );

    if (!removal) {
      res.json({ removal: null });
      return;
    }

    res.json({
      removal: {
        id: removal.id,
        telegramId: removal.telegram_id,
        reason: removal.reason,
        reasonText: removal.reason_text,
        removedAt: removal.removed_at,
        canReapplyAt: removal.can_reapply_at,
        userAlias: removal.user_alias,
        removedByAdminAlias: removal.removed_by_admin_alias,
        acknowledgedAt: removal.acknowledged_at,
      },
    });
  } catch (error) {
    logger.error("[API] Error getting archived user cooldown", { error });
    res.status(500).json({ error: "Failed to get cooldown info" });
  }
});

/**
 * PATCH /api/users/archived/:archiveId/cooldown
 * Update the cooldown time for a specific archived user's removal record (admin only)
 */
router.patch("/:archiveId/cooldown", requireAdmin, async (req: Request, res: Response) => {
  try {
    const archiveId = parseInt(req.params.archiveId);
    const { canReapplyAt } = req.body;

    if (isNaN(archiveId)) {
      res.status(400).json({ error: "Invalid archive ID" });
      return;
    }

    // canReapplyAt can be null (remove cooldown) or an ISO date string
    if (canReapplyAt !== null && canReapplyAt !== undefined) {
      const date = new Date(canReapplyAt);
      if (isNaN(date.getTime())) {
        res.status(400).json({ error: "Invalid date format" });
        return;
      }
    }

    // Get the archived user's telegram_id
    const archived = await queryOne<{ telegram_id: number; alias: string }>(
      `SELECT telegram_id, alias FROM archived_users WHERE archive_id = $1`,
      [archiveId]
    );

    if (!archived) {
      res.status(404).json({ error: "Archived user not found" });
      return;
    }

    // Get the most recent removal record
    const removal = await queryOne<{ id: number }>(
      `SELECT id FROM user_removals
       WHERE telegram_id = $1
       ORDER BY removed_at DESC
       LIMIT 1`,
      [archived.telegram_id]
    );

    if (!removal) {
      res.status(404).json({ error: "No removal record found for this user" });
      return;
    }

    // Update the cooldown
    await query(
      `UPDATE user_removals SET can_reapply_at = $1 WHERE id = $2`,
      [canReapplyAt || null, removal.id]
    );

    logger.info("[API] Updated cooldown for archived user", {
      archiveId,
      alias: archived.alias,
      removalId: removal.id,
      canReapplyAt: canReapplyAt || null,
      updatedBy: req.user?.telegram_id ?? "api-key",
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error updating archived user cooldown", { error });
    res.status(500).json({ error: "Failed to update cooldown" });
  }
});

/**
 * POST /api/users/archived/:archiveId/restore
 * Restore an archived user (admin only)
 */
router.post("/:archiveId/restore", requireAdmin, async (req: Request, res: Response) => {
  try {
    const archiveId = parseInt(req.params.archiveId);

    if (isNaN(archiveId)) {
      res.status(400).json({ error: "Invalid archive ID" });
      return;
    }

    const adminId = req.user?.id ?? 0;
    const result = await restoreOneArchivedUser(archiveId, adminId, req.user?.telegram_id);
    if ("error" in result) {
      const status = result.error === "Archived user not found" ? 404 : 500;
      res.status(status).json({ error: result.error });
      return;
    }
    res.json({ success: true, user: result });
  } catch (error) {
    logger.error("[API] Error restoring archived user", { error });
    res.status(500).json({ error: "Failed to restore user" });
  }
});

/**
 * POST /api/users/archived/bulk-restore
 * Restore multiple archived users in one request (admin only).
 * Best-effort: per-user failures do not roll back successful restores.
 */
router.post("/bulk-restore", requireAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body;
    const raw = body?.archiveIds;
    if (!Array.isArray(raw) || raw.length === 0) {
      res.status(400).json({ error: "archiveIds must be a non-empty array" });
      return;
    }
    if (raw.length > 100) {
      res.status(400).json({ error: "Cannot restore more than 100 users per request" });
      return;
    }
    const archiveIds: number[] = [];
    for (const v of raw) {
      const n = typeof v === "number" ? v : parseInt(String(v), 10);
      if (!Number.isInteger(n) || n <= 0) {
        res.status(400).json({ error: "archiveIds must contain positive integers" });
        return;
      }
      archiveIds.push(n);
    }
    const adminId = req.user?.id ?? 0;
    const adminTelegramId = req.user?.telegram_id;
    const results: Array<{ archiveId: number; success: boolean; error?: string }> = [];
    let restoredCount = 0;
    let failedCount = 0;
    for (const archiveId of archiveIds) {
      try {
        const result = await restoreOneArchivedUser(archiveId, adminId, adminTelegramId);
        if ("error" in result) {
          results.push({ archiveId, success: false, error: result.error });
          failedCount++;
        } else {
          results.push({ archiveId, success: true });
          restoredCount++;
        }
      } catch (err) {
        logger.warn("[API] bulk-restore: per-user failure", { archiveId, error: err });
        results.push({
          archiveId,
          success: false,
          error: (err as any)?.message ?? "Unknown error",
        });
        failedCount++;
      }
    }
    logger.info("[API] Bulk restore completed", {
      requestedCount: archiveIds.length,
      restoredCount,
      failedCount,
      restoredBy: adminTelegramId ?? "api-key",
    });
    res.json({
      success: true,
      restoredCount,
      failedCount,
      results,
    });
  } catch (error) {
    logger.error("[API] Error in bulk-restore", { error });
    res.status(500).json({ error: "Failed to bulk-restore users" });
  }
});

/**
 * GET /api/users/archived/:archiveId/media-activity
 * Get daily media activity for an archived user (admin only)
 */
router.get("/:archiveId/media-activity", requireAdmin, async (req: Request, res: Response) => {
  try {
    const archiveId = parseInt(req.params.archiveId);
    if (isNaN(archiveId)) {
      res.status(400).json({ error: "Invalid archive ID" });
      return;
    }

    const result = await queryOne<{ daily_media_activity: any }>(
      `SELECT daily_media_activity FROM archived_users WHERE archive_id = $1`,
      [archiveId]
    );

    if (!result) {
      res.status(404).json({ error: "Archived user not found" });
      return;
    }

    res.json({ activity: result.daily_media_activity || [] });
  } catch (error) {
    logger.error("[API] Error getting archived user media activity", { error });
    res.status(500).json({ error: "Failed to get media activity" });
  }
});

export default router;
