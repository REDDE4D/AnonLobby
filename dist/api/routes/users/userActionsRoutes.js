"use strict";
/**
 * User Actions Routes
 * Routes for user actions: send-message, check-status, reset-quota, notes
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
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const user_1 = require("../../../bot/services/user");
const db_1 = require("../../../db");
const index_1 = require("../../index");
const user_2 = require("../../../bot/services/user");
const recipientFilter_1 = require("../../../bot/services/user/recipientFilter");
const router = (0, express_1.Router)({ mergeParams: true });
// IMPORTANT: literal-path routes (e.g. /bulk/..., /reset-all-quotas) must be
// registered BEFORE any /:id/... route — otherwise Express matches the :id
// parameter against the literal segment ("bulk", "reset-all-quotas") and
// the request hits the wrong handler.
/**
 * POST /api/users/bulk/reset-quota
 * Reset weekly quota for many users at once (admin only)
 * Body: { ids: number[] }
 */
router.post("/bulk/reset-quota", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { ids } = req.body ?? {};
        if (!Array.isArray(ids) || ids.length === 0) {
            res.status(400).json({ error: "ids must be a non-empty array" });
            return;
        }
        if (ids.length > 500) {
            res.status(400).json({ error: "Too many ids (max 500 per request)" });
            return;
        }
        const numericIds = [];
        for (const raw of ids) {
            const n = typeof raw === "number" ? raw : parseInt(String(raw), 10);
            if (!Number.isInteger(n) || n <= 0) {
                res.status(400).json({ error: "ids must contain only positive integers" });
                return;
            }
            numericIds.push(n);
        }
        const result = await (0, db_1.query)(`UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE id = ANY($1::int[])`, [numericIds]);
        const count = result.rowCount ?? 0;
        logger_1.logger.info("[API] Bulk quota reset via dashboard", {
            resetBy: req.user.telegram_id,
            requestedCount: numericIds.length,
            affectedCount: count,
        });
        res.json({ success: true, count });
    }
    catch (error) {
        logger_1.logger.error("[API] Error in bulk quota reset", { error });
        res.status(500).json({ error: "Failed to reset quotas" });
    }
});
/**
 * POST /api/users/reset-all-quotas
 * Reset weekly quota for every non-banned user (admin only)
 * Intended for post-downtime recovery: bot was offline long enough that the
 * daily enforcement job would otherwise auto-ban active users.
 */
router.post("/reset-all-quotas", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const result = await (0, db_1.query)(`UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE banned = false`);
        const count = result.rowCount ?? 0;
        logger_1.logger.info("[API] Reset-all weekly quotas via dashboard", {
            resetBy: req.user.telegram_id,
            affectedCount: count,
        });
        res.json({ success: true, count });
    }
    catch (error) {
        logger_1.logger.error("[API] Error in reset-all quotas", { error });
        res.status(500).json({ error: "Failed to reset all quotas" });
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
 * POST /api/users/:id/require-reapproval
 * Set user to require reapproval (admin only)
 * This kicks the user from the lobby and requires them to go through approval again.
 */
router.post("/:id/require-reapproval", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        if (!user.is_approved && user.needs_reapproval) {
            res.status(400).json({ error: "User already requires reapproval" });
            return;
        }
        const { markUserForReapproval } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/approvalService")));
        await markUserForReapproval(userId);
        // Invalidate recipient cache so they stop receiving messages immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/user/recipientFilter")));
        invalidateRecipientCache();
        logger_1.logger.info("[API] User set to require reapproval via dashboard", {
            userId,
            alias: user.alias,
            setBy: req.user.telegram_id,
        });
        // Notify the user
        try {
            const bot = (0, index_1.getDashboardBot)();
            if (bot) {
                await bot.api.sendMessage(user.telegram_id, "You have been removed from the lobby and need to go through the approval process again.\n\nUse /start to begin re-approval.", { parse_mode: "HTML" });
            }
        }
        catch {
            // Non-fatal if notification fails
        }
        res.json({ success: true, message: "User now requires reapproval" });
    }
    catch (error) {
        logger_1.logger.error("[API] Error setting user reapproval", { error });
        res.status(500).json({ error: "Failed to set reapproval" });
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
/**
 * POST /api/users/:id/replace-telegram-id
 * Replace a user's Telegram ID (admin only).
 * Used when a user's old Telegram account is deleted and they create a new one.
 */
router.post("/:id/replace-telegram-id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const { newTelegramId } = req.body;
        if (!newTelegramId || typeof newTelegramId !== "string" || !/^\d+$/.test(newTelegramId)) {
            res.status(400).json({ error: "Valid new Telegram ID is required (numeric string)" });
            return;
        }
        const parsedNewTelegramId = parseInt(newTelegramId, 10);
        if (!Number.isSafeInteger(parsedNewTelegramId) || parsedNewTelegramId <= 0) {
            res.status(400).json({ error: "Invalid Telegram ID value" });
            return;
        }
        const user = await (0, user_1.getUserById)(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (user.telegram_id === parsedNewTelegramId) {
            res.status(400).json({ error: "New Telegram ID is the same as the current one" });
            return;
        }
        // Check if the new telegram_id is already in use
        const existingUser = await (0, user_2.getUserByTelegramId)(parsedNewTelegramId);
        if (existingUser) {
            res.status(409).json({
                error: `This Telegram ID is already associated with another user (${existingUser.alias || "no alias"}, ID: ${existingUser.id})`,
            });
            return;
        }
        const oldTelegramId = user.telegram_id;
        await (0, user_2.replaceTelegramId)(userId, oldTelegramId, parsedNewTelegramId);
        (0, recipientFilter_1.invalidateRecipientCache)();
        logger_1.logger.info("[API] User Telegram ID replaced via dashboard", {
            userId,
            oldTelegramId,
            newTelegramId: parsedNewTelegramId,
            alias: user.alias,
            replacedBy: req.user.telegram_id,
        });
        res.json({ success: true, message: "Telegram ID replaced successfully" });
    }
    catch (error) {
        logger_1.logger.error("[API] Error replacing user Telegram ID", { error });
        res.status(500).json({ error: "Failed to replace Telegram ID" });
    }
});
exports.default = router;
