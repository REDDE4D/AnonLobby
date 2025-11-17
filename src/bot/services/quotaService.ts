import { query, queryOne } from "../../db";
import { User } from "./userService";
import { config } from "../../utils/config";
import { isExpired, hasWeekPassed, addDays } from "../../utils/time";

/**
 * Increment user's initial media count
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
 * Increment user's weekly media count and reputation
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
  return user.initial_media_count >= config.initialMediaRequirement;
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
  return user.weekly_media_count >= config.weeklyMediaRequirement;
}

/**
 * Get users who failed weekly quota and should be removed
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
    [weekAgo, config.weeklyMediaRequirement]
  );

  return users.rows;
}

/**
 * Get users who failed initial onboarding quota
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
    [now, config.initialMediaRequirement]
  );

  return users.rows;
}

/**
 * Calculate quota progress message
 */
export function getQuotaProgress(user: User): string {
  const weeklyProgress = `${user.weekly_media_count}/${config.weeklyMediaRequirement}`;

  if (!user.initial_window_expires_at || hasMetInitialQuota(user)) {
    return `Weekly: ${weeklyProgress}`;
  }

  const initialProgress = `${user.initial_media_count}/${config.initialMediaRequirement}`;
  return `Initial: ${initialProgress}, Weekly: ${weeklyProgress}`;
}
