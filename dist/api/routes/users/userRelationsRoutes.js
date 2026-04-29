"use strict";
/**
 * User Relations Routes
 * Routes for user relationships and related data: blocks, flags, approval-history,
 * telegram-info, introduction, removals, archives
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../../utils/logger");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const user_1 = require("../../../bot/services/user");
const db_1 = require("../../../db");
const index_1 = require("../../index");
const config_1 = require("../../../utils/config");
const router = (0, express_1.Router)({ mergeParams: true });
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
       LEFT JOIN messages m ON m.id = f.message_id
       LEFT JOIN users u ON u.id = m.sender_user_id
       WHERE f.flagged_by_user_id = $1
       ORDER BY f.created_at DESC
       LIMIT 50`, [userId]);
        // Flags against this user (user is the sender of the flagged message)
        const flagsAgainst = await (0, db_1.queryMany)(`SELECT f.id, f.status, f.reason, f.resolution, f.created_at, f.resolved_at,
              u.alias as reporter_alias
       FROM flags f
       LEFT JOIN messages m ON m.id = f.message_id
       LEFT JOIN users u ON u.id = f.flagged_by_user_id
       WHERE m.sender_user_id = $1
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
                moderatorAlias: a.moderator_alias || null,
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
                    const telegramApiRoot = config_1.config.telegramApiRoot || "https://api.telegram.org";
                    if (config_1.config.telegramFilesRoot && file.file_path.startsWith('/')) {
                        result.profilePhotoUrl = `${config_1.config.telegramFilesRoot}${file.file_path}`;
                    }
                    else if (file.file_path.startsWith('/')) {
                        result.profilePhotoUrl = `${telegramApiRoot}${file.file_path}`;
                    }
                    else {
                        result.profilePhotoUrl = `${telegramApiRoot}/file/bot${config_1.config.botToken}/${file.file_path}`;
                    }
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
        // Query user_archive_history for full event log (archival + restoration events)
        const archives = await (0, db_1.queryMany)(`SELECT id, alias, role, reputation, event_type, deletion_reason,
              created_at, joined_at, last_active_at,
              deleted_by_admin_id, restored_by_admin_id
       FROM user_archive_history
       WHERE telegram_id = $1
       ORDER BY created_at DESC`, [user.telegram_id]);
        res.json({
            archives: archives.map((a) => ({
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting user archives", { error });
        res.status(500).json({ error: "Failed to get archives" });
    }
});
exports.default = router;
