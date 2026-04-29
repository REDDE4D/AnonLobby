"use strict";
/**
 * User Management Routes
 * CRUD operations for user management
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const roleService_1 = require("../../bot/services/roleService");
const user_1 = require("../../bot/services/user");
const settingsManager_1 = require("../../utils/settingsManager");
const statsService_1 = require("../../bot/services/statsService");
const moderationService_1 = require("../../bot/services/moderationService");
const db_1 = require("../../db");
const index_1 = require("../index");
const config_1 = require("../../utils/config");
const router = (0, express_1.Router)();
/**
 * Get extended aggregate stats for a user (run in parallel for performance)
 */
async function getExtendedUserStats(userId) {
    const countQuery = (sql, params = [userId]) => (0, db_1.queryOne)(sql, params).then((r) => parseInt(r?.count || "0"));
    const [followersCount, followingCount, pollsCreated, pollVotesCast, likesGiven, dislikesGiven, likesReceived, dislikesReceived, reactionsGiven, pinnedMessagesCount, ticketsCreated, archivePurchases, kicksCount, bansCount, mutesCount,] = await Promise.all([
        countQuery("SELECT COUNT(*) as count FROM user_followers WHERE followed_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM user_followers WHERE follower_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM polls WHERE created_by_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM poll_votes WHERE user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM message_ratings WHERE user_id = $1 AND rating_type = 'like'"),
        countQuery("SELECT COUNT(*) as count FROM message_ratings WHERE user_id = $1 AND rating_type = 'dislike'"),
        countQuery(`SELECT COUNT(*) as count FROM message_ratings mr
       JOIN messages m ON m.id = mr.message_id
       WHERE m.sender_user_id = $1 AND mr.rating_type = 'like'`),
        countQuery(`SELECT COUNT(*) as count FROM message_ratings mr
       JOIN messages m ON m.id = mr.message_id
       WHERE m.sender_user_id = $1 AND mr.rating_type = 'dislike'`),
        countQuery("SELECT COUNT(*) as count FROM message_reactions WHERE user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM pinned_messages WHERE pinned_by_user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM support_tickets WHERE user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM archive_purchases WHERE user_id = $1"),
        countQuery("SELECT COUNT(*) as count FROM kicks WHERE user_id = $1 AND is_deleted = FALSE"),
        countQuery("SELECT COUNT(*) as count FROM bans WHERE user_id = $1 AND is_deleted = FALSE"),
        countQuery("SELECT COUNT(*) as count FROM mutes WHERE user_id = $1"),
    ]);
    return {
        followersCount,
        followingCount,
        pollsCreated,
        pollVotesCast,
        likesGiven,
        dislikesGiven,
        likesReceived,
        dislikesReceived,
        reactionsGiven,
        pinnedMessagesCount,
        ticketsCreated,
        archivePurchases,
        kicksCount,
        bansCount,
        mutesCount,
    };
}
// All routes require authentication (session or API key) and moderator role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireMod);
/**
 * GET /api/users
 * List users with pagination and filtering
 */
router.get("/", async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = Math.min(parseInt(req.query.limit) || 20, 100);
        const offset = (page - 1) * limit;
        const search = req.query.search;
        const role = req.query.role;
        const status = req.query.status;
        // Sorting
        const sortField = req.query.sortField;
        const sortDirection = req.query.sortDirection;
        // Additional filters
        const joinedAfter = req.query.joinedAfter;
        const joinedBefore = req.query.joinedBefore;
        const reputationMin = req.query.reputationMin;
        const reputationMax = req.query.reputationMax;
        const lastActiveAfter = req.query.lastActiveAfter;
        const federationTransferred = req.query.federationTransferred === "true";
        // Build query conditions
        let whereConditions = ["alias IS NOT NULL"];
        const params = [];
        let paramIndex = 1;
        if (search) {
            // Check if search is a numeric telegram_id
            const numericSearch = search.replace(/\D/g, '');
            if (numericSearch && numericSearch.length >= 5) {
                // Search includes telegram_id (exact or prefix match for numeric searches)
                whereConditions.push(`(LOWER(alias) LIKE $${paramIndex} OR LOWER(username) LIKE $${paramIndex} OR LOWER(first_name) LIKE $${paramIndex} OR telegram_id::text LIKE $${paramIndex + 1})`);
                params.push(`%${search.toLowerCase()}%`);
                params.push(`${numericSearch}%`);
                paramIndex += 2;
            }
            else {
                // Standard text search (alias, username, first_name)
                whereConditions.push(`(LOWER(alias) LIKE $${paramIndex} OR LOWER(username) LIKE $${paramIndex} OR LOWER(first_name) LIKE $${paramIndex})`);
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
        }
        else if (status === "banned") {
            whereConditions.push("is_banned = TRUE");
        }
        else if (status === "whitelisted") {
            whereConditions.push("is_whitelisted = TRUE");
        }
        if (federationTransferred) {
            whereConditions.push("(archived_reason = 'federation_transfer' OR federation_transferred_to IS NOT NULL)");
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
        const allowedSortFields = {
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
        const countResult = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM users WHERE ${whereClause}`, params);
        const total = parseInt(countResult?.count || "0");
        // Get users
        const users = await (0, db_1.queryMany)(`SELECT
        id, telegram_id, username, first_name, last_name, alias,
        role, reputation, is_banned, is_whitelisted,
        weekly_media_count, last_active_at, joined_at,
        federation_transferred_to, archived_at, archived_reason
      FROM users
      WHERE ${whereClause}
      ORDER BY ${orderByClause}
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`, [...params, limit, offset]);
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error listing users", { error });
        res.status(500).json({ error: "Failed to list users" });
    }
});
/**
 * GET /api/users/search-all
 * Global search across active, inactive, and archived users (admin only)
 * NOTE: This route MUST be defined before /:id to prevent Express matching "search-all" as an ID
 */
router.get("/search-all", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const search = req.query.search;
        const limit = Math.min(parseInt(req.query.limit) || 10, 50);
        if (!search || search.trim().length === 0) {
            res.json({ active: [], archived: [] });
            return;
        }
        const searchTerm = `%${search.toLowerCase()}%`;
        // Search active users
        const activeUsers = await (0, db_1.queryMany)(`SELECT id, telegram_id, username, first_name, last_name, alias,
              role, reputation, is_banned, is_whitelisted, last_active_at, joined_at
       FROM users
       WHERE LOWER(alias) LIKE $1 OR LOWER(username) LIKE $1 OR LOWER(first_name) LIKE $1
             OR CAST(telegram_id AS TEXT) LIKE $1
       ORDER BY alias ASC
       LIMIT $2`, [searchTerm, limit]);
        // Search archived users
        const archivedUsers = await (0, db_1.queryMany)(`SELECT archive_id, id as original_id, telegram_id, username, first_name, last_name, alias,
              role, reputation, is_whitelisted, deletion_reason, archived_at, joined_at, last_active_at
       FROM archived_users
       WHERE restored_at IS NULL
             AND (LOWER(alias) LIKE $1 OR LOWER(username) LIKE $1 OR LOWER(first_name) LIKE $1
                  OR CAST(telegram_id AS TEXT) LIKE $1)
       ORDER BY alias ASC
       LIMIT $2`, [searchTerm, limit]);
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error in global user search", { error });
        res.status(500).json({ error: "Failed to search users" });
    }
});
/**
 * GET /api/users/inactive
 * List inactive users who have missed their weekly quota
 * Excludes: admins, mods, whitelisted, banned users
 * NOTE: This route MUST be defined before /:id to prevent Express matching "inactive" as an ID
 */
router.get("/inactive", async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = Math.min(parseInt(req.query.limit) || 20, 100);
        const offset = (page - 1) * limit;
        const days = parseInt(req.query.days) || 7;
        const sortField = req.query.sortField;
        const sortDirection = req.query.sortDirection;
        const weeklyRequirement = settingsManager_1.settingsManager.getWeeklyMediaRequirement();
        // Build ORDER BY clause
        const allowedSortFields = {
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
        const countResult = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM users
       WHERE is_banned = FALSE
       AND alias IS NOT NULL
       AND role = 'user'
       AND is_whitelisted = FALSE
       AND last_active_at < NOW() - INTERVAL '1 day' * $1
       AND weekly_media_count < $2`, [days, weeklyRequirement]);
        const total = parseInt(countResult?.count || "0");
        // Get users
        const users = await (0, db_1.queryMany)(`SELECT
        id, telegram_id, username, first_name, last_name, alias,
        role, reputation, is_banned, is_whitelisted,
        weekly_media_count, last_active_at, joined_at
      FROM users
      WHERE is_banned = FALSE
        AND alias IS NOT NULL
        AND role = 'user'
        AND is_whitelisted = FALSE
        AND last_active_at < NOW() - INTERVAL '1 day' * $1
        AND weekly_media_count < $2
      ORDER BY ${orderByClause}
      LIMIT $3 OFFSET $4`, [days, weeklyRequirement, limit, offset]);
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error listing inactive users", { error });
        res.status(500).json({ error: "Failed to list inactive users" });
    }
});
/**
 * POST /api/users/inactive/bulk-delete
 * Bulk delete inactive users (admin only)
 * NOTE: This route MUST be defined before /:id to prevent Express matching "inactive" as an ID
 */
router.post("/inactive/bulk-delete", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        const failed = [];
        for (const userId of userIds) {
            try {
                const user = await (0, user_1.getUserById)(userId);
                if (!user) {
                    failed.push(userId);
                    continue;
                }
                // Skip users with moderation permissions or whitelisted
                const userRole = (0, roleService_1.getUserRole)(user);
                if ((userRole && userRole.hierarchy_level > 0) || user.is_whitelisted) {
                    failed.push(userId);
                    continue;
                }
                await (0, user_1.deleteUserWithReason)(userId, "admin_manual", req.user.id);
                deletedCount++;
            }
            catch (error) {
                logger_1.logger.error(`[API] Failed to delete user ${userId} in bulk operation`, { error });
                failed.push(userId);
            }
        }
        logger_1.logger.info("[API] Bulk user deletion completed", {
            deletedCount,
            failedCount: failed.length,
            deletedBy: req.user.telegram_id,
        });
        res.json({
            success: true,
            deleted: deletedCount,
            failed: failed.length,
            failedIds: failed,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error in bulk user deletion", { error });
        res.status(500).json({ error: "Failed to delete users" });
    }
});
/**
 * GET /api/users/archived
 * List archived users with pagination and filtering
 * NOTE: This route MUST be defined before /:id to prevent Express matching "archived" as an ID
 */
router.get("/archived", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = Math.min(parseInt(req.query.limit) || 20, 100);
        const offset = (page - 1) * limit;
        const search = req.query.search;
        const reason = req.query.reason;
        const sortField = req.query.sortField;
        const sortDirection = req.query.sortDirection;
        const federationTransferred = req.query.federationTransferred === "true";
        // Build query conditions
        let whereConditions = ["a.restored_at IS NULL"]; // Only show non-restored archives
        const params = [];
        let paramIndex = 1;
        // Search by alias, username, or telegram_id
        if (search) {
            whereConditions.push(`(LOWER(a.alias) LIKE $${paramIndex} OR LOWER(a.username) LIKE $${paramIndex} OR CAST(a.telegram_id AS TEXT) LIKE $${paramIndex})`);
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
        const whereClause = whereConditions.join(" AND ");
        // Validate and build ORDER BY clause
        const allowedSortFields = {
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
        const countResult = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM archived_users a LEFT JOIN users u ON u.telegram_id = a.telegram_id WHERE ${whereClause}`, params);
        const total = parseInt(countResult?.count || "0");
        // Get archived users
        const users = await (0, db_1.queryMany)(`SELECT
        a.archive_id, a.id as original_id, a.telegram_id, a.username, a.first_name, a.last_name, a.alias,
        a.role, a.reputation, a.is_whitelisted, a.deletion_reason, a.deleted_by_admin_id,
        a.archived_at, a.joined_at, a.last_active_at,
        u.federation_transferred_to
      FROM archived_users a
      LEFT JOIN users u ON u.telegram_id = a.telegram_id
      WHERE ${whereClause}
      ORDER BY ${orderByClause}
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`, [...params, limit, offset]);
        // Get unique deletion reasons for filter dropdown
        const reasonsResult = await (0, db_1.queryMany)(`SELECT DISTINCT deletion_reason FROM archived_users WHERE deletion_reason IS NOT NULL ORDER BY deletion_reason`);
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error listing archived users", { error });
        res.status(500).json({ error: "Failed to list archived users" });
    }
});
/**
 * GET /api/users/archived/:archiveId
 * Get a single archived user's details (admin only)
 */
router.get("/archived/:archiveId", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const archiveId = parseInt(req.params.archiveId);
        if (isNaN(archiveId)) {
            res.status(400).json({ error: "Invalid archive ID" });
            return;
        }
        const archived = await (0, db_1.queryOne)(`SELECT
        archive_id, id as original_id, telegram_id, username, first_name, last_name, alias,
        role, role_id, reputation, is_whitelisted, deletion_reason, deleted_by_admin_id,
        archived_at, joined_at, last_active_at, created_at,
        initial_media_count, weekly_media_count, last_media_at,
        is_banned, ban_reason, banned_until,
        has_submitted_intro, intro_submitted_at,
        profile_bio, custom_reactions, language_code,
        pinned_messages_used_this_week, alias_changed_at
      FROM archived_users
      WHERE archive_id = $1 AND restored_at IS NULL`, [archiveId]);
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting archived user", { error });
        res.status(500).json({ error: "Failed to get archived user" });
    }
});
/**
 * GET /api/users/archived/:archiveId/cooldown
 * Get cooldown/removal info for an archived user (admin only)
 */
router.get("/archived/:archiveId/cooldown", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const archiveId = parseInt(req.params.archiveId);
        if (isNaN(archiveId)) {
            res.status(400).json({ error: "Invalid archive ID" });
            return;
        }
        // Get the archived user's telegram_id
        const archived = await (0, db_1.queryOne)(`SELECT telegram_id FROM archived_users WHERE archive_id = $1 AND restored_at IS NULL`, [archiveId]);
        if (!archived) {
            res.status(404).json({ error: "Archived user not found" });
            return;
        }
        // Get the most recent removal record for this user
        const removal = await (0, db_1.queryOne)(`SELECT id, telegram_id, reason, reason_text, removed_at, can_reapply_at,
              user_alias, removed_by_admin_alias, acknowledged_at
       FROM user_removals
       WHERE telegram_id = $1
       ORDER BY removed_at DESC
       LIMIT 1`, [archived.telegram_id]);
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting archived user cooldown", { error });
        res.status(500).json({ error: "Failed to get cooldown info" });
    }
});
/**
 * PATCH /api/users/archived/:archiveId/cooldown
 * Update the cooldown time for a specific archived user's removal record (admin only)
 */
router.patch("/archived/:archiveId/cooldown", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        const archived = await (0, db_1.queryOne)(`SELECT telegram_id, alias FROM archived_users WHERE archive_id = $1 AND restored_at IS NULL`, [archiveId]);
        if (!archived) {
            res.status(404).json({ error: "Archived user not found" });
            return;
        }
        // Get the most recent removal record
        const removal = await (0, db_1.queryOne)(`SELECT id FROM user_removals
       WHERE telegram_id = $1
       ORDER BY removed_at DESC
       LIMIT 1`, [archived.telegram_id]);
        if (!removal) {
            res.status(404).json({ error: "No removal record found for this user" });
            return;
        }
        // Update the cooldown
        await (0, db_1.query)(`UPDATE user_removals SET can_reapply_at = $1 WHERE id = $2`, [canReapplyAt || null, removal.id]);
        logger_1.logger.info("[API] Updated cooldown for archived user", {
            archiveId,
            alias: archived.alias,
            removalId: removal.id,
            canReapplyAt: canReapplyAt || null,
            updatedBy: req.user?.telegram_id ?? "api-key",
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating archived user cooldown", { error });
        res.status(500).json({ error: "Failed to update cooldown" });
    }
});
/**
 * POST /api/users/archived/:archiveId/restore
 * Restore an archived user (admin only)
 */
router.post("/archived/:archiveId/restore", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const archiveId = parseInt(req.params.archiveId);
        if (isNaN(archiveId)) {
            res.status(400).json({ error: "Invalid archive ID" });
            return;
        }
        // Get the archived user
        const { restoreArchivedUserByAdmin } = await Promise.resolve().then(() => __importStar(require("../../bot/services/userArchiveService")));
        const archived = await (0, db_1.queryOne)(`SELECT archive_id, id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
              profile_bio, custom_reactions, archived_at, deletion_reason, joined_at,
              first_name, last_name, username, language_code
       FROM archived_users
       WHERE archive_id = $1 AND restored_at IS NULL`, [archiveId]);
        if (!archived) {
            res.status(404).json({ error: "Archived user not found or already restored" });
            return;
        }
        // Prepare archived user data for restoration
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
        // Restore the user (use req.user?.id if available, fallback to 0 for API key auth)
        const adminId = req.user?.id ?? 0;
        const restoredUser = await restoreArchivedUserByAdmin(archivedUserData, adminId);
        if (!restoredUser) {
            res.status(500).json({ error: "Failed to restore user" });
            return;
        }
        // Try to notify the restored user via Telegram and sync topics
        try {
            const { getDashboardBot } = await Promise.resolve().then(() => __importStar(require("../index")));
            const bot = getDashboardBot();
            if (bot) {
                const { config } = await Promise.resolve().then(() => __importStar(require("../../utils/config")));
                await bot.api.sendMessage(archived.telegram_id, `✅ <b>Account Restored</b>\n\n` +
                    `Your account has been restored by an administrator.\n\n` +
                    `Welcome back to <b>${config.lobbyName}</b>! You can start chatting again right away.`, { parse_mode: "HTML" });
                // Sync lobby topics for the restored user
                const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../bot/services/topicService")));
                await syncTopicsIfEnabled(bot.api, archived.telegram_id, restoredUser.id, restoredUser.role_id, restoredUser.is_whitelisted);
            }
        }
        catch (notifyError) {
            // Non-fatal: user might have blocked the bot
            logger_1.logger.warn("[API] Failed to notify restored user via Telegram", {
                telegramId: archived.telegram_id,
                error: notifyError,
            });
        }
        logger_1.logger.info("[API] Archived user restored", {
            archiveId,
            restoredUserId: restoredUser.id,
            alias: archived.alias,
            restoredBy: req.user?.telegram_id ?? "api-key",
        });
        res.json({
            success: true,
            user: {
                id: restoredUser.id,
                alias: restoredUser.alias,
                reputation: restoredUser.reputation,
            },
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error restoring archived user", { error });
        res.status(500).json({ error: "Failed to restore user" });
    }
});
/**
 * GET /api/users/archived/:archiveId/media-activity
 * Get daily media activity for an archived user (admin only)
 */
router.get("/archived/:archiveId/media-activity", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const archiveId = parseInt(req.params.archiveId);
        if (isNaN(archiveId)) {
            res.status(400).json({ error: "Invalid archive ID" });
            return;
        }
        const result = await (0, db_1.queryOne)(`SELECT daily_media_activity FROM archived_users WHERE archive_id = $1 AND restored_at IS NULL`, [archiveId]);
        if (!result) {
            res.status(404).json({ error: "Archived user not found" });
            return;
        }
        res.json({ activity: result.daily_media_activity || [] });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting archived user media activity", { error });
        res.status(500).json({ error: "Failed to get media activity" });
    }
});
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
const EDITABLE_COLUMNS = new Set([
    "alias",
    "role",
    "is_banned",
    "ban_reason",
    "banned_until",
    "is_whitelisted",
    "reputation",
    "initial_media_count",
    "initial_window_expires_at",
    "weekly_media_count",
    "weekly_period_start",
    "alias_changed_at",
    "last_media_at",
    "first_name",
    "last_name",
    "username",
    "language_code",
    "has_submitted_intro",
    "intro_submitted_at",
    "needs_reapproval",
    "is_approved",
    "last_archive_purchase_at",
    "profile_bio",
    "pinned_messages_used_this_week",
    "pinned_messages_reset_at",
]);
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
        if (!EDITABLE_COLUMNS.has(column)) {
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
            getExtendedUserStats(userId),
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
/**
 * PATCH /api/users/:id/role
 * Change user role (admin only)
 */
router.patch("/:id/role", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        const { role } = req.body;
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        if (!role || !["user", "mod", "admin"].includes(role)) {
            res.status(400).json({ error: "Invalid role" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        await (0, user_1.setUserRole)(userId, role);
        logger_1.logger.info("[API] User role changed", {
            userId,
            oldRole: (0, roleService_1.getUserRole)(user)?.name || user.role,
            newRole: role,
            changedBy: req.user.telegram_id,
        });
        res.json({ success: true, role });
    }
    catch (error) {
        logger_1.logger.error("[API] Error changing user role", { error });
        res.status(500).json({ error: "Failed to change role" });
    }
});
/**
 * PATCH /api/users/:id/whitelist
 * Toggle user whitelist status (admin only)
 */
router.patch("/:id/whitelist", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        const { whitelisted } = req.body;
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        if (typeof whitelisted !== "boolean") {
            res.status(400).json({ error: "Invalid whitelist value" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        await (0, user_1.setWhitelist)(userId, whitelisted);
        logger_1.logger.info("[API] User whitelist changed", {
            userId,
            whitelisted,
            changedBy: req.user.telegram_id,
        });
        res.json({ success: true, whitelisted });
    }
    catch (error) {
        logger_1.logger.error("[API] Error changing whitelist", { error });
        res.status(500).json({ error: "Failed to change whitelist status" });
    }
});
/**
 * POST /api/users/:id/ban
 * Ban a user
 */
router.post("/:id/ban", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        const { reason, durationHours } = req.body;
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        // Check if can moderate this user
        if (!(0, roleMiddleware_1.canModerateUser)(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot ban users with equal or higher role" });
            return;
        }
        if (durationHours && durationHours > 0) {
            await (0, user_1.tempBanUser)(userId, durationHours, reason || "Banned via dashboard");
        }
        else {
            await (0, user_1.banUser)(userId, reason || "Banned via dashboard");
        }
        logger_1.logger.info("[API] User banned", {
            userId,
            reason,
            durationHours,
            bannedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error banning user", { error });
        res.status(500).json({ error: "Failed to ban user" });
    }
});
/**
 * POST /api/users/:id/unban
 * Unban a user
 */
router.post("/:id/unban", async (req, res) => {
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
        if (!user.is_banned) {
            res.status(400).json({ error: "User is not banned" });
            return;
        }
        await (0, user_1.unbanUser)(userId);
        // Sync lobby topics for the unbanned user
        try {
            const { getDashboardBot } = await Promise.resolve().then(() => __importStar(require("../index")));
            const bot = getDashboardBot();
            if (bot) {
                const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../bot/services/topicService")));
                await syncTopicsIfEnabled(bot.api, user.telegram_id, userId, user.role_id, user.is_whitelisted);
            }
        }
        catch (topicError) {
            logger_1.logger.error("[API] Failed to sync topics after unban", {
                userId,
                error: topicError instanceof Error ? topicError.message : topicError,
            });
        }
        logger_1.logger.info("[API] User unbanned", {
            userId,
            unbannedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error unbanning user", { error });
        res.status(500).json({ error: "Failed to unban user" });
    }
});
/**
 * POST /api/users/:id/warn
 * Issue a warning to a user
 */
router.post("/:id/warn", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        const { reason } = req.body;
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        if (!reason) {
            res.status(400).json({ error: "Reason is required" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (!(0, roleMiddleware_1.canModerateUser)(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot warn users with equal or higher role" });
            return;
        }
        await (0, moderationService_1.warnUser)(userId, req.user.id, reason);
        logger_1.logger.info("[API] User warned", {
            userId,
            reason,
            warnedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error warning user", { error });
        res.status(500).json({ error: "Failed to warn user" });
    }
});
/**
 * POST /api/users/:id/mute
 * Mute a user
 */
router.post("/:id/mute", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        const { reason, duration } = req.body;
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        if (!reason || !duration) {
            res.status(400).json({ error: "Reason and duration are required" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (!(0, roleMiddleware_1.canModerateUser)(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot mute users with equal or higher role" });
            return;
        }
        await (0, moderationService_1.muteUser)(userId, req.user.id, reason, duration);
        logger_1.logger.info("[API] User muted", {
            userId,
            reason,
            duration,
            mutedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error muting user", { error });
        res.status(500).json({ error: "Failed to mute user" });
    }
});
/**
 * POST /api/users/:id/unmute
 * Unmute a user
 */
router.post("/:id/unmute", async (req, res) => {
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
        await (0, moderationService_1.unmuteUser)(userId);
        logger_1.logger.info("[API] User unmuted", {
            userId,
            unmutedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error unmuting user", { error });
        res.status(500).json({ error: "Failed to unmute user" });
    }
});
/**
 * GET /api/users/:id/history
 * Get user's moderation history
 */
router.get("/:id/history", async (req, res) => {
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
        const history = await (0, moderationService_1.getModerationHistory)(userId);
        res.json({ history });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting moderation history", { error });
        res.status(500).json({ error: "Failed to get moderation history" });
    }
});
/**
 * DELETE /api/users/:id
 * Delete a user (admin only)
 * Archives the user with reason 'admin_manual'
 */
router.delete("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        // Cannot delete users with moderation or admin permissions
        const targetRole = (0, roleService_1.getUserRole)(user);
        if (targetRole && targetRole.hierarchy_level > 0) {
            res.status(403).json({ error: "Cannot delete admins or moderators" });
            return;
        }
        // Cannot delete whitelisted users
        if (user.is_whitelisted) {
            res.status(403).json({ error: "Cannot delete whitelisted users" });
            return;
        }
        await (0, user_1.deleteUserWithReason)(userId, "admin_manual", req.user.id);
        logger_1.logger.info("[API] User deleted", {
            userId,
            alias: user.alias,
            deletedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error deleting user", { error });
        res.status(500).json({ error: "Failed to delete user" });
    }
});
/**
 * GET /api/users/:id/blocks
 * Get block relationships for a user
 */
router.get("/:id/blocks", async (req, res) => {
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
        // Get users this person blocks and users who block them
        const blockedByRows = await (0, db_1.queryMany)(`SELECT b.blocked_user_id, u.alias, u.telegram_id
       FROM blocks b
       JOIN users u ON u.id = b.blocked_user_id
       WHERE b.blocker_user_id = $1`, [userId]);
        const blockingRows = await (0, db_1.queryMany)(`SELECT b.blocker_user_id, u.alias, u.telegram_id
       FROM blocks b
       JOIN users u ON u.id = b.blocker_user_id
       WHERE b.blocked_user_id = $1`, [userId]);
        res.json({
            blocking: blockedByRows.map((r) => ({
                userId: r.blocked_user_id,
                alias: r.alias,
                telegramId: r.telegram_id,
            })),
            blockedBy: blockingRows.map((r) => ({
                userId: r.blocker_user_id,
                alias: r.alias,
                telegramId: r.telegram_id,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user blocks", { error });
        res.status(500).json({ error: "Failed to get user blocks" });
    }
});
/**
 * GET /api/users/:id/flags
 * Get flags created by and against a user
 */
router.get("/:id/flags", async (req, res) => {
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
        // Flags created by this user
        const flagsCreated = await (0, db_1.queryMany)(`SELECT f.id, f.status, f.reason, f.resolution, f.created_at, f.resolved_at,
              u.alias as flagged_alias
       FROM flags f
       LEFT JOIN users u ON u.id = f.flagged_user_id
       WHERE f.reporter_user_id = $1
       ORDER BY f.created_at DESC
       LIMIT 50`, [userId]);
        // Flags against this user
        const flagsAgainst = await (0, db_1.queryMany)(`SELECT f.id, f.status, f.reason, f.resolution, f.created_at, f.resolved_at,
              u.alias as reporter_alias
       FROM flags f
       LEFT JOIN users u ON u.id = f.reporter_user_id
       WHERE f.flagged_user_id = $1
       ORDER BY f.created_at DESC
       LIMIT 50`, [userId]);
        res.json({
            flagsCreated: flagsCreated.map((f) => ({
                id: f.id,
                status: f.status,
                reason: f.reason,
                resolution: f.resolution,
                flaggedAlias: f.flagged_alias,
                createdAt: f.created_at,
                resolvedAt: f.resolved_at,
            })),
            flagsAgainst: flagsAgainst.map((f) => ({
                id: f.id,
                status: f.status,
                reason: f.reason,
                resolution: f.resolution,
                reporterAlias: f.reporter_alias,
                createdAt: f.created_at,
                resolvedAt: f.resolved_at,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user flags", { error });
        res.status(500).json({ error: "Failed to get user flags" });
    }
});
/**
 * GET /api/users/:id/approval-history
 * Get approval history for a user
 */
router.get("/:id/approval-history", async (req, res) => {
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
        const approvals = await (0, db_1.queryMany)(`SELECT pa.id, pa.status, pa.introduction_text, pa.created_at, pa.updated_at,
              pa.reviewed_by_admin_id, u.alias AS moderator_alias
       FROM pending_approvals pa
       LEFT JOIN users u ON u.id = pa.reviewed_by_admin_id
       WHERE pa.user_id = $1
       ORDER BY pa.created_at DESC
       LIMIT 20`, [userId]);
        res.json({
            approvals: approvals.map((a) => ({
                id: a.id,
                status: a.status,
                introductionText: a.introduction_text,
                moderatorAlias: a.moderator_alias,
                createdAt: a.created_at,
                updatedAt: a.updated_at,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting approval history", { error });
        res.status(500).json({ error: "Failed to get approval history" });
    }
});
/**
 * GET /api/users/:id/telegram-info
 * Fetch live Telegram account info (profile photo, bio, premium status)
 */
router.get("/:id/telegram-info", async (req, res) => {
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
        const bot = (0, index_1.getDashboardBot)();
        if (!bot) {
            res.status(503).json({ error: "Bot not available" });
            return;
        }
        const result = {
            bio: null,
            isPremium: false,
            hasPrivateForwards: false,
            profilePhotoUrl: null,
        };
        try {
            const chat = await bot.api.getChat(user.telegram_id);
            if ("bio" in chat)
                result.bio = chat.bio || null;
            if ("has_private_forwards" in chat)
                result.hasPrivateForwards = !!chat.has_private_forwards;
            if ("is_premium" in chat)
                result.isPremium = !!chat.is_premium;
        }
        catch {
            // User may have blocked the bot or deactivated — return partial info
        }
        try {
            const photos = await bot.api.getUserProfilePhotos(user.telegram_id, { offset: 0, limit: 1 });
            if (photos.total_count > 0 && photos.photos[0]?.[0]) {
                const fileId = photos.photos[0][photos.photos[0].length - 1].file_id;
                const file = await bot.api.getFile(fileId);
                if (file.file_path) {
                    result.profilePhotoUrl = `https://api.telegram.org/file/bot${config_1.config.botToken}/${file.file_path}`;
                }
            }
        }
        catch {
            // Profile photo not accessible
        }
        res.json(result);
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting telegram info", { error });
        res.status(500).json({ error: "Failed to get telegram info" });
    }
});
/**
 * GET /api/users/:id/introduction
 * Get user's latest introduction text
 */
router.get("/:id/introduction", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const intro = await (0, db_1.queryOne)(`SELECT introduction_text, submitted_at, character_count
       FROM user_introductions
       WHERE user_id = $1
       ORDER BY submitted_at DESC LIMIT 1`, [userId]);
        res.json({
            introduction: intro
                ? {
                    text: intro.introduction_text,
                    submittedAt: intro.submitted_at,
                    characterCount: intro.character_count,
                }
                : null,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user introduction", { error });
        res.status(500).json({ error: "Failed to get introduction" });
    }
});
/**
 * GET /api/users/:id/removals
 * Get past removal records for this user (by telegram_id)
 */
router.get("/:id/removals", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        const removals = await (0, db_1.queryMany)(`SELECT id, telegram_id, reason, reason_text, removed_at, can_reapply_at,
              user_alias, user_id, removed_by_admin_alias, acknowledged_at
       FROM user_removals
       WHERE telegram_id = $1
       ORDER BY removed_at DESC`, [user.telegram_id]);
        res.json({
            removals: removals.map((r) => ({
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user removals", { error });
        res.status(500).json({ error: "Failed to get removals" });
    }
});
/**
 * GET /api/users/:id/archives
 * Get archived user records (past deletions/restorations)
 */
router.get("/:id/archives", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        const archives = await (0, db_1.queryMany)(`SELECT archive_id, alias, role, reputation, deletion_reason,
              archived_at, restored_at, joined_at, last_active_at,
              deleted_by_admin_id
       FROM archived_users
       WHERE telegram_id = $1
       ORDER BY archived_at DESC`, [user.telegram_id]);
        res.json({
            archives: archives.map((a) => ({
                archiveId: a.archive_id,
                alias: a.alias,
                role: a.role,
                reputation: a.reputation,
                deletionReason: a.deletion_reason,
                archivedAt: a.archived_at,
                restoredAt: a.restored_at,
                joinedAt: a.joined_at,
                lastActiveAt: a.last_active_at,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user archives", { error });
        res.status(500).json({ error: "Failed to get archives" });
    }
});
/**
 * POST /api/users/:id/send-message
 * Send a message to the user via the bot (admin only)
 */
router.post("/:id/send-message", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const { message } = req.body;
        if (!message || typeof message !== "string" || message.trim().length === 0) {
            res.status(400).json({ error: "Message text is required" });
            return;
        }
        if (message.length > 4096) {
            res.status(400).json({ error: "Message too long (max 4096 characters)" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const bot = (0, index_1.getDashboardBot)();
        if (!bot) {
            res.status(503).json({ error: "Bot not available" });
            return;
        }
        await bot.api.sendMessage(user.telegram_id, message, { parse_mode: "HTML" });
        logger_1.logger.info("[API] Message sent to user via dashboard", {
            userId,
            sentBy: req.user.telegram_id,
            messageLength: message.length,
        });
        res.json({ success: true });
    }
    catch (error) {
        const errorCode = error?.response?.error_code;
        if (errorCode === 403) {
            res.status(403).json({ error: "User has blocked the bot" });
            return;
        }
        logger_1.logger.error("[API] Error sending message to user", { error });
        res.status(500).json({ error: "Failed to send message" });
    }
});
/**
 * POST /api/users/:id/check-status
 * Check if user has blocked the bot or deactivated their account
 */
router.post("/:id/check-status", async (req, res) => {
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
        const bot = (0, index_1.getDashboardBot)();
        if (!bot) {
            res.status(503).json({ error: "Bot not available" });
            return;
        }
        try {
            await bot.api.sendChatAction(user.telegram_id, "typing");
            res.json({ status: "active", message: "User account is active and bot is not blocked" });
        }
        catch (error) {
            const errorCode = error?.response?.error_code;
            const description = error?.response?.description || "";
            if (errorCode === 403) {
                if (description.includes("bot was blocked")) {
                    res.json({ status: "blocked", message: "User has blocked the bot" });
                }
                else if (description.includes("user is deactivated")) {
                    res.json({ status: "deactivated", message: "User's Telegram account is deactivated" });
                }
                else {
                    res.json({ status: "forbidden", message: description });
                }
            }
            else if (errorCode === 400 && description.includes("chat not found")) {
                res.json({ status: "not_found", message: "Chat not found — user may have never started the bot" });
            }
            else {
                res.json({ status: "unknown", message: `Unable to determine status: ${description}` });
            }
        }
    }
    catch (error) {
        logger_1.logger.error("[API] Error checking user status", { error });
        res.status(500).json({ error: "Failed to check user status" });
    }
});
/**
 * POST /api/users/:id/reset-quota
 * Reset user's weekly quota (admin only)
 */
router.post("/:id/reset-quota", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        await (0, db_1.query)(`UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE id = $1`, [userId]);
        logger_1.logger.info("[API] User quota reset via dashboard", {
            userId,
            resetBy: req.user.telegram_id,
            previousCount: user.weekly_media_count,
        });
        res.json({ success: true, message: "Weekly quota has been reset" });
    }
    catch (error) {
        logger_1.logger.error("[API] Error resetting user quota", { error });
        res.status(500).json({ error: "Failed to reset quota" });
    }
});
/**
 * GET /api/users/:id/notes
 * Get internal mod/admin notes for a user
 */
router.get("/:id/notes", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const notes = await (0, db_1.queryMany)(`SELECT n.id, n.content, n.created_at, n.updated_at,
              n.author_user_id, u.alias as author_alias, u.role as author_role
       FROM user_notes n
       JOIN users u ON u.id = n.author_user_id
       WHERE n.user_id = $1
       ORDER BY n.created_at DESC`, [userId]);
        res.json({
            notes: notes.map((n) => ({
                id: n.id,
                content: n.content,
                createdAt: n.created_at,
                updatedAt: n.updated_at,
                authorUserId: n.author_user_id,
                authorAlias: n.author_alias,
                authorRole: n.author_role,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user notes", { error });
        res.status(500).json({ error: "Failed to get notes" });
    }
});
/**
 * POST /api/users/:id/notes
 * Add an internal note to a user
 */
router.post("/:id/notes", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const { content } = req.body;
        if (!content || typeof content !== "string" || content.trim().length === 0) {
            res.status(400).json({ error: "Note content is required" });
            return;
        }
        if (content.length > 2000) {
            res.status(400).json({ error: "Note too long (max 2000 characters)" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const note = await (0, db_1.queryOne)(`INSERT INTO user_notes (user_id, author_user_id, content)
       VALUES ($1, $2, $3)
       RETURNING id, content, created_at, updated_at`, [userId, req.user.id, content.trim()]);
        logger_1.logger.info("[API] Note added to user", {
            userId,
            noteId: note?.id,
            authorId: req.user.id,
        });
        res.json({
            note: {
                id: note?.id,
                content: note?.content,
                createdAt: note?.created_at,
                updatedAt: note?.updated_at,
                authorUserId: req.user.id,
                authorAlias: req.user.alias,
                authorRole: req.user.role,
            },
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error adding user note", { error });
        res.status(500).json({ error: "Failed to add note" });
    }
});
/**
 * DELETE /api/users/:id/notes/:noteId
 * Delete a note (own notes for mods, any note for admins)
 */
router.delete("/:id/notes/:noteId", async (req, res) => {
    try {
        const noteId = parseInt(req.params.noteId);
        if (isNaN(noteId)) {
            res.status(400).json({ error: "Invalid note ID" });
            return;
        }
        const note = await (0, db_1.queryOne)("SELECT id, author_user_id FROM user_notes WHERE id = $1", [noteId]);
        if (!note) {
            res.status(404).json({ error: "Note not found" });
            return;
        }
        // Mods can only delete their own notes, admins can delete any
        if (req.user.role !== "admin" && note.author_user_id !== req.user.id) {
            res.status(403).json({ error: "You can only delete your own notes" });
            return;
        }
        await (0, db_1.query)("DELETE FROM user_notes WHERE id = $1", [noteId]);
        logger_1.logger.info("[API] Note deleted", {
            noteId,
            deletedBy: req.user.id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error deleting note", { error });
        res.status(500).json({ error: "Failed to delete note" });
    }
});
exports.default = router;
