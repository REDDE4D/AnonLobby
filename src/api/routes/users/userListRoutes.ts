// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User List Routes
 * Routes for listing and searching users: GET /, GET /search-all, GET /inactive, POST /inactive/bulk-delete
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { getUserRole } from "../../../bot/services/roleService";
import { getUserById, deleteUserWithReason } from "../../../bot/services/user";
import { settingsManager } from "../../../utils/settingsManager";
import { queryOne, queryMany } from "../../../db";

const router = Router({ mergeParams: true });

/**
 * GET /api/users
 * List users with pagination and filtering
 */
router.get("/", async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const offset = (page - 1) * limit;
    const search = req.query.search as string;
    const role = req.query.role as string;
    const status = req.query.status as string;

    // Sorting
    const sortField = req.query.sortField as string;
    const sortDirection = req.query.sortDirection as string;

    // Additional filters
    const joinedAfter = req.query.joinedAfter as string;
    const joinedBefore = req.query.joinedBefore as string;
    const reputationMin = req.query.reputationMin as string;
    const reputationMax = req.query.reputationMax as string;
    const lastActiveAfter = req.query.lastActiveAfter as string;
    const federationTransferred = req.query.federationTransferred === "true";

    // Build query conditions. When federationTransferred is true, allow
    // archived users through so federation-transferred ones (which are
    // archived with archived_reason='federation_transfer') are visible.
    let whereConditions: string[] = federationTransferred
      ? ["alias IS NOT NULL"]
      : ["alias IS NOT NULL", "is_archived = FALSE"];
    const params: any[] = [];
    let paramIndex = 1;

    if (search) {
      // Check if search is a numeric telegram_id
      const numericSearch = search.replace(/\D/g, '');
      if (numericSearch && numericSearch.length >= 5) {
        // Search includes telegram_id (exact or prefix match for numeric searches)
        whereConditions.push(
          `(LOWER(alias) LIKE $${paramIndex} OR LOWER(username) LIKE $${paramIndex} OR LOWER(first_name) LIKE $${paramIndex} OR telegram_id::text LIKE $${paramIndex + 1})`
        );
        params.push(`%${search.toLowerCase()}%`);
        params.push(`${numericSearch}%`);
        paramIndex += 2;
      } else {
        // Standard text search (alias, username, first_name)
        whereConditions.push(
          `(LOWER(alias) LIKE $${paramIndex} OR LOWER(username) LIKE $${paramIndex} OR LOWER(first_name) LIKE $${paramIndex})`
        );
        params.push(`%${search.toLowerCase()}%`);
        paramIndex++;
      }
    }

    if (role && ["user", "mod", "admin"].includes(role)) {
      whereConditions.push(`role = $${paramIndex}`);
      params.push(role);
      paramIndex++;
    }

    if (status === "active") {
      whereConditions.push("is_banned = FALSE");
    } else if (status === "banned") {
      whereConditions.push("is_banned = TRUE");
    } else if (status === "whitelisted") {
      whereConditions.push("is_whitelisted = TRUE");
    }

    if (federationTransferred) {
      whereConditions.push(
        "(archived_reason = 'federation_transfer' OR federation_transferred_to IS NOT NULL)"
      );
    }

    // Date range filters
    if (joinedAfter) {
      whereConditions.push(`joined_at >= $${paramIndex}`);
      params.push(joinedAfter);
      paramIndex++;
    }

    if (joinedBefore) {
      whereConditions.push(`joined_at <= $${paramIndex}`);
      params.push(joinedBefore);
      paramIndex++;
    }

    // Reputation range filters
    if (reputationMin) {
      whereConditions.push(`reputation >= $${paramIndex}`);
      params.push(parseInt(reputationMin));
      paramIndex++;
    }

    if (reputationMax) {
      whereConditions.push(`reputation <= $${paramIndex}`);
      params.push(parseInt(reputationMax));
      paramIndex++;
    }

    // Last active filter
    if (lastActiveAfter) {
      whereConditions.push(`last_active_at >= $${paramIndex}`);
      params.push(lastActiveAfter);
      paramIndex++;
    }

    const whereClause = whereConditions.join(" AND ");

    // Validate and build ORDER BY clause
    const allowedSortFields: Record<string, string> = {
      alias: "alias",
      reputation: "reputation",
      weeklyMediaCount: "weekly_media_count",
      lastActiveAt: "last_active_at",
      joinedAt: "joined_at",
      role: "role",
    };

    let orderByClause = "last_active_at DESC NULLS LAST";
    if (sortField && allowedSortFields[sortField]) {
      const direction = sortDirection === "asc" ? "ASC" : "DESC";
      const nullsLast = direction === "DESC" ? "NULLS LAST" : "NULLS FIRST";
      orderByClause = `${allowedSortFields[sortField]} ${direction} ${nullsLast}`;
    }

    // Get total count
    const countResult = await queryOne<{ count: string }>(
      `SELECT COUNT(*) as count FROM users WHERE ${whereClause}`,
      params
    );
    const total = parseInt(countResult?.count || "0");

    // Get users
    const users = await queryMany<any>(
      `SELECT
        id, telegram_id, username, first_name, last_name, alias,
        role, reputation, is_banned, is_whitelisted,
        weekly_media_count, last_active_at, joined_at,
        federation_transferred_to, archived_at, archived_reason
      FROM users
      WHERE ${whereClause}
      ORDER BY ${orderByClause}
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, limit, offset]
    );

    res.json({
      users: users.map((u) => ({
        id: u.id,
        telegramId: u.telegram_id,
        username: u.username,
        firstName: u.first_name,
        lastName: u.last_name,
        alias: u.alias,
        role: u.role,
        reputation: u.reputation,
        isBanned: u.is_banned,
        isWhitelisted: u.is_whitelisted,
        weeklyMediaCount: u.weekly_media_count,
        lastActiveAt: u.last_active_at,
        joinedAt: u.joined_at,
        federationTransferredTo: u.federation_transferred_to,
        archivedAt: u.archived_at,
        archivedReason: u.archived_reason,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    logger.error("[API] Error listing users", { error });
    res.status(500).json({ error: "Failed to list users" });
  }
});

/**
 * GET /api/users/search-all
 * Global search across active, inactive, and archived users (admin only)
 * NOTE: This route MUST be defined before /:id to prevent Express matching "search-all" as an ID
 */
router.get("/search-all", requireAdmin, async (req: Request, res: Response) => {
  try {
    const search = req.query.search as string;
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 50);

    if (!search || search.trim().length === 0) {
      res.json({ active: [], archived: [] });
      return;
    }

    const searchTerm = `%${search.toLowerCase()}%`;

    // Search active users
    const activeUsers = await queryMany<any>(
      `SELECT id, telegram_id, username, first_name, last_name, alias,
              role, reputation, is_banned, is_whitelisted, last_active_at, joined_at
       FROM users
       WHERE is_archived = FALSE
         AND (LOWER(alias) LIKE $1 OR LOWER(username) LIKE $1 OR LOWER(first_name) LIKE $1
             OR CAST(telegram_id AS TEXT) LIKE $1)
       ORDER BY alias ASC
       LIMIT $2`,
      [searchTerm, limit]
    );

    // Search archived users
    const archivedUsers = await queryMany<any>(
      `SELECT archive_id, id as original_id, telegram_id, username, first_name, last_name, alias,
              role, reputation, is_whitelisted, deletion_reason, archived_at, joined_at, last_active_at
       FROM archived_users
       WHERE (LOWER(alias) LIKE $1 OR LOWER(username) LIKE $1 OR LOWER(first_name) LIKE $1
              OR CAST(telegram_id AS TEXT) LIKE $1)
       ORDER BY alias ASC
       LIMIT $2`,
      [searchTerm, limit]
    );

    res.json({
      active: activeUsers.map((u) => ({
        id: u.id,
        telegramId: u.telegram_id,
        username: u.username,
        firstName: u.first_name,
        lastName: u.last_name,
        alias: u.alias,
        role: u.role,
        reputation: u.reputation,
        isBanned: u.is_banned,
        isWhitelisted: u.is_whitelisted,
        lastActiveAt: u.last_active_at,
        joinedAt: u.joined_at,
      })),
      archived: archivedUsers.map((u) => ({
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
        archivedAt: u.archived_at,
        joinedAt: u.joined_at,
        lastActiveAt: u.last_active_at,
      })),
    });
  } catch (error) {
    logger.error("[API] Error in global user search", { error });
    res.status(500).json({ error: "Failed to search users" });
  }
});

/**
 * GET /api/users/inactive
 * List inactive users who have missed their weekly quota
 * Excludes: admins, mods, whitelisted, banned users
 * NOTE: This route MUST be defined before /:id to prevent Express matching "inactive" as an ID
 */
router.get("/inactive", async (req: Request, res: Response) => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
    const offset = (page - 1) * limit;
    const days = parseInt(req.query.days as string) || 7;
    const sortField = req.query.sortField as string;
    const sortDirection = req.query.sortDirection as string;

    const weeklyRequirement = settingsManager.getWeeklyMediaRequirement();

    // Build ORDER BY clause
    const allowedSortFields: Record<string, string> = {
      alias: "alias",
      lastActiveAt: "last_active_at",
      weeklyMediaCount: "weekly_media_count",
      reputation: "reputation",
      joinedAt: "joined_at",
    };

    let orderByClause = "last_active_at ASC NULLS LAST";
    if (sortField && allowedSortFields[sortField]) {
      const direction = sortDirection === "desc" ? "DESC" : "ASC";
      const nullsLast = direction === "DESC" ? "NULLS LAST" : "NULLS FIRST";
      orderByClause = `${allowedSortFields[sortField]} ${direction} ${nullsLast}`;
    }

    // Get total count
    const countResult = await queryOne<{ count: string }>(
      `SELECT COUNT(*) as count FROM users
       WHERE is_banned = FALSE
       AND is_archived = FALSE
       AND alias IS NOT NULL
       AND role = 'user'
       AND is_whitelisted = FALSE
       AND last_active_at < NOW() - INTERVAL '1 day' * $1
       AND weekly_media_count < $2`,
      [days, weeklyRequirement]
    );
    const total = parseInt(countResult?.count || "0");

    // Get users
    const users = await queryMany<any>(
      `SELECT
        id, telegram_id, username, first_name, last_name, alias,
        role, reputation, is_banned, is_whitelisted,
        weekly_media_count, last_active_at, joined_at
      FROM users
      WHERE is_banned = FALSE
        AND is_archived = FALSE
        AND alias IS NOT NULL
        AND role = 'user'
        AND is_whitelisted = FALSE
        AND last_active_at < NOW() - INTERVAL '1 day' * $1
        AND weekly_media_count < $2
      ORDER BY ${orderByClause}
      LIMIT $3 OFFSET $4`,
      [days, weeklyRequirement, limit, offset]
    );

    res.json({
      users: users.map((u) => ({
        id: u.id,
        telegramId: u.telegram_id,
        username: u.username,
        firstName: u.first_name,
        lastName: u.last_name,
        alias: u.alias,
        role: u.role,
        reputation: u.reputation,
        isBanned: u.is_banned,
        isWhitelisted: u.is_whitelisted,
        weeklyMediaCount: u.weekly_media_count,
        lastActiveAt: u.last_active_at,
        joinedAt: u.joined_at,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      summary: {
        weeklyQuota: weeklyRequirement,
        inactiveDays: days,
      },
    });
  } catch (error) {
    logger.error("[API] Error listing inactive users", { error });
    res.status(500).json({ error: "Failed to list inactive users" });
  }
});

/**
 * POST /api/users/inactive/bulk-delete
 * Bulk delete inactive users (admin only)
 * NOTE: This route MUST be defined before /:id to prevent Express matching "inactive" as an ID
 */
router.post("/inactive/bulk-delete", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { userIds } = req.body;

    if (!Array.isArray(userIds) || userIds.length === 0) {
      res.status(400).json({ error: "userIds array is required" });
      return;
    }

    if (userIds.length > 100) {
      res.status(400).json({ error: "Cannot delete more than 100 users at once" });
      return;
    }

    let deletedCount = 0;
    const failed: number[] = [];

    for (const userId of userIds) {
      try {
        const user = await getUserById(userId);
        if (!user) {
          failed.push(userId);
          continue;
        }

        // Skip users with moderation permissions or whitelisted
        const userRole = getUserRole(user);
        if ((userRole && userRole.hierarchy_level > 0) || user.is_whitelisted) {
          failed.push(userId);
          continue;
        }

        await deleteUserWithReason(userId, "admin_manual", req.user!.id);
        deletedCount++;
      } catch (error) {
        logger.error(`[API] Failed to delete user ${userId} in bulk operation`, { error });
        failed.push(userId);
      }
    }

    logger.info("[API] Bulk user deletion completed", {
      deletedCount,
      failedCount: failed.length,
      deletedBy: req.user!.telegram_id,
    });

    res.json({
      success: true,
      deleted: deletedCount,
      failed: failed.length,
      failedIds: failed,
    });
  } catch (error) {
    logger.error("[API] Error in bulk user deletion", { error });
    res.status(500).json({ error: "Failed to delete users" });
  }
});

/**
 * GET /api/users/admin-check/:telegramId
 * Check if a Telegram ID has admin or mod role in this bot
 * Used by the dashboard to verify admin status during registration
 */
router.get("/admin-check/:telegramId", async (req: Request, res: Response) => {
  try {
    const telegramId = parseInt(req.params.telegramId);
    if (!telegramId || isNaN(telegramId)) {
      res.status(400).json({ error: "Invalid telegram ID" });
      return;
    }

    const user = await queryOne(
      `SELECT u.telegram_id, r.hierarchy_level
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE u.telegram_id = $1`,
      [telegramId]
    );

    if (!user) {
      res.json({ isAdmin: false });
      return;
    }

    // hierarchy_level >= 50 = mod or admin
    const isAdmin = (user.hierarchy_level ?? 0) >= 50;
    res.json({ isAdmin });
  } catch (error) {
    logger.error("[API] Error checking admin status", { error });
    res.status(500).json({ error: "Failed to check admin status" });
  }
});

export default router;
