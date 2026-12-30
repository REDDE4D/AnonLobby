// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard CSRF Protection Middleware
 * Uses double-submit cookie pattern for SPA compatibility
 */

import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { config } from '../config.js';

const CSRF_COOKIE_NAME = 'csrf_token';
const CSRF_HEADER_NAME = 'x-csrf-token';
const CSRF_TOKEN_LENGTH = 32;

/**
 * Generate a cryptographically secure CSRF token
 */
export function generateCsrfToken(): string {
  return crypto.randomBytes(CSRF_TOKEN_LENGTH).toString('hex');
}

/**
 * Set CSRF cookie on the response
 */
export function setCsrfCookie(res: Response, token: string): void {
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false, // Must be readable by JavaScript
    secure: config.secureCookies,
    sameSite: 'lax', // Must be 'lax' (not 'strict') to survive page reloads/navigations
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    path: '/',
  });
}

/**
 * Middleware to generate CSRF token for new sessions
 * Should be applied early in the middleware chain
 */
export function csrfTokenGenerator(req: Request, res: Response, next: NextFunction): void {
  // If no CSRF cookie exists, generate one
  if (!req.cookies[CSRF_COOKIE_NAME]) {
    const token = generateCsrfToken();
    setCsrfCookie(res, token);
  }
  next();
}

/**
 * Middleware to validate CSRF token on state-changing requests
 * Verifies that the token in the header matches the cookie
 */
export function csrfProtection(req: Request, res: Response, next: NextFunction): void {
  // Skip CSRF check for safe methods
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) {
    next();
    return;
  }

  // Get token from cookie and header
  const cookieToken = req.cookies[CSRF_COOKIE_NAME];
  const headerToken = req.headers[CSRF_HEADER_NAME] as string;

  // Both tokens must be present
  if (!cookieToken || !headerToken) {
    console.log(`[CSRF] Missing token - cookie: ${!!cookieToken}, header: ${!!headerToken}`);
    res.status(403).json({
      error: 'CSRF token missing',
      code: 'CSRF_MISSING',
    });
    return;
  }

  // Tokens must match (timing-safe comparison)
  // timingSafeEqual requires equal-length buffers; reject mismatched lengths first
  const cookieBuf = Buffer.from(cookieToken);
  const headerBuf = Buffer.from(headerToken);
  if (cookieBuf.length !== headerBuf.length || !crypto.timingSafeEqual(cookieBuf, headerBuf)) {
    res.status(403).json({
      error: 'CSRF token invalid',
      code: 'CSRF_INVALID',
    });
    return;
  }

  next();
}

/**
 * Get the current CSRF token for a request
 */
export function getCsrfToken(req: Request): string | undefined {
  return req.cookies[CSRF_COOKIE_NAME];
}

/**
 * Route handler to get/refresh CSRF token
 * Can be called by frontend to get a valid token
 */
export function csrfTokenHandler(req: Request, res: Response): void {
  let token = req.cookies[CSRF_COOKIE_NAME];

  // Generate new token if none exists
  if (!token) {
    token = generateCsrfToken();
    setCsrfCookie(res, token);
  }

  res.json({ csrfToken: token });
}

export default {
  generateCsrfToken,
  setCsrfCookie,
  csrfTokenGenerator,
  csrfProtection,
  getCsrfToken,
  csrfTokenHandler,
};
