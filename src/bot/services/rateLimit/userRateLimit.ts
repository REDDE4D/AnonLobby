import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { config } from "../../../utils/config";

/**
 * User-Level Rate Limiting (Anti-Spam)
 *
 * Tracks user message rates and prevents spam by:
 * - Limiting messages per user per time window
 * - Tracking violations and auto-banning repeat offenders
 * - Command-specific rate limits for sensitive operations
 */

interface UserRateLimitData {
  messageCount: number;
  windowStart: number;
  violations: number;
}

// Track user message rates
// Using LRUCache with 1-hour TTL
// Increased maxSize to 50000 to support large-scale deployments (1000+ users)
const userRateLimits = new LRUCache<number, UserRateLimitData>({
  maxSize: 50000,
  ttlMs: 60 * 60 * 1000, // 1 hour
});

// Start automatic cleanup
userRateLimits.startAutoCleanup();

// Command-specific rate limiting
// Tracks usage of sensitive commands per user to prevent abuse
const commandRateLimits = new LRUCache<string, number[]>({
  maxSize: 10000,
  ttlMs: 60 * 60 * 1000, // 1 hour
});

commandRateLimits.startAutoCleanup();

// Configuration
const USER_RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute window
// Use configurable rate limit (default 50 messages per minute)
// This allows bulk media forwarding without triggering spam warnings
const getUserMaxMessagesPerWindow = () => config.userRateLimitPerMinute;
const USER_MAX_VIOLATIONS = 3; // Ban after 3 violations

/**
 * Check if a user is rate limited
 * Returns true if the user should be allowed to send a message
 * Returns false if the user is being rate limited
 */
export function checkUserRateLimit(userId: number): {
  allowed: boolean;
  reason?: string;
  retryAfterMs?: number;
} {
  const now = Date.now();
  const userData = userRateLimits.get(userId);

  // First message from this user
  if (!userData) {
    userRateLimits.set(userId, {
      messageCount: 1,
      windowStart: now,
      violations: 0,
    });
    return { allowed: true };
  }

  // Check if we're still in the same window
  const windowElapsed = now - userData.windowStart;

  if (windowElapsed >= USER_RATE_LIMIT_WINDOW_MS) {
    // New window - reset count
    userRateLimits.set(userId, {
      messageCount: 1,
      windowStart: now,
      violations: userData.violations,
    });
    return { allowed: true };
  }

  // Still in the same window - increment count
  const newCount = userData.messageCount + 1;
  const maxMessages = getUserMaxMessagesPerWindow();

  if (newCount > maxMessages) {
    // Rate limit exceeded
    const newViolations = userData.violations + 1;

    userRateLimits.set(userId, {
      ...userData,
      violations: newViolations,
    });

    const retryAfterMs = USER_RATE_LIMIT_WINDOW_MS - windowElapsed;

    logger.warn(
      `User ${userId} rate limited (${newCount}/${maxMessages} messages, violation #${newViolations})`,
      {
        userId,
        messageCount: newCount,
        violations: newViolations,
      }
    );

    if (newViolations >= USER_MAX_VIOLATIONS) {
      return {
        allowed: false,
        reason: `Too many messages. You have been temporarily blocked for spam. Please contact an admin.`,
        retryAfterMs,
      };
    }

    return {
      allowed: false,
      reason: `You are sending messages too quickly. Please wait ${Math.ceil(
        retryAfterMs / 1000
      )} seconds before sending another message.`,
      retryAfterMs,
    };
  }

  // Update count
  userRateLimits.set(userId, {
    ...userData,
    messageCount: newCount,
  });

  return { allowed: true };
}

/**
 * Reset rate limit violations for a user (admin function)
 */
export function resetUserRateLimit(userId: number): void {
  userRateLimits.delete(userId);
  logger.info(`Rate limit reset for user ${userId}`);
}

/**
 * Get user rate limit statistics
 */
export function getUserRateLimitStats(
  userId: number
): UserRateLimitData | null {
  return userRateLimits.get(userId) || null;
}

/**
 * Check if user can execute a sensitive command
 * Prevents spam/abuse of commands like /flag, /block, etc.
 *
 * Rate limits:
 * - /flag: 5 per minute
 * - /block: 10 per minute
 * - /user: 20 per minute (for lookups)
 *
 * @param userId - The user ID
 * @param command - The command name (e.g., "flag", "block", "user")
 * @returns {allowed: boolean, reason?: string, retryAfterSec?: number}
 */
export function checkCommandRateLimit(
  userId: number,
  command: string
): { allowed: boolean; reason?: string; retryAfterSec?: number } {
  // Configure limits per command (uses per minute)
  const limits: { [key: string]: { max: number; windowMs: number } } = {
    flag: { max: 5, windowMs: 60000 }, // 5 flags per minute
    block: { max: 10, windowMs: 60000 }, // 10 blocks per minute
    user: { max: 20, windowMs: 60000 }, // 20 user lookups per minute
  };

  const limit = limits[command];
  if (!limit) {
    // No rate limit for this command
    return { allowed: true };
  }

  const key = `${userId}:${command}`;
  const now = Date.now();
  const timestamps = commandRateLimits.get(key) || [];

  // Remove timestamps outside the current window
  const validTimestamps = timestamps.filter((ts) => now - ts < limit.windowMs);

  if (validTimestamps.length >= limit.max) {
    // Rate limit exceeded
    const oldestTimestamp = Math.min(...validTimestamps);
    const retryAfterMs = limit.windowMs - (now - oldestTimestamp);
    const retryAfterSec = Math.ceil(retryAfterMs / 1000);

    logger.warn(`Command rate limit exceeded`, {
      userId,
      command,
      count: validTimestamps.length,
      max: limit.max,
      retryAfterSec,
    });

    return {
      allowed: false,
      reason: `Rate limit exceeded. You can use /${command} again in ${retryAfterSec} second(s).`,
      retryAfterSec,
    };
  }

  // Allow command and record timestamp
  validTimestamps.push(now);
  commandRateLimits.set(key, validTimestamps);

  return { allowed: true };
}
