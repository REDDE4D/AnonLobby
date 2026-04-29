"use strict";
/**
 * User Detail Routes
 * Routes for individual user details: GET /:id, GET /:id/raw, PATCH /:id/raw, GET /:id/media-activity
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../../utils/logger");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const roleService_1 = require("../../../bot/services/roleService");
const user_1 = require("../../../bot/services/user");
const statsService_1 = require("../../../bot/services/statsService");
const moderationService_1 = require("../../../bot/services/moderationService");
const db_1 = require("../../../db");
const helpers_1 = require("./helpers");
const router = (0, express_1.Router)({ mergeParams: true });
/**
 * GET /api/users/:id/media-activity
 * Get daily media activity for an active user (last 90 days)
 */
router.get("/:id/media-activity", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const rows = await (0, db_1.queryMany)(`SELECT DATE(created_at) as date, type, COUNT(*) as count
       FROM messages
       WHERE sender_user_id = $1
         AND created_at >= NOW() - INTERVAL '90 days'
       GROUP BY DATE(created_at), type
       ORDER BY date`, [userId]);
        const byDate = new Map();
        for (const row of rows) {
            const dateStr = new Date(row.date).toISOString().split('T')[0];
            if (!byDate.has(dateStr)) {
                byDate.set(dateStr, { total: 0 });
            }
            const entry = byDate.get(dateStr);
            const count = parseInt(row.count);
            entry[row.type] = (entry[row.type] || 0) + count;
            entry.total += count;
        }
        const activity = Array.from(byDate.entries()).map(([date, counts]) => ({
            date,
            ...counts,
        }));
        res.json({ activity });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user media activity", { error });
        res.status(500).json({ error: "Failed to get media activity" });
    }
});
/**
 * GET /api/users/:id/raw
 * Get all raw database columns for a user (admin only, for debugging)
 */
router.get("/:id/raw", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        // Return all columns as-is for debugging
        res.json(user);
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting raw user data", { error });
        res.status(500).json({ error: "Failed to get raw user data" });
    }
});
/**
 * PATCH /api/users/:id/raw
 * Update raw database columns for a user (admin only, for debugging)
 * Accepts { column: string, value: any }
 */
router.patch("/:id/raw", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        if (!helpers_1.EDITABLE_COLUMNS.has(column)) {
            res.status(400).json({ error: `Column '${column}' is not editable` });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        // Use parameterized query to prevent SQL injection
        const dbValue = value === "" ? null : value;
        await (0, db_1.query)(`UPDATE users SET ${column} = $1 WHERE id = $2`, [dbValue, userId]);
        logger_1.logger.info("[API] Raw user column updated", {
            userId,
            column,
            oldValue: user[column],
            newValue: dbValue,
            adminUser: req.user?.username || "unknown",
        });
        // Return updated user
        const updatedUser = await (0, user_1.getUserById)(userId);
        res.json(updatedUser);
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating raw user data", { error });
        res.status(500).json({ error: "Failed to update user data" });
    }
});
/**
 * GET /api/users/:id
 * Get user details by ID
 */
router.get("/:id", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const [stats, activeMute, extendedStats] = await Promise.all([
            (0, statsService_1.getUserStats)(userId),
            (0, moderationService_1.getUserActiveMute)(userId),
            (0, helpers_1.getExtendedUserStats)(userId),
        ]);
        // Get premium status from latest approval record
        const premiumRecord = await (0, db_1.queryOne)(`SELECT telegram_is_premium FROM pending_approvals
       WHERE user_id = $1 AND telegram_is_premium IS NOT NULL
       ORDER BY created_at DESC LIMIT 1`, [userId]);
        res.json({
            id: user.id,
            telegramId: user.telegram_id,
            username: user.username,
            firstName: user.first_name,
            lastName: user.last_name,
            alias: user.alias,
            role: (0, roleService_1.getUserRole)(user)?.name || user.role,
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user", { error });
        res.status(500).json({ error: "Failed to get user" });
    }
});
exports.default = router;
