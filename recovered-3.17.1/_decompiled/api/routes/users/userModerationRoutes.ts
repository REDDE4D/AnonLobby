// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

/**
 * User Moderation Routes
 * Routes for moderation actions: role, whitelist, ban/unban, warn, warnings, mute/unmute, history, delete
 */
import * as express from "express";
import * as logger from "../../../utils/logger";
import * as roleMiddleware from "../../middleware/roleMiddleware";
import * as roleService from "../../../bot/services/roleService";
import * as user from "../../../bot/services/user";
import * as moderationService from "../../../bot/services/moderationService";
const router = express.Router({ mergeParams: true });
/**
 * PATCH /api/users/:id/role
 * Change user role (admin only)
 */
router.patch("/:id/role", roleMiddleware.requireAdmin, async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        const { roleId } = req.body;
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        if (!roleId || typeof roleId !== "number") {
            res.status(400).json({ error: "Invalid roleId" });
            return;
        }
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const updatedUser = await user.setUserRoleById(userId, roleId);
        const newRoleName = roleService.getUserRole(updatedUser)?.name;
        logger.logger.info("[API] User role changed", {
            userId,
            oldRole: roleService.getUserRole(user)?.name || user.role,
            newRole: newRoleName,
            changedBy: req.user.telegram_id,
        });
        // Federation: sync role to peer bots (fire-and-forget)
        if (newRoleName) {
            const { notifyRoleSync } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/federationService")));
            notifyRoleSync(updatedUser.telegram_id, newRoleName, String(req.user.telegram_id));
        }
        res.json({ success: true, roleId });
    }
    catch (error) {
        logger.logger.error("[API] Error changing user role", { error });
        res.status(500).json({ error: "Failed to change role" });
    }
});
/**
 * PATCH /api/users/:id/whitelist
 * Toggle user whitelist status (admin only)
 */
router.patch("/:id/whitelist", roleMiddleware.requireAdmin, async (req, res) => {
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
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        await user.setWhitelist(userId, whitelisted);
        logger.logger.info("[API] User whitelist changed", {
            userId,
            whitelisted,
            changedBy: req.user.telegram_id,
        });
        res.json({ success: true, whitelisted });
    }
    catch (error) {
        logger.logger.error("[API] Error changing whitelist", { error });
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
        if (!reason || !reason.trim()) {
            res.status(400).json({ error: "Ban reason is required" });
            return;
        }
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        // Check if can moderate this user
        if (!roleMiddleware.canModerateUser(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot ban users with equal or higher role" });
            return;
        }
        if (durationHours && durationHours > 0) {
            // Temporary bans: mark banned but do not archive (user returns when ban expires)
            await user.tempBanUser(userId, durationHours, reason.trim());
        }
        else {
            // Permanent bans: ban + audit record + archive
            const { executeBan } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/moderationService")));
            const ban = await executeBan(userId, reason.trim(), req.user.id);
            const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/evidenceService")));
            await captureEvidence({ banId: ban.id });
        }
        logger.logger.info("[API] User banned", {
            userId,
            reason,
            durationHours,
            bannedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error banning user", { error });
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
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (!user.is_banned) {
            res.status(400).json({ error: "User is not banned" });
            return;
        }
        await user.unbanUser(userId);
        // Sync lobby topics for the unbanned user
        try {
            const { getDashboardBot } = await Promise.resolve().then(() => __importStar(require("../../index")));
            const bot = getDashboardBot();
            if (bot) {
                const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../../bot/services/topicService")));
                await syncTopicsIfEnabled(bot.api, user.telegram_id, userId, user.role_id, user.is_whitelisted);
            }
        }
        catch (topicError) {
            logger.logger.error("[API] Failed to sync topics after unban", {
                userId,
                error: topicError instanceof Error ? topicError.message : topicError,
            });
        }
        logger.logger.info("[API] User unbanned", {
            userId,
            unbannedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error unbanning user", { error });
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
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (!roleMiddleware.canModerateUser(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot warn users with equal or higher role" });
            return;
        }
        await moderationService.warnUser(userId, req.user.id, reason);
        logger.logger.info("[API] User warned", {
            userId,
            reason,
            warnedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error warning user", { error });
        res.status(500).json({ error: "Failed to warn user" });
    }
});
/**
 * DELETE /api/users/:id/warnings/:warningId
 * Remove a specific warning from a user (soft-delete)
 */
router.delete("/:id/warnings/:warningId", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        const warningId = parseInt(req.params.warningId);
        if (isNaN(userId) || isNaN(warningId)) {
            res.status(400).json({ error: "Invalid user ID or warning ID" });
            return;
        }
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (!roleMiddleware.canModerateUser(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot modify warnings for users with equal or higher role" });
            return;
        }
        const deleted = await moderationService.deleteWarningById(warningId, userId);
        if (!deleted) {
            res.status(404).json({ error: "Warning not found or already deleted" });
            return;
        }
        logger.logger.info("[API] Warning removed", {
            userId,
            warningId,
            removedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error removing warning", { error });
        res.status(500).json({ error: "Failed to remove warning" });
    }
});
/**
 * DELETE /api/users/:id/warnings
 * Clear all warnings for a user (soft-delete)
 */
router.delete("/:id/warnings", async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (!roleMiddleware.canModerateUser(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot modify warnings for users with equal or higher role" });
            return;
        }
        const count = await moderationService.deleteAllWarnings(userId);
        logger.logger.info("[API] All warnings cleared", {
            userId,
            count,
            clearedBy: req.user.telegram_id,
        });
        res.json({ success: true, count });
    }
    catch (error) {
        logger.logger.error("[API] Error clearing warnings", { error });
        res.status(500).json({ error: "Failed to clear warnings" });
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
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        if (!roleMiddleware.canModerateUser(req.user.role_id, user.role_id)) {
            res.status(403).json({ error: "Cannot mute users with equal or higher role" });
            return;
        }
        await moderationService.muteUser(userId, req.user.id, reason, duration);
        logger.logger.info("[API] User muted", {
            userId,
            reason,
            duration,
            mutedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error muting user", { error });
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
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        await moderationService.unmuteUser(userId);
        logger.logger.info("[API] User unmuted", {
            userId,
            unmutedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error unmuting user", { error });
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
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        const history = await moderationService.getModerationHistory(userId);
        res.json({ history });
    }
    catch (error) {
        logger.logger.error("[API] Error getting moderation history", { error, userId: req.params.id });
        res.status(500).json({ error: "Failed to get moderation history" });
    }
});
/**
 * DELETE /api/users/:id
 * Delete a user (admin only)
 * Archives the user with reason 'admin_manual'
 */
router.delete("/:id", roleMiddleware.requireAdmin, async (req, res) => {
    try {
        const userId = parseInt(req.params.id);
        if (isNaN(userId)) {
            res.status(400).json({ error: "Invalid user ID" });
            return;
        }
        const user = await user.getUserById(userId);
        if (!user) {
            res.status(404).json({ error: "User not found" });
            return;
        }
        // Cannot delete users with moderation or admin permissions
        const targetRole = roleService.getUserRole(user);
        if (targetRole && targetRole.hierarchy_level > 0) {
            res.status(403).json({ error: "Cannot delete admins or moderators" });
            return;
        }
        // Cannot delete whitelisted users
        if (user.is_whitelisted) {
            res.status(403).json({ error: "Cannot delete whitelisted users" });
            return;
        }
        await user.deleteUserWithReason(userId, "admin_manual", req.user.id);
        logger.logger.info("[API] User deleted", {
            userId,
            alias: user.alias,
            deletedBy: req.user.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error deleting user", { error });
        res.status(500).json({ error: "Failed to delete user" });
    }
});
export const default = router;