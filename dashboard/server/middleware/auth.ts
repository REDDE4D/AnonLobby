/**
 * Dashboard Authentication Middleware
 * JWT-based authentication with central admin list
 */

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';

// JWT configuration
const JWT_EXPIRY = '24h';
const COOKIE_NAME = 'dashboard_session';

export interface JwtPayload {
  telegramId: number;
  firstName: string;
  lastName?: string;
  username?: string;
  isAdmin: boolean;
  mfaRequired?: boolean;  // True if user has MFA enabled
  mfaVerified?: boolean;  // True if MFA has been verified this session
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
 * Check if a Telegram ID is in the admin list
 */
export function isDashboardAdmin(telegramId: number): boolean {
  return config.adminIds.includes(telegramId);
}

/**
 * Create a JWT token
 */
export function createToken(payload: Omit<JwtPayload, 'iat' | 'exp'>): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: JWT_EXPIRY });
}

/**
 * Verify and decode a JWT token
 */
export function verifyToken(token: string): JwtPayload | null {
  try {
    return jwt.verify(token, config.jwtSecret) as JwtPayload;
  } catch {
    return null;
  }
}

/**
 * Set session cookie
 */
export function setSessionCookie(res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    // Note: httpOnly is false to allow WebSocket client to read token for auth
    // The token is JWT-signed so tampering is not a concern
    httpOnly: false,
    secure: config.secureCookies,
    sameSite: 'lax',
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    path: '/',
  });
}

/**
 * Clear session cookie
 */
export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: false,
    secure: config.secureCookies,
    sameSite: 'lax',
    path: '/',
  });
}

/**
 * Require authentication middleware
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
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

  // Verify user is still an admin
  if (!isDashboardAdmin(payload.telegramId)) {
    clearSessionCookie(res);
    res.status(403).json({ error: 'Access denied - not an admin' });
    return;
  }

  req.dashboardUser = payload;
  next();
}

/**
 * Optional authentication middleware
 */
export function optionalAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies[COOKIE_NAME];

  if (token) {
    const payload = verifyToken(token);
    if (payload && isDashboardAdmin(payload.telegramId)) {
      req.dashboardUser = payload;
    }
  }

  next();
}

/**
 * Require admin middleware (must be used after requireAuth)
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.dashboardUser?.isAdmin) {
    res.status(403).json({ error: 'Admin access required' });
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
export function createMfaPendingToken(payload: Omit<JwtPayload, 'iat' | 'exp' | 'mfaRequired' | 'mfaVerified'>): string {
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
export function createMfaVerifiedToken(payload: Omit<JwtPayload, 'iat' | 'exp' | 'mfaRequired' | 'mfaVerified'>): string {
  return jwt.sign(
    { ...payload, mfaRequired: true, mfaVerified: true },
    config.jwtSecret,
    { expiresIn: JWT_EXPIRY }
  );
}
