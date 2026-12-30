// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Per-User Job Rate Limiter
 *
 * Prevents users from flooding the job queue with too many messages.
 * Uses an LRU cache to track jobs per user per minute with a rolling window.
 */

import { LRUCache } from "lru-cache";
import { logger } from "../utils/logger";
import { settingsManager } from "../utils/settingsManager";

/**
 * Rate limit configuration
 * Now uses dynamic settings from settingsManager with fallback to defaults
 */
const RATE_LIMIT_CONFIG = {
  /** Get maximum jobs per window (dynamic from settings) */
  getMaxJobsPerWindow: () => settingsManager.getQueueJobLimitPerMinute(),

  /** Time window in milliseconds (1 minute) - fixed */
  windowMs: 60 * 1000,

  /** Cache size (max users to track) - fixed */
  cacheSize: 10000,

  /** Cache TTL (5 minutes - auto-cleanup stale entries) - fixed */
  cacheTtl: 5 * 60 * 1000,
};

/**
 * Structure to track job count per user
 */
interface UserJobStats {
  /** Number of jobs enqueued in current window */
  count: number;

  /** Timestamp (ms) when window started */
  windowStart: number;
}

/**
 * LRU cache to track per-user job counts
 * Key: userId, Value: UserJobStats
 */
const jobCountCache = new LRUCache<number, UserJobStats>({
  max: RATE_LIMIT_CONFIG.cacheSize,
  ttl: RATE_LIMIT_CONFIG.cacheTtl,
});

/**
 * Result of a rate limit check
 */
export interface RateLimitResult {
  /** Whether the job can be enqueued */
  allowed: boolean;

  /** Reason for denial (if not allowed) */
  reason?: string;

  /** Seconds until rate limit resets (if not allowed) */
  resetInSeconds?: number;

  /** Current job count for this user */
  currentCount?: number;
}

/**
 * Check if a user can enqueue a job
 *
 * Implements a rolling window rate limit:
 * - Track job count per minute
 * - Reset window if time elapsed
 * - Allow up to N jobs per window
 *
 * @param userId - Database user ID
 * @returns RateLimitResult indicating whether job can be enqueued
 */
export function canEnqueueJob(userId: number): RateLimitResult {
  const now = Date.now();
  const stats = jobCountCache.get(userId);

  // No stats yet - first job from this user
  if (!stats) {
    jobCountCache.set(userId, {
      count: 1,
      windowStart: now,
    });
    return {
      allowed: true,
      currentCount: 1,
    };
  }

  // Check if window has expired (more than 1 minute elapsed)
  const windowElapsed = now - stats.windowStart;
  if (windowElapsed >= RATE_LIMIT_CONFIG.windowMs) {
    // Reset window
    jobCountCache.set(userId, {
      count: 1,
      windowStart: now,
    });
    return {
      allowed: true,
      currentCount: 1,
    };
  }

  // Window still active - check if under limit
  const maxJobs = RATE_LIMIT_CONFIG.getMaxJobsPerWindow();
  if (stats.count < maxJobs) {
    // Increment count
    jobCountCache.set(userId, {
      count: stats.count + 1,
      windowStart: stats.windowStart,
    });
    return {
      allowed: true,
      currentCount: stats.count + 1,
    };
  }

  // Rate limit exceeded
  const windowRemaining = RATE_LIMIT_CONFIG.windowMs - windowElapsed;
  const resetInSeconds = Math.ceil(windowRemaining / 1000);

  logger.warn(
    `[RATE_LIMIT] User ${userId} exceeded job queue rate limit (${stats.count}/${maxJobs} jobs). Reset in ${resetInSeconds}s`
  );

  return {
    allowed: false,
    reason: `You've sent too many messages. Please wait ${resetInSeconds}s.`,
    resetInSeconds,
    currentCount: stats.count,
  };
}

/**
 * Get current job stats for a user
 *
 * @param userId - Database user ID
 * @returns UserJobStats or undefined if no stats
 */
export function getUserJobStats(userId: number): UserJobStats | undefined {
  return jobCountCache.get(userId);
}

/**
 * Reset job limit for a user (admin override)
 *
 * @param userId - Database user ID
 */
export function resetUserJobLimit(userId: number): void {
  jobCountCache.delete(userId);
  logger.info(`[RATE_LIMIT] Reset job queue rate limit for user ${userId}`);
}

/**
 * Clear all rate limit data (e.g., during bot restart)
 */
export function clearAllJobLimits(): void {
  jobCountCache.clear();
  logger.info("[RATE_LIMIT] Cleared all job queue rate limits");
}

/**
 * Get rate limit configuration (for stats/debugging)
 */
export function getRateLimitConfig() {
  return {
    maxJobsPerWindow: RATE_LIMIT_CONFIG.getMaxJobsPerWindow(),
    windowMs: RATE_LIMIT_CONFIG.windowMs,
    cacheSize: RATE_LIMIT_CONFIG.cacheSize,
    cacheTtl: RATE_LIMIT_CONFIG.cacheTtl,
    cacheEntries: jobCountCache.size,
  };
}
