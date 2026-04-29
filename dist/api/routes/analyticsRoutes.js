"use strict";
/**
 * Analytics Routes
 * Provides comprehensive analytics data for the dashboard
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const db_1 = require("../../db");
const router = (0, express_1.Router)();
// All routes require authentication and moderator role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireMod);
/**
 * GET /api/analytics/retention
 * Get user retention metrics from daily_user_statistics
 */
router.get("/retention", async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 30, 90);
        // Get daily statistics for the requested period
        const stats = await (0, db_1.queryMany)(`
      SELECT
        check_date,
        total_active_users,
        blocked_count,
        deactivated_count,
        archived_count,
        day_over_day_change,
        weekly_churn_rate,
        monthly_churn_rate
      FROM daily_user_statistics
      WHERE check_date >= CURRENT_DATE - INTERVAL '${days} days'
      ORDER BY check_date ASC
    `);
        // Get new users per day from users table
        const newUsers = await (0, db_1.queryMany)(`
      SELECT
        DATE(joined_at) as date,
        COUNT(*) as count
      FROM users
      WHERE joined_at >= CURRENT_DATE - INTERVAL '${days} days'
        AND joined_at IS NOT NULL
        AND is_archived = FALSE
      GROUP BY DATE(joined_at)
      ORDER BY date ASC
    `);
        // Get current totals (banned includes archived users)
        const totals = await (0, db_1.queryOne)(`
      SELECT
        COUNT(*) FILTER (WHERE NOT is_banned AND alias IS NOT NULL AND NOT is_archived) as active_users,
        (
          COUNT(*) FILTER (WHERE is_banned AND NOT is_archived) +
          COALESCE((SELECT COUNT(*) FROM archived_users WHERE is_banned = TRUE), 0)
        ) as banned_users,
        COUNT(*) FILTER (WHERE NOT is_archived) as total_users
      FROM users
    `);
        // Get churn by reason summary
        const churnByReason = await (0, db_1.queryMany)(`
      SELECT
        deletion_reason,
        COUNT(*) as count
      FROM archived_users
      WHERE archived_at >= CURRENT_DATE - INTERVAL '30 days'
      GROUP BY deletion_reason
      ORDER BY count DESC
    `);
        res.json({
            daily: stats.map((s) => ({
                date: s.check_date,
                activeUsers: s.total_active_users,
                blocked: s.blocked_count,
                deactivated: s.deactivated_count,
                archived: s.archived_count,
                dayOverDayChange: s.day_over_day_change,
                weeklyChurnRate: parseFloat(s.weekly_churn_rate) || 0,
                monthlyChurnRate: parseFloat(s.monthly_churn_rate) || 0,
            })),
            newUsersDaily: newUsers.map((n) => ({
                date: n.date,
                count: parseInt(n.count),
            })),
            totals: {
                activeUsers: parseInt(totals?.active_users || "0"),
                bannedUsers: parseInt(totals?.banned_users || "0"),
                totalUsers: parseInt(totals?.total_users || "0"),
            },
            churnByReason: churnByReason.map((c) => ({
                reason: c.deletion_reason,
                count: parseInt(c.count),
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting retention analytics", { error });
        res.status(500).json({ error: "Failed to get retention analytics" });
    }
});
/**
 * GET /api/analytics/moderation
 * Get moderation action statistics and breakdowns
 */
router.get("/moderation", async (_req, res) => {
    try {
        // Get counts by time period
        const counts = await (0, db_1.queryOne)(`
      SELECT
        -- 24 hour counts
        (SELECT COUNT(*) FROM bans WHERE created_at >= NOW() - INTERVAL '24 hours' AND NOT is_deleted) as bans_24h,
        (SELECT COUNT(*) FROM warnings WHERE created_at >= NOW() - INTERVAL '24 hours' AND NOT is_deleted) as warnings_24h,
        (SELECT COUNT(*) FROM kicks WHERE created_at >= NOW() - INTERVAL '24 hours' AND NOT is_deleted) as kicks_24h,
        (SELECT COUNT(*) FROM mutes WHERE created_at >= NOW() - INTERVAL '24 hours') as mutes_24h,

        -- 7 day counts
        (SELECT COUNT(*) FROM bans WHERE created_at >= NOW() - INTERVAL '7 days' AND NOT is_deleted) as bans_7d,
        (SELECT COUNT(*) FROM warnings WHERE created_at >= NOW() - INTERVAL '7 days' AND NOT is_deleted) as warnings_7d,
        (SELECT COUNT(*) FROM kicks WHERE created_at >= NOW() - INTERVAL '7 days' AND NOT is_deleted) as kicks_7d,
        (SELECT COUNT(*) FROM mutes WHERE created_at >= NOW() - INTERVAL '7 days') as mutes_7d,

        -- All time counts
        (SELECT COUNT(*) FROM bans WHERE NOT is_deleted) as bans_total,
        (SELECT COUNT(*) FROM warnings WHERE NOT is_deleted) as warnings_total,
        (SELECT COUNT(*) FROM kicks WHERE NOT is_deleted) as kicks_total,
        (SELECT COUNT(*) FROM mutes) as mutes_total
    `);
        // Get bans by reason breakdown
        const bansByReason = await (0, db_1.queryMany)(`
      SELECT
        COALESCE(NULLIF(reason, ''), 'No reason given') as reason,
        COUNT(*) as count
      FROM bans
      WHERE NOT is_deleted
      GROUP BY COALESCE(NULLIF(reason, ''), 'No reason given')
      ORDER BY count DESC
      LIMIT 10
    `);
        // Get actions by moderator
        const actionsByModerator = await (0, db_1.queryMany)(`
      SELECT
        u.alias as moderator,
        COUNT(*) FILTER (WHERE action_type = 'ban') as bans,
        COUNT(*) FILTER (WHERE action_type = 'warning') as warnings,
        COUNT(*) FILTER (WHERE action_type = 'kick') as kicks,
        COUNT(*) FILTER (WHERE action_type = 'mute') as mutes,
        COUNT(*) as total
      FROM (
        SELECT issued_by_user_id, 'ban' as action_type FROM bans WHERE NOT is_deleted
        UNION ALL
        SELECT issued_by_user_id, 'warning' as action_type FROM warnings WHERE NOT is_deleted
        UNION ALL
        SELECT issued_by_user_id, 'kick' as action_type FROM kicks WHERE NOT is_deleted
        UNION ALL
        SELECT issued_by_user_id, 'mute' as action_type FROM mutes
      ) actions
      JOIN users u ON actions.issued_by_user_id = u.id
      GROUP BY u.alias
      ORDER BY total DESC
      LIMIT 10
    `);
        // Get daily activity trend for last 30 days
        const dailyTrend = await (0, db_1.queryMany)(`
      SELECT
        date,
        SUM(bans) as bans,
        SUM(warnings) as warnings,
        SUM(kicks) as kicks,
        SUM(mutes) as mutes
      FROM (
        SELECT DATE(created_at) as date, COUNT(*) as bans, 0 as warnings, 0 as kicks, 0 as mutes
        FROM bans WHERE created_at >= CURRENT_DATE - INTERVAL '30 days' AND NOT is_deleted
        GROUP BY DATE(created_at)
        UNION ALL
        SELECT DATE(created_at) as date, 0, COUNT(*), 0, 0
        FROM warnings WHERE created_at >= CURRENT_DATE - INTERVAL '30 days' AND NOT is_deleted
        GROUP BY DATE(created_at)
        UNION ALL
        SELECT DATE(created_at) as date, 0, 0, COUNT(*), 0
        FROM kicks WHERE created_at >= CURRENT_DATE - INTERVAL '30 days' AND NOT is_deleted
        GROUP BY DATE(created_at)
        UNION ALL
        SELECT DATE(created_at) as date, 0, 0, 0, COUNT(*)
        FROM mutes WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'
        GROUP BY DATE(created_at)
      ) combined
      GROUP BY date
      ORDER BY date ASC
    `);
        res.json({
            counts: {
                hour24: {
                    bans: parseInt(counts?.bans_24h || "0"),
                    warnings: parseInt(counts?.warnings_24h || "0"),
                    kicks: parseInt(counts?.kicks_24h || "0"),
                    mutes: parseInt(counts?.mutes_24h || "0"),
                },
                days7: {
                    bans: parseInt(counts?.bans_7d || "0"),
                    warnings: parseInt(counts?.warnings_7d || "0"),
                    kicks: parseInt(counts?.kicks_7d || "0"),
                    mutes: parseInt(counts?.mutes_7d || "0"),
                },
                allTime: {
                    bans: parseInt(counts?.bans_total || "0"),
                    warnings: parseInt(counts?.warnings_total || "0"),
                    kicks: parseInt(counts?.kicks_total || "0"),
                    mutes: parseInt(counts?.mutes_total || "0"),
                },
            },
            bansByReason: bansByReason.map((b) => ({
                reason: b.reason,
                count: parseInt(b.count),
            })),
            actionsByModerator: actionsByModerator.map((a) => ({
                moderator: a.moderator,
                bans: parseInt(a.bans),
                warnings: parseInt(a.warnings),
                kicks: parseInt(a.kicks),
                mutes: parseInt(a.mutes),
                total: parseInt(a.total),
            })),
            dailyTrend: dailyTrend.map((d) => ({
                date: d.date,
                bans: parseInt(d.bans),
                warnings: parseInt(d.warnings),
                kicks: parseInt(d.kicks),
                mutes: parseInt(d.mutes),
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting moderation analytics", { error });
        res.status(500).json({ error: "Failed to get moderation analytics" });
    }
});
/**
 * GET /api/analytics/approvals
 * Get approval funnel and rejection statistics
 */
router.get("/approvals", async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 30, 90);
        // Get approval counts
        const counts = await (0, db_1.queryOne)(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'pending') as pending,
        COUNT(*) FILTER (WHERE status = 'approved') as approved,
        COUNT(*) FILTER (WHERE status = 'rejected') as rejected,
        COUNT(*) as total
      FROM pending_approvals
      WHERE created_at >= CURRENT_DATE - INTERVAL '${days} days'
    `);
        // Get rejection reasons breakdown
        const rejectionReasons = await (0, db_1.queryMany)(`
      SELECT
        COALESCE(reason_text, 'No reason') as reason,
        COUNT(*) as count
      FROM rejection_reason_usage
      WHERE used_at >= CURRENT_DATE - INTERVAL '${days} days'
      GROUP BY reason_text
      ORDER BY count DESC
      LIMIT 10
    `);
        // Get daily approval trend
        const dailyTrend = await (0, db_1.queryMany)(`
      SELECT
        DATE(created_at) as date,
        COUNT(*) FILTER (WHERE status = 'approved') as approved,
        COUNT(*) FILTER (WHERE status = 'rejected') as rejected,
        COUNT(*) FILTER (WHERE status = 'pending') as pending
      FROM pending_approvals
      WHERE created_at >= CURRENT_DATE - INTERVAL '${days} days'
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `);
        // Calculate conversion rate
        const total = parseInt(counts?.total || "0");
        const approved = parseInt(counts?.approved || "0");
        const conversionRate = total > 0 ? ((approved / total) * 100).toFixed(1) : "0";
        res.json({
            funnel: {
                pending: parseInt(counts?.pending || "0"),
                approved: approved,
                rejected: parseInt(counts?.rejected || "0"),
                total: total,
                conversionRate: parseFloat(conversionRate),
            },
            rejectionReasons: rejectionReasons.map((r) => ({
                reason: r.reason,
                count: parseInt(r.count),
            })),
            dailyTrend: dailyTrend.map((d) => ({
                date: d.date,
                approved: parseInt(d.approved),
                rejected: parseInt(d.rejected),
                pending: parseInt(d.pending),
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting approval analytics", { error });
        res.status(500).json({ error: "Failed to get approval analytics" });
    }
});
/**
 * GET /api/analytics/messages
 * Get message and engagement analytics
 */
router.get("/messages", async (req, res) => {
    try {
        const days = Math.min(parseInt(req.query.days) || 30, 90);
        // Get daily message trend
        // Count media groups as single items, not individual messages
        // A media group (album) should count as 1 message, not N messages
        const dailyTrend = await (0, db_1.queryMany)(`
      SELECT
        DATE(created_at) as date,
        COUNT(DISTINCT COALESCE(media_group_id, id::text)) as total_messages,
        COUNT(DISTINCT COALESCE(media_group_id, id::text)) FILTER (WHERE type != 'text') as media_count
      FROM messages
      WHERE created_at >= CURRENT_DATE - INTERVAL '${days} days'
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `);
        // Get rating totals
        const ratings = await (0, db_1.queryOne)(`
      SELECT
        COUNT(*) FILTER (WHERE rating_type = 'like') as likes,
        COUNT(*) FILTER (WHERE rating_type = 'dislike') as dislikes
      FROM message_ratings
    `);
        // Get peak activity hours (UTC)
        const peakHours = await (0, db_1.queryMany)(`
      SELECT
        EXTRACT(HOUR FROM created_at) as hour,
        COUNT(*) as count
      FROM messages
      WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'
      GROUP BY EXTRACT(HOUR FROM created_at)
      ORDER BY hour ASC
    `);
        // Get top rated messages (with like ratio)
        const topRated = await (0, db_1.queryMany)(`
      SELECT
        m.id,
        m.type,
        m.caption,
        u.alias as sender_alias,
        COUNT(*) FILTER (WHERE mr.rating_type = 'like') as likes,
        COUNT(*) FILTER (WHERE mr.rating_type = 'dislike') as dislikes,
        COUNT(*) as total_ratings
      FROM messages m
      JOIN users u ON m.sender_user_id = u.id
      JOIN message_ratings mr ON m.id = mr.message_id
      GROUP BY m.id, m.type, m.caption, u.alias
      HAVING COUNT(*) >= 3
      ORDER BY (COUNT(*) FILTER (WHERE mr.rating_type = 'like')::float / COUNT(*)::float) DESC,
               COUNT(*) DESC
      LIMIT 10
    `);
        // Calculate like ratio
        const likes = parseInt(ratings?.likes || "0");
        const dislikes = parseInt(ratings?.dislikes || "0");
        const totalRatings = likes + dislikes;
        const likeRatio = totalRatings > 0 ? ((likes / totalRatings) * 100).toFixed(1) : "0";
        res.json({
            dailyTrend: dailyTrend.map((d) => ({
                date: d.date,
                messages: parseInt(d.total_messages),
                media: parseInt(d.media_count),
            })),
            ratings: {
                likes: likes,
                dislikes: dislikes,
                total: totalRatings,
                likeRatio: parseFloat(likeRatio),
            },
            peakHours: peakHours.map((p) => ({
                hour: parseInt(p.hour),
                count: parseInt(p.count),
            })),
            topRated: topRated.map((t) => ({
                id: t.id,
                type: t.type,
                caption: t.caption,
                senderAlias: t.sender_alias,
                likes: parseInt(t.likes),
                dislikes: parseInt(t.dislikes),
                totalRatings: parseInt(t.total_ratings),
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting message analytics", { error });
        res.status(500).json({ error: "Failed to get message analytics" });
    }
});
/**
 * GET /api/analytics/blocks
 * Get block relationship analytics
 */
router.get("/blocks", async (_req, res) => {
    try {
        // Get total blocks and unique user counts
        const totals = await (0, db_1.queryOne)(`
      SELECT
        COUNT(*) as total_blocks,
        COUNT(DISTINCT blocker_user_id) as users_who_block,
        COUNT(DISTINCT blocked_user_id) as users_blocked
      FROM blocks
    `);
        // Get most blocked users
        const mostBlocked = await (0, db_1.queryMany)(`
      SELECT
        u.alias,
        COUNT(*) as block_count
      FROM blocks b
      JOIN users u ON b.blocked_user_id = u.id
      WHERE u.alias IS NOT NULL
      GROUP BY u.alias
      ORDER BY block_count DESC
      LIMIT 10
    `);
        // Get users who block the most
        const mostBlocking = await (0, db_1.queryMany)(`
      SELECT
        u.alias,
        COUNT(*) as block_count
      FROM blocks b
      JOIN users u ON b.blocker_user_id = u.id
      WHERE u.alias IS NOT NULL
      GROUP BY u.alias
      ORDER BY block_count DESC
      LIMIT 10
    `);
        // Get daily block trend
        const dailyTrend = await (0, db_1.queryMany)(`
      SELECT
        DATE(created_at) as date,
        COUNT(*) as count
      FROM blocks
      WHERE created_at >= CURRENT_DATE - INTERVAL '30 days'
      GROUP BY DATE(created_at)
      ORDER BY date ASC
    `);
        res.json({
            totals: {
                totalBlocks: parseInt(totals?.total_blocks || "0"),
                usersWhoBlock: parseInt(totals?.users_who_block || "0"),
                usersBlocked: parseInt(totals?.users_blocked || "0"),
            },
            mostBlocked: mostBlocked.map((m) => ({
                alias: m.alias,
                blockCount: parseInt(m.block_count),
            })),
            mostBlocking: mostBlocking.map((m) => ({
                alias: m.alias,
                blockCount: parseInt(m.block_count),
            })),
            dailyTrend: dailyTrend.map((d) => ({
                date: d.date,
                count: parseInt(d.count),
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting block analytics", { error });
        res.status(500).json({ error: "Failed to get block analytics" });
    }
});
exports.default = router;
