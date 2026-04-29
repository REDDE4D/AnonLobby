"use strict";
// src/api/routes/users/userPermanentDeleteRoutes.ts
/**
 * User Permanent Delete Routes
 * Hard-deletes a user and all associated data with no recovery
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const logger_1 = require("../../../utils/logger");
const user_1 = require("../../../bot/services/user");
const roleService_1 = require("../../../bot/services/roleService");
const recipientFilter_1 = require("../../../bot/services/user/recipientFilter");
const transactions_1 = require("../../../db/transactions");
const router = (0, express_1.Router)();
// DELETE /api/users/:id/permanent-delete - Hard-delete user and all data
router.delete("/:id/permanent-delete", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        // Prevent deleting admins/mods
        const targetRole = (0, roleService_1.getUserRole)(user);
        if (targetRole && targetRole.hierarchy_level > 0) {
            res.status(403).json({ error: "Cannot permanently delete admins or moderators" });
            return;
        }
        const telegramId = user.telegram_id;
        const deletedTables = await (0, transactions_1.transaction)(async (client) => {
            const counts = {};
            // Delete archived_users by telegram_id (not FK-cascaded)
            const archiveResult = await client.query(`DELETE FROM archived_users WHERE telegram_id = $1`, [telegramId]);
            counts.archived_users = archiveResult.rowCount ?? 0;
            // Delete user_removals by telegram_id (not FK-cascaded)
            const removalResult = await client.query(`DELETE FROM user_removals WHERE telegram_id = $1`, [telegramId]);
            counts.user_removals = removalResult.rowCount ?? 0;
            // Count FK-cascaded records before deletion
            const tables = [
                { name: "blocks", col: "blocker_user_id", col2: "blocked_user_id" },
                { name: "warnings", col: "user_id" },
                { name: "bans", col: "user_id" },
                { name: "kicks", col: "user_id" },
                { name: "messages", col: "sender_user_id" },
                { name: "mutes", col: "user_id" },
                { name: "moderation_actions", col: "user_id" },
                { name: "pending_approvals", col: "user_id" },
                { name: "flags", col: "flagged_by_user_id" },
                { name: "user_notes", col: "user_id" },
            ];
            for (const t of tables) {
                let countQuery;
                if (t.col2) {
                    countQuery = `SELECT COUNT(*)::int AS cnt FROM ${t.name} WHERE ${t.col} = $1 OR ${t.col2} = $1`;
                }
                else {
                    countQuery = `SELECT COUNT(*)::int AS cnt FROM ${t.name} WHERE ${t.col} = $1`;
                }
                const result = await client.query(countQuery, [userId]);
                counts[t.name] = result.rows[0]?.cnt ?? 0;
            }
            // Count relayed_messages via messages
            const relayedResult = await client.query(`SELECT COUNT(*)::int AS cnt FROM relayed_messages WHERE message_id IN (SELECT id FROM messages WHERE sender_user_id = $1)`, [userId]);
            counts.relayed_messages = relayedResult.rows[0]?.cnt ?? 0;
            // Delete user (FK cascades handle the rest)
            const deleteResult = await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
            counts.users = deleteResult.rowCount ?? 0;
            return counts;
        });
        (0, recipientFilter_1.invalidateRecipientCache)();
        logger_1.logger.info("[API] User permanently deleted", {
            userId,
            telegramId,
            alias: user.alias,
            deletedBy: req.user?.telegram_id,
            deletedTables,
        });
        res.json({ success: true, deletedTables });
    }
    catch (error) {
        logger_1.logger.error("[API] Error permanently deleting user", { error });
        res.status(500).json({ error: "Failed to permanently delete user" });
    }
});
exports.default = router;
