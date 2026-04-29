"use strict";
/**
 * Moderation Routes
 * Handles approvals, flags, and moderation actions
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const db_1 = require("../../db");
const approvalService_1 = require("../../bot/services/approvalService");
const user_1 = require("../../bot/services/user");
const index_1 = require("../index");
const mediaService_1 = require("../../bot/services/mediaService");
const config_1 = require("../../utils/config");
const rejectionReasonService_1 = require("../../bot/services/rejectionReasonService");
const moderationService_1 = require("../../bot/services/moderationService");
const user_2 = require("../../bot/services/user");
const moderationNotificationService_1 = require("../../bot/services/moderationNotificationService");
const telegram_1 = require("../../utils/telegram");
const rankService_1 = require("../../bot/services/rankService");
const mediaRelay_1 = require("../../bot/handlers/callbacks/shared/mediaRelay");
const blockedMediaService_1 = require("../../bot/services/blockedMediaService");
const lru_cache_1 = require("lru-cache");
const https_1 = __importDefault(require("https"));
const http_1 = __importDefault(require("http"));
const events_1 = require("../../events");
// Cache for Telegram file paths (10 min TTL)
// Shorter TTL reduces likelihood of serving stale paths that have expired at Telegram
const filePathCache = new lru_cache_1.LRUCache({
    max: 500,
    ttl: 1000 * 60 * 10, // 10 minutes
});
const router = (0, express_1.Router)();
// All routes require authentication (session or API key) and moderator role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireMod);
/**
 * GET /api/moderation/approvals
 * Get pending approvals list
 */
router.get("/approvals", async (_req, res) => {
    try {
        const approvals = await (0, approvalService_1.getAllPendingApprovals)();
        // Get user info for each approval
        const approvalsWithUsers = await Promise.all(approvals.map(async (approval) => {
            const user = await (0, user_1.getUserById)(approval.user_id);
            return {
                id: approval.id,
                userId: approval.user_id,
                status: approval.status,
                approvalMode: approval.approval_mode,
                introductionText: approval.introduction_text,
                messageIds: approval.message_ids,
                createdAt: approval.created_at,
                user: user
                    ? {
                        alias: user.alias,
                        username: user.username,
                        firstName: user.first_name,
                        lastName: user.last_name,
                        telegramId: user.telegram_id,
                    }
                    : null,
            };
        }));
        res.json({ approvals: approvalsWithUsers });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting approvals", { error });
        res.status(500).json({ error: "Failed to get approvals" });
    }
});
/**
 * POST /api/moderation/approvals/:id/approve
 * Approve a user
 */
router.post("/approvals/:id/approve", async (req, res) => {
    try {
        const approvalId = parseInt(req.params.id);
        if (isNaN(approvalId)) {
            res.status(400).json({ error: "Invalid approval ID" });
            return;
        }
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            res.status(404).json({ error: "Approval not found" });
            return;
        }
        if (approval.status !== "pending") {
            res.status(400).json({ error: "Approval already processed" });
            return;
        }
        // Update approval status with optimistic locking FIRST (race condition protection)
        const updated = await (0, approvalService_1.updateApprovalStatus)(approvalId, "approved", req.user.id);
        if (!updated) {
            res.status(400).json({ error: "Failed to approve - may have been processed already" });
            return;
        }
        // Atomically check lobby capacity AND set is_approved flag
        // This prevents race conditions where multiple concurrent approvals exceed capacity
        const approvalResult = await (0, approvalService_1.approveUserWithCapacityCheck)(approval.user_id);
        if (!approvalResult.success) {
            if (approvalResult.reason === "capacity_full") {
                // Capacity full - revert approval status back to pending
                await (0, db_1.query)(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [approvalId]);
                logger_1.logger.info(`[API] Reverted approval ${approvalId} to pending - lobby at capacity`);
                res.status(400).json({
                    error: `Lobby is full (${approvalResult.activeCount}/${approvalResult.maxLobbySize})`,
                    reason: "capacity_full",
                    activeCount: approvalResult.activeCount,
                    maxLobbySize: approvalResult.maxLobbySize,
                });
                return;
            }
            // already_approved - continue to verify
            logger_1.logger.debug(`[API] User ${approval.user_id} reported as already approved - verifying`);
        }
        else {
            logger_1.logger.info(`[API] Set is_approved=TRUE for user ${approval.user_id}`);
        }
        // Also clear needs_reapproval flag
        await (0, db_1.query)(`UPDATE users SET needs_reapproval = FALSE WHERE id = $1`, [approval.user_id]);
        // Try to notify user via Telegram and edit admin group message
        const bot = (0, index_1.getDashboardBot)();
        const user = await (0, user_1.getUserById)(approval.user_id);
        // CRITICAL: Verify the user actually has is_approved = TRUE
        // This catches cases where the approval silently failed
        if (user && !user.is_approved) {
            logger_1.logger.error(`[API] CRITICAL: User ${approval.user_id} does not have is_approved=TRUE after approval! ` +
                `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`);
            // Revert the approval status since the user isn't actually approved
            await (0, db_1.query)(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [approvalId]);
            res.status(500).json({
                error: "Approval failed to complete - is_approved flag not set",
                reason: "verification_failed",
            });
            return;
        }
        // Invalidate recipient cache so the newly approved user can participate in relay immediately
        (0, user_1.invalidateRecipientCache)();
        logger_1.logger.debug(`[API] Invalidated recipient cache after approving user ${approval.user_id}`);
        if (bot && user) {
            // Edit admin group notification message first
            if (approval.notification_message_id && config_1.config.adminGroupChatId) {
                try {
                    const adminAlias = req.user.alias || "Dashboard Admin";
                    await bot.api.editMessageText(config_1.config.adminGroupChatId, Number(approval.notification_message_id), `✅ <b>Approved</b>\n\n` +
                        `👤 <b>User:</b> ${(0, telegram_1.escapeHtml)(user.alias || "Not set")}\n` +
                        `🆔 <b>User ID:</b> ${user.id}\n` +
                        `📱 <b>Telegram ID:</b> ${user.telegram_id}\n\n` +
                        `<b>Approved by:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
                        `<b>Date:</b> ${new Date().toLocaleString()}\n\n` +
                        `<i>Relaying initial media to lobby...</i>`, { parse_mode: "HTML" });
                }
                catch (editError) {
                    // Message may have been deleted or bot lacks permission
                    const errorCode = editError?.response?.error_code;
                    if (errorCode !== 400) {
                        logger_1.logger.warn("[API] Failed to edit approval notification message", {
                            editError,
                            messageId: approval.notification_message_id,
                        });
                    }
                }
            }
            // Notify user and relay media ASYNCHRONOUSLY (don't block the HTTP response)
            // This allows the dashboard to respond immediately while media relays in background
            (async () => {
                try {
                    // Send welcome message with rules
                    await (0, mediaRelay_1.sendApprovalWelcomeMessage)(bot.api, user.telegram_id);
                    // Relay user's initial media to the lobby
                    const messageIds = JSON.parse(approval.message_ids);
                    const messages = await (0, mediaService_1.getMessagesByIds)(messageIds);
                    if (messages.length > 0) {
                        const recipients = await (0, user_1.getRecipientsForRelay)(user.id);
                        const rankEmoji = (0, rankService_1.getRankEmoji)(user.reputation);
                        // Determine default topic for initial media relay
                        let defaultTopicId = null;
                        const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../utils/settingsManager")));
                        if (settingsManager.getTopicsEnabled()) {
                            defaultTopicId = settingsManager.getDefaultRelayTopicId();
                            if (!defaultTopicId) {
                                const topicService = await Promise.resolve().then(() => __importStar(require("../../bot/services/topicService")));
                                const topics = await topicService.getAllTopics();
                                const defaultTopic = topics.find((t) => !t.is_admin_only && !t.is_closed);
                                defaultTopicId = defaultTopic?.id ?? null;
                            }
                        }
                        await (0, mediaRelay_1.relayInitialMediaToLobby)(bot.api, messages, user, recipients, rankEmoji, defaultTopicId);
                        logger_1.logger.info("[API] Initial media relayed for approved user", {
                            userId: user.id,
                            alias: user.alias,
                            mediaCount: messages.length,
                            recipientCount: recipients.length,
                        });
                    }
                }
                catch (error) {
                    logger_1.logger.error("[API] Failed to relay initial media for approved user", {
                        userId: user.id,
                        error: error instanceof Error ? error.message : error,
                    });
                }
            })().catch((error) => {
                logger_1.logger.error("[API] Uncaught error in async media relay", {
                    error: error instanceof Error ? error.message : error,
                    stack: error instanceof Error ? error.stack : undefined,
                });
            });
        }
        logger_1.logger.info("[API] User approved", {
            approvalId,
            userId: approval.user_id,
            approvedBy: req.user.telegram_id,
        });
        // Emit dashboard event for real-time updates
        const adminAlias = req.user.alias || "Dashboard Admin";
        (0, events_1.emitApprovalProcessed)("approved", approvalId, approval.user_id, user?.alias || "Unknown", adminAlias, (0, events_1.dashboardSource)(req.user.id, adminAlias)).catch((error) => {
            logger_1.logger.error("[API] Failed to emit approval event", { error });
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error approving user", { error });
        res.status(500).json({ error: "Failed to approve user" });
    }
});
/**
 * POST /api/moderation/approvals/:id/reject
 * Reject a user
 */
router.post("/approvals/:id/reject", async (req, res) => {
    try {
        const approvalId = parseInt(req.params.id);
        const { reason, reasonId } = req.body;
        if (isNaN(approvalId)) {
            res.status(400).json({ error: "Invalid approval ID" });
            return;
        }
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            res.status(404).json({ error: "Approval not found" });
            return;
        }
        if (approval.status !== "pending") {
            res.status(400).json({ error: "Approval already processed" });
            return;
        }
        // If reasonId provided, fetch the preset reason text
        let finalReasonText = reason;
        let presetReason = null;
        if (reasonId && !reason) {
            presetReason = await (0, rejectionReasonService_1.getRejectionReasonById)(reasonId);
            if (presetReason) {
                finalReasonText = presetReason.reason_text;
            }
        }
        // Update approval status
        const updated = await (0, approvalService_1.updateApprovalStatus)(approvalId, "rejected", req.user.id);
        if (!updated) {
            res.status(400).json({ error: "Failed to reject - may have been processed already" });
            return;
        }
        // Track rejection reason usage
        if (finalReasonText || reasonId) {
            await (0, rejectionReasonService_1.trackRejectionReasonUsage)(reasonId || null, finalReasonText || "No reason provided", req.user.telegram_id, approvalId, approval.user_id, !reasonId // isCustom: true if no preset reasonId
            );
        }
        // Try to notify user via Telegram and edit admin group message
        const bot = (0, index_1.getDashboardBot)();
        const user = await (0, user_1.getUserById)(approval.user_id);
        if (bot && user) {
            // Notify user
            try {
                const message = finalReasonText
                    ? `❌ Your membership application was rejected.\n\nReason: ${finalReasonText}`
                    : "❌ Your membership application was rejected.";
                await bot.api.sendMessage(user.telegram_id, message);
            }
            catch (telegramError) {
                logger_1.logger.warn("[API] Failed to send rejection notification", { telegramError });
            }
            // Edit admin group notification message
            if (approval.notification_message_id && config_1.config.adminGroupChatId) {
                try {
                    const adminAlias = req.user.alias || "Dashboard Admin";
                    await bot.api.editMessageText(config_1.config.adminGroupChatId, Number(approval.notification_message_id), `❌ <b>Rejected</b>\n\n` +
                        `👤 <b>User:</b> ${(0, telegram_1.escapeHtml)(user.alias || "Not set")}\n` +
                        `🆔 <b>User ID:</b> ${user.id}\n` +
                        `📱 <b>Telegram ID:</b> ${user.telegram_id}\n` +
                        (finalReasonText ? `📝 <b>Reason:</b> ${(0, telegram_1.escapeHtml)(finalReasonText)}\n` : "") +
                        `\n<b>Rejected by:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
                        `<b>Date:</b> ${new Date().toLocaleString()}`, { parse_mode: "HTML" });
                }
                catch (editError) {
                    // Message may have been deleted or bot lacks permission
                    const errorCode = editError?.response?.error_code;
                    if (errorCode !== 400) {
                        logger_1.logger.warn("[API] Failed to edit rejection notification message", {
                            editError,
                            messageId: approval.notification_message_id,
                        });
                    }
                }
            }
        }
        logger_1.logger.info("[API] User rejected", {
            approvalId,
            userId: approval.user_id,
            reason: finalReasonText,
            reasonId,
            isPreset: !!presetReason,
            rejectedBy: req.user.telegram_id,
        });
        // Emit dashboard event for real-time updates
        const adminAlias = req.user.alias || "Dashboard Admin";
        (0, events_1.emitApprovalProcessed)("rejected", approvalId, approval.user_id, user?.alias || "Unknown", adminAlias, (0, events_1.dashboardSource)(req.user.id, adminAlias), finalReasonText).catch((error) => {
            logger_1.logger.error("[API] Failed to emit rejection event", { error });
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error rejecting user", { error });
        res.status(500).json({ error: "Failed to reject user" });
    }
});
/**
 * GET /api/moderation/flags
 * Get open flags
 */
router.get("/flags", async (req, res) => {
    try {
        const status = req.query.status || "open";
        const limit = Math.min(parseInt(req.query.limit) || 50, 100);
        const flags = await (0, db_1.queryMany)(`SELECT f.*,
              u1.alias as reporter_alias,
              u2.alias as flagged_alias,
              m.sender_user_id as flagged_user_id,
              m.type as message_type,
              m.caption as message_caption,
              m.file_id as message_file_id,
              m.created_at as message_created_at,
              fi.file_id as telegram_file_id,
              fi.mime_type as file_type,
              fi.width as file_width,
              fi.height as file_height,
              fi.duration as file_duration,
              fi.file_size as file_size,
              fi.mime_type as mime_type
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       LEFT JOIN files fi ON m.file_id = fi.id
       WHERE f.status = $1
       ORDER BY f.created_at DESC
       LIMIT $2`, [status, limit]);
        res.json({
            flags: flags.map((f) => ({
                id: f.id,
                reporterUserId: f.flagged_by_user_id,
                reporterAlias: f.reporter_alias,
                flaggedUserId: f.flagged_user_id,
                flaggedAlias: f.flagged_alias,
                messageId: f.message_id,
                reason: f.reason,
                status: f.status,
                createdAt: f.created_at,
                resolvedAt: f.resolved_at,
                // Flagged message content
                message: {
                    type: f.message_type,
                    caption: f.message_caption,
                    createdAt: f.message_created_at,
                    fileId: f.telegram_file_id,
                    fileType: f.file_type,
                    width: f.file_width,
                    height: f.file_height,
                    duration: f.file_duration,
                    fileSize: f.file_size,
                    mimeType: f.mime_type,
                },
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting flags", { error });
        res.status(500).json({ error: "Failed to get flags" });
    }
});
/**
 * POST /api/moderation/flags/:id/resolve
 * Resolve a flag
 */
router.post("/flags/:id/resolve", async (req, res) => {
    try {
        const flagId = parseInt(req.params.id);
        const { resolution } = req.body;
        if (isNaN(flagId)) {
            res.status(400).json({ error: "Invalid flag ID" });
            return;
        }
        // Get flag with all needed data for notification update
        const flag = await (0, db_1.queryOne)(`SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`, [flagId]);
        if (!flag) {
            res.status(404).json({ error: "Flag not found" });
            return;
        }
        if (flag.status !== "open") {
            res.status(400).json({ error: "Flag already resolved" });
            return;
        }
        // Get user info with fallbacks for API key auth (user may not exist in this bot's database)
        const resolvedByUserId = req.user?.id || null;
        const adminAlias = req.user?.alias || "Dashboard Admin";
        await (0, db_1.query)(`UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`, [resolution || "Resolved via dashboard", resolvedByUserId, flagId]);
        // Edit admin group notification message
        const bot = (0, index_1.getDashboardBot)();
        const resolvedMessage = `✅ <b>Flag Resolved</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
            `<b>Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> ${(0, telegram_1.escapeHtml)(resolution || "Resolved")}\n` +
            `<b>Resolved by:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`;
        if (bot && config_1.config.adminGroupChatId && flag.notification_message_id) {
            try {
                await bot.api.editMessageText(config_1.config.adminGroupChatId, Number(flag.notification_message_id), resolvedMessage, { parse_mode: "HTML" });
                logger_1.logger.info("[API] Successfully edited flag notification message", {
                    flagId,
                    messageId: flag.notification_message_id,
                });
            }
            catch (editError) {
                logger_1.logger.warn("[API] Failed to edit flag notification message, sending new message", {
                    editError: editError?.message || editError,
                    errorCode: editError?.response?.error_code,
                    messageId: flag.notification_message_id,
                });
                // Fallback: Send a new message if edit fails
                try {
                    await bot.api.sendMessage(config_1.config.adminGroupChatId, resolvedMessage, {
                        parse_mode: "HTML",
                    });
                }
                catch (sendError) {
                    logger_1.logger.error("[API] Failed to send fallback flag resolution message", { sendError });
                }
            }
        }
        else if (bot && config_1.config.adminGroupChatId) {
            // No notification_message_id stored, send a new message
            logger_1.logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
            try {
                await bot.api.sendMessage(config_1.config.adminGroupChatId, resolvedMessage, {
                    parse_mode: "HTML",
                });
            }
            catch (sendError) {
                logger_1.logger.error("[API] Failed to send flag resolution message", { sendError });
            }
        }
        logger_1.logger.info("[API] Flag resolved", {
            flagId,
            resolution,
            resolvedBy: req.user?.telegram_id || "dashboard",
        });
        // Emit dashboard event for real-time updates
        (0, events_1.emitFlagResolved)(flagId, resolution || "Resolved via dashboard", adminAlias, (0, events_1.dashboardSource)(resolvedByUserId || 0, adminAlias)).catch((error) => {
            logger_1.logger.error("[API] Failed to emit flag resolved event", { error });
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error resolving flag", { error });
        res.status(500).json({ error: "Failed to resolve flag" });
    }
});
/**
 * POST /api/moderation/flags/:id/dismiss
 * Dismiss a flag
 */
router.post("/flags/:id/dismiss", async (req, res) => {
    try {
        const flagId = parseInt(req.params.id);
        if (isNaN(flagId)) {
            res.status(400).json({ error: "Invalid flag ID" });
            return;
        }
        // Get flag with all needed data for notification update
        const flag = await (0, db_1.queryOne)(`SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`, [flagId]);
        if (!flag) {
            res.status(404).json({ error: "Flag not found" });
            return;
        }
        if (flag.status !== "open") {
            res.status(400).json({ error: "Flag already resolved" });
            return;
        }
        // Get user info with fallbacks for API key auth (user may not exist in this bot's database)
        const dismissedByUserId = req.user?.id || null;
        const adminAlias = req.user?.alias || "Dashboard Admin";
        await (0, db_1.query)(`UPDATE flags
       SET status = 'dismissed',
           resolution = 'Dismissed via dashboard',
           resolved_by_user_id = $1,
           resolved_at = NOW()
       WHERE id = $2`, [dismissedByUserId, flagId]);
        // Edit admin group notification message
        const bot = (0, index_1.getDashboardBot)();
        const dismissedMessage = `✅ <b>Flag Dismissed</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
            `<b>Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Dismissed\n` +
            `<b>Dismissed by:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`;
        if (bot && config_1.config.adminGroupChatId && flag.notification_message_id) {
            try {
                await bot.api.editMessageText(config_1.config.adminGroupChatId, Number(flag.notification_message_id), dismissedMessage, { parse_mode: "HTML" });
                logger_1.logger.info("[API] Successfully edited flag notification message", {
                    flagId,
                    messageId: flag.notification_message_id,
                });
            }
            catch (editError) {
                logger_1.logger.warn("[API] Failed to edit flag notification message, sending new message", {
                    editError: editError?.message || editError,
                    errorCode: editError?.response?.error_code,
                    messageId: flag.notification_message_id,
                });
                // Fallback: Send a new message if edit fails
                try {
                    await bot.api.sendMessage(config_1.config.adminGroupChatId, dismissedMessage, {
                        parse_mode: "HTML",
                    });
                }
                catch (sendError) {
                    logger_1.logger.error("[API] Failed to send fallback flag dismissal message", { sendError });
                }
            }
        }
        else if (bot && config_1.config.adminGroupChatId) {
            // No notification_message_id stored, send a new message
            logger_1.logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
            try {
                await bot.api.sendMessage(config_1.config.adminGroupChatId, dismissedMessage, {
                    parse_mode: "HTML",
                });
            }
            catch (sendError) {
                logger_1.logger.error("[API] Failed to send flag dismissal message", { sendError });
            }
        }
        logger_1.logger.info("[API] Flag dismissed", {
            flagId,
            dismissedBy: req.user?.telegram_id || "dashboard",
        });
        // Emit dashboard event for real-time updates
        (0, events_1.emitFlagDismissed)(flagId, adminAlias, (0, events_1.dashboardSource)(dismissedByUserId || 0, adminAlias)).catch((error) => {
            logger_1.logger.error("[API] Failed to emit flag dismissed event", { error });
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error dismissing flag", { error });
        res.status(500).json({ error: "Failed to dismiss flag" });
    }
});
/**
 * POST /api/moderation/flags/:id/warn
 * Issue a warning to the flagged user
 */
router.post("/flags/:id/warn", async (req, res) => {
    try {
        const flagId = parseInt(req.params.id);
        const { reason } = req.body;
        if (isNaN(flagId)) {
            res.status(400).json({ error: "Invalid flag ID" });
            return;
        }
        // Warn requires user context for moderation record
        if (!req.user) {
            res.status(401).json({ error: "Authentication required for this action" });
            return;
        }
        // Get flag with all needed data
        const flag = await (0, db_1.queryOne)(`SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`, [flagId]);
        if (!flag) {
            res.status(404).json({ error: "Flag not found" });
            return;
        }
        if (flag.status !== "open") {
            res.status(400).json({ error: "Flag already resolved" });
            return;
        }
        if (!flag.sender_user_id) {
            res.status(400).json({ error: "Cannot find user to warn" });
            return;
        }
        // Get the target user
        const targetUser = await (0, user_1.getUserById)(flag.sender_user_id);
        if (!targetUser) {
            res.status(404).json({ error: "Target user not found" });
            return;
        }
        const warnReason = reason || "Content flagged as inappropriate";
        // Issue the warning (pass messageId for auto-ban evidence)
        const { warning, autoBanned } = await (0, moderationService_1.issueWarning)(targetUser.id, req.user.id, warnReason, flag.message_id);
        const warningCount = await (0, moderationService_1.getActiveWarningsCount)(targetUser.id);
        // Capture evidence before message deletion
        const { captureEvidence: captureWarnEvidence } = await Promise.resolve().then(() => __importStar(require("../../bot/services/evidenceService")));
        await captureWarnEvidence({ warningId: warning.id, flagId, messageId: flag.message_id });
        // Update flag status
        await (0, db_1.query)(`UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`, [`Warning issued: ${warnReason}`, req.user.id, flagId]);
        // Delete flagged message from all recipients (fire-and-forget)
        const { enqueueFlaggedMessageDeletion } = await Promise.resolve().then(() => __importStar(require("../../bot/services/flagService")));
        enqueueFlaggedMessageDeletion(flagId, req.user.id, req.user.alias || "Dashboard Admin", warnReason)
            .catch(err => logger_1.logger.error("[API] Flag message deletion failed", { err, flagId }));
        // Send notifications via bot
        const bot = (0, index_1.getDashboardBot)();
        if (bot) {
            // Notify target user
            await (0, moderationNotificationService_1.sendWarningNotification)(bot.api, targetUser, req.user, warnReason, warning.id, autoBanned);
            // Send notification to lobby
            await (0, moderationNotificationService_1.sendWarningLobbyNotification)(targetUser.alias || "Unknown", req.user, warnReason, warningCount, autoBanned);
            // Edit admin group notification message
            const adminAlias = req.user.alias || "Dashboard Admin";
            const resolvedMessage = `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
                `<b>Flag ID:</b> #${flagId}\n` +
                `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
                `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
                `<b>Flag Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
                `<b>Action:</b> Warning issued\n` +
                `<b>Warning Reason:</b> ${(0, telegram_1.escapeHtml)(warnReason)}\n` +
                `<b>Warnings:</b> ${warningCount}/3\n` +
                `<b>Moderator:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
                `<b>Date:</b> ${new Date().toLocaleString()}` +
                (autoBanned ? `\n\n🚫 <b>User was permanently banned for accumulating 3 warnings</b>` : ``);
            if (flag.notification_message_id && config_1.config.adminGroupChatId) {
                try {
                    await bot.api.editMessageText(config_1.config.adminGroupChatId, Number(flag.notification_message_id), resolvedMessage, { parse_mode: "HTML" });
                    logger_1.logger.info("[API] Successfully edited flag notification message", {
                        flagId,
                        messageId: flag.notification_message_id,
                    });
                }
                catch (editError) {
                    const errorCode = editError?.response?.error_code;
                    const errorDesc = editError?.response?.description || '';
                    logger_1.logger.warn("[API] Failed to edit flag notification message, sending new message", {
                        editError: errorDesc,
                        errorCode,
                        messageId: flag.notification_message_id,
                        flagId,
                    });
                    // Fallback: Send a new message if edit fails (message too old or deleted)
                    try {
                        await bot.api.sendMessage(config_1.config.adminGroupChatId, resolvedMessage, {
                            parse_mode: "HTML",
                            message_thread_id: config_1.config.flagTopicId ? config_1.config.flagTopicId : undefined,
                        });
                    }
                    catch (sendError) {
                        logger_1.logger.error("[API] Failed to send fallback flag resolution message", {
                            sendError,
                            flagId,
                        });
                    }
                }
            }
            else if (config_1.config.adminGroupChatId) {
                // No notification_message_id stored, send a new message
                logger_1.logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
                try {
                    await bot.api.sendMessage(config_1.config.adminGroupChatId, resolvedMessage, {
                        parse_mode: "HTML",
                        message_thread_id: config_1.config.flagTopicId ? config_1.config.flagTopicId : undefined,
                    });
                }
                catch (sendError) {
                    logger_1.logger.error("[API] Failed to send flag resolution message", {
                        sendError,
                        flagId,
                    });
                }
            }
        }
        logger_1.logger.info("[API] Flag resolved with warning", {
            flagId,
            targetUserId: targetUser.id,
            warningId: warning.id,
            autoBanned,
            warningCount,
            issuedBy: req.user.telegram_id,
        });
        // Emit dashboard events for real-time updates
        const adminAlias = req.user.alias || "Dashboard Admin";
        // Emit flag resolved event
        (0, events_1.emitFlagResolved)(flagId, `Warning issued: ${warnReason}`, adminAlias, (0, events_1.dashboardSource)(req.user.id, adminAlias)).catch((error) => {
            logger_1.logger.error("[API] Failed to emit flag resolved event", { error });
        });
        // Emit user warned event
        (0, events_1.emitUserWarned)(targetUser.id, targetUser.alias || "Unknown", adminAlias, warnReason, warningCount, (0, events_1.dashboardSource)(req.user.id, adminAlias)).catch((error) => {
            logger_1.logger.error("[API] Failed to emit user warned event", { error });
        });
        res.json({
            success: true,
            warningId: warning.id,
            warningCount,
            autoBanned,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error warning user from flag", { error });
        res.status(500).json({ error: "Failed to issue warning" });
    }
});
/**
 * POST /api/moderation/flags/:id/ban
 * Ban the flagged user
 */
router.post("/flags/:id/ban", async (req, res) => {
    try {
        const flagId = parseInt(req.params.id);
        const { reason } = req.body;
        if (isNaN(flagId)) {
            res.status(400).json({ error: "Invalid flag ID" });
            return;
        }
        // Ban requires user context for moderation record
        if (!req.user) {
            res.status(401).json({ error: "Authentication required for this action" });
            return;
        }
        // Get flag with all needed data
        const flag = await (0, db_1.queryOne)(`SELECT f.*, u1.alias as reporter_alias, u2.alias as sender_alias, m.sender_user_id
       FROM flags f
       LEFT JOIN users u1 ON f.flagged_by_user_id = u1.id
       LEFT JOIN messages m ON f.message_id = m.id
       LEFT JOIN users u2 ON m.sender_user_id = u2.id
       WHERE f.id = $1`, [flagId]);
        if (!flag) {
            res.status(404).json({ error: "Flag not found" });
            return;
        }
        if (flag.status !== "open") {
            res.status(400).json({ error: "Flag already resolved" });
            return;
        }
        if (!flag.sender_user_id) {
            res.status(400).json({ error: "Cannot find user to ban" });
            return;
        }
        // Get the target user
        const targetUser = await (0, user_1.getUserById)(flag.sender_user_id);
        if (!targetUser) {
            res.status(404).json({ error: "Target user not found" });
            return;
        }
        const banReason = reason || "Content flagged as inappropriate - banned";
        // Issue the ban
        const ban = await (0, moderationService_1.issueBan)(targetUser.id, req.user.id, banReason);
        await (0, user_2.banUser)(targetUser.id, banReason);
        // Capture evidence before message deletion
        const { captureEvidence: captureBanEvidence } = await Promise.resolve().then(() => __importStar(require("../../bot/services/evidenceService")));
        await captureBanEvidence({ banId: ban.id, flagId, messageId: flag.message_id });
        // Update flag status
        await (0, db_1.query)(`UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`, [`User banned: ${banReason}`, req.user.id, flagId]);
        // Delete flagged message from all recipients (fire-and-forget)
        const { enqueueFlaggedMessageDeletion } = await Promise.resolve().then(() => __importStar(require("../../bot/services/flagService")));
        enqueueFlaggedMessageDeletion(flagId, req.user.id, req.user.alias || "Dashboard Admin", banReason)
            .catch(err => logger_1.logger.error("[API] Flag message deletion failed", { err, flagId }));
        // Send notifications via bot
        const bot = (0, index_1.getDashboardBot)();
        if (bot) {
            // Notify target user
            await (0, moderationNotificationService_1.sendBanNotification)(bot.api, targetUser, req.user, banReason);
            // Send notification to lobby
            await (0, moderationNotificationService_1.sendBanLobbyNotification)(targetUser.alias || "Unknown", req.user, banReason);
            // Edit admin group notification message
            const adminAlias = req.user.alias || "Dashboard Admin";
            const bannedMessage = `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
                `<b>Flag ID:</b> #${flagId}\n` +
                `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
                `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
                `<b>Flag Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
                `<b>Action:</b> User banned\n` +
                `<b>Ban Reason:</b> ${(0, telegram_1.escapeHtml)(banReason)}\n` +
                `<b>Moderator:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
                `<b>Date:</b> ${new Date().toLocaleString()}`;
            if (flag.notification_message_id && config_1.config.adminGroupChatId) {
                try {
                    await bot.api.editMessageText(config_1.config.adminGroupChatId, Number(flag.notification_message_id), bannedMessage, { parse_mode: "HTML" });
                    logger_1.logger.info("[API] Successfully edited flag notification message", {
                        flagId,
                        messageId: flag.notification_message_id,
                    });
                }
                catch (editError) {
                    logger_1.logger.warn("[API] Failed to edit flag notification message, sending new message", {
                        editError: editError?.message || editError,
                        errorCode: editError?.response?.error_code,
                        messageId: flag.notification_message_id,
                    });
                    // Fallback: Send a new message if edit fails
                    try {
                        await bot.api.sendMessage(config_1.config.adminGroupChatId, bannedMessage, {
                            parse_mode: "HTML",
                        });
                    }
                    catch (sendError) {
                        logger_1.logger.error("[API] Failed to send fallback flag ban message", { sendError });
                    }
                }
            }
            else if (config_1.config.adminGroupChatId) {
                // No notification_message_id stored, send a new message
                logger_1.logger.info("[API] No notification_message_id for flag, sending new message", { flagId });
                try {
                    await bot.api.sendMessage(config_1.config.adminGroupChatId, bannedMessage, {
                        parse_mode: "HTML",
                    });
                }
                catch (sendError) {
                    logger_1.logger.error("[API] Failed to send flag ban message", { sendError });
                }
            }
        }
        logger_1.logger.info("[API] Flag resolved with ban", {
            flagId,
            targetUserId: targetUser.id,
            banReason,
            issuedBy: req.user.telegram_id,
        });
        // Emit dashboard events for real-time updates
        const adminAlias = req.user.alias || "Dashboard Admin";
        // Emit flag resolved event
        (0, events_1.emitFlagResolved)(flagId, `User banned: ${banReason}`, adminAlias, (0, events_1.dashboardSource)(req.user.id, adminAlias)).catch((error) => {
            logger_1.logger.error("[API] Failed to emit flag resolved event", { error });
        });
        // Emit user banned event
        (0, events_1.emitUserBanned)(targetUser.id, targetUser.alias || "Unknown", adminAlias, banReason, (0, events_1.dashboardSource)(req.user.id, adminAlias)).catch((error) => {
            logger_1.logger.error("[API] Failed to emit user banned event", { error });
        });
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error banning user from flag", { error });
        res.status(500).json({ error: "Failed to ban user" });
    }
});
/**
 * GET /api/moderation/actions
 * Get moderation actions with pagination, filtering, and sorting
 */
router.get("/actions", async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 50, 100);
        const offset = Math.max(parseInt(req.query.offset) || 0, 0);
        // Filtering
        const actionType = req.query.actionType;
        const moderatorId = req.query.moderatorId;
        const dateFrom = req.query.dateFrom;
        const dateTo = req.query.dateTo;
        const userSearch = req.query.userSearch;
        // Sorting - only allow specific fields
        const allowedSortFields = ["created_at", "type", "user_alias", "moderator_alias"];
        let sortField = "created_at";
        let sortDirection = "DESC";
        if (req.query.sortField && allowedSortFields.includes(req.query.sortField)) {
            sortField = req.query.sortField;
        }
        if (req.query.sortDirection === "asc" || req.query.sortDirection === "desc") {
            sortDirection = req.query.sortDirection.toUpperCase();
        }
        // Build where conditions for each table
        const buildWhereConditions = (tableAlias, isDeleted = true) => {
            const conditions = [];
            const params = [];
            let paramIndex = 1;
            if (isDeleted) {
                conditions.push(`${tableAlias}.is_deleted = FALSE`);
            }
            if (dateFrom) {
                conditions.push(`${tableAlias}.created_at >= $${paramIndex}`);
                params.push(dateFrom);
                paramIndex++;
            }
            if (dateTo) {
                conditions.push(`${tableAlias}.created_at <= $${paramIndex}`);
                params.push(dateTo);
                paramIndex++;
            }
            if (moderatorId) {
                conditions.push(`${tableAlias}.issued_by_user_id = $${paramIndex}`);
                params.push(parseInt(moderatorId));
                paramIndex++;
            }
            return { conditions, params, paramIndex };
        };
        // Determine which tables to query based on action type filter
        const actionTypes = actionType ? [actionType] : ["warning", "kick", "ban", "mute"];
        // Build the union query dynamically
        const unionParts = [];
        const allParams = [];
        let globalParamIndex = 1;
        // Add user search params at the start (will be used by all subqueries)
        if (userSearch) {
            allParams.push(`%${userSearch}%`);
            globalParamIndex++;
        }
        for (const type of actionTypes) {
            const tableConfig = {
                warning: { table: "warnings", alias: "w", hasIsDeleted: true },
                kick: { table: "kicks", alias: "k", hasIsDeleted: true },
                ban: { table: "bans", alias: "b", hasIsDeleted: true },
                mute: { table: "mutes", alias: "mt", hasIsDeleted: false },
            };
            const config = tableConfig[type];
            if (!config)
                continue;
            const { conditions } = buildWhereConditions(config.alias, config.hasIsDeleted);
            // Handle date filters
            if (dateFrom) {
                conditions.push(`${config.alias}.created_at >= $${globalParamIndex}`);
                if (unionParts.length === 0) {
                    allParams.push(dateFrom);
                    globalParamIndex++;
                }
            }
            if (dateTo) {
                conditions.push(`${config.alias}.created_at <= $${globalParamIndex}`);
                if (unionParts.length === 0 || (unionParts.length > 0 && !allParams.includes(dateTo))) {
                    allParams.push(dateTo);
                    globalParamIndex++;
                }
            }
            if (moderatorId) {
                conditions.push(`${config.alias}.issued_by_user_id = $${globalParamIndex}`);
                if (unionParts.length === 0 || (unionParts.length > 0 && !allParams.includes(parseInt(moderatorId)))) {
                    allParams.push(parseInt(moderatorId));
                    globalParamIndex++;
                }
            }
            if (userSearch) {
                conditions.push(`u.alias ILIKE $1`);
            }
            const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
            unionParts.push(`
        SELECT
          '${type}' as type,
          ${config.alias}.id,
          ${config.alias}.user_id,
          u.alias as user_alias,
          ${config.alias}.reason,
          ${config.alias}.created_at,
          ${config.alias}.issued_by_user_id,
          m.alias as moderator_alias
        FROM ${config.table} ${config.alias}
        LEFT JOIN users u ON ${config.alias}.user_id = u.id
        LEFT JOIN users m ON ${config.alias}.issued_by_user_id = m.id
        ${whereClause}
      `);
        }
        if (unionParts.length === 0) {
            res.json({ actions: [], total: 0, hasMore: false });
            return;
        }
        // Count total
        const countQuery = `SELECT COUNT(*) FROM (${unionParts.join(" UNION ALL ")}) as combined`;
        const countResult = await (0, db_1.queryOne)(countQuery, allParams);
        const total = parseInt(countResult?.count || "0");
        // Main query with pagination
        const mainQuery = `
      SELECT * FROM (${unionParts.join(" UNION ALL ")}) as combined
      ORDER BY ${sortField} ${sortDirection}${sortField !== "created_at" ? ", created_at DESC" : ""} NULLS LAST
      LIMIT ${limit}
      OFFSET ${offset}
    `;
        const actions = await (0, db_1.queryMany)(mainQuery, allParams);
        res.json({
            actions: actions.map((a) => ({
                type: a.type,
                id: a.id,
                uniqueId: `${a.type}-${a.id}`,
                userId: a.user_id,
                userAlias: a.user_alias,
                reason: a.reason,
                createdAt: a.created_at,
                moderatorId: a.issued_by_user_id,
                moderatorAlias: a.moderator_alias,
            })),
            total,
            hasMore: offset + actions.length < total,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting moderation actions", { error });
        res.status(500).json({ error: "Failed to get moderation actions" });
    }
});
/**
 * GET /api/moderation/moderators
 * Get list of moderators for filter dropdown
 */
router.get("/moderators", async (_req, res) => {
    try {
        const moderators = await (0, db_1.queryMany)(`
      SELECT DISTINCT u.id, u.alias
      FROM users u
      WHERE u.role IN ('mod', 'admin')
      ORDER BY u.alias
    `);
        res.json({
            moderators: moderators.map((m) => ({
                id: m.id,
                alias: m.alias,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting moderators", { error });
        res.status(500).json({ error: "Failed to get moderators" });
    }
});
/**
 * GET /api/moderation/rejection-reasons
 * Get rejection reasons (all for admin, active only for mods)
 */
router.get("/rejection-reasons", async (req, res) => {
    try {
        const includeAll = req.query.all === "true";
        const reasons = includeAll
            ? await (0, rejectionReasonService_1.getAllRejectionReasons)()
            : await (0, rejectionReasonService_1.getActiveRejectionReasons)();
        res.json({
            reasons: reasons.map((r) => ({
                id: r.id,
                text: r.reason_text,
                isActive: r.is_active,
                displayOrder: r.display_order,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting rejection reasons", { error });
        res.status(500).json({ error: "Failed to get rejection reasons" });
    }
});
/**
 * GET /api/moderation/rejection-reasons/stats
 * Get rejection reason usage statistics
 */
router.get("/rejection-reasons/stats", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        const stats = await (0, rejectionReasonService_1.getRejectionReasonStats)();
        res.json({ stats });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting rejection reason stats", { error });
        res.status(500).json({ error: "Failed to get stats" });
    }
});
/**
 * GET /api/moderation/rejection-reasons/unmapped-custom
 * Get all unmapped custom rejection reasons with similarity suggestions
 */
router.get("/rejection-reasons/unmapped-custom", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        const [unmapped, allReasons] = await Promise.all([
            (0, rejectionReasonService_1.getUnmappedCustomReasons)(),
            (0, rejectionReasonService_1.getAllRejectionReasons)(),
        ]);
        const result = unmapped.map((custom) => ({
            reasonText: custom.reason_text,
            usageCount: custom.usage_count,
            firstUsedAt: custom.first_used_at,
            lastUsedAt: custom.last_used_at,
            suggestions: (0, rejectionReasonService_1.computeSimilaritySuggestions)(custom.reason_text, allReasons),
        }));
        res.json({ unmappedReasons: result });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting unmapped custom reasons", { error });
        res.status(500).json({ error: "Failed to get unmapped custom reasons" });
    }
});
/**
 * POST /api/moderation/rejection-reasons/map-custom
 * Map all usage records of a custom reason text to a preset reason
 */
router.post("/rejection-reasons/map-custom", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { customText, presetReasonId } = req.body;
        if (!customText || typeof customText !== "string") {
            res.status(400).json({ error: "customText is required" });
            return;
        }
        if (!presetReasonId || typeof presetReasonId !== "number") {
            res.status(400).json({ error: "presetReasonId is required" });
            return;
        }
        const updatedCount = await (0, rejectionReasonService_1.mapCustomReasonToPreset)(customText, presetReasonId);
        logger_1.logger.info("[API] Mapped custom rejection reason", {
            customText,
            presetReasonId,
            updatedCount,
            mappedBy: req.user?.telegram_id,
        });
        res.json({ success: true, updatedCount });
    }
    catch (error) {
        if (error.message === "Preset reason not found") {
            res.status(404).json({ error: "Preset reason not found" });
            return;
        }
        logger_1.logger.error("[API] Error mapping custom rejection reason", { error });
        res.status(500).json({ error: "Failed to map custom rejection reason" });
    }
});
/**
 * POST /api/moderation/rejection-reasons
 * Create a new rejection reason
 */
router.post("/rejection-reasons", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { text } = req.body;
        if (!text) {
            res.status(400).json({ error: "Text is required" });
            return;
        }
        const adminTelegramId = req.user?.telegram_id ?? 0;
        const reason = await (0, rejectionReasonService_1.createRejectionReason)(text, adminTelegramId);
        if (!reason) {
            res
                .status(400)
                .json({
                error: "Failed to create reason. Text must be 3-200 chars and max 10 active reasons.",
            });
            return;
        }
        res.json({
            id: reason.id,
            text: reason.reason_text,
            isActive: reason.is_active,
            displayOrder: reason.display_order,
            createdAt: reason.created_at,
            updatedAt: reason.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error creating rejection reason", { error });
        res.status(500).json({ error: "Failed to create rejection reason" });
    }
});
/**
 * PUT /api/moderation/rejection-reasons/:id
 * Update a rejection reason
 */
router.put("/rejection-reasons/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { text } = req.body;
        if (!text) {
            res.status(400).json({ error: "Text is required" });
            return;
        }
        const reason = await (0, rejectionReasonService_1.updateRejectionReason)(Number(id), text);
        if (!reason) {
            res
                .status(400)
                .json({ error: "Failed to update. Text must be 3-200 chars." });
            return;
        }
        res.json({
            id: reason.id,
            text: reason.reason_text,
            isActive: reason.is_active,
            displayOrder: reason.display_order,
            createdAt: reason.created_at,
            updatedAt: reason.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating rejection reason", { error });
        res.status(500).json({ error: "Failed to update rejection reason" });
    }
});
/**
 * PATCH /api/moderation/rejection-reasons/:id/toggle
 * Toggle rejection reason active/inactive
 */
router.patch("/rejection-reasons/:id/toggle", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const reason = await (0, rejectionReasonService_1.toggleRejectionReasonStatus)(Number(id));
        if (!reason) {
            res
                .status(400)
                .json({
                error: "Failed to toggle. Reason not found or max 10 active limit reached.",
            });
            return;
        }
        res.json({
            id: reason.id,
            text: reason.reason_text,
            isActive: reason.is_active,
            displayOrder: reason.display_order,
            createdAt: reason.created_at,
            updatedAt: reason.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error toggling rejection reason", { error });
        res.status(500).json({ error: "Failed to toggle rejection reason" });
    }
});
/**
 * DELETE /api/moderation/rejection-reasons/:id
 * Delete a rejection reason (only if unused)
 */
router.delete("/rejection-reasons/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const deleted = await (0, rejectionReasonService_1.deleteRejectionReason)(Number(id));
        if (!deleted) {
            res
                .status(400)
                .json({
                error: "Cannot delete. Reason not found or has been used in rejections.",
            });
            return;
        }
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error deleting rejection reason", { error });
        res.status(500).json({ error: "Failed to delete rejection reason" });
    }
});
/**
 * GET /api/moderation/approvals/:id/media
 * Get media information for an approval's submission
 */
router.get("/approvals/:id/media", async (req, res) => {
    try {
        const approvalId = parseInt(req.params.id);
        if (isNaN(approvalId)) {
            res.status(400).json({ error: "Invalid approval ID" });
            return;
        }
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            res.status(404).json({ error: "Approval not found" });
            return;
        }
        // Parse message_ids from JSON array
        let messageIds = [];
        try {
            messageIds = JSON.parse(approval.message_ids || "[]");
        }
        catch {
            messageIds = [];
        }
        if (messageIds.length === 0) {
            res.json({ media: [] });
            return;
        }
        // Fetch messages
        const messages = await (0, mediaService_1.getMessagesByIds)(messageIds);
        // Get file data for each message
        const mediaItems = await Promise.all(messages.map(async (message) => {
            const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
            if (!fileData || !fileData.file_id) {
                return null;
            }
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
        // Filter out null items (text messages)
        const validMedia = mediaItems.filter((item) => item !== null);
        res.json({ media: validMedia });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting approval media", { error });
        res.status(500).json({ error: "Failed to get approval media" });
    }
});
/**
 * Helper to get file path from Telegram, with caching
 * Returns the file path or throws an error
 */
async function getFilePathFromTelegram(bot, fileId, thumbnail, skipCache = false) {
    const cacheKey = `${fileId}:${thumbnail}`;
    // Check cache first (unless skipping)
    if (!skipCache) {
        const cachedPath = filePathCache.get(cacheKey);
        if (cachedPath) {
            return cachedPath;
        }
    }
    // Get file info from Telegram
    logger_1.logger.debug("[API] Fetching file from Telegram", { fileId, skipCache });
    const file = await bot.api.getFile(fileId);
    const filePath = file.file_path;
    if (filePath) {
        filePathCache.set(cacheKey, filePath);
        logger_1.logger.debug("[API] File path cached", { fileId, filePath });
    }
    if (!filePath) {
        throw new Error("File path not found");
    }
    return filePath;
}
/**
 * GET /api/moderation/media/:fileId
 * Proxy endpoint to fetch media from Telegram
 * Streams the file content to the client
 */
router.get("/media/:fileId", async (req, res) => {
    try {
        const { fileId } = req.params;
        const thumbnail = req.query.thumbnail === "true";
        // Log the incoming request for debugging
        logger_1.logger.debug("[API] Media proxy request", { fileId, thumbnail });
        if (!fileId) {
            logger_1.logger.warn("[API] Media request missing fileId");
            res.status(400).json({ error: "File ID required" });
            return;
        }
        const bot = (0, index_1.getDashboardBot)();
        if (!bot) {
            logger_1.logger.error("[API] Bot service unavailable for media request");
            res.status(503).json({ error: "Bot service unavailable" });
            return;
        }
        const cacheKey = `${fileId}:${thumbnail}`;
        let filePath;
        try {
            filePath = await getFilePathFromTelegram(bot, fileId, thumbnail, false);
        }
        catch (telegramError) {
            logger_1.logger.error("[API] Telegram getFile error", {
                fileId,
                errorCode: telegramError.response?.error_code,
                description: telegramError.response?.description,
                error: telegramError.message,
            });
            // Handle expired/invalid file IDs
            if (telegramError.response?.error_code === 400) {
                // Clear cache for this file
                filePathCache.delete(cacheKey);
                res.status(410).json({ error: "File no longer available" });
                return;
            }
            throw telegramError;
        }
        // Construct file URL based on configuration
        const telegramApiRoot = config_1.config.telegramApiRoot || "https://api.telegram.org";
        const isOfficialApi = telegramApiRoot === "https://api.telegram.org";
        // Self-hosted Bot API with TELEGRAM_LOCAL=1 returns absolute file paths
        // (e.g., /var/lib/telegram-bot-api/...) but disables the /file/ HTTP endpoint.
        // In this case, use telegramFilesRoot (nginx) to serve the files.
        let telegramFileUrl;
        if (isOfficialApi) {
            // Official API: https://api.telegram.org/file/bot<token>/<file_path>
            telegramFileUrl = `${telegramApiRoot}/file/bot${config_1.config.botToken}/${filePath}`;
        }
        else if (config_1.config.telegramFilesRoot && filePath.startsWith('/')) {
            // Self-hosted local mode with nginx: files served from telegramFilesRoot
            // nginx expects the full path including /var/lib/telegram-bot-api prefix
            telegramFileUrl = `${config_1.config.telegramFilesRoot}${filePath}`;
        }
        else if (filePath.startsWith('/')) {
            // Self-hosted API with absolute path (non-local mode): http://host:port/<absolute_path>
            telegramFileUrl = `${telegramApiRoot}${filePath}`;
        }
        else {
            // Self-hosted API with relative path (fallback)
            telegramFileUrl = `${telegramApiRoot}/file/bot${config_1.config.botToken}/${filePath}`;
        }
        // Set cache headers
        res.setHeader("Cache-Control", "public, max-age=3600"); // 1 hour
        // Determine content type from file extension
        const ext = filePath.split(".").pop()?.toLowerCase();
        const contentTypeMap = {
            jpg: "image/jpeg",
            jpeg: "image/jpeg",
            png: "image/png",
            gif: "image/gif",
            webp: "image/webp",
            mp4: "video/mp4",
            webm: "video/webm",
            ogg: "audio/ogg",
            oga: "audio/ogg",
            mp3: "audio/mpeg",
            m4a: "audio/mp4",
            pdf: "application/pdf",
        };
        if (ext && contentTypeMap[ext]) {
            res.setHeader("Content-Type", contentTypeMap[ext]);
        }
        // Stream file from Telegram to client
        const protocol = telegramFileUrl.startsWith("https") ? https_1.default : http_1.default;
        logger_1.logger.debug("[API] Proxying media file", { fileId, url: telegramFileUrl.replace(config_1.config.botToken, "***") });
        const proxyReq = protocol.get(telegramFileUrl, (proxyRes) => {
            // Check for non-200 status from Telegram
            if (proxyRes.statusCode && proxyRes.statusCode >= 400) {
                logger_1.logger.warn("[API] Telegram file fetch failed", {
                    fileId,
                    statusCode: proxyRes.statusCode,
                });
                // Clear cache on 404/410 - the file path may have expired
                // This ensures the next request will fetch a fresh path from Telegram
                if (proxyRes.statusCode === 404 || proxyRes.statusCode === 410) {
                    filePathCache.delete(cacheKey);
                    logger_1.logger.debug("[API] Cleared stale file path from cache", { fileId, cacheKey });
                }
                if (!res.headersSent) {
                    // Convert 404/410 from Telegram to 410 Gone (file expired/unavailable)
                    if (proxyRes.statusCode === 404 || proxyRes.statusCode === 410) {
                        res.status(410).json({ error: "File expired or no longer available" });
                    }
                    else {
                        res.status(proxyRes.statusCode).json({ error: "Failed to fetch file from Telegram" });
                    }
                }
                return;
            }
            // Forward relevant headers
            if (proxyRes.headers["content-length"]) {
                res.setHeader("Content-Length", proxyRes.headers["content-length"]);
            }
            if (proxyRes.headers["content-type"] && !res.getHeader("Content-Type")) {
                res.setHeader("Content-Type", proxyRes.headers["content-type"]);
            }
            res.status(proxyRes.statusCode || 200);
            proxyRes.pipe(res);
        });
        proxyReq.on("error", (proxyError) => {
            logger_1.logger.error("[API] Error proxying media file", { proxyError, fileId });
            if (!res.headersSent) {
                res.status(502).json({ error: "Failed to fetch media" });
            }
        });
        // Handle client disconnect
        req.on("close", () => {
            proxyReq.destroy();
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting media file", {
            error,
            fileId: req.params.fileId,
            message: error.message,
            stack: error.stack,
        });
        if (!res.headersSent) {
            res.status(500).json({ error: "Failed to get media file" });
        }
    }
});
/**
 * GET /api/moderation/media/:fileId/debug
 * Debug endpoint to check media file info without streaming
 */
router.get("/media/:fileId/debug", async (req, res) => {
    try {
        const { fileId } = req.params;
        const bot = (0, index_1.getDashboardBot)();
        if (!bot) {
            res.json({
                error: "Bot service unavailable",
                botAvailable: false,
            });
            return;
        }
        try {
            const file = await bot.api.getFile(fileId);
            const telegramApiRoot = config_1.config.telegramApiRoot || "https://api.telegram.org";
            const isOfficialApi = telegramApiRoot === "https://api.telegram.org";
            const filePath = file.file_path || "";
            // Construct URL same way as the actual endpoint
            let telegramFileUrl;
            if (isOfficialApi) {
                telegramFileUrl = `${telegramApiRoot}/file/bot***/${filePath}`;
            }
            else if (config_1.config.telegramFilesRoot && filePath.startsWith('/')) {
                telegramFileUrl = `${config_1.config.telegramFilesRoot}${filePath}`;
            }
            else if (filePath.startsWith('/')) {
                telegramFileUrl = `${telegramApiRoot}${filePath}`;
            }
            else {
                telegramFileUrl = `${telegramApiRoot}/file/bot***/${filePath}`;
            }
            res.json({
                botAvailable: true,
                fileId,
                filePath: file.file_path,
                fileSize: file.file_size,
                telegramApiRoot,
                telegramFilesRoot: config_1.config.telegramFilesRoot,
                isOfficialApi,
                constructedUrl: telegramFileUrl,
                success: true,
            });
        }
        catch (telegramError) {
            res.json({
                botAvailable: true,
                fileId,
                error: telegramError.message,
                errorCode: telegramError.response?.error_code,
                errorDescription: telegramError.response?.description,
                success: false,
            });
        }
    }
    catch (error) {
        res.status(500).json({
            error: "Debug endpoint error",
            message: error.message,
        });
    }
});
/**
 * GET /api/moderation/blocked-media
 * Get all currently blocked media
 */
router.get("/blocked-media", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        const blocked = await (0, blockedMediaService_1.getBlockedMedia)();
        res.json({
            media: blocked.map((m) => ({
                id: m.id,
                fileUniqueId: m.file_unique_id,
                blockedByUserId: m.blocked_by_user_id,
                blockedAt: m.blocked_at,
                reason: m.reason,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting blocked media", { error });
        res.status(500).json({ error: "Failed to get blocked media" });
    }
});
/**
 * POST /api/moderation/blocked-media
 * Block a media file globally
 */
router.post("/blocked-media", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { fileUniqueId, reason } = req.body;
        if (!fileUniqueId) {
            res.status(400).json({ error: "fileUniqueId is required" });
            return;
        }
        const adminId = req.user?.id ?? 0;
        const blocked = await (0, blockedMediaService_1.blockMedia)(fileUniqueId, adminId, reason);
        res.json({
            id: blocked.id,
            fileUniqueId: blocked.file_unique_id,
            blockedByUserId: blocked.blocked_by_user_id,
            blockedAt: blocked.blocked_at,
            reason: blocked.reason,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error blocking media", { error });
        res.status(500).json({ error: "Failed to block media" });
    }
});
/**
 * DELETE /api/moderation/blocked-media/:id
 * Unblock a media file
 */
router.delete("/blocked-media/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        // Get the blocked media record to find the file_unique_id
        const record = await (0, db_1.queryOne)("SELECT file_unique_id FROM blocked_media WHERE id = $1 AND unblocked_at IS NULL", [Number(id)]);
        if (!record) {
            res.status(404).json({ error: "Blocked media record not found" });
            return;
        }
        const adminId = req.user?.id ?? 0;
        const unblocked = await (0, blockedMediaService_1.unblockMedia)(record.file_unique_id, adminId);
        if (!unblocked) {
            res.status(400).json({ error: "Media was not blocked" });
            return;
        }
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error unblocking media", { error });
        res.status(500).json({ error: "Failed to unblock media" });
    }
});
exports.default = router;
