import { query, queryOne, queryCount } from "../../db";
import { User } from "./user";
import { settingsManager } from "../../utils/settingsManager";
import { isExpired, hasWeekPassed, addDays } from "../../utils/time";
import { getRankPerks, invalidateRankCache } from "./rankService";
import { config } from "../../utils/config";
import { logger } from "../../utils/logger";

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
  }>(
    `UPDATE users
     SET weekly_media_count = weekly_media_count + $1,
         reputation = reputation + $1
     WHERE id = $2
     RETURNING reputation, backup_invite_sent_at, telegram_id, alias`,
    [mediaCount, userId]
  );

  // Invalidate rank cache for this user's reputation value
  if (result?.reputation !== undefined) {
    invalidateRankCache(result.reputation);

    // Check if user just crossed 250 reputation threshold for backup invite
    if (config.backupGroupChatId) {
      await checkAndEnqueueBackupInvite(userId, result);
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
  if (userData.backup_invite_sent_at !== null || userData.reputation < config.backupGroupReputationThreshold || !userData.alias) {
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
 */
export function hasMetInitialQuota(user: User): boolean {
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
 * Whitelisted users and Immortal rank (quotaExempt) always return 0
 */
export function getWeeklyQuotaForUser(user: User): number {
  // Whitelisted users bypass all quotas
  if (user.is_whitelisted) {
    return 0;
  }

  // Get rank-based quota
  const perks = getRankPerks(user.reputation);

  // Check if rank grants quota exemption (Immortal rank)
  if (perks.quotaExempt) {
    return 0;
  }

  return perks.weeklyMediaRequirement;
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
 * - Are not whitelisted
 * - Are not banned
 * - Have an alias (joined the lobby)
 * - Started their weekly period more than 7 days ago
 * - Have submitted fewer media items than their rank-based requirement
 *
 * Used by the daily quota enforcement cron job to identify users for removal.
 *
 * NOTE: Now applies rank-based quotas - users at different ranks have different requirements.
 * Immortal rank (quotaExempt) users are never returned.
 *
 * @returns Promise resolving to array of User objects failing weekly quota
 */
export async function getUsersFailingWeeklyQuota(): Promise<User[]> {
  const weekAgo = addDays(new Date(), -7);

  // Fetch all non-whitelisted, non-banned users with aliases who started their period over a week ago
  const result = await query<User>(
    `SELECT * FROM users
     WHERE is_whitelisted = FALSE
     AND is_banned = FALSE
     AND alias IS NOT NULL
     AND weekly_period_start < $1`,
    [weekAgo]
  );

  // Filter users based on rank-specific quota requirements
  const failingUsers = result.rows.filter((user) => {
    const requiredQuota = getWeeklyQuotaForUser(user);

    // If quota is 0 (Immortal rank), never failing
    if (requiredQuota === 0) {
      return false;
    }

    // Check if user failed to meet their rank-based quota
    return user.weekly_media_count < requiredQuota;
  });

  return failingUsers;
}

/**
 * Get all users who failed to meet their initial onboarding quota
 *
 * Returns users who:
 * - Have an expired initial window (default: 30 minutes)
 * - Submitted fewer media items than required for onboarding
 * - Have set an alias (started onboarding)
 * - Have a joined_at timestamp
 * - Are not banned
 *
 * Used by the daily quota enforcement cron job to remove users who didn't complete onboarding.
 *
 * @returns Promise resolving to array of User objects failing initial quota
 */
export async function getUsersFailingInitialQuota(): Promise<User[]> {
  const now = new Date();

  const users = await query<User>(
    `SELECT * FROM users 
     WHERE initial_window_expires_at < $1
     AND initial_media_count < $2
     AND alias IS NOT NULL
     AND joined_at IS NOT NULL
     AND is_banned = FALSE`,
    [now, settingsManager.getInitialMediaRequirement()]
  );

  return users.rows;
}

/**
 * Calculate quota progress message
 * Now displays rank-based weekly quota instead of global setting
 */
export function getQuotaProgress(user: User): string {
  const weeklyQuota = getWeeklyQuotaForUser(user);

  // Special message for quota-exempt users (whitelisted or Immortal rank)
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
