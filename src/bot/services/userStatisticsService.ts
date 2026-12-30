// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User Statistics Service
 * Handles daily user account status checks and analytics tracking
 */

import { query, queryOne } from "../../db";
import { Api, GrammyError } from "grammy";
import { logger } from "../../utils/logger";
import { delay } from "../../utils/time";

// Types
export type UserStatus = 'active' | 'blocked' | 'deactivated' | 'error';

export interface UserCheckResult {
  userId: number;
  telegramId: number;
  alias: string | null;
  status: UserStatus;
  error?: string;
  checkedAt: Date;
}

export interface CheckSummary {
  totalChecked: number;
  blockedUsers: UserCheckResult[];
  deactivatedUsers: UserCheckResult[];
  errors: UserCheckResult[];
}

export interface RetentionMetrics {
  dayOverDayChange: number;
  weeklyChurnRate: number;
  monthlyChurnRate: number;
}

export interface DailyStatistics {
  checkDate: Date;
  totalActiveUsers: number;
  totalChecked: number;
  blockedCount: number;
  deactivatedCount: number;
  archivedCount: number;
  checkErrors: number;
  blockedUsers: any[];
  deactivatedUsers: any[];
  errorDetails: any[];
  dayOverDayChange: number;
  weeklyChurnRate: number;
  monthlyChurnRate: number;
  checkStartedAt: Date;
  checkCompletedAt: Date;
  checkDurationMs: number;
}

// Configuration with defaults
const BATCH_SIZE = parseInt(process.env.USER_CHECK_BATCH_SIZE || "20", 10);
const DELAY_MS = parseInt(process.env.USER_CHECK_DELAY_MS || "1000", 10);

/**
 * Check if a single user account is active, blocked, or deactivated
 * Uses sendChatAction as a lightweight probe (doesn't send actual messages)
 */
export async function checkUserStatus(
  telegram: Api,
  userId: number,
  telegramId: number,
  alias: string | null
): Promise<UserCheckResult> {
  try {
    // Use typing action as a lightweight check (doesn't notify user)
    await telegram.sendChatAction(telegramId, "typing");

    return {
      userId,
      telegramId,
      alias,
      status: "active",
      checkedAt: new Date(),
    };
  } catch (error: any) {
    // Extract error details from GrammyError or legacy error shapes
    let errorMessage: string;
    let errorCode: number | undefined;

    if (error instanceof GrammyError) {
      errorMessage = error.description;
      errorCode = error.error_code;
    } else {
      errorMessage = error.message || error.description || String(error);
      errorCode = error.response?.error_code;
    }

    // Check for bot blocked (403 Forbidden)
    if (
      errorMessage.includes("bot was blocked by the user") ||
      errorMessage.includes("bot can't initiate conversation with a user") ||
      errorCode === 403
    ) {
      return {
        userId,
        telegramId,
        alias,
        status: "blocked",
        error: errorMessage,
        checkedAt: new Date(),
      };
    }

    // Check for deactivated account (400 user not found)
    if (
      errorMessage.includes("user is deactivated") ||
      errorMessage.includes("User is deactivated") ||
      (errorCode === 400 && errorMessage.includes("user not found"))
    ) {
      return {
        userId,
        telegramId,
        alias,
        status: "deactivated",
        error: errorMessage,
        checkedAt: new Date(),
      };
    }

    // Other errors (network, rate limit, etc.)
    return {
      userId,
      telegramId,
      alias,
      status: "error",
      error: errorMessage,
      checkedAt: new Date(),
    };
  }
}

/**
 * Check multiple users in batches with rate limiting
 */
export async function batchCheckUsers(
  telegram: Api,
  users: any[]
): Promise<CheckSummary> {
  const results: UserCheckResult[] = [];

  logger.info(`[USER_CHECK] Starting batch check for ${users.length} users`);

  // Process in batches to respect rate limits
  for (let i = 0; i < users.length; i += BATCH_SIZE) {
    const batch = users.slice(i, i + BATCH_SIZE);
    const batchNumber = Math.floor(i / BATCH_SIZE) + 1;
    const totalBatches = Math.ceil(users.length / BATCH_SIZE);

    logger.info(`[USER_CHECK] Processing batch ${batchNumber}/${totalBatches} (${batch.length} users)`);

    // Check all users in batch concurrently
    const batchPromises = batch.map(user =>
      checkUserStatus(telegram, user.id, user.telegram_id, user.alias)
    );

    const batchResults = await Promise.all(batchPromises);
    results.push(...batchResults);

    // Delay between batches (except after last batch)
    if (i + BATCH_SIZE < users.length) {
      await delay(DELAY_MS);
    }
  }

  // Categorize results
  const blockedUsers = results.filter(r => r.status === "blocked");
  const deactivatedUsers = results.filter(r => r.status === "deactivated");
  const errors = results.filter(r => r.status === "error");

  logger.info(`[USER_CHECK] Batch check complete. Blocked: ${blockedUsers.length}, Deactivated: ${deactivatedUsers.length}, Errors: ${errors.length}`);

  return {
    totalChecked: results.length,
    blockedUsers,
    deactivatedUsers,
    errors,
  };
}

/**
 * Calculate retention metrics from historical data
 */
export async function calculateRetentionMetrics(): Promise<RetentionMetrics> {
  // Get active user count from previous day
  const yesterdayResult = await queryOne<{ total_active_users: number }>(
    `SELECT total_active_users FROM daily_user_statistics
     WHERE check_date = CURRENT_DATE - INTERVAL '1 day'`
  );
  const yesterdayCount = yesterdayResult?.total_active_users || 0;

  // Get current active user count
  const todayResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM users
     WHERE is_banned = false AND alias IS NOT NULL`
  );
  const todayCount = todayResult ? parseInt(todayResult.count, 10) : 0;

  const dayOverDayChange = todayCount - yesterdayCount;

  // Calculate 7-day churn rate
  const weekArchivedResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM archived_users
     WHERE archived_at >= NOW() - INTERVAL '7 days'`
  );
  const weekArchived = weekArchivedResult ? parseInt(weekArchivedResult.count, 10) : 0;

  const weekAgoResult = await queryOne<{ total_active_users: number }>(
    `SELECT total_active_users FROM daily_user_statistics
     WHERE check_date = CURRENT_DATE - INTERVAL '7 days'`
  );
  const weekAgoCount = weekAgoResult?.total_active_users || todayCount;
  const weeklyChurnRate = weekAgoCount > 0 ? (weekArchived / weekAgoCount) * 100 : 0;

  // Calculate 30-day churn rate
  const monthArchivedResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM archived_users
     WHERE archived_at >= NOW() - INTERVAL '30 days'`
  );
  const monthArchived = monthArchivedResult ? parseInt(monthArchivedResult.count, 10) : 0;

  const monthAgoResult = await queryOne<{ total_active_users: number }>(
    `SELECT total_active_users FROM daily_user_statistics
     WHERE check_date = CURRENT_DATE - INTERVAL '30 days'`
  );
  const monthAgoCount = monthAgoResult?.total_active_users || todayCount;
  const monthlyChurnRate = monthAgoCount > 0 ? (monthArchived / monthAgoCount) * 100 : 0;

  return {
    dayOverDayChange,
    weeklyChurnRate: Math.round(weeklyChurnRate * 100) / 100,
    monthlyChurnRate: Math.round(monthlyChurnRate * 100) / 100,
  };
}

/**
 * Save daily statistics to database
 */
export async function saveDailyStatistics(stats: DailyStatistics): Promise<void> {
  await query(
    `INSERT INTO daily_user_statistics (
      check_date, total_active_users, total_checked, blocked_count, deactivated_count,
      archived_count, check_errors, blocked_users, deactivated_users, error_details,
      day_over_day_change, weekly_churn_rate, monthly_churn_rate,
      check_started_at, check_completed_at, check_duration_ms
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16
    )
    ON CONFLICT (check_date) DO UPDATE SET
      total_active_users = EXCLUDED.total_active_users,
      total_checked = EXCLUDED.total_checked,
      blocked_count = EXCLUDED.blocked_count,
      deactivated_count = EXCLUDED.deactivated_count,
      archived_count = EXCLUDED.archived_count,
      check_errors = EXCLUDED.check_errors,
      blocked_users = EXCLUDED.blocked_users,
      deactivated_users = EXCLUDED.deactivated_users,
      error_details = EXCLUDED.error_details,
      day_over_day_change = EXCLUDED.day_over_day_change,
      weekly_churn_rate = EXCLUDED.weekly_churn_rate,
      monthly_churn_rate = EXCLUDED.monthly_churn_rate,
      check_completed_at = EXCLUDED.check_completed_at,
      check_duration_ms = EXCLUDED.check_duration_ms`,
    [
      stats.checkDate,
      stats.totalActiveUsers,
      stats.totalChecked,
      stats.blockedCount,
      stats.deactivatedCount,
      stats.archivedCount,
      stats.checkErrors,
      JSON.stringify(stats.blockedUsers),
      JSON.stringify(stats.deactivatedUsers),
      JSON.stringify(stats.errorDetails),
      stats.dayOverDayChange,
      stats.weeklyChurnRate,
      stats.monthlyChurnRate,
      stats.checkStartedAt,
      stats.checkCompletedAt,
      stats.checkDurationMs,
    ]
  );

  logger.info(`[USER_CHECK] Saved daily statistics for ${stats.checkDate.toISOString().split('T')[0]}`);
}

/**
 * Generate formatted admin notification report
 */
export function generateDailyReport(stats: DailyStatistics): string {
  const {
    totalActiveUsers,
    totalChecked,
    blockedCount,
    deactivatedCount,
    archivedCount,
    checkErrors,
    dayOverDayChange,
    weeklyChurnRate,
    monthlyChurnRate,
    checkDurationMs,
    blockedUsers,
    deactivatedUsers,
  } = stats;

  // Format change with arrow
  const changeIcon = dayOverDayChange > 0 ? "▲" : dayOverDayChange < 0 ? "▼" : "―";
  const changeText = dayOverDayChange !== 0 ? `${changeIcon} ${Math.abs(dayOverDayChange)}` : "No change";

  // Build report
  let report =
    `📊 <b>DAILY USER ACCOUNT CHECK</b>\n\n` +
    `<b>📅 Date:</b> ${stats.checkDate.toISOString().split('T')[0]}\n` +
    `<b>⏱️ Duration:</b> ${(checkDurationMs / 1000).toFixed(1)}s\n\n` +
    `<b>👥 SUMMARY</b>\n` +
    `• Total Active Users: ${totalActiveUsers}\n` +
    `• Users Checked: ${totalChecked}\n` +
    `• Blocked Bot: ${blockedCount}\n` +
    `• Deactivated Accounts: ${deactivatedCount}\n` +
    `• Archived: ${archivedCount}\n` +
    `• Check Errors: ${checkErrors}\n\n` +
    `<b>📈 TRENDS</b>\n` +
    `• Day Change: ${changeText}\n` +
    `• 7-Day Churn: ${weeklyChurnRate}%\n` +
    `• 30-Day Churn: ${monthlyChurnRate}%\n`;

  // Add blocked users details (limit to 10)
  if (blockedCount > 0) {
    report += `\n<b>🚫 BLOCKED BOT (${blockedCount})</b>\n`;
    const displayBlocked = blockedUsers.slice(0, 10);
    for (const user of displayBlocked) {
      report += `• ${user.alias || 'No alias'} <code>(${user.telegram_id})</code>\n`;
    }
    if (blockedCount > 10) {
      report += `<i>... and ${blockedCount - 10} more</i>\n`;
    }
  }

  // Add deactivated users details (limit to 10)
  if (deactivatedCount > 0) {
    report += `\n<b>❌ DEACTIVATED ACCOUNTS (${deactivatedCount})</b>\n`;
    const displayDeactivated = deactivatedUsers.slice(0, 10);
    for (const user of displayDeactivated) {
      report += `• ${user.alias || 'No alias'} <code>(${user.telegram_id})</code>\n`;
    }
    if (deactivatedCount > 10) {
      report += `<i>... and ${deactivatedCount - 10} more</i>\n`;
    }
  }

  // Summary message
  if (archivedCount === 0) {
    report += `\n<i>✓ No users archived - all accounts active</i>`;
  }

  return report;
}
