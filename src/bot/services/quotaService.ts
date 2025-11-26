import { query, queryOne } from "../../db";
import { User } from "./user";
import { settingsManager } from "../../utils/settingsManager";
import { isExpired, hasWeekPassed, addDays } from "../../utils/time";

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
 * @param userId - Database ID of the user
 * @param mediaCount - Number to increment by (default: 1, can be higher for albums)
 */
export async function incrementWeeklyMediaCount(
  userId: number,
  mediaCount: number = 1
): Promise<void> {
  await query(
    `UPDATE users 
     SET weekly_media_count = weekly_media_count + $1,
         reputation = reputation + $1
     WHERE id = $2`,
    [mediaCount, userId]
  );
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
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM pending_approvals 
     WHERE user_id = $1 AND status = 'pending'`,
    [userId]
  );

  return parseInt(result?.count || "0") > 0;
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
 * Check if user has met weekly quota
 */
export function hasMetWeeklyQuota(user: User): boolean {
  return user.weekly_media_count >= settingsManager.getWeeklyMediaRequirement();
}

/**
 * Get all users who failed to meet their weekly media quota
 *
 * Returns users who:
 * - Are not whitelisted
 * - Are not banned
 * - Have an alias (joined the lobby)
 * - Started their weekly period more than 7 days ago
 * - Have submitted fewer media items than required
 *
 * Used by the daily quota enforcement cron job to identify users for removal.
 *
 * @returns Promise resolving to array of User objects failing weekly quota
 */
export async function getUsersFailingWeeklyQuota(): Promise<User[]> {
  const weekAgo = addDays(new Date(), -7);

  const users = await query<User>(
    `SELECT * FROM users 
     WHERE is_whitelisted = FALSE 
     AND is_banned = FALSE
     AND alias IS NOT NULL
     AND weekly_period_start < $1
     AND weekly_media_count < $2`,
    [weekAgo, settingsManager.getWeeklyMediaRequirement()]
  );

  return users.rows;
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
 */
export function getQuotaProgress(user: User): string {
  const weeklyProgress = `${
    user.weekly_media_count
  }/${settingsManager.getWeeklyMediaRequirement()}`;

  if (!user.initial_window_expires_at || hasMetInitialQuota(user)) {
    return `Weekly: ${weeklyProgress}`;
  }

  const initialProgress = `${
    user.initial_media_count
  }/${settingsManager.getInitialMediaRequirement()}`;
  return `Initial: ${initialProgress}, Weekly: ${weeklyProgress}`;
}
