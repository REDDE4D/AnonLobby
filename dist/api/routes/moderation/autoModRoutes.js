"use strict";
/**
 * Auto-Moderation Routes
 * Handles ban-by-identifier and preban endpoints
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
const authMiddleware_1 = require("../../middleware/authMiddleware");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const user_1 = require("../../../bot/services/user");
const index_1 = require("../../index");
const moderationService_1 = require("../../../bot/services/moderationService");
const user_2 = require("../../../bot/services/user");
const moderationNotificationService_1 = require("../../../bot/services/moderationNotificationService");
const events_1 = require("../../../events");
const router = (0, express_1.Router)({ mergeParams: true });
/**
 * POST /api/moderation/ban-by-identifier
 * Ban an existing user by alias, @username, or Telegram ID
 */
router.post("/ban-by-identifier", authMiddleware_1.requireAuthOrApiKey, roleMiddleware_1.requireMod, async (req, res) => {
    try {
        const { identifier, reason, durationHours } = req.body;
        if (!identifier || typeof identifier !== "string") {
            res.status(400).json({ error: "Identifier is required" });
            return;
        }
        const trimmed = identifier.trim();
        let user = null;
        // Resolve identifier to a user
        if (/^\d+$/.test(trimmed)) {
            // Numeric -> Telegram ID
            user = await (0, user_1.getUserByTelegramId)(parseInt(trimmed));
        }
        else if (trimmed.startsWith("@")) {
            // @ prefix -> username
            user = await (0, user_1.getUserByUsername)(trimmed.slice(1));
        }
        else {
            // Otherwise -> alias
            user = await (0, user_1.getUserByAlias)(trimmed);
        }
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (user.is_banned) {
            res.status(400).json({ error: "User is already banned" });
            return;
        }
        if (!(0, roleMiddleware_1.canModerateUser)(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot ban users with equal or higher role" });
            return;
        }
        const banReason = reason || "Banned via dashboard";
        // Issue ban record + set flag
        await (0, moderationService_1.issueBan)(user.id, req.user.id, banReason);
        if (durationHours && durationHours > 0) {
            await (0, user_1.tempBanUser)(user.id, durationHours, banReason);
        }
        else {
            await (0, user_2.banUser)(user.id, banReason);
        }
        // Send notifications
        try {
            const bot = (0, index_1.getDashboardBot)();
            if (bot) {
                await (0, moderationNotificationService_1.sendBanNotification)(bot.api, user, req.user, banReason);
                await (0, moderationNotificationService_1.sendBanLobbyNotification)(user.alias || trimmed, req.user, banReason);
            }
        }
        catch (notifErr) {
            logger_1.logger.warn("[API] Failed to send ban notifications", { error: notifErr });
        }
        // Invalidate recipient cache
        await (0, user_1.invalidateRecipientCache)();
        // Emit dashboard event
        await (0, events_1.emitUserBanned)(user.id, user.alias || trimmed, req.user.alias || "Admin", banReason, (0, events_1.dashboardSource)(req.user.id, req.user.alias || "Admin"));
        logger_1.logger.info("[API] User banned by identifier", {
            identifier: trimmed,
            userId: user.id,
            reason: banReason,
            durationHours,
            bannedBy: req.user.telegram_id,
        });
        res.json({
            success: true,
            user: {
                id: user.id,
                alias: user.alias,
                telegramId: user.telegram_id,
                username: user.username,
            },
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error banning by identifier", { error });
        res.status(500).json({ error: "Failed to ban user" });
    }
});
/**
 * POST /api/moderation/preban
 * Preban a Telegram ID that hasn't joined yet (stored in archive)
 */
router.post("/preban", authMiddleware_1.requireAuthOrApiKey, roleMiddleware_1.requireMod, async (req, res) => {
    try {
        const { telegramId, reason } = req.body;
        if (!telegramId || typeof telegramId !== "number") {
            res.status(400).json({ error: "telegramId (number) is required" });
            return;
        }
        if (!reason || typeof reason !== "string") {
            res.status(400).json({ error: "reason is required" });
            return;
        }
        // Check if user already exists in active table
        const existing = await (0, user_1.getUserByTelegramId)(telegramId);
        if (existing) {
            res.status(400).json({
                error: "User already exists. Use the regular ban endpoint instead.",
                userId: existing.id,
            });
            return;
        }
        // Check if there's already an active preban
        const { findActivePreban, createPrebanArchive } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/userArchiveService")));
        const existingPreban = await findActivePreban(telegramId);
        if (existingPreban) {
            res.status(400).json({ error: "This Telegram ID is already prebanned" });
            return;
        }
        const archiveId = await createPrebanArchive(telegramId, reason, req.user.id);
        if (!archiveId) {
            res.status(500).json({ error: "Failed to create preban record" });
            return;
        }
        logger_1.logger.info("[API] User prebanned", {
            telegramId,
            reason,
            archiveId,
            bannedBy: req.user.telegram_id,
        });
        res.json({
            success: true,
            archiveId,
            alias: `PreBanned_${telegramId}`,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error prebanning user", { error });
        res.status(500).json({ error: "Failed to preban user" });
    }
});
exports.default = router;
