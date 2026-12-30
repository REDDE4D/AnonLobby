// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { settingsManager } from "../../../utils/settingsManager";
import { auditSystemEvent } from "../../../utils/auditLog";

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
  autoBlocked?: boolean; // Track if user is auto-blocked
  autoBlockedAt?: number; // When the auto-block started
  lastNotificationSent?: number; // Track when we last sent a notification
  warningShownThisWindow?: boolean; // Track if warning was already shown in current window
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

// Configuration - now using settingsManager with fallbacks
const USER_RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute window (fixed)

// Dynamic getters for configurable values
const getUserMaxMessagesPerWindow = () =>
  settingsManager.getUserRateLimitPerMinute();
const getUserMaxViolations = () =>
  settingsManager.getUserRateAutoBlockViolations();
const getAutoBlockDurationMs = () =>
  settingsManager.getUserRateAutoBlockDurationHours() * 60 * 60 * 1000;

/**
 * Check if a user is rate limited
 * Returns true if the user should be allowed to send a message
 * Returns false if the user is being rate limited
 */
export function checkUserRateLimit(userId: number): {
  allowed: boolean;
  reason?: string;
  retryAfterMs?: number;
  autoBlocked?: boolean;
  blockExpiresAt?: Date;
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

  // Check if user is auto-blocked
  if (userData.autoBlocked && userData.autoBlockedAt) {
    const blockDurationMs = getAutoBlockDurationMs();
    const blockElapsed = now - userData.autoBlockedAt;

    if (blockElapsed < blockDurationMs) {
      // Still blocked
      const blockExpiresAt = new Date(userData.autoBlockedAt + blockDurationMs);
      const remainingMs = blockDurationMs - blockElapsed;
      const remainingMinutes = Math.ceil(remainingMs / (60 * 1000));

      return {
        allowed: false,
        reason: `You are temporarily blocked for spam (${
          userData.violations
        } violations). Block expires in ${remainingMinutes} minute${
          remainingMinutes !== 1 ? "s" : ""
        }.`,
        retryAfterMs: remainingMs,
        autoBlocked: true,
        blockExpiresAt,
      };
    } else {
      // Block has expired, reset
      logger.info(`Rate limit auto-block expired for user ${userId}`);
      userRateLimits.set(userId, {
        messageCount: 1,
        windowStart: now,
        violations: 0,
      });
      return { allowed: true };
    }
  }

  // Check if we're still in the same window
  const windowElapsed = now - userData.windowStart;

  if (windowElapsed >= USER_RATE_LIMIT_WINDOW_MS) {
    // New window - reset count and warning flag
    userRateLimits.set(userId, {
      messageCount: 1,
      windowStart: now,
      violations: userData.violations,
      warningShownThisWindow: false,
    });
    return { allowed: true };
  }

  // Still in the same window - increment count
  const newCount = userData.messageCount + 1;
  const maxMessages = getUserMaxMessagesPerWindow();

  if (newCount > maxMessages) {
    // Rate limit exceeded
    // Only increment violations if we haven't shown a warning in this window yet
    const shouldIncrementViolation = !userData.warningShownThisWindow;
    const newViolations = shouldIncrementViolation
      ? userData.violations + 1
      : userData.violations;
    const retryAfterMs = USER_RATE_LIMIT_WINDOW_MS - windowElapsed;
    const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);

    logger.warn(
      `User ${userId} rate limited (${newCount}/${maxMessages} messages, violation #${newViolations})`,
      {
        userId,
        messageCount: newCount,
        violations: newViolations,
        warningShownThisWindow: userData.warningShownThisWindow,
      }
    );

    const maxViolations = getUserMaxViolations();
    if (newViolations >= maxViolations) {
      // Auto-block user
      const blockDurationMs = getAutoBlockDurationMs();
      const blockExpiresAt = new Date(now + blockDurationMs);
      const blockExpiresFormatted = blockExpiresAt.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZoneName: "short",
      });
      const blockDurationHours = Math.ceil(blockDurationMs / (60 * 60 * 1000));

      userRateLimits.set(userId, {
        ...userData,
        violations: newViolations,
        autoBlocked: true,
        autoBlockedAt: now,
        warningShownThisWindow: true,
      });

      // Send audit log notification (only once when blocked)
      if (shouldIncrementViolation) {
        auditSystemEvent(
          `🚫 User Auto-Blocked for Rate Limiting`,
          `User ID: ${userId}\n` +
            `Violations: ${newViolations}/${maxViolations}\n` +
            `Messages in window: ${newCount}/${maxMessages}\n` +
            `Block Duration: ${blockDurationHours} hour${blockDurationHours !== 1 ? "s" : ""}\n` +
            `Block Expires: ${blockExpiresFormatted}`
        ).catch((err) =>
          logger.error("Failed to send audit log for auto-block", { err })
        );
      }

      return {
        allowed: false,
        reason:
          `⛔ You have been automatically blocked for ${blockDurationHours} hour${blockDurationHours !== 1 ? "s" : ""} due to ${newViolations} spam violations.\n\n` +
          `📅 Block expires: ${blockExpiresFormatted}\n\n` +
          `Contact @talktolucas_bot for more information.\n\n` +
          `Please wait before sending more messages. Repeated violations may result in a permanent ban.`,
        retryAfterMs,
        autoBlocked: true,
        blockExpiresAt,
      };
    }

    // Warning for approaching the limit
    // Mark that we've shown a warning this window
    userRateLimits.set(userId, {
      ...userData,
      violations: newViolations,
      warningShownThisWindow: true,
    });

    // Send audit log for violations (only if this is a new violation)
    if (
      shouldIncrementViolation &&
      (newViolations === 1 || newViolations === 2)
    ) {
      auditSystemEvent(
        `⚠️ User Rate Limit Violation`,
        `User ID: ${userId}\n` +
          `Violation: ${newViolations}/${maxViolations}\n` +
          `Messages in window: ${newCount}/${maxMessages}\n` +
          `Action: Warning sent (${
            maxViolations - newViolations
          } warnings remaining before auto-block)`
      ).catch((err) =>
        logger.error("Failed to send audit log for rate limit", { err })
      );
    }

    const blockDurationHours = Math.ceil(getAutoBlockDurationMs() / (60 * 60 * 1000));
    return {
      allowed: false,
      reason:
        `⚠️ Slow down! You're sending messages too quickly (${newCount}/${maxMessages} in 1 minute).\n\n` +
        `⏱️ Wait ${retryAfterSeconds} second${
          retryAfterSeconds !== 1 ? "s" : ""
        } before sending another message.\n\n` +
        `⛔ Warning ${newViolations}/${maxViolations} - ${
          maxViolations - newViolations
        } more violation${
          maxViolations - newViolations !== 1 ? "s" : ""
        } will result in a ${blockDurationHours}-hour block.`,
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
 * Get all auto-blocked users with their remaining block time
 * Returns array of {userId, blockedAt, expiresAt, remainingMs}
 */
export function getAllAutoBlockedUsers(): Array<{
  userId: number;
  blockedAt: Date;
  expiresAt: Date;
  remainingMs: number;
  violations: number;
}> {
  const now = Date.now();
  const blockDurationMs = getAutoBlockDurationMs();
  const blockedUsers: Array<{
    userId: number;
    blockedAt: Date;
    expiresAt: Date;
    remainingMs: number;
    violations: number;
  }> = [];

  // Iterate through all cached users
  const allEntries = userRateLimits.entries();

  for (const [userId, userData] of allEntries) {
    if (userData.autoBlocked && userData.autoBlockedAt) {
      const blockElapsed = now - userData.autoBlockedAt;

      // Only include if block is still active
      if (blockElapsed < blockDurationMs) {
        const remainingMs = blockDurationMs - blockElapsed;
        blockedUsers.push({
          userId,
          blockedAt: new Date(userData.autoBlockedAt),
          expiresAt: new Date(userData.autoBlockedAt + blockDurationMs),
          remainingMs,
          violations: userData.violations,
        });
      }
    }
  }

  // Sort by remaining time (expiring soonest first)
  return blockedUsers.sort((a, b) => a.remainingMs - b.remainingMs);
}

/**
 * Manually unblock a user (admin function)
 * Removes the auto-block and resets violations
 */
export function unblockUser(userId: number): boolean {
  const userData = userRateLimits.get(userId);

  if (!userData || !userData.autoBlocked) {
    return false; // User not blocked
  }

  // Reset to clean state
  userRateLimits.set(userId, {
    messageCount: 0,
    windowStart: Date.now(),
    violations: 0,
    autoBlocked: false,
  });

  logger.info(
    `Admin manually unblocked user ${userId} from rate limit auto-block`
  );
  return true;
}

/**
 * Check if user can execute a sensitive command
 * Prevents spam/abuse of commands like /flag, /block, etc.
 *
 * Rate limits (configurable via settings):
 * - /flag: command_rate_flag_per_minute (default: 5)
 * - /block: command_rate_block_per_minute (default: 10)
 * - /user: command_rate_user_per_minute (default: 20)
 *
 * @param userId - The user ID
 * @param command - The command name (e.g., "flag", "block", "user")
 * @returns {allowed: boolean, reason?: string, retryAfterSec?: number}
 */
export function checkCommandRateLimit(
  userId: number,
  command: string
): { allowed: boolean; reason?: string; retryAfterSec?: number } {
  // Configure limits per command (dynamically from settings)
  const limits: { [key: string]: { max: number; windowMs: number } } = {
    flag: {
      max: settingsManager.getCommandRateFlagPerMinute(),
      windowMs: 60000,
    },
    block: {
      max: settingsManager.getCommandRateBlockPerMinute(),
      windowMs: 60000,
    },
    user: {
      max: settingsManager.getCommandRateUserPerMinute(),
      windowMs: 60000,
    },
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
