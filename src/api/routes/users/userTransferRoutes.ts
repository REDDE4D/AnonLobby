// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// src/api/routes/users/userTransferRoutes.ts
/**
 * User Transfer Routes
 * Endpoints for cross-bot user profile transfer
 */

import { Router, Request, Response } from "express";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { logger } from "../../../utils/logger";
import { getUserByTelegramId } from "../../../bot/services/user";
import { roleCache } from "../../../bot/services/roleService";
import { invalidateRecipientCache } from "../../../bot/services/user/recipientFilter";
import { query, queryOne } from "../../../db/queries";

const router = Router();

// GET /api/users/by-telegram-id/:telegramId - Fetch user profile by Telegram ID
router.get("/by-telegram-id/:telegramId", requireAdmin, async (req: Request, res: Response) => {
  try {
    const telegramId = parseInt(req.params.telegramId);
    if (isNaN(telegramId)) {
      res.status(400).json({ error: "Invalid Telegram ID" });
      return;
    }

    const user = await getUserByTelegramId(telegramId);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const role = roleCache.getById(user.role_id);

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
  } catch (error) {
    logger.error("[API] Error fetching user by Telegram ID", { error });
    res.status(500).json({ error: "Failed to fetch user" });
  }
});

// POST /api/users/import-profile - Create or overwrite user from imported profile.
// Cross-bot COPY semantics: carries identity + role + approval, but NO stats.
// New users start at reputation/media-count 0; overwrites leave the target's
// existing stats untouched.
export async function handleImportProfile(req: Request, res: Response): Promise<void> {
  try {
    const {
      telegramId,
      alias,
      role: roleName,
      isWhitelisted,
      overwrite,
      firstName,
      lastName,
      username,
    } = req.body;

    if (!telegramId || !alias) {
      res.status(400).json({ error: "telegramId and alias are required" });
      return;
    }

    // Check if user exists by telegram_id
    const existingUser = await queryOne<any>(
      `SELECT id, alias, reputation FROM users WHERE telegram_id = $1 AND is_archived = FALSE`,
      [telegramId]
    );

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
    const aliasOwner = await queryOne<any>(
      `SELECT id, telegram_id FROM users WHERE alias = $1 AND is_archived = FALSE`,
      [alias]
    );
    // pg returns BIGINT columns as strings, so coerce both sides before
    // comparing — otherwise an alias owned by the SAME user (string "555" vs
    // number 555) would falsely trip the alias_taken guard on copy/overwrite.
    if (aliasOwner && Number(aliasOwner.telegram_id) !== Number(telegramId)) {
      res.json({
        success: false,
        error: "alias_taken",
        takenBy: { id: aliasOwner.id, telegramId: aliasOwner.telegram_id },
      });
      return;
    }

    // Resolve role_id from role name
    const roleObj = roleCache.getByName(roleName || "user");
    const roleId = roleObj?.id ?? roleCache.getByName("user")!.id;

    if (existingUser) {
      // Overwrite existing user — identity/role/whitelist only. Stats are NOT
      // touched, so the target keeps its own reputation and media counts.
      await query(
        `UPDATE users SET
          alias = $1, role_id = $2, role = $3, is_whitelisted = $4,
          first_name = $5, last_name = $6, username = $7
        WHERE id = $8`,
        [
          alias, roleId, roleName || "user", isWhitelisted ?? false,
          firstName || null, lastName || null, username || null,
          existingUser.id,
        ]
      );
      invalidateRecipientCache();
      logger.info("[API] User profile overwritten via import", { userId: existingUser.id, telegramId });
      res.json({ success: true, userId: existingUser.id, created: false });
    } else {
      // Insert new user — stats hard-defaulted to 0 (no stats copied).
      const result = await queryOne<any>(
        `INSERT INTO users (
          telegram_id, alias, role_id, role, reputation, is_whitelisted,
          first_name, last_name, username,
          weekly_media_count, initial_media_count,
          is_approved, needs_reapproval
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE, FALSE)
        RETURNING id`,
        [
          telegramId, alias, roleId, roleName || "user", 0, isWhitelisted ?? false,
          firstName || null, lastName || null, username || null,
          0, 0,
        ]
      );
      invalidateRecipientCache();
      logger.info("[API] User profile imported", { userId: result!.id, telegramId });
      res.json({ success: true, userId: result!.id, created: true });
    }
  } catch (error) {
    logger.error("[API] Error importing user profile", { error });
    res.status(500).json({ error: "Failed to import user profile" });
  }
}

router.post("/import-profile", requireAdmin, handleImportProfile);

export default router;
