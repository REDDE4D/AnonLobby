// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Authentication Routes
 * Handles Telegram Login Widget authentication and session management
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { getUserByTelegramId } from "../../bot/services/user";
import {
  TelegramAuthData,
  verifyTelegramAuth,
  createToken,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
} from "../middleware/authMiddleware";

const router = Router();

/**
 * POST /api/auth/telegram
 * Authenticate user via Telegram Login Widget
 */
router.post("/telegram", async (req: Request, res: Response) => {
  try {
    const authData = req.body as TelegramAuthData;

    // Validate required fields
    if (!authData.id || !authData.first_name || !authData.auth_date || !authData.hash) {
      res.status(400).json({ error: "Missing required authentication fields" });
      return;
    }

    // Verify Telegram signature
    if (!verifyTelegramAuth(authData)) {
      logger.warn("[Auth] Invalid Telegram auth signature", {
        telegramId: authData.id,
      });
      res.status(401).json({ error: "Invalid authentication signature" });
      return;
    }

    // Find user in database
    const user = await getUserByTelegramId(authData.id);

    if (!user) {
      logger.info("[Auth] Login attempt from unknown user", {
        telegramId: authData.id,
        username: authData.username,
      });
      res.status(403).json({
        error: "Access denied - you must be a registered moderator or admin",
      });
      return;
    }

    // Check role
    if (user.role !== "mod" && user.role !== "admin") {
      logger.info("[Auth] Login attempt from non-mod/admin user", {
        telegramId: authData.id,
        role: user.role,
      });
      res.status(403).json({
        error: "Access denied - moderator or admin role required",
      });
      return;
    }

    // Check if banned
    if (user.is_banned) {
      logger.warn("[Auth] Login attempt from banned user", {
        telegramId: authData.id,
      });
      res.status(403).json({ error: "Access denied - user is banned" });
      return;
    }

    // Create JWT token
    const token = createToken({
      telegramId: authData.id,
      firstName: authData.first_name,
      lastName: authData.last_name,
      username: authData.username,
      role: user.role,
    });

    // Set session cookie
    setSessionCookie(res, token);

    logger.info("[Auth] User logged in", {
      telegramId: authData.id,
      username: authData.username,
      role: user.role,
    });

    res.json({
      success: true,
      user: {
        id: user.id,
        telegramId: user.telegram_id,
        firstName: authData.first_name,
        lastName: authData.last_name,
        username: authData.username,
        alias: user.alias,
        role: user.role,
        photoUrl: authData.photo_url,
      },
    });
  } catch (error) {
    logger.error("[Auth] Login error", { error });
    res.status(500).json({ error: "Authentication failed" });
  }
});

/**
 * POST /api/auth/local
 * Authenticate user via Telegram ID (for local network access)
 */
router.post("/local", async (req: Request, res: Response) => {
  try {
    const { telegramId } = req.body;

    if (!telegramId) {
      res.status(400).json({ error: "Telegram ID is required" });
      return;
    }

    // Parse telegram ID as number
    const parsedId = parseInt(telegramId, 10);
    if (isNaN(parsedId)) {
      res.status(400).json({ error: "Invalid Telegram ID format" });
      return;
    }

    // Find user in database
    const user = await getUserByTelegramId(parsedId);

    if (!user) {
      logger.info("[Auth] Local login attempt from unknown user", {
        telegramId: parsedId,
      });
      res.status(403).json({
        error: "Access denied - you must be a registered moderator or admin",
      });
      return;
    }

    // Check role
    if (user.role !== "mod" && user.role !== "admin") {
      logger.info("[Auth] Local login attempt from non-mod/admin user", {
        telegramId: parsedId,
        role: user.role,
      });
      res.status(403).json({
        error: "Access denied - moderator or admin role required",
      });
      return;
    }

    // Check if banned
    if (user.is_banned) {
      logger.warn("[Auth] Local login attempt from banned user", {
        telegramId: parsedId,
      });
      res.status(403).json({ error: "Access denied - user is banned" });
      return;
    }

    // Create JWT token
    const token = createToken({
      telegramId: parsedId,
      firstName: user.first_name || "User",
      lastName: user.last_name || undefined,
      username: user.username || undefined,
      role: user.role,
    });

    // Set session cookie
    setSessionCookie(res, token);

    logger.info("[Auth] User logged in via local auth", {
      telegramId: parsedId,
      username: user.username,
      role: user.role,
    });

    res.json({
      success: true,
      user: {
        id: user.id,
        telegramId: user.telegram_id,
        firstName: user.first_name,
        lastName: user.last_name,
        username: user.username,
        alias: user.alias,
        role: user.role,
      },
    });
  } catch (error) {
    logger.error("[Auth] Local login error", { error });
    res.status(500).json({ error: "Authentication failed" });
  }
});

/**
 * GET /api/auth/session
 * Get current user session info
 */
router.get("/session", requireAuth, async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    res.json({
      authenticated: true,
      user: {
        id: user.id,
        telegramId: user.telegram_id,
        firstName: user.first_name,
        lastName: user.last_name,
        username: user.username,
        alias: user.alias,
        role: user.role,
        reputation: user.reputation,
        isWhitelisted: user.is_whitelisted,
      },
    });
  } catch (error) {
    logger.error("[Auth] Session check error", { error });
    res.status(500).json({ error: "Failed to get session" });
  }
});

/**
 * POST /api/auth/logout
 * Log out current user
 */
router.post("/logout", (_req: Request, res: Response) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

export default router;
