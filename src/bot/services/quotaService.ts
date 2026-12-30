// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryCount } from "../../db";
import { User } from "./user";
import { PendingQuotaWarning } from "../../types/database";
import { settingsManager } from "../../utils/settingsManager";
import { isExpired, hasWeekPassed, addDays } from "../../utils/time";
import { invalidateRankCache, getQuotaForRank } from "./rankService";
import * as dynamicSettings from '../../utils/dynamicSettings';
import { logger } from "../../utils/logger";
import { getUserRole } from "./roleService";

/**
 * Increment user's initial media count towards onboarding requirement
 *
 * Used during the initial onboarding window (default: 30 minutes) to track
 * whether user has submitted enough media to trigger approval request.
 *
 * @param userId - Database ID of the user
 * @param count - Number to increment by (default: 1)
 * @returns Promise resolving to the new initial_media_count value
 */
export async function incrementInitialMediaCount(
  userId: number,
  count: number = 1
): Promise<number> {
  const result = await queryOne<{ initial_media_count: number }>(
    `UPDATE users 
     SET initial_media_count = initial_media_count + $1 
     WHERE id = $2 
     RETURNING initial_media_count`,
    [count, userId]
  );

  return result?.initial_media_count || 0;
}

/**
 * Increment user's weekly media count and reputation points
 *
 * Increments both weekly_media_count (for quota tracking) and reputation (for rank calculation).
 * These counters track media submissions during the rolling 7-day window.
 * Weekly count resets after 7 days, but reputation accumulates permanently.
 *
 * IMPORTANT: Invalidates rank cache after updating reputation to ensure rank perks reflect new reputation.
 *
 * @param userId - Database ID of the user
 * @param mediaCount - Number to increment by (default: 1, can be higher for albums)
 */
export async function incrementWeeklyMediaCount(
  userId: number,
  mediaCount: number = 1
): Promise<void> {
  const result = await queryOne<{
    reputation: number;
    backup_invite_sent_at: Date | null;
    telegram_id: number;
    alias: string | null;
    weekly_media_count: number;
    weekly_period_start: Date | null;
  }>(
    `UPDATE users
     SET weekly_media_count = weekly_media_count + $1,
         reputation = reputation + $1
     WHERE id = $2
     RETURNING reputation, backup_invite_sent_at, telegram_id, alias, weekly_media_count, weekly_period_start`,
    [mediaCount, userId]
  );

  if (!result) return;

  // Invalidate rank cache for this user's reputation value
  if (result.reputation !== undefined) {
    invalidateRankCache(result.reputation);

    // Check if user just crossed 250 reputation threshold for backup invite
    if (dynamicSettings.getBackupGroupChatId()) {
      await checkAndEnqueueBackupInvite(userId, result);
    }
  }

  // Auto-acknowledge pending quota warning if user now meets their quota
  if (result.weekly_period_start) {
    const requiredQuota = settingsManager.getWeeklyMediaRequirement();
    if (result.weekly_media_count >= requiredQuota) {
      try {
        const acked = await autoAcknowledgeQuotaWarning(userId);
        if (acked) {
          const { invalidateRecipientCache } = await import("./user/recipientFilter");
          invalidateRecipientCache();
          logger.info(`Auto-acknowledged quota warning for user ${userId} (met quota)`);
        }
      } catch (error) {
        logger.error("Failed to auto-acknowledge quota warning", { error, userId });
      }
    }
  }
}

/**
 * Check if user should receive backup invite and enqueue job
 * Called after reputation increment, checks configured threshold
 */
async function checkAndEnqueueBackupInvite(
  userId: number,
  userData: { reputation: number; backup_invite_sent_at: Date | null; telegram_id: number; alias: string | null }
): Promise<void> {
  // Skip if already sent or below threshold or no alias
  if (userData.backup_invite_sent_at !== null || userData.reputation < dynamicSettings.getBackupGroupReputationThreshold() || !userData.alias) {
    return;
  }

  // Enqueue job asynchronously (non-blocking)
  try {
    const { enqueueBackupInviteJob } = await import("../../queue");
    await enqueueBackupInviteJob({
      userId: userId,
      userAlias: userData.alias,
      userReputation: userData.reputation,
      userTelegramId: userData.telegram_id,
      createdAt: Date.now(),
    });

    logger.info(`Enqueued backup invite for user ${userData.alias} (rep: ${userData.reputation})`);
  } catch (error) {
    logger.error("Failed to enqueue backup invite job", { error, userId });
  }
}

/**
 * Check if user has met initial onboarding quota
 *
 * Returns true if:
 * - User is already approved (is_approved = TRUE), OR
 * - User has submitted enough initial media
 *
 * This ensures approved users can always send messages regardless of
 * their initial_media_count (e.g., users approved via introduction-only mode).
 */
export function hasMetInitialQuota(user: User): boolean {
  // If user is already approved, they've completed onboarding
  if (user.is_approved) {
    return true;
  }

  return (
    user.initial_media_count >= settingsManager.getInitialMediaRequirement()
  );
}

/**
 * Check if user is in initial approval pending state
 */
export async function isAwaitingApproval(userId: number): Promise<boolean> {
  const count = await queryCount(
    `SELECT COUNT(*) as count FROM pending_approvals
     WHERE user_id = $1 AND status = 'pending'`,
    [userId]
  );

  return count > 0;
}

/**
 * Check if user's initial window has expired
 */
export function isInitialWindowExpired(user: User): boolean {
  if (!user.initial_window_expires_at) {
    return false;
  }
  return isExpired(user.initial_window_expires_at);
}

/**
 * Check if user needs weekly reset
 */
export function needsWeeklyReset(user: User): boolean {
  if (!user.weekly_period_start) {
    return true;
  }
  return hasWeekPassed(user.weekly_period_start);
}

/**
 * Reset user's weekly quota
 */
export async function resetWeeklyQuota(userId: number): Promise<void> {
  await query(
    `UPDATE users 
     SET weekly_media_count = 0,
         weekly_period_start = NOW()
     WHERE id = $1`,
    [userId]
  );
}

/**
 * Get weekly media quota requirement for a specific user based on their rank
 * Users whose role has bypass_weekly_quota, whitelisted users (VIPs), and Immortal rank (quotaExempt) always return 0
 * Quota is calculated as: globalWeeklyRequirement * rankMultiplier
 */
export function getWeeklyQuotaForUser(user: User): number {
  // Check role-based quota bypass (replaces hardcoded admin/mod check)
  const role = getUserRole(user);
  if (role?.bypass_weekly_quota) {
    return 0;
  }

  // Whitelisted users (VIPs) bypass all quotas
  if (user.is_whitelisted) {
    return 0;
  }

  // Get rank-based quota (calculated from global setting * rank multiplier)
  return getQuotaForRank(user.reputation);
}

/**
 * Check if user has met weekly quota
 * Now uses rank-based quota requirements
 */
export function hasMetWeeklyQuota(user: User): boolean {
  const requiredQuota = getWeeklyQuotaForUser(user);

  // If quota is 0 (whitelisted or Immortal rank), always met
  if (requiredQuota === 0) {
    return true;
  }

  return user.weekly_media_count >= requiredQuota;
}

/**
 * Get all users who failed to meet their weekly media quota
 *
 * Returns users who:
 * - Are not whitelisted (VIPs)
 * - Are not admins or mods
 * - Are not banned
 * - Have an alias (joined the lobby)
 * - Started their weekly period more than 7 days ago
 * - Have submitted fewer media items than the global weekly requirement
 *
 * Used by the daily quota enforcement cron job to identify users for removal.
 *
 * NOTE: All users must meet the same global quota requirement.
 * Only Immortal rank (7000+ rep) is exempt and never returned.
 *
 * @returns Promise resolving to array of User objects failing weekly quota
 */
export async function getUsersFailingWeeklyQuota(): Promise<User[]> {
  const weekAgo = addDays(new Date(), -7);

  // Fetch all non-whitelisted, non-quota-exempt, non-banned, approved users with aliases who started their period over a week ago
  // Users whose role has bypass_weekly_quota and whitelisted users (VIPs) are exempt from quota enforcement
  // Only enforce on approved users - unapproved users (e.g., in re-approval flow) can't participate yet
  const result = await query<User>(
    `SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_weekly_quota, FALSE) = FALSE
     AND u.is_banned = FALSE
     AND u.is_approved = TRUE
     AND u.is_archived = FALSE
     AND u.alias IS NOT NULL
     AND u.weekly_period_start < $1`,
    [weekAgo]
  );

  // Filter users based on global quota requirement
  // Only Immortal rank (7000+ rep) is exempt (quota = 0)
  const failingUsers = result.rows.filter((user) => {
    const requiredQuota = getWeeklyQuotaForUser(user);

    // Quota 0 = exempt (Immortal rank, whitelisted, or staff)
    if (requiredQuota === 0) {
      return false;
    }

    // Check if user failed to meet the global quota
    return user.weekly_media_count < requiredQuota;
  });

  return failingUsers;
}

/**
 * Get all users who failed to meet their initial onboarding quota
 *
 * Returns users who:
 * - Are NOT approved (approved users already completed onboarding)
 * - Are not awaiting approval (have a pending approval request)
 * - Are not whitelisted (VIPs are exempt)
 * - Are not admins or mods (staff are exempt)
 * - Have an expired initial window (default: 30 minutes)
 * - Submitted fewer media items than required for onboarding
 * - Have set an alias (started onboarding)
 * - Have a joined_at timestamp
 * - Are not banned
 *
 * Used by the hourly quota enforcement cron job to remove users who didn't complete onboarding.
 *
 * @returns Promise resolving to array of User objects failing initial quota
 */
export async function getUsersFailingInitialQuota(): Promise<User[]> {
  const now = new Date();

  const users = await query<User>(
    `SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.initial_window_expires_at < $1
     AND u.initial_media_count < $2
     AND u.is_approved = FALSE
     AND u.alias IS NOT NULL
     AND u.joined_at IS NOT NULL
     AND u.is_banned = FALSE
     AND u.is_archived = FALSE
     AND u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_initial_quota, FALSE) = FALSE
     AND NOT EXISTS (
       SELECT 1 FROM pending_approvals pa
       WHERE pa.user_id = u.id AND pa.status = 'pending'
     )`,
    [now, settingsManager.getInitialMediaRequirement()]
  );

  return users.rows;
}

/**
 * Information about a user's quota status for the low quota report
 */
export interface UserQuotaInfo {
  user: User;
  requiredQuota: number;
  quotaProgress: number; // percentage 0-100
  daysRemaining: number;
}

/**
 * Get users with low quota progress (at risk of failing weekly quota)
 *
 * Returns users who:
 * - Are regular users (not admin/mod/whitelisted)
 * - Have an active weekly period
 * - Are below a certain percentage of their quota requirement
 *
 * @param progressThreshold - Maximum progress percentage to include (default: 50%)
 * @param limit - Maximum number of users to return (default: 20)
 * @returns Promise resolving to array of UserQuotaInfo sorted by quota progress ascending
 */
export async function getUsersWithLowQuota(
  progressThreshold: number = 50,
  limit: number = 20
): Promise<UserQuotaInfo[]> {
  // Fetch all non-whitelisted, non-quota-exempt, non-banned users with active weekly periods
  const result = await query<User>(
    `SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_weekly_quota, FALSE) = FALSE
     AND u.is_banned = FALSE
     AND u.is_archived = FALSE
     AND u.alias IS NOT NULL
     AND u.weekly_period_start IS NOT NULL
     ORDER BY u.weekly_media_count ASC`
  );

  const now = new Date();
  const usersWithQuotaInfo: UserQuotaInfo[] = [];

  for (const user of result.rows) {
    const requiredQuota = getWeeklyQuotaForUser(user);

    // Skip quota-exempt users (Immortal rank)
    if (requiredQuota === 0) {
      continue;
    }

    // Calculate days remaining in period
    const periodStart = new Date(user.weekly_period_start!);
    const periodEnd = addDays(periodStart, 7);
    const daysRemaining = Math.max(
      0,
      Math.ceil((periodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24))
    );

    // Calculate progress percentage
    const quotaProgress = Math.round(
      (user.weekly_media_count / requiredQuota) * 100
    );

    // Only include users below threshold who haven't already met quota
    if (quotaProgress < progressThreshold && user.weekly_media_count < requiredQuota) {
      usersWithQuotaInfo.push({
        user,
        requiredQuota,
        quotaProgress,
        daysRemaining,
      });
    }
  }

  // Sort by progress (lowest first) and limit results
  return usersWithQuotaInfo
    .sort((a, b) => a.quotaProgress - b.quotaProgress)
    .slice(0, limit);
}

/**
 * Calculate quota progress message
 * Shows global weekly quota (all ranks except Immortal must meet same requirement)
 */
export function getQuotaProgress(user: User): string {
  const weeklyQuota = getWeeklyQuotaForUser(user);

  // Special message for quota-exempt users (whitelisted, role-exempt, or Immortal rank)
  const weeklyProgress = weeklyQuota === 0
    ? `${user.weekly_media_count} (quota exempt)`
    : `${user.weekly_media_count}/${weeklyQuota}`;

  if (!user.initial_window_expires_at || hasMetInitialQuota(user)) {
    return `Weekly: ${weeklyProgress}`;
  }

  const initialProgress = `${
    user.initial_media_count
  }/${settingsManager.getInitialMediaRequirement()}`;
  return `Initial: ${initialProgress}, Weekly: ${weeklyProgress}`;
}

// ============================================================================
// Quota Warning Functions (12-hour pre-removal warnings)
// ============================================================================

/**
 * Get users approaching their weekly quota deadline (within 12 hours)
 * who have NOT yet met their quota and have NOT already been warned for this period.
 *
 * Uses weekly_period_start + 6.5 days < NOW() to mean "deadline is within 12 hours"
 * and weekly_period_start + 7 days >= NOW() to mean "deadline hasn't passed yet"
 */
export async function getUsersApproachingQuotaDeadline(): Promise<User[]> {
  const now = new Date();
  const sixAndHalfDaysAgo = new Date(now.getTime() - 6.5 * 24 * 60 * 60 * 1000);
  const sevenDaysAgo = addDays(now, -7);

  const result = await query<User>(
    `SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_weekly_quota, FALSE) = FALSE
     AND u.is_banned = FALSE
     AND u.is_approved = TRUE
     AND u.is_archived = FALSE
     AND u.alias IS NOT NULL
     AND u.weekly_period_start IS NOT NULL
     AND u.weekly_period_start < $1
     AND u.weekly_period_start >= $2
     AND NOT EXISTS (
       SELECT 1 FROM pending_quota_warnings pqw
       WHERE pqw.user_id = u.id
       AND pqw.weekly_period_start = u.weekly_period_start
     )`,
    [sixAndHalfDaysAgo, sevenDaysAgo]
  );

  return result.rows.filter((user) => {
    const requiredQuota = getWeeklyQuotaForUser(user);
    if (requiredQuota === 0) return false;
    return user.weekly_media_count < requiredQuota;
  });
}

/**
 * Create a pending quota warning record.
 * Uses ON CONFLICT to ensure idempotency (one warning per user per period).
 */
export async function createPendingQuotaWarning(
  userId: number,
  weeklyPeriodStart: Date
): Promise<PendingQuotaWarning> {
  const result = await queryOne<PendingQuotaWarning>(
    `INSERT INTO pending_quota_warnings (user_id, weekly_period_start)
     VALUES ($1, $2)
     ON CONFLICT (user_id, weekly_period_start) DO NOTHING
     RETURNING *`,
    [userId, weeklyPeriodStart]
  );

  if (!result) {
    const existing = await queryOne<PendingQuotaWarning>(
      `SELECT * FROM pending_quota_warnings
       WHERE user_id = $1 AND weekly_period_start = $2`,
      [userId, weeklyPeriodStart]
    );
    return existing!;
  }

  return result;
}

/**
 * Get the active (pending/unacknowledged) quota warning for a user.
 */
export async function getUserPendingQuotaWarning(
  userId: number
): Promise<PendingQuotaWarning | null> {
  return queryOne<PendingQuotaWarning>(
    `SELECT * FROM pending_quota_warnings
     WHERE user_id = $1 AND status = 'pending'
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );
}

/**
 * Acknowledge a quota warning - user can resume sending/receiving messages.
 */
export async function acknowledgeQuotaWarning(
  pendingQuotaWarningId: number
): Promise<void> {
  await query(
    `UPDATE pending_quota_warnings
     SET status = 'acknowledged', acknowledged_at = NOW()
     WHERE id = $1`,
    [pendingQuotaWarningId]
  );
}

/**
 * Update the notification_message_id for a quota warning.
 */
export async function updateQuotaWarningMessageId(
  warningId: number,
  messageId: number
): Promise<void> {
  await query(
    `UPDATE pending_quota_warnings
     SET notification_message_id = $1
     WHERE id = $2`,
    [messageId, warningId]
  );
}

/**
 * Auto-acknowledge pending quota warnings for a user who has met their quota.
 * Returns true if any warnings were acknowledged.
 */
export async function autoAcknowledgeQuotaWarning(
  userId: number
): Promise<boolean> {
  const result = await query(
    `UPDATE pending_quota_warnings
     SET status = 'acknowledged', acknowledged_at = NOW()
     WHERE user_id = $1 AND status = 'pending'`,
    [userId]
  );
  return (result.rowCount || 0) > 0;
}
