// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User Detail Routes
 * Routes for individual user details: GET /:id, GET /:id/raw, PATCH /:id/raw, GET /:id/media-activity
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { getUserRole } from "../../../bot/services/roleService";
import { getUserById } from "../../../bot/services/user";
import { getUserStats } from "../../../bot/services/statsService";
import { getUserActiveMute } from "../../../bot/services/moderationService";
import { query, queryOne, queryMany } from "../../../db";
import { getExtendedUserStats, EDITABLE_COLUMNS } from "./helpers";

const router = Router({ mergeParams: true });

/**
 * GET /api/users/:id/media-activity
 * Get daily media activity for an active user (last 90 days)
 */
router.get("/:id/media-activity", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const rows = await queryMany<{ date: string; type: string; count: string }>(
      `SELECT DATE(created_at) as date, type, COUNT(*) as count
       FROM messages
       WHERE sender_user_id = $1
         AND created_at >= NOW() - INTERVAL '90 days'
       GROUP BY DATE(created_at), type
       ORDER BY date`,
      [userId]
    );

    const byDate = new Map<string, Record<string, number>>();
    for (const row of rows) {
      const dateStr = new Date(row.date).toISOString().split('T')[0];
      if (!byDate.has(dateStr)) {
        byDate.set(dateStr, { total: 0 });
      }
      const entry = byDate.get(dateStr)!;
      const count = parseInt(row.count);
      entry[row.type] = (entry[row.type] || 0) + count;
      entry.total += count;
    }

    const activity = Array.from(byDate.entries()).map(([date, counts]) => ({
      date,
      ...counts,
    }));

    res.json({ activity });
  } catch (error) {
    logger.error("[API] Error getting user media activity", { error });
    res.status(500).json({ error: "Failed to get media activity" });
  }
});

/**
 * GET /api/users/:id/raw
 * Get all raw database columns for a user (admin only, for debugging)
 */
router.get("/:id/raw", requireAdmin, async (req: Request, res: Response) => {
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

    // Return all columns as-is for debugging
    res.json(user);
  } catch (error) {
    logger.error("[API] Error getting raw user data", { error });
    res.status(500).json({ error: "Failed to get raw user data" });
  }
});

/**
 * PATCH /api/users/:id/raw
 * Update raw database columns for a user (admin only, for debugging)
 * Accepts { column: string, value: any }
 */
router.patch("/:id/raw", requireAdmin, async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const { column, value } = req.body;
    if (!column || typeof column !== "string") {
      res.status(400).json({ error: "Missing or invalid column name" });
      return;
    }

    if (!EDITABLE_COLUMNS.has(column)) {
      res.status(400).json({ error: `Column '${column}' is not editable` });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Use parameterized query to prevent SQL injection
    const dbValue = value === "" ? null : value;
    await query(
      `UPDATE users SET ${column} = $1 WHERE id = $2`,
      [dbValue, userId]
    );

    logger.info("[API] Raw user column updated", {
      userId,
      column,
      oldValue: (user as any)[column],
      newValue: dbValue,
      adminUser: (req as any).user?.username || "unknown",
    });

    // Return updated user
    const updatedUser = await getUserById(userId);
    res.json(updatedUser);
  } catch (error) {
    logger.error("[API] Error updating raw user data", { error });
    res.status(500).json({ error: "Failed to update user data" });
  }
});

/**
 * GET /api/users/:id
 * Get user details by ID
 */
router.get("/:id", async (req: Request, res: Response) => {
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

    const [stats, activeMute, extendedStats] = await Promise.all([
      getUserStats(userId),
      getUserActiveMute(userId),
      getExtendedUserStats(userId),
    ]);

    // Get premium status from latest approval record
    const premiumRecord = await queryOne<{ telegram_is_premium: boolean }>(
      `SELECT telegram_is_premium FROM pending_approvals
       WHERE user_id = $1 AND telegram_is_premium IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`,
      [userId]
    );

    res.json({
      id: user.id,
      telegramId: user.telegram_id,
      username: user.username,
      firstName: user.first_name,
      lastName: user.last_name,
      alias: user.alias,
      role: getUserRole(user)?.name || user.role,
      roleId: user.role_id,
      reputation: user.reputation,
      isBanned: user.is_banned,
      banReason: user.ban_reason,
      bannedUntil: user.banned_until,
      isWhitelisted: user.is_whitelisted,
      weeklyMediaCount: user.weekly_media_count,
      lastActiveAt: user.last_active_at,
      lastMediaAt: user.last_media_at,
      joinedAt: user.joined_at,
      createdAt: user.created_at,
      // Additional profile fields
      profileBio: user.profile_bio,
      customReactions: user.custom_reactions,
      languageCode: user.language_code,
      isPremium: premiumRecord?.telegram_is_premium ?? null,
      isApproved: user.is_approved ?? null,
      needsReapproval: user.needs_reapproval ?? false,
      hasSubmittedIntro: user.has_submitted_intro ?? false,
      introSubmittedAt: user.intro_submitted_at,
      aliasChangedAt: user.alias_changed_at,
      weeklyPeriodStart: user.weekly_period_start,
      initialMediaCount: user.initial_media_count,
      initialWindowExpiresAt: user.initial_window_expires_at,
      pinnedMessagesUsedThisWeek: user.pinned_messages_used_this_week ?? 0,
      lastArchivePurchaseAt: user.last_archive_purchase_at,
      stats: stats
        ? {
            totalMessages: stats.totalMessages,
            totalMedia: stats.totalMedia,
            mediaByType: stats.mediaByType,
            weeklyMediaRequired: stats.weeklyMediaRequired,
            warningsCount: stats.warningsCount,
            rankName: stats.rankName,
            rankEmoji: stats.rank,
          }
        : null,
      extendedStats,
      activeMute: activeMute
        ? {
            id: activeMute.id,
            reason: activeMute.reason,
            mutedUntil: activeMute.muted_until,
          }
        : null,
    });
  } catch (error) {
    logger.error("[API] Error getting user", { error });
    res.status(500).json({ error: "Failed to get user" });
  }
});

export default router;
