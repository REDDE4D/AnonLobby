"use strict";
/**
 * Statistics Routes
 * Provides aggregated statistics and leaderboards
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const db_1 = require("../../db");
const leaderboardService_1 = require("../../bot/services/leaderboardService");
const router = (0, express_1.Router)();
// All routes require authentication (session or API key) and moderator role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireMod);
/**
 * GET /api/stats/overview
 * Get general statistics overview
 */
router.get("/overview", async (_req, res) => {
    try {
        // Get user counts (includes archived users removed for punitive reasons)
        const userStats = await (0, db_1.queryOne)(`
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
        const pendingApprovals = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM pending_approvals WHERE status = 'pending'");
        // Get open flags count
        const openFlags = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM flags WHERE status = 'open'");
        // Get media stats from last 24 hours
        const mediaStats = await (0, db_1.queryOne)(`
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting stats overview", { error });
        res.status(500).json({ error: "Failed to get statistics" });
    }
});
/**
 * GET /api/stats/leaderboard
 * Get leaderboard data
 */
router.get("/leaderboard", async (req, res) => {
    try {
        const type = req.query.type || "reputation";
        const limit = Math.min(parseInt(req.query.limit) || 100, 100);
        let period = "all_time";
        let category = "reputation";
        // Map type to period/category
        if (type === "reputation") {
            period = "all_time";
            category = "reputation";
        }
        else if (type === "daily") {
            period = "daily";
            category = "all_media";
        }
        else if (type === "weekly") {
            period = "weekly";
            category = "all_media";
        }
        else if (type === "monthly") {
            period = "monthly";
            category = "all_media";
        }
        const entries = await (0, leaderboardService_1.getLeaderboard)(period, category, limit);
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting leaderboard", { error });
        res.status(500).json({ error: "Failed to get leaderboard" });
    }
});
/**
 * GET /api/stats/media
 * Get media breakdown by type
 */
router.get("/media", async (_req, res) => {
    try {
        const mediaBreakdown = await (0, db_1.queryMany)(`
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting media stats", { error });
        res.status(500).json({ error: "Failed to get media statistics" });
    }
});
/**
 * GET /api/stats/daily
 * Get daily statistics trends
 */
router.get("/daily", async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 30, 90);
        const dailyStats = await (0, db_1.queryMany)(`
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
        const newUsersPerDay = await (0, db_1.queryMany)(`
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
        const dateMap = new Map();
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting daily stats", { error });
        res.status(500).json({ error: "Failed to get daily statistics" });
    }
});
exports.default = router;
