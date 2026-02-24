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
// In production with multiple instances, use Redis instead
const rateLimitStore = new Map<string, RateLimitEntry>();

// Cleanup old entries periodically (every 5 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore.entries()) {
    if (now - entry.windowStart > 3600000) { // 1 hour old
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
      rateLimitStore.set(key, entry);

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
 * Get client IP address, considering proxies
 */
function getClientIp(req: Request): string {
  // X-Forwarded-For can contain multiple IPs; first one is the client
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded)) {
    return forwarded[0];
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Rate limiter for authentication endpoints
 * 15 attempts per 15 minutes per IP
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: parseInt(process.env.DASHBOARD_RATE_LIMIT_AUTH || '15', 10),
  keyGenerator: (req) => `auth:${getClientIp(req)}`,
  message: 'Too many authentication attempts, please try again in 15 minutes',
});

/**
 * Rate limiter for API endpoints
 * 100 requests per minute per user (or IP if not authenticated)
 */
export const apiRateLimiter = createRateLimiter({
  windowMs: 60 * 1000, // 1 minute
  maxRequests: parseInt(process.env.DASHBOARD_RATE_LIMIT_API || '100', 10),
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
  maxRequests: 3,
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
