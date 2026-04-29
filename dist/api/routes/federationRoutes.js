"use strict";
/**
 * Federation Routes (Bot-Side)
 * Endpoints called by the dashboard for federation operations.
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
const authMiddleware_1 = require("../middleware/authMiddleware");
const db_1 = require("../../db");
const index_1 = require("../index");
const logger_1 = require("../../utils/logger");
const router = (0, express_1.Router)();
// All federation endpoints require dashboard API key auth
router.use(authMiddleware_1.verifyDashboardApiKey);
/**
 * GET /api/federation/check-alias?alias=<alias>
 * Check if an alias is taken locally.
 */
router.get("/check-alias", async (req, res) => {
    try {
        const alias = req.query.alias;
        if (!alias) {
            res.status(400).json({ error: "alias query parameter is required" });
            return;
        }
        const result = await db_1.pool.query("SELECT 1 FROM users WHERE LOWER(alias) = LOWER($1) AND is_archived = FALSE LIMIT 1", [alias]);
        res.json({ taken: result.rows.length > 0 });
    }
    catch (error) {
        logger_1.logger.error("[Federation] check-alias failed", { error });
        res.status(500).json({ error: "Failed to check alias" });
    }
});
/**
 * GET /api/federation/user-count
 * Returns the count of active users for auto-balancing.
 */
router.get("/user-count", async (_req, res) => {
    try {
        const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../utils/settingsManager")));
        const result = await db_1.pool.query("SELECT COUNT(*) as count FROM users WHERE is_banned = false AND is_archived = FALSE AND federation_transferred_to IS NULL");
        res.json({
            count: parseInt(result.rows[0].count, 10),
            maxLobbySize: settingsManager.getMaxLobbySize(),
        });
    }
    catch (error) {
        logger_1.logger.error("[Federation] user-count failed", { error });
        res.status(500).json({ error: "Failed to get user count" });
    }
});
/**
 * POST /api/federation/notify-transfer
 * Notify a user that they've been transferred to another bot.
 * Body: { telegramId, targetBotUsername }
 */
router.post("/notify-transfer", async (req, res) => {
    try {
        const { telegramId, targetBotUsername } = req.body;
        if (!telegramId || !targetBotUsername) {
            res.status(400).json({ error: "telegramId and targetBotUsername are required" });
            return;
        }
        const bot = (0, index_1.getDashboardBot)();
        if (!bot) {
            res.status(503).json({ error: "Bot not available" });
            return;
        }
        // Notify the user before archiving
        try {
            await bot.api.sendMessage(telegramId, `🔄 <b>Transfer Notice</b>\n\n` +
                `You've been transferred to another lobby instance.\n\n` +
                `Please start @${targetBotUsername} to continue.\n\n` +
                `<i>Your messages will no longer be relayed here.</i>`, { parse_mode: "HTML" });
        }
        catch (sendError) {
            logger_1.logger.warn("[Federation] Failed to send transfer notification", {
                telegramId,
                error: sendError.message,
            });
        }
        // Archive the user on this bot (proper cleanup, stops relay)
        const userResult = await db_1.pool.query("SELECT id FROM users WHERE telegram_id = $1 AND is_archived = FALSE LIMIT 1", [telegramId]);
        if (userResult.rows.length > 0) {
            const userId = userResult.rows[0].id;
            const { deleteUserWithReason } = await Promise.resolve().then(() => __importStar(require("../../bot/services/user/userCrud")));
            await deleteUserWithReason(userId, "federation_transfer", null);
        }
        // Remove from known users cache
        const { removeKnownUser } = await Promise.resolve().then(() => __importStar(require("../../bot/services/federationService")));
        removeKnownUser(telegramId);
        // Invalidate recipient cache
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../bot/services/user/recipientFilter")));
        invalidateRecipientCache();
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[Federation] notify-transfer failed", { error });
        res.status(500).json({ error: "Failed to notify transfer" });
    }
});
/**
 * GET /api/federation/transfer-data/:telegramId
 * Export a user's data for federation transfer.
 * Called by the dashboard when transferring a user to another bot.
 */
router.get("/transfer-data/:telegramId", async (req, res) => {
    try {
        const telegramId = parseInt(req.params.telegramId, 10);
        if (isNaN(telegramId)) {
            res.status(400).json({ error: "Invalid telegramId" });
            return;
        }
        const result = await db_1.pool.query(`SELECT u.telegram_id, u.alias, u.role, u.role_id, u.reputation, u.is_whitelisted,
              u.is_approved, u.joined_at, u.profile_bio, u.custom_reactions,
              u.first_name, u.last_name, u.username, u.language_code,
              pa.notification_message_id as approval_notification_message_id,
              pa.message_ids as approval_message_ids
       FROM users u
       LEFT JOIN pending_approvals pa ON pa.user_id = u.id AND pa.status = 'pending'
       WHERE u.telegram_id = $1 ORDER BY u.is_archived ASC LIMIT 1`, [telegramId]);
        if (result.rows.length === 0) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const user = result.rows[0];
        // If user has a pending approval with media, include the media items
        // so the target bot can display them via the source bot's proxy
        let approvalMedia = null;
        if (!user.is_approved && user.approval_message_ids) {
            try {
                const messageIds = JSON.parse(user.approval_message_ids || "[]");
                if (messageIds.length > 0) {
                    const { getMessagesByIds, getFileDataForMessage } = await Promise.resolve().then(() => __importStar(require("../../bot/services/mediaService")));
                    const messages = await getMessagesByIds(messageIds);
                    const items = await Promise.all(messages.map(async (message) => {
                        const fileData = await getFileDataForMessage(message);
                        if (!fileData || !fileData.file_id)
                            return null;
                        return {
                            id: message.id,
                            type: message.type,
                            caption: message.caption,
                            fileId: fileData.file_id,
                            fileUniqueId: fileData.file_unique_id,
                            width: fileData.width,
                            height: fileData.height,
                            duration: fileData.duration,
                            fileSize: fileData.file_size,
                            mimeType: fileData.mime_type,
                            fileName: fileData.file_name,
                            thumbnail: fileData.thumbnail || fileData.thumb,
                            createdAt: message.created_at,
                        };
                    }));
                    approvalMedia = items.filter(Boolean);
                }
            }
            catch (err) {
                logger_1.logger.warn("[Federation] Failed to fetch approval media for transfer", { telegramId, err });
            }
        }
        // Remove the raw message_ids from the response (not needed by the target)
        delete user.approval_message_ids;
        res.json({ user, approvalMedia });
    }
    catch (error) {
        logger_1.logger.error("[Federation] transfer-data failed", { error });
        res.status(500).json({ error: "Failed to get transfer data" });
    }
});
/**
 * POST /api/federation/receive-transfer
 * Receive a transferred user's data from another bot.
 *
 * Flow:
 * 1. If user exists and is archived → unarchive, update with new data
 * 2. If user exists and is active → update with new data
 * 3. If user doesn't exist → create with transferred data
 *
 * If the user was already approved on the source bot, they're auto-approved here.
 * If they were still pending approval, a pending approval is created on this bot.
 */
router.post("/receive-transfer", async (req, res) => {
    try {
        const { telegramId, alias, role, roleId, reputation, isWhitelisted, isApproved, profileBio, customReactions, firstName, lastName, username, languageCode, transferredMedia, sourceBotId, } = req.body;
        if (!telegramId) {
            res.status(400).json({ error: "telegramId is required" });
            return;
        }
        const effectiveRole = role || "user";
        // Staff are always approved; otherwise respect the source bot's approval status
        const isStaff = effectiveRole === "mod" || effectiveRole === "admin";
        const shouldApprove = isStaff || !!isApproved;
        // Resolve role_id by name on THIS bot (IDs may differ between bots).
        // Only overwrite the incoming roleId if the source's role name resolves
        // locally — otherwise leave the caller-supplied id alone. Previously this
        // block always overwrote localRoleId with the role name lookup, which
        // downgraded custom-role admins (role="user" in the legacy ENUM but
        // role_id pointing at an admin role) back to the basic "user" role.
        let localRoleId = roleId;
        try {
            const { roleCache } = await Promise.resolve().then(() => __importStar(require("../../bot/services/roleService")));
            const localRole = roleCache.getByName(effectiveRole);
            if (localRole) {
                // For non-staff users we honor the role name (defaults the new user
                // to the lowest matching role). For staff we prefer the name-based
                // lookup too, since custom admin-tier ids aren't portable across
                // federated bots.
                localRoleId = localRole.id;
            }
            else if (!localRoleId) {
                // Fallback to the "user" role if nothing else is known.
                const userRole = roleCache.getByName("user");
                if (userRole)
                    localRoleId = userRole.id;
            }
        }
        catch {
            // roleCache might not be initialized in all contexts
        }
        // Check if user exists (including archived)
        const existingResult = await db_1.pool.query("SELECT id, is_archived FROM users WHERE telegram_id = $1 LIMIT 1", [telegramId]);
        let userId;
        if (existingResult.rows.length > 0) {
            userId = existingResult.rows[0].id;
            const wasArchived = existingResult.rows[0].is_archived;
            if (wasArchived) {
                // Unarchive: use the existing unarchive service for proper cleanup
                const { unarchiveUser, markArchiveAsRestored } = await Promise.resolve().then(() => __importStar(require("../../bot/services/userArchiveService")));
                const restored = await unarchiveUser(userId, {
                    resetWeeklyQuota: true,
                    requireReapproval: false,
                });
                if (!restored) {
                    logger_1.logger.warn("[Federation] Failed to unarchive user, falling back to manual update", { telegramId });
                }
                // Clean up the archive record
                const archiveRecord = await db_1.pool.query("SELECT archive_id FROM archived_users WHERE telegram_id = $1 LIMIT 1", [telegramId]);
                if (archiveRecord.rows.length > 0) {
                    await markArchiveAsRestored(archiveRecord.rows[0].archive_id);
                }
            }
            // Update with the latest data from the source bot
            await db_1.pool.query(`UPDATE users SET
          alias = COALESCE($2, alias),
          role = COALESCE($3, role),
          role_id = COALESCE($4, role_id),
          reputation = GREATEST(COALESCE($5, 0), reputation),
          is_whitelisted = COALESCE($6, is_whitelisted),
          is_approved = $7,
          is_banned = FALSE,
          ban_reason = NULL,
          needs_reapproval = $8,
          is_archived = FALSE,
          archived_at = NULL,
          archived_reason = NULL,
          federation_transferred_to = NULL,
          profile_bio = COALESCE($9, profile_bio),
          custom_reactions = COALESCE($10, custom_reactions),
          last_active_at = NOW(),
          joined_at = COALESCE(joined_at, NOW())
        WHERE telegram_id = $1`, [
                telegramId, alias, effectiveRole, localRoleId, reputation,
                isWhitelisted, shouldApprove, !shouldApprove, profileBio,
                customReactions ? JSON.stringify(customReactions) : null,
            ]);
        }
        else {
            // Brand new user on this bot — create with transferred data
            const insertResult = await db_1.pool.query(`INSERT INTO users (
          telegram_id, alias, role, role_id, reputation, is_whitelisted,
          is_approved, is_banned, needs_reapproval, profile_bio, custom_reactions,
          first_name, last_name, username, language_code, joined_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8, $9, $10, $11, $12, $13, $14, NOW())
        RETURNING id`, [
                telegramId, alias, effectiveRole, localRoleId || 1, reputation || 0,
                isWhitelisted || false, shouldApprove, !shouldApprove,
                profileBio, customReactions ? JSON.stringify(customReactions) : null,
                firstName, lastName, username, languageCode,
            ]);
            userId = insertResult.rows[0].id;
        }
        if (shouldApprove) {
            // Approved user — clean up any stale pending approvals
            await db_1.pool.query(`DELETE FROM pending_approvals WHERE user_id = $1 AND status = 'pending'`, [userId]);
        }
        else {
            // Pending user — create a pending approval and send notification to admin group
            try {
                await db_1.pool.query(`DELETE FROM pending_approvals WHERE user_id = $1 AND status = 'pending'`, [userId]);
                const { createPendingApproval } = await Promise.resolve().then(() => __importStar(require("../../bot/services/approvalService")));
                const approval = await createPendingApproval(userId, []);
                // Store transferred media on the pending approval so the dashboard can display it
                // via the source bot's media proxy
                if (approval && transferredMedia && Array.isArray(transferredMedia) && transferredMedia.length > 0 && sourceBotId) {
                    await db_1.pool.query(`UPDATE pending_approvals SET transferred_media = $1 WHERE id = $2`, [JSON.stringify({ sourceBotId, media: transferredMedia }), approval.id]);
                }
                // Enqueue approval notification job so admins see it in the admin group
                const { enqueueApprovalOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
                const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../utils/settingsManager")));
                await enqueueApprovalOpsJob({
                    userId,
                    userTelegramId: telegramId,
                    userAlias: alias || "No alias",
                    userCreatedAt: Date.now(),
                    operation: "sendApprovalNotification",
                    approvalMode: settingsManager.getApprovalConfiguration().mode,
                    createdAt: Date.now(),
                });
                logger_1.logger.info("[Federation] Created pending approval + notification for transferred user", { telegramId, userId });
            }
            catch (err) {
                logger_1.logger.warn("[Federation] Could not create pending approval", { telegramId, err });
            }
        }
        // Invalidate caches
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../bot/services/user/recipientFilter")));
        invalidateRecipientCache();
        const { removeKnownUser } = await Promise.resolve().then(() => __importStar(require("../../bot/services/federationService")));
        removeKnownUser(telegramId);
        logger_1.logger.info("[Federation] Received transfer", { telegramId, alias, wasNew: existingResult.rows.length === 0 });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[Federation] receive-transfer failed", { error });
        res.status(500).json({ error: "Failed to receive transfer" });
    }
});
/**
 * POST /api/federation/delete-approval-notification
 * Delete an old approval notification message from the admin group.
 * Called when transferring a pending user to another bot (old buttons won't work).
 * Body: { telegramId, messageId }
 */
router.post("/delete-approval-notification", async (req, res) => {
    try {
        const { telegramId, messageId } = req.body;
        if (!messageId) {
            res.status(400).json({ error: "messageId is required" });
            return;
        }
        // Delete the notification message from admin group
        const { deleteFromAdminGroup } = await Promise.resolve().then(() => __importStar(require("../../utils/adminGroupSender")));
        const bot = (0, index_1.getDashboardBot)();
        if (bot) {
            try {
                await deleteFromAdminGroup(bot.api, messageId);
            }
            catch {
                // Message may already be deleted
            }
        }
        // Also cancel the pending approval in DB
        if (telegramId) {
            await db_1.pool.query(`UPDATE pending_approvals SET status = 'cancelled'
         WHERE user_id = (SELECT id FROM users WHERE telegram_id = $1 LIMIT 1)
         AND status = 'pending'`, [telegramId]);
        }
        logger_1.logger.info("[Federation] Deleted approval notification for transfer", { telegramId, messageId });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[Federation] delete-approval-notification failed", { error });
        res.status(500).json({ error: "Failed to delete notification" });
    }
});
/**
 * POST /api/federation/clear-transfer
 * Unarchive a user (or users) who were archived by a federation transfer, so they
 * can rejoin this bot.
 * Body: { telegramId: number } | { telegramIds: number[] }
 */
router.post("/clear-transfer", async (req, res) => {
    try {
        // Accept either { telegramId } or { telegramIds: [...] } for backwards compat
        const single = req.body?.telegramId;
        const bulk = req.body?.telegramIds;
        const singleId = single !== undefined ? Number(single) : undefined;
        const ids = Array.isArray(bulk)
            ? bulk.filter((n) => Number.isFinite(n))
            : singleId !== undefined && Number.isFinite(singleId)
                ? [singleId]
                : [];
        if (ids.length === 0) {
            res.status(400).json({ error: "telegramId or telegramIds is required" });
            return;
        }
        const { unarchiveUser, markArchiveAsRestored } = await Promise.resolve().then(() => __importStar(require("../../bot/services/userArchiveService")));
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../bot/services/user/recipientFilter")));
        const { removeKnownUser } = await Promise.resolve().then(() => __importStar(require("../../bot/services/federationService")));
        let cleared = 0;
        for (const telegramId of ids) {
            try {
                // Find the user (may be archived)
                const userResult = await db_1.pool.query("SELECT id, is_archived FROM users WHERE telegram_id = $1 LIMIT 1", [telegramId]);
                if (userResult.rows.length > 0 && userResult.rows[0].is_archived) {
                    await unarchiveUser(userResult.rows[0].id, {
                        resetWeeklyQuota: true,
                        requireReapproval: false,
                    });
                    const archiveRecord = await db_1.pool.query("SELECT archive_id FROM archived_users WHERE telegram_id = $1 LIMIT 1", [telegramId]);
                    if (archiveRecord.rows.length > 0) {
                        await markArchiveAsRestored(archiveRecord.rows[0].archive_id);
                    }
                }
                // Clear all transfer/archive flags. unarchiveUser() above already
                // sets is_archived/is_approved/is_banned for the archived case;
                // this catches active users who only need federation_transferred_to
                // cleared, and is a redundant but cheap write for archived users.
                const updateResult = await db_1.pool.query(`UPDATE users SET
            federation_transferred_to = NULL,
            is_banned = FALSE,
            ban_reason = NULL,
            is_archived = FALSE,
            archived_at = NULL,
            archived_reason = NULL,
            is_approved = TRUE,
            needs_reapproval = FALSE
          WHERE telegram_id = $1`, [telegramId]);
                const rowsAffected = updateResult.rowCount ?? 0;
                if (userResult.rows.length > 0) {
                    await db_1.pool.query("DELETE FROM pending_approvals WHERE user_id = $1 AND status = 'pending'", [userResult.rows[0].id]);
                }
                removeKnownUser(telegramId);
                // Notify the user
                const bot = (0, index_1.getDashboardBot)();
                if (bot) {
                    try {
                        await bot.api.sendMessage(telegramId, `✅ <b>Welcome Back</b>\n\n` +
                            `You've been transferred back to this lobby. Send /start to continue.`, { parse_mode: "HTML" });
                    }
                    catch {
                        // User may have blocked the bot
                    }
                }
                if (rowsAffected > 0)
                    cleared += 1;
            }
            catch (err) {
                logger_1.logger.error("[Federation] clear-transfer failed for telegramId", {
                    telegramId,
                    error: err?.message,
                });
                // Continue with other IDs
            }
        }
        if (cleared > 0) {
            invalidateRecipientCache();
        }
        logger_1.logger.info("[Federation] clear-transfer completed", {
            requested: ids.length,
            cleared,
        });
        res.json({ success: true, cleared });
    }
    catch (error) {
        logger_1.logger.error("[Federation] clear-transfer failed", { error });
        res.status(500).json({ error: "Failed to clear transfer" });
    }
});
/**
 * POST /api/federation/set-role
 * Set a user's role by telegram ID and role name.
 * Used by the dashboard to sync role changes across federation bots.
 * Body: { telegramId, roleName }
 */
router.post("/set-role", async (req, res) => {
    try {
        const { telegramId, roleName } = req.body;
        if (!telegramId || !roleName) {
            res.status(400).json({ error: "telegramId and roleName are required" });
            return;
        }
        // Only allow system roles
        const allowedRoles = ["user", "mod", "admin"];
        if (!allowedRoles.includes(roleName)) {
            res.status(400).json({ error: `Invalid role: ${roleName}` });
            return;
        }
        // Find user by telegram ID
        const userResult = await db_1.pool.query("SELECT id FROM users WHERE telegram_id = $1 AND is_archived = FALSE LIMIT 1", [telegramId]);
        if (userResult.rows.length === 0) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const userId = userResult.rows[0].id;
        // Use the role management service to set the role (handles dual-write + auto-approve)
        const { setUserRole } = await Promise.resolve().then(() => __importStar(require("../../bot/services/user/roleManagement")));
        await setUserRole(userId, roleName);
        // Invalidate recipient cache
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../bot/services/user/recipientFilter")));
        invalidateRecipientCache();
        logger_1.logger.info("[Federation] Role synced", { telegramId, roleName });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[Federation] set-role failed", { error });
        res.status(500).json({ error: "Failed to set role" });
    }
});
exports.default = router;
