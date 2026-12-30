// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Statistics Routes
 * Provides aggregated statistics and leaderboards
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireMod } from "../middleware/roleMiddleware";
import { queryOne, queryMany } from "../../db";
import { getLeaderboard } from "../../bot/services/leaderboardService";
import type { LeaderboardPeriod, LeaderboardCategory } from "../../types/leaderboard";

const router = Router();

// All routes require authentication (session or API key) and moderator role
router.use(requireAuthOrApiKey);
router.use(requireMod);

/**
 * GET /api/stats/overview
 * Get general statistics overview
 */
router.get("/overview", async (_req: Request, res: Response) => {
  try {
    // Get user counts (includes archived users removed for punitive reasons)
    const userStats = await queryOne<{
      total: string;
      active: string;
      banned: string;
      pending: string;
    }>(`
      SELECT
        COUNT(*) FILTER (WHERE alias IS NOT NULL AND is_archived = FALSE AND federation_transferred_to IS NULL) as total,
        COUNT(*) FILTER (WHERE alias IS NOT NULL AND is_banned = FALSE AND is_archived = FALSE AND federation_transferred_to IS NULL) as active,
        (
          COUNT(*) FILTER (WHERE is_banned = TRUE AND is_archived = FALSE) +
          COALESCE((SELECT COUNT(*) FROM archived_users WHERE is_banned = TRUE), 0)
        ) as banned,
        COUNT(*) FILTER (WHERE alias IS NOT NULL AND needs_reapproval = TRUE AND is_archived = FALSE) as pending
      FROM users
    `);

    // Get pending approvals count
    const pendingApprovals = await queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM pending_approvals WHERE status = 'pending'"
    );

    // Get open flags count
    const openFlags = await queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM flags WHERE status = 'open'"
    );

    // Get media stats from last 24 hours
    const mediaStats = await queryOne<{
      today: string;
      week: string;
    }>(`
      SELECT
        COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours' AND type != 'text') as today,
        COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days' AND type != 'text') as week
      FROM messages
      WHERE is_deleted = FALSE OR is_deleted IS NULL
    `);

    res.json({
      users: {
        total: parseInt(userStats?.total || "0"),
        active: parseInt(userStats?.active || "0"),
        banned: parseInt(userStats?.banned || "0"),
        pending: parseInt(userStats?.pending || "0"),
      },
      pendingApprovals: parseInt(pendingApprovals?.count || "0"),
      openFlags: parseInt(openFlags?.count || "0"),
      media: {
        today: parseInt(mediaStats?.today || "0"),
        thisWeek: parseInt(mediaStats?.week || "0"),
      },
    });
  } catch (error) {
    logger.error("[API] Error getting stats overview", { error });
    res.status(500).json({ error: "Failed to get statistics" });
  }
});

/**
 * GET /api/stats/leaderboard
 * Get leaderboard data
 */
router.get("/leaderboard", async (req: Request, res: Response) => {
  try {
    const type = (req.query.type as string) || "reputation";
    const limit = Math.min(parseInt(req.query.limit as string) || 100, 100);

    let period: LeaderboardPeriod = "all_time";
    let category: LeaderboardCategory = "reputation";

    // Map type to period/category
    if (type === "reputation") {
      period = "all_time";
      category = "reputation";
    } else if (type === "daily") {
      period = "daily";
      category = "all_media";
    } else if (type === "weekly") {
      period = "weekly";
      category = "all_media";
    } else if (type === "monthly") {
      period = "monthly";
      category = "all_media";
    }

    const entries = await getLeaderboard(period, category, limit);

    res.json({
      entries: entries.map((e, index) => ({
        rank: index + 1,
        userId: e.userId,
        alias: e.alias,
        rankEmoji: e.rankEmoji,
        rankName: e.rankName,
        score: e.score,
        role: e.role,
        isWhitelisted: e.isWhitelisted,
      })),
      period,
      category,
    });
  } catch (error) {
    logger.error("[API] Error getting leaderboard", { error });
    res.status(500).json({ error: "Failed to get leaderboard" });
  }
});

/**
 * GET /api/stats/media
 * Get media breakdown by type
 */
router.get("/media", async (_req: Request, res: Response) => {
  try {
    const mediaBreakdown = await queryMany<{ type: string; count: string }>(`
      SELECT type, COUNT(*) as count
      FROM messages
      WHERE type != 'text' AND (is_deleted = FALSE OR is_deleted IS NULL)
      GROUP BY type
      ORDER BY count DESC
    `);

    res.json({
      breakdown: mediaBreakdown.map((m) => ({
        type: m.type,
        count: parseInt(m.count),
      })),
    });
  } catch (error) {
    logger.error("[API] Error getting media stats", { error });
    res.status(500).json({ error: "Failed to get media statistics" });
  }
});

/**
 * GET /api/stats/daily
 * Get daily statistics trends
 */
router.get("/daily", async (req: Request, res: Response) => {
  try {
    const days = Math.min(parseInt(req.query.days as string) || 30, 90);

    const dailyStats = await queryMany<{
      date: Date;
      messages: string;
      media: string;
      new_users: string;
    }>(`
      SELECT
        DATE(created_at) as date,
        COUNT(*) as messages,
        COUNT(*) FILTER (WHERE type != 'text') as media
      FROM messages
      WHERE created_at > NOW() - INTERVAL '${days} days'
        AND (is_deleted = FALSE OR is_deleted IS NULL)
      GROUP BY DATE(created_at)
      ORDER BY date DESC
    `);

    const newUsersPerDay = await queryMany<{
      date: Date;
      count: string;
    }>(`
      SELECT
        DATE(joined_at) as date,
        COUNT(*) as count
      FROM users
      WHERE joined_at > NOW() - INTERVAL '${days} days'
        AND alias IS NOT NULL
      GROUP BY DATE(joined_at)
      ORDER BY date DESC
    `);

    // Merge data
    const dateMap = new Map<string, { messages: number; media: number; newUsers: number }>();

    for (const d of dailyStats) {
      const dateStr = new Date(d.date).toISOString().split("T")[0];
      dateMap.set(dateStr, {
        messages: parseInt(d.messages),
        media: parseInt(d.media),
        newUsers: 0,
      });
    }

    for (const d of newUsersPerDay) {
      const dateStr = new Date(d.date).toISOString().split("T")[0];
      const existing = dateMap.get(dateStr) || { messages: 0, media: 0, newUsers: 0 };
      existing.newUsers = parseInt(d.count);
      dateMap.set(dateStr, existing);
    }

    const result = Array.from(dateMap.entries())
      .map(([date, stats]) => ({
        date,
        ...stats,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));

    res.json({ daily: result });
  } catch (error) {
    logger.error("[API] Error getting daily stats", { error });
    res.status(500).json({ error: "Failed to get daily statistics" });
  }
});

interface PhashDistributionRow {
  status: string;
  count: string;
}

/**
 * Handler for GET /api/stats/phash.
 *
 * Returns the count of `files` rows grouped by `phash_status`, with NULL
 * folded under the key "null" (string). All keys are always present in the
 * response, even if 0.
 *
 * Indexes: the partial `idx_files_phash_status_first_seen` covers
 * `phash_status='computed'`; other statuses fall back to a small seq scan,
 * which is acceptable for a low-cardinality dashboard query.
 */
export async function handleGetPhashDistribution(
  _req: Request,
  res: Response
): Promise<void> {
  try {
    const rows = await queryMany<PhashDistributionRow>(
      `SELECT COALESCE(phash_status, 'null') AS status, COUNT(*) AS count
       FROM files
       GROUP BY COALESCE(phash_status, 'null')`,
      []
    );
    const result: Record<string, number> = {
      computed: 0,
      pending: 0,
      failed: 0,
      skipped: 0,
      null: 0,
    };
    let total = 0;
    for (const row of rows) {
      const n = parseInt(row.count, 10);
      if (Number.isFinite(n)) {
        result[row.status] = n;
        total += n;
      }
    }
    res.json({ ...result, total });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch phash distribution" });
  }
}

router.get("/phash", handleGetPhashDistribution);

export default router;
