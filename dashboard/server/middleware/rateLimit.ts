// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Rate Limiting Middleware
 * Sliding-window rate limiter to protect against brute force and abuse
 */

import { Request, Response, NextFunction } from 'express';

interface RateLimitEntry {
  count: number;
  windowStart: number;
}

interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyGenerator: (req: Request) => string;
  message?: string;
  skipSuccessfulRequests?: boolean;
}

// In-memory storage for rate limit tracking
// In production with multiple instances, use Redis instead.
//
// The store is size-capped with LRU-style eviction to bound memory under
// abuse scenarios (e.g., a burst of unique IPs from a scraper or attack).
// Map iteration order is insertion order, so evicting the first key removes
// the oldest windowStart entry — which is also the least likely to still be
// within its rate-limit window.
const MAX_RATE_LIMIT_ENTRIES = 50_000;
// Max lifetime of any entry in the store. Should be >= the longest windowMs
// used by any limiter below (currently 60 min for auth). Anything older is
// guaranteed-stale and safe to evict.
const MAX_ENTRY_AGE_MS = 60 * 60 * 1000; // 60 minutes
const rateLimitStore = new Map<string, RateLimitEntry>();

function setRateLimitEntry(key: string, entry: RateLimitEntry): void {
  // Reinsert to move the key to the end of the iteration order
  // (Map iteration order = insertion order, so deleting the first key
  // always evicts the oldest entry).
  rateLimitStore.delete(key);
  rateLimitStore.set(key, entry);

  // Hard cap to prevent unbounded memory growth under abuse.
  while (rateLimitStore.size > MAX_RATE_LIMIT_ENTRIES) {
    const oldestKey = rateLimitStore.keys().next().value;
    if (oldestKey === undefined) break;
    rateLimitStore.delete(oldestKey);
  }
}

// Cleanup stale entries periodically (every 5 minutes). Hard cap above
// handles burst overflow; this interval cleans up naturally expired entries.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (now - entry.windowStart > MAX_ENTRY_AGE_MS) {
      rateLimitStore.delete(key);
    }
  }
}, 300000);

/**
 * Create a rate limiter middleware
 */
function createRateLimiter(config: RateLimitConfig) {
  const {
    windowMs,
    maxRequests,
    keyGenerator,
    message = 'Too many requests, please try again later',
  } = config;

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = keyGenerator(req);
    const now = Date.now();

    let entry = rateLimitStore.get(key);

    // If no entry or window has expired, create new window
    if (!entry || now - entry.windowStart >= windowMs) {
      entry = { count: 1, windowStart: now };
      setRateLimitEntry(key, entry);

      // Set rate limit headers
      res.setHeader('X-RateLimit-Limit', maxRequests);
      res.setHeader('X-RateLimit-Remaining', maxRequests - 1);
      res.setHeader('X-RateLimit-Reset', Math.ceil((now + windowMs) / 1000));

      next();
      return;
    }

    // Increment count
    entry.count++;

    // Calculate remaining requests
    const remaining = Math.max(0, maxRequests - entry.count);
    const resetTime = Math.ceil((entry.windowStart + windowMs) / 1000);

    // Set rate limit headers
    res.setHeader('X-RateLimit-Limit', maxRequests);
    res.setHeader('X-RateLimit-Remaining', remaining);
    res.setHeader('X-RateLimit-Reset', resetTime);

    // Check if rate limit exceeded
    if (entry.count > maxRequests) {
      const retryAfterSeconds = Math.ceil((entry.windowStart + windowMs - now) / 1000);
      res.setHeader('Retry-After', retryAfterSeconds);

      console.log(`[RateLimit] Rate limit exceeded for key: ${key.substring(0, 20)}...`);

      res.status(429).json({
        error: message,
        retryAfter: retryAfterSeconds,
      });
      return;
    }

    next();
  };
}

/**
 * Get client IP address.
 * Uses Express req.ip which respects the 'trust proxy' setting.
 * When trust proxy is configured, Express safely parses X-Forwarded-For
 * from trusted proxies only. Without trust proxy, it returns socket IP.
 */
function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Rate limiter for authentication endpoints
 * 15 attempts per 15 minutes per IP
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: parseInt(process.env.DASHBOARD_RATE_LIMIT_AUTH || '30', 10),
  keyGenerator: (req) => `auth:${getClientIp(req)}`,
  message: 'Too many authentication attempts, please try again in 15 minutes',
});

/**
 * Rate limiter for API endpoints
 * 100 requests per minute per user (or IP if not authenticated)
 */
export const apiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: parseInt(process.env.DASHBOARD_RATE_LIMIT_API || '300', 10),
  keyGenerator: (req) => {
    const userId = (req as any).dashboardUser?.telegramId;
    if (userId) {
      return `api:user:${userId}`;
    }
    return `api:ip:${getClientIp(req)}`;
  },
  message: 'Too many requests, please slow down',
});

/**
 * Rate limiter for media endpoints (higher limit for media-heavy pages)
 * 500 requests per minute per user (or IP if not authenticated)
 */
export const mediaRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: parseInt(process.env.DASHBOARD_RATE_LIMIT_MEDIA || '500', 10),
  keyGenerator: (req) => {
    const userId = (req as any).dashboardUser?.telegramId;
    if (userId) {
      return `media:user:${userId}`;
    }
    return `media:ip:${getClientIp(req)}`;
  },
  message: 'Too many media requests, please slow down',
});

/**
 * Rate limiter for bot registration
 * 10 attempts per hour per IP
 */
export const botRegistrationRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 1 hour
  maxRequests: 10,
  keyGenerator: (req) => `bot-reg:${getClientIp(req)}`,
  message: 'Too many bot registration attempts, please try again later',
});

/**
 * Strict rate limiter for sensitive operations (MFA setup, password reset, etc.)
 * 3 attempts per 30 minutes per IP
 */
export const sensitiveRateLimiter = createRateLimiter({
  windowMs: 30 * 60 * 1000, // 30 minutes
  maxRequests: 10,
  keyGenerator: (req) => `sensitive:${getClientIp(req)}`,
  message: 'Too many attempts on sensitive operation, please try again later',
});

/**
 * Reset rate limit for a specific key (e.g., after successful auth)
 */
export function resetRateLimit(prefix: string, req: Request): void {
  const ip = getClientIp(req);
  const key = `${prefix}:${ip}`;
  rateLimitStore.delete(key);
}

export default {
  authRateLimiter,
  apiRateLimiter,
  mediaRateLimiter,
  botRegistrationRateLimiter,
  sensitiveRateLimiter,
  resetRateLimit,
};
