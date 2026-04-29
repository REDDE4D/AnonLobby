"use strict";
// src/api/routes/users/userTransferRoutes.ts
/**
 * User Transfer Routes
 * Endpoints for cross-bot user profile transfer
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const logger_1 = require("../../../utils/logger");
const user_1 = require("../../../bot/services/user");
const roleService_1 = require("../../../bot/services/roleService");
const recipientFilter_1 = require("../../../bot/services/user/recipientFilter");
const queries_1 = require("../../../db/queries");
const router = (0, express_1.Router)();
// GET /api/users/by-telegram-id/:telegramId - Fetch user profile by Telegram ID
router.get("/by-telegram-id/:telegramId", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const telegramId = parseInt(req.params.telegramId);
        if (isNaN(telegramId)) {
            res.status(400).json({ error: "Invalid Telegram ID" });
            return;
        }
        const user = await (0, user_1.getUserByTelegramId)(telegramId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const role = roleService_1.roleCache.getById(user.role_id);
        res.json({
            telegramId: user.telegram_id,
            alias: user.alias,
            role: role?.name || "user",
            reputation: user.reputation,
            isWhitelisted: user.is_whitelisted,
            firstName: user.first_name || null,
            lastName: user.last_name || null,
            username: user.username || null,
            weeklyMediaCount: user.weekly_media_count,
            initialMediaCount: user.initial_media_count,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error fetching user by Telegram ID", { error });
        res.status(500).json({ error: "Failed to fetch user" });
    }
});
// POST /api/users/import-profile - Create or overwrite user from imported profile
router.post("/import-profile", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { telegramId, alias, role: roleName, reputation, isWhitelisted, overwrite, firstName, lastName, username, weeklyMediaCount, initialMediaCount, } = req.body;
        if (!telegramId || !alias) {
            res.status(400).json({ error: "telegramId and alias are required" });
            return;
        }
        // Check if user exists by telegram_id
        const existingUser = await (0, queries_1.queryOne)(`SELECT id, alias, reputation FROM users WHERE telegram_id = $1 AND is_archived = FALSE`, [telegramId]);
        if (existingUser && !overwrite) {
            res.json({
                success: false,
                error: "user_exists",
                existingUser: {
                    id: existingUser.id,
                    alias: existingUser.alias,
                    reputation: existingUser.reputation,
                },
            });
            return;
        }
        // Check alias uniqueness (not taken by a different telegram_id)
        const aliasOwner = await (0, queries_1.queryOne)(`SELECT id, telegram_id FROM users WHERE alias = $1 AND is_archived = FALSE`, [alias]);
        if (aliasOwner && aliasOwner.telegram_id !== telegramId) {
            res.json({
                success: false,
                error: "alias_taken",
                takenBy: { id: aliasOwner.id, telegramId: aliasOwner.telegram_id },
            });
            return;
        }
        // Resolve role_id from role name
        const roleObj = roleService_1.roleCache.getByName(roleName || "user");
        const roleId = roleObj?.id ?? roleService_1.roleCache.getByName("user").id;
        if (existingUser) {
            // Overwrite existing user
            await (0, queries_1.query)(`UPDATE users SET
          alias = $1, role_id = $2, role = $3, reputation = $4, is_whitelisted = $5,
          first_name = $6, last_name = $7, username = $8,
          weekly_media_count = COALESCE($9, weekly_media_count),
          initial_media_count = COALESCE($10, initial_media_count)
        WHERE id = $11`, [
                alias, roleId, roleName || "user", reputation ?? 0, isWhitelisted ?? false,
                firstName || null, lastName || null, username || null,
                weeklyMediaCount, initialMediaCount,
                existingUser.id,
            ]);
            (0, recipientFilter_1.invalidateRecipientCache)();
            logger_1.logger.info("[API] User profile overwritten via import", { userId: existingUser.id, telegramId });
            res.json({ success: true, userId: existingUser.id, created: false });
        }
        else {
            // Insert new user
            const result = await (0, queries_1.queryOne)(`INSERT INTO users (
          telegram_id, alias, role_id, role, reputation, is_whitelisted,
          first_name, last_name, username,
          weekly_media_count, initial_media_count,
          is_approved, needs_reapproval
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE, FALSE)
        RETURNING id`, [
                telegramId, alias, roleId, roleName || "user", reputation ?? 0, isWhitelisted ?? false,
                firstName || null, lastName || null, username || null,
                weeklyMediaCount ?? 0, initialMediaCount ?? 0,
            ]);
            (0, recipientFilter_1.invalidateRecipientCache)();
            logger_1.logger.info("[API] User profile imported", { userId: result.id, telegramId });
            res.json({ success: true, userId: result.id, created: true });
        }
    }
    catch (error) {
        logger_1.logger.error("[API] Error importing user profile", { error });
        res.status(500).json({ error: "Failed to import user profile" });
    }
});
exports.default = router;
