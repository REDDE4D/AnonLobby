// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Authentication Middleware
 * Handles Telegram Login Widget verification and JWT session management
 */

import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { config } from "../../utils/config";
import { logger } from "../../utils/logger";
import { getUserByTelegramId } from "../../bot/services/user";
import { settingsManager } from "../../utils/settingsManager";
import { User } from "../../types/database";

/**
 * Constant-time string comparison for secrets (API keys).
 * Avoids leaking length/prefix information through early-exit timing in `===`.
 * Returns false on length mismatch without short-circuiting on content.
 */
function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Compare against itself to keep timing roughly constant, then fail.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

// JWT payload interface
export interface JwtPayload {
  telegramId: number;
  firstName: string;
  lastName?: string;
  username?: string;
  role: string;
  iat?: number;
  exp?: number;
}

// Extend Express Request to include user
declare global {
  namespace Express {
    interface Request {
      user?: User;
      jwtPayload?: JwtPayload;
    }
  }
}

// JWT configuration
const JWT_SECRET = config.dashboardJwtSecret;
const JWT_EXPIRY = "24h";
const COOKIE_NAME = "dashboard_session";

/**
 * Telegram Login Widget data structure
 */
export interface TelegramAuthData {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

/**
 * Verify Telegram Login Widget authentication data
 * https://core.telegram.org/widgets/login#checking-authorization
 */
export function verifyTelegramAuth(authData: TelegramAuthData): boolean {
  try {
    const { hash, ...data } = authData;

    // Check if auth_date is not too old (allow 24 hours)
    const authDate = data.auth_date;
    const now = Math.floor(Date.now() / 1000);
    if (now - authDate > 86400) {
      logger.warn("[Auth] Telegram auth data expired", { authDate, now });
      return false;
    }

    // Create data-check-string
    const dataCheckArr = Object.entries(data)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`);
    const dataCheckString = dataCheckArr.join("\n");

    // Calculate secret key: SHA256(bot_token)
    const secretKey = crypto
      .createHash("sha256")
      .update(config.botToken)
      .digest();

    // Calculate hash: HMAC-SHA256(data-check-string, secret_key)
    const hmac = crypto
      .createHmac("sha256", secretKey)
      .update(dataCheckString)
      .digest("hex");

    return hmac === hash;
  } catch (error) {
    logger.error("[Auth] Error verifying Telegram auth", { error });
    return false;
  }
}

/**
 * Create a JWT token for authenticated user
 */
export function createToken(payload: JwtPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRY });
}

/**
 * Verify and decode a JWT token
 */
export function verifyToken(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, JWT_SECRET) as JwtPayload;
  } catch (error) {
    return null;
  }
}

/**
 * Set the session cookie
 * Note: secure is disabled for local network HTTP access
 */
export function setSessionCookie(res: Response, token: string): void {
  // Use secure cookies only if explicitly enabled or if not on local network
  const useSecure = config.dashboardSecureCookies ?? false;

  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: useSecure,
    sameSite: useSecure ? "lax" : "lax",
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
  });
}

/**
 * Clear the session cookie
 */
export function clearSessionCookie(res: Response): void {
  const useSecure = config.dashboardSecureCookies ?? false;

  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: useSecure,
    sameSite: "lax",
  });
}

/**
 * Authentication middleware
 * Verifies JWT token from cookie and loads user from database
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Get token from cookie
    const token = req.cookies[COOKIE_NAME];

    if (!token) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    // Verify token
    const payload = verifyToken(token);
    if (!payload) {
      clearSessionCookie(res);
      res.status(401).json({ error: "Invalid or expired session" });
      return;
    }

    // Load user from database
    const user = await getUserByTelegramId(payload.telegramId);
    if (!user) {
      clearSessionCookie(res);
      res.status(401).json({ error: "User not found" });
      return;
    }

    // Check if user still has mod/admin role
    if (user.role !== "mod" && user.role !== "admin") {
      clearSessionCookie(res);
      res.status(403).json({ error: "Access denied - insufficient permissions" });
      return;
    }

    // Check if user is banned
    if (user.is_banned) {
      clearSessionCookie(res);
      res.status(403).json({ error: "Access denied - user is banned" });
      return;
    }

    // Attach user and payload to request
    req.user = user;
    req.jwtPayload = payload;

    next();
  } catch (error) {
    logger.error("[Auth] Authentication middleware error", { error });
    res.status(500).json({ error: "Authentication error" });
  }
}

/**
 * Optional authentication middleware
 * Attaches user if authenticated, but doesn't require it
 */
export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = req.cookies[COOKIE_NAME];

    if (token) {
      const payload = verifyToken(token);
      if (payload) {
        const user = await getUserByTelegramId(payload.telegramId);
        if (user && !user.is_banned) {
          req.user = user;
          req.jwtPayload = payload;
        }
      }
    }

    next();
  } catch (error) {
    // Don't fail on optional auth errors
    next();
  }
}

/**
 * Verify Dashboard API key for multi-bot dashboard access
 * Checks the X-Dashboard-API-Key header against configured key
 * Prioritizes database-stored key (from /connectdashboard) over .env key
 */
export function verifyDashboardApiKey(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const apiKey = req.headers["x-dashboard-api-key"] as string;

  // Get valid API key from database (dashboard registration) or env
  const dbApiKey = settingsManager.getDashboardApiKey();
  const validApiKey = dbApiKey || config.dashboardApiKey;

  if (!validApiKey) {
    logger.warn("[Auth] No dashboard API key configured (neither DB nor env)");
    res.status(503).json({ error: "Dashboard API key not configured on this bot" });
    return;
  }

  if (!apiKey) {
    logger.warn("[Auth] Dashboard API key not provided in request header");
    res.status(401).json({ error: "Dashboard API key required" });
    return;
  }

  if (!timingSafeEqualStr(apiKey, validApiKey)) {
    // Never log key material (not even a preview) — these are secrets.
    logger.warn("[Auth] Dashboard API key mismatch");
    res.status(403).json({ error: "Invalid dashboard API key" });
    return;
  }

  next();
}

/**
 * Allow either session auth OR dashboard API key
 * Used for endpoints that should be accessible from both the local dashboard and multi-bot dashboard
 * When API key auth is used, sets req.dashboardApiKeyAuth = true to bypass role checks
 * Also attempts to load the user from X-Dashboard-User-Id header for audit purposes
 */
export async function requireAuthOrApiKey(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  // First check for API key
  const apiKey = req.headers["x-dashboard-api-key"] as string;

  // Get valid API key from database (dashboard registration) or env
  const dbApiKey = settingsManager.getDashboardApiKey();
  const validApiKey = dbApiKey || config.dashboardApiKey;

  if (apiKey && validApiKey && timingSafeEqualStr(apiKey, validApiKey)) {
    // API key is valid, set flag to bypass role checks
    (req as any).dashboardApiKeyAuth = true;

    // Try to load user from X-Dashboard-User-Id header for audit purposes
    const dashboardUserId = req.headers["x-dashboard-user-id"] as string;
    if (dashboardUserId) {
      const telegramId = parseInt(dashboardUserId, 10);
      if (!isNaN(telegramId)) {
        try {
          const user = await getUserByTelegramId(telegramId);
          if (user) {
            req.user = user;
          }
        } catch (error) {
          // Non-fatal: just log and continue without user context
          logger.warn("[Auth] Failed to load user from dashboard user ID", {
            dashboardUserId,
            error,
          });
        }
      }
    }

    next();
    return;
  }

  // Fall back to session auth
  await requireAuth(req, res, next);
}
