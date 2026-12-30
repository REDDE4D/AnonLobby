// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Authentication Middleware
 * JWT-based authentication with MongoDB admin lookup
 */

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { DashboardAdminModel } from '../db/models.js';

// JWT configuration
const JWT_EXPIRY = '7d';
const PRE_AUTH_EXPIRY = '10m';
const COOKIE_NAME = 'dashboard_session';

export interface JwtPayload {
  telegramId: number;
  username?: string;
  displayName?: string;
  isSuperAdmin?: boolean;
  botPermissions?: { botId: string; permissions: string[] }[];
  // MFA fields
  mfaRequired?: boolean;
  mfaVerified?: boolean;
  // Pre-auth fields (OTP verification)
  otpVerified?: boolean;
  iat?: number;
  exp?: number;
}

// Extend Express Request
declare global {
  namespace Express {
    interface Request {
      dashboardUser?: JwtPayload;
    }
  }
}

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
 * Requires a bot token to verify against - passed from bot registration
 */
export function verifyTelegramAuth(authData: TelegramAuthData, botToken: string): boolean {
  try {
    const { hash, ...data } = authData;

    // Check if auth_date is not too old (allow 24 hours)
    const authDate = data.auth_date;
    const now = Math.floor(Date.now() / 1000);
    if (now - authDate > 86400) {
      return false;
    }

    // Create data-check-string
    const dataCheckArr = Object.entries(data)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`);
    const dataCheckString = dataCheckArr.join('\n');

    // Calculate secret key: SHA256(bot_token)
    const secretKey = crypto
      .createHash('sha256')
      .update(botToken)
      .digest();

    // Calculate hash: HMAC-SHA256(data-check-string, secret_key)
    const hmac = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');

    return hmac === hash;
  } catch {
    return false;
  }
}

/**
 * Simple in-memory cache for admin lookups to avoid DB hit per request
 */
const adminCache = new Map<number, { isActive: boolean; cachedAt: number }>();
const ADMIN_CACHE_TTL_MS = 10_000; // 10 seconds

/**
 * Check if a Telegram ID is an active dashboard admin (MongoDB lookup with cache)
 */
export async function isDashboardAdmin(telegramId: number): Promise<boolean> {
  const cached = adminCache.get(telegramId);
  if (cached && Date.now() - cached.cachedAt < ADMIN_CACHE_TTL_MS) {
    return cached.isActive;
  }

  const admin = await DashboardAdminModel.findById(telegramId, { isActive: 1 }).lean();
  const isActive = admin?.isActive === true;

  adminCache.set(telegramId, { isActive, cachedAt: Date.now() });
  return isActive;
}

/**
 * Create a JWT token
 */
export function createToken(payload: Omit<JwtPayload, 'iat' | 'exp'>): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: JWT_EXPIRY });
}

/**
 * Create a short-lived pre-auth token after OTP verification (10 minutes)
 */
export function createPreAuthToken(telegramId: number): string {
  return jwt.sign(
    { telegramId, otpVerified: true },
    config.jwtSecret,
    { expiresIn: PRE_AUTH_EXPIRY }
  );
}

/**
 * Verify and decode a JWT token
 */
export function verifyToken(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as JwtPayload;
  } catch {
    return null;
  }
}

/**
 * Set session cookie
 */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: '/',
  });
}

/**
 * WebSocket ticket store - short-lived tickets for Socket.IO auth
 * Replaces non-httpOnly cookie approach
 */
const wsTickets = new Map<string, { telegramId: number; expiresAt: number }>();

// Clean up expired tickets every minute
setInterval(() => {
  const now = Date.now();
  for (const [ticket, data] of wsTickets) {
    if (data.expiresAt < now) wsTickets.delete(ticket);
  }
}, 60000);

export function createWsTicket(telegramId: number): string {
  const ticket = crypto.randomBytes(32).toString('hex');
  wsTickets.set(ticket, { telegramId, expiresAt: Date.now() + 30000 }); // 30 seconds
  return ticket;
}

export function consumeWsTicket(ticket: string): number | null {
  const data = wsTickets.get(ticket);
  if (!data || data.expiresAt < Date.now()) {
    wsTickets.delete(ticket);
    return null;
  }
  wsTickets.delete(ticket);
  return data.telegramId;
}

/**
 * Clear session cookie
 */
export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
    path: '/',
  });
}

/**
 * Require authentication middleware
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies[COOKIE_NAME];

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    clearSessionCookie(res);
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  // Verify user is still an active admin in MongoDB (cached for 60s)
  const isActive = await isDashboardAdmin(payload.telegramId);
  if (!isActive) {
    clearSessionCookie(res);
    res.status(403).json({ error: 'Access denied - not an active admin' });
    return;
  }

  req.dashboardUser = payload;
  next();
}

/**
 * Optional authentication middleware
 */
export async function optionalAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = req.cookies[COOKIE_NAME];

  if (token) {
    const payload = verifyToken(token);
    if (payload) {
      const isActive = await isDashboardAdmin(payload.telegramId);
      if (isActive) {
        req.dashboardUser = payload;
      }
    }
  }

  next();
}

/**
 * Require admin middleware (must be used after requireAuth)
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.dashboardUser?.isSuperAdmin) {
    res.status(403).json({ error: 'Super admin access required' });
    return;
  }
  next();
}

/**
 * Require MFA verified middleware (must be used after requireAuth)
 * Returns 403 with specific code if MFA is required but not verified
 */
export function requireMfaVerified(req: Request, res: Response, next: NextFunction): void {
  if (req.dashboardUser?.mfaRequired && !req.dashboardUser?.mfaVerified) {
    res.status(403).json({
      error: 'MFA verification required',
      code: 'MFA_REQUIRED',
    });
    return;
  }
  next();
}

/**
 * Create a token with MFA pending state
 * Used after initial auth when user has MFA enabled
 */
export function createMfaPendingToken(payload: Omit<JwtPayload, 'iat' | 'exp' | 'mfaRequired' | 'mfaVerified' | 'otpVerified'>): string {
  return jwt.sign(
    { ...payload, mfaRequired: true, mfaVerified: false },
    config.jwtSecret,
    { expiresIn: '10m' } // Short expiry for MFA pending state
  );
}

/**
 * Upgrade a token to MFA verified
 * Used after successful MFA verification
 */
export function createMfaVerifiedToken(payload: Omit<JwtPayload, 'iat' | 'exp' | 'mfaRequired' | 'mfaVerified' | 'otpVerified'>): string {
  return jwt.sign(
    { ...payload, mfaRequired: true, mfaVerified: true },
    config.jwtSecret,
    { expiresIn: JWT_EXPIRY }
  );
}
