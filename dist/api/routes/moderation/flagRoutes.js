"use strict";
/**
 * Flag Routes
 * Handles flag listing, resolve, dismiss, warn, and ban actions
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
const logger_1 = require("../../../utils/logger");
const db_1 = require("../../../db");
const user_1 = require("../../../bot/services/user");
const index_1 = require("../../index");
const config_1 = require("../../../utils/config");
const moderationService_1 = require("../../../bot/services/moderationService");
const user_2 = require("../../../bot/services/user");
const moderationNotificationService_1 = require("../../../bot/services/moderationNotificationService");
const telegram_1 = require("../../../utils/telegram");
const events_1 = require("../../../events");
const router = (0, express_1.Router)({ mergeParams: true });
/**
 * GET /api/moderation/flags
 * Get open flags
 */
router.get("/", async (req, res) => {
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
router.post("/:id/resolve", async (req, res) => {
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
        const resolvedMessage = `\u2705 <b>Flag Resolved</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
            `<b>Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> ${(0, telegram_1.escapeHtml)(resolution || "Resolved")}\n` +
            `<b>Resolved by:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`;
        if (bot && config_1.config.adminGroupChatId && flag.notification_message_id) {
            try {
                await bot.api.editMessageText(config_1.config.adminGroupChatId, flag.notification_message_id, resolvedMessage, { parse_mode: "HTML" });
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
router.post("/:id/dismiss", async (req, res) => {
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
        const dismissedMessage = `\u2705 <b>Flag Dismissed</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
            `<b>Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Dismissed\n` +
            `<b>Dismissed by:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`;
        if (bot && config_1.config.adminGroupChatId && flag.notification_message_id) {
            try {
                await bot.api.editMessageText(config_1.config.adminGroupChatId, flag.notification_message_id, dismissedMessage, { parse_mode: "HTML" });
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
router.post("/:id/warn", async (req, res) => {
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
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/evidenceService")));
        await captureEvidence({ warningId: warning.id, flagId, messageId: flag.message_id });
        // Update flag status
        await (0, db_1.query)(`UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`, [`Warning issued: ${warnReason}`, req.user.id, flagId]);
        // Delete flagged message from all recipients (fire-and-forget)
        const { enqueueFlaggedMessageDeletion } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/flagService")));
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
            const resolvedMessage = `\u26a0\ufe0f <b>Flag Resolved - Warning Issued</b>\n\n` +
                `<b>Flag ID:</b> #${flagId}\n` +
                `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
                `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
                `<b>Flag Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
                `<b>Action:</b> Warning issued\n` +
                `<b>Warning Reason:</b> ${(0, telegram_1.escapeHtml)(warnReason)}\n` +
                `<b>Warnings:</b> ${warningCount}/3\n` +
                `<b>Moderator:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
                `<b>Date:</b> ${new Date().toLocaleString()}` +
                (autoBanned ? `\n\n\ud83d\udeab <b>User was permanently banned for accumulating 3 warnings</b>` : ``);
            if (config_1.config.adminGroupChatId && flag.notification_message_id) {
                try {
                    await bot.api.editMessageText(config_1.config.adminGroupChatId, flag.notification_message_id, resolvedMessage, { parse_mode: "HTML" });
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
router.post("/:id/ban", async (req, res) => {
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
        const { captureEvidence: captureBanEv } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/evidenceService")));
        await captureBanEv({ banId: ban.id, flagId, messageId: flag.message_id });
        // Update flag status
        await (0, db_1.query)(`UPDATE flags
       SET status = 'resolved',
           resolution = $1,
           resolved_by_user_id = $2,
           resolved_at = NOW()
       WHERE id = $3`, [`User banned: ${banReason}`, req.user.id, flagId]);
        // Delete flagged message from all recipients (fire-and-forget)
        const { enqueueFlaggedMessageDeletion } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/flagService")));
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
            const bannedMessage = `\ud83d\udeab <b>Flag Resolved - User Banned</b>\n\n` +
                `<b>Flag ID:</b> #${flagId}\n` +
                `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flag.reporter_alias || "Unknown")}\n` +
                `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(flag.sender_alias || "Unknown")}\n` +
                `<b>Flag Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
                `<b>Action:</b> User banned\n` +
                `<b>Ban Reason:</b> ${(0, telegram_1.escapeHtml)(banReason)}\n` +
                `<b>Moderator:</b> Dashboard (${(0, telegram_1.escapeHtml)(adminAlias)})\n` +
                `<b>Date:</b> ${new Date().toLocaleString()}`;
            if (config_1.config.adminGroupChatId && flag.notification_message_id) {
                try {
                    await bot.api.editMessageText(config_1.config.adminGroupChatId, flag.notification_message_id, bannedMessage, { parse_mode: "HTML" });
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
exports.default = router;
