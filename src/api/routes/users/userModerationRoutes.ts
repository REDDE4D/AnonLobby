// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User Moderation Routes
 * Routes for moderation actions: role, whitelist, ban/unban, warn, warnings, mute/unmute, history, delete
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { requireAdmin, canModerateUser } from "../../middleware/roleMiddleware";
import { getUserRole } from "../../../bot/services/roleService";
import {
  getUserById,
  setUserRoleById,
  setWhitelist,
  tempBanUser,
  unbanUser,
  deleteUserWithReason,
} from "../../../bot/services/user";
import {
  warnUser,
  muteUser,
  unmuteUser,
  getModerationHistory,
  deleteWarningById,
  deleteAllWarnings,
} from "../../../bot/services/moderationService";

const router = Router({ mergeParams: true });

/**
 * PATCH /api/users/:id/role
 * Change user role (admin only)
 */
router.patch("/:id/role", requireAdmin, async (req: Request, res: Response) => {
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

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const updatedUser = await setUserRoleById(userId, roleId);

    const newRoleName = getUserRole(updatedUser)?.name;
    logger.info("[API] User role changed", {
      userId,
      oldRole: getUserRole(user)?.name || user.role,
      newRole: newRoleName,
      changedBy: req.user!.telegram_id,
    });

    // Federation: sync role to peer bots (fire-and-forget)
    if (newRoleName) {
      const { notifyRoleSync } = await import("../../../bot/services/federationService");
      notifyRoleSync(updatedUser.telegram_id, newRoleName, String(req.user!.telegram_id));
    }

    res.json({ success: true, roleId });
  } catch (error) {
    logger.error("[API] Error changing user role", { error });
    res.status(500).json({ error: "Failed to change role" });
  }
});

/**
 * PATCH /api/users/:id/whitelist
 * Toggle user whitelist status (admin only)
 */
router.patch("/:id/whitelist", requireAdmin, async (req: Request, res: Response) => {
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

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    await setWhitelist(userId, whitelisted);

    logger.info("[API] User whitelist changed", {
      userId,
      whitelisted,
      changedBy: req.user!.telegram_id,
    });

    res.json({ success: true, whitelisted });
  } catch (error) {
    logger.error("[API] Error changing whitelist", { error });
    res.status(500).json({ error: "Failed to change whitelist status" });
  }
});

/**
 * POST /api/users/:id/ban
 * Ban a user
 */
router.post("/:id/ban", async (req: Request, res: Response) => {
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

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Check if can moderate this user
    if (!canModerateUser(req.user!.role_id, user.role_id)) {
      res.status(403).json({ error: "Cannot ban users with equal or higher role" });
      return;
    }

    if (durationHours && durationHours > 0) {
      // Temporary bans: mark banned but do not archive (user returns when ban expires)
      await tempBanUser(userId, durationHours, reason.trim());
    } else {
      // Permanent bans: ban + audit record + archive
      const { executeBan } = await import("../../../bot/services/moderationService");
      const ban = await executeBan(userId, reason.trim(), req.user!.id);
      const { captureEvidence } = await import("../../../bot/services/evidenceService");
      await captureEvidence({ banId: ban.id });
    }

    logger.info("[API] User banned", {
      userId,
      reason,
      durationHours,
      bannedBy: req.user!.telegram_id,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error banning user", { error });
    res.status(500).json({ error: "Failed to ban user" });
  }
});

/**
 * POST /api/users/:id/unban
 * Unban a user
 */
router.post("/:id/unban", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);

    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (!user.is_banned) {
      res.status(400).json({ error: "User is not banned" });
      return;
    }

    await unbanUser(userId);

    // Sync lobby topics for the unbanned user
    try {
      const { getDashboardBot } = await import("../../index");
      const bot = getDashboardBot();
      if (bot) {
        const { syncTopicsIfEnabled } = await import("../../../bot/services/topicService");
        await syncTopicsIfEnabled(bot.api, user.telegram_id, userId, user.role_id, user.is_whitelisted);
      }
    } catch (topicError) {
      logger.error("[API] Failed to sync topics after unban", {
        userId,
        error: topicError instanceof Error ? topicError.message : topicError,
      });
    }

    logger.info("[API] User unbanned", {
      userId,
      unbannedBy: req.user!.telegram_id,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error unbanning user", { error });
    res.status(500).json({ error: "Failed to unban user" });
  }
});

/**
 * POST /api/users/:id/warn
 * Issue a warning to a user
 */
router.post("/:id/warn", async (req: Request, res: Response) => {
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

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (!canModerateUser(req.user!.role_id, user.role_id)) {
      res.status(403).json({ error: "Cannot warn users with equal or higher role" });
      return;
    }

    await warnUser(userId, req.user!.id, reason);

    logger.info("[API] User warned", {
      userId,
      reason,
      warnedBy: req.user!.telegram_id,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error warning user", { error });
    res.status(500).json({ error: "Failed to warn user" });
  }
});

/**
 * DELETE /api/users/:id/warnings/:warningId
 * Remove a specific warning from a user (soft-delete)
 */
router.delete("/:id/warnings/:warningId", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);
    const warningId = parseInt(req.params.warningId);

    if (isNaN(userId) || isNaN(warningId)) {
      res.status(400).json({ error: "Invalid user ID or warning ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (!canModerateUser(req.user!.role_id, user.role_id)) {
      res.status(403).json({ error: "Cannot modify warnings for users with equal or higher role" });
      return;
    }

    const deleted = await deleteWarningById(warningId, userId);
    if (!deleted) {
      res.status(404).json({ error: "Warning not found or already deleted" });
      return;
    }

    logger.info("[API] Warning removed", {
      userId,
      warningId,
      removedBy: req.user!.telegram_id,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error removing warning", { error });
    res.status(500).json({ error: "Failed to remove warning" });
  }
});

/**
 * DELETE /api/users/:id/warnings
 * Clear all warnings for a user (soft-delete)
 */
router.delete("/:id/warnings", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);

    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (!canModerateUser(req.user!.role_id, user.role_id)) {
      res.status(403).json({ error: "Cannot modify warnings for users with equal or higher role" });
      return;
    }

    const count = await deleteAllWarnings(userId);

    logger.info("[API] All warnings cleared", {
      userId,
      count,
      clearedBy: req.user!.telegram_id,
    });

    res.json({ success: true, count });
  } catch (error) {
    logger.error("[API] Error clearing warnings", { error });
    res.status(500).json({ error: "Failed to clear warnings" });
  }
});

/**
 * POST /api/users/:id/mute
 * Mute a user
 */
router.post("/:id/mute", async (req: Request, res: Response) => {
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

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (!canModerateUser(req.user!.role_id, user.role_id)) {
      res.status(403).json({ error: "Cannot mute users with equal or higher role" });
      return;
    }

    await muteUser(userId, req.user!.id, reason, duration);

    logger.info("[API] User muted", {
      userId,
      reason,
      duration,
      mutedBy: req.user!.telegram_id,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error muting user", { error });
    res.status(500).json({ error: "Failed to mute user" });
  }
});

/**
 * POST /api/users/:id/unmute
 * Unmute a user
 */
router.post("/:id/unmute", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);

    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    await unmuteUser(userId);

    logger.info("[API] User unmuted", {
      userId,
      unmutedBy: req.user!.telegram_id,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error unmuting user", { error });
    res.status(500).json({ error: "Failed to unmute user" });
  }
});

/**
 * GET /api/users/:id/history
 * Get user's moderation history
 */
router.get("/:id/history", async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);

    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const history = await getModerationHistory(userId);

    res.json({ history });
  } catch (error) {
    logger.error("[API] Error getting moderation history", { error, userId: req.params.id });
    res.status(500).json({ error: "Failed to get moderation history" });
  }
});

/**
 * DELETE /api/users/:id
 * Delete a user (admin only)
 * Archives the user with reason 'admin_manual'
 */
router.delete("/:id", requireAdmin, async (req: Request, res: Response) => {
  try {
    const userId = parseInt(req.params.id);

    if (isNaN(userId)) {
      res.status(400).json({ error: "Invalid user ID" });
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // Cannot delete users with moderation or admin permissions
    const targetRole = getUserRole(user);
    if (targetRole && targetRole.hierarchy_level > 0) {
      res.status(403).json({ error: "Cannot delete admins or moderators" });
      return;
    }

    // Cannot delete whitelisted users
    if (user.is_whitelisted) {
      res.status(403).json({ error: "Cannot delete whitelisted users" });
      return;
    }

    await deleteUserWithReason(userId, "admin_manual", req.user!.id);

    logger.info("[API] User deleted", {
      userId,
      alias: user.alias,
      deletedBy: req.user!.telegram_id,
    });

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error deleting user", { error });
    res.status(500).json({ error: "Failed to delete user" });
  }
});

export default router;
