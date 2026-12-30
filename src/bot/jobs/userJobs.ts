// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User Jobs
 * Cron jobs for warning unblock, mute expiry, and user account checks
 */

import cron from "node-cron";
import { logger } from "../../utils/logger";
import {
  logScheduledJob,
  logCriticalError,
} from "../../utils/auditLog";
import { delay } from "../../utils/time";
import type { Bot } from "grammy";
import type { BotContext } from "../middleware/auth";
import { jobMutex } from "./jobMutex";

export function setupUserJobs(getBotInstance: () => Bot<BotContext> | null): void {
  // Auto-unblock users after 30-minute warning timeout (run every 5 minutes)
  cron.schedule("*/5 * * * *", async () => {
    if (!jobMutex.tryAcquire("Warning Auto-Unblock")) return;
    const startTime = jobMutex.getStartTime("Warning Auto-Unblock");

    logger.info("Running Warning Auto-Unblock check (every 5 minutes)");

    try {
      const { getUsersWithExpiredWarningBlock, clearExpiredPendingWarning } =
        await import("../services/moderationService");
      const { invalidateRecipientCache } =
        await import("../services/user/recipientFilter");
      const { getUserById } = await import("../services/user");
      const { sendMessageRateLimited } = await import("../services/rateLimit");

      const botInstance = getBotInstance();
      if (!botInstance) {
        logger.warn("Bot instance not set, skipping warning unblock job");
        return;
      }

      const expiredWarnings = await getUsersWithExpiredWarningBlock();
      let unblockedCount = 0;

      for (const pendingWarning of expiredWarnings) {
        try {
          await clearExpiredPendingWarning(pendingWarning.id);
          unblockedCount++;

          const user = await getUserById(pendingWarning.user_id);

          if (user) {
            await sendMessageRateLimited(
              botInstance.api,
              user.telegram_id,
              `✅ <b>You Are Unblocked</b>\n\n` +
              `Your 30-minute warning timeout has expired.\n` +
              `You can now send and receive messages again.\n\n` +
              `Please remember to follow the lobby rules.`,
              { parse_mode: "HTML" }
            );
          }

          logger.info(`Auto-unblocked user ${pendingWarning.user_id} after warning timeout`);
        } catch (error) {
          logger.error(`Failed to unblock user ${pendingWarning.user_id}`, { error });
        }
      }

      if (unblockedCount > 0) {
        invalidateRecipientCache();
        logger.info(`Auto-unblocked ${unblockedCount} users after warning timeout`);

        await logScheduledJob(
          "🔓 Warning Auto-Unblock (Every 5 Minutes)",
          "completed",
          `Unblocked ${unblockedCount} user${unblockedCount !== 1 ? 's' : ''} after warning acceptance timeout`
        );
      }
    } catch (error) {
      logger.error("Error in warning unblock job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🔓 Warning Auto-Unblock (Every 5 Minutes)", "failed", errorMsg);
      await logCriticalError(`Warning auto-unblock job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("Warning Auto-Unblock");
      logger.info(`Warning Auto-Unblock job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Check for expired mutes and invalidate cache (run every 5 minutes)
  cron.schedule("*/5 * * * *", async () => {
    if (!jobMutex.tryAcquire("Mute Expiry Check")) return;
    const startTime = jobMutex.getStartTime("Mute Expiry Check");

    logger.info("Running Mute Expiry Check (every 5 minutes)");

    try {
      const { query } = await import("../../db");
      const { invalidateRecipientCache } = await import("../services/user/recipientFilter");

      const result = await query(
        `SELECT COUNT(*) as count
         FROM mutes
         WHERE is_active = TRUE
         AND muted_until <= NOW()
         AND muted_until > NOW() - INTERVAL '5 minutes'`
      );

      const expiredCount = parseInt(result.rows[0]?.count || "0", 10);

      if (expiredCount > 0) {
        invalidateRecipientCache();
        logger.info(`Found ${expiredCount} recently expired mute(s), invalidated recipient cache`);

        await logScheduledJob(
          "🔓 Mute Expiry Check (Every 5 Minutes)",
          "completed",
          `Invalidated cache for ${expiredCount} expired mute${expiredCount !== 1 ? 's' : ''} to restore lobby access`
        );
      }
    } catch (error) {
      logger.error("Error in mute expiry check job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🔓 Mute Expiry Check (Every 5 Minutes)", "failed", errorMsg);
      await logCriticalError(`Mute expiry check job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("Mute Expiry Check");
      logger.info(`Mute Expiry Check job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Run daily at midnight - User account check (blocked/deactivated accounts)
  cron.schedule("0 0 * * *", async () => {
    const USER_CHECK_ENABLED = process.env.USER_CHECK_ENABLED === "true";

    if (!USER_CHECK_ENABLED) {
      logger.info("⏭️ User account check is disabled (USER_CHECK_ENABLED=false), skipping");
      return;
    }

    if (!jobMutex.tryAcquire("User Account Check")) return;
    const startTime = jobMutex.getStartTime("User Account Check");
    const checkDate = new Date();

    logger.info("Running User Account Check job (daily check for blocked/deactivated accounts)");
    await logScheduledJob("🔍 User Account Check (Daily Status Verification)", "started");

    try {
      const { queryMany } = await import("../../db");
      const {
        batchCheckUsers,
        calculateRetentionMetrics,
        saveDailyStatistics,
        generateDailyReport,
      } = await import("../services/userStatisticsService");
      const { archiveUser } = await import("../services/userArchiveService");
      const { deleteUser } = await import("../services/user");
      const { sendBotLog } = await import("../../utils/auditLog");

      const botInstance = getBotInstance();
      if (!botInstance) {
        throw new Error("Bot instance not available for user account checks");
      }

      const activeUsers = await queryMany<any>(
        `SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL AND is_archived = FALSE`
      );

      const totalActiveUsers = activeUsers.length;
      logger.info(`[USER_CHECK] Found ${totalActiveUsers} active users to check`);

      const checkSummary = await batchCheckUsers(botInstance.api, activeUsers);

      let archivedCount = 0;

      for (const blocked of checkSummary.blockedUsers) {
        try {
          const archived = await archiveUser(blocked.userId, 'account_blocked_bot');
          if (archived) {
            await deleteUser(blocked.userId);
            archivedCount++;
            logger.info(`[USER_CHECK] Archived and deleted user ${blocked.alias} (blocked bot)`);
          }
          await delay(50);
        } catch (error) {
          logger.error(`[USER_CHECK] Failed to archive blocked user ${blocked.userId}`, { error });
        }
      }

      for (const deactivated of checkSummary.deactivatedUsers) {
        try {
          const archived = await archiveUser(deactivated.userId, 'account_deactivated');
          if (archived) {
            await deleteUser(deactivated.userId);
            archivedCount++;
            logger.info(`[USER_CHECK] Archived and deleted user ${deactivated.alias} (deactivated account)`);
          }
          await delay(50);
        } catch (error) {
          logger.error(`[USER_CHECK] Failed to archive deactivated user ${deactivated.userId}`, { error });
        }
      }

      const retentionMetrics = await calculateRetentionMetrics();

      const checkCompletedAt = new Date();
      const checkDurationMs = checkCompletedAt.getTime() - startTime;

      const dailyStats = {
        checkDate,
        totalActiveUsers,
        totalChecked: checkSummary.totalChecked,
        blockedCount: checkSummary.blockedUsers.length,
        deactivatedCount: checkSummary.deactivatedUsers.length,
        archivedCount,
        checkErrors: checkSummary.errors.length,
        blockedUsers: checkSummary.blockedUsers.map(u => ({
          user_id: u.userId,
          telegram_id: u.telegramId,
          alias: u.alias,
          checked_at: u.checkedAt.toISOString(),
        })),
        deactivatedUsers: checkSummary.deactivatedUsers.map(u => ({
          user_id: u.userId,
          telegram_id: u.telegramId,
          alias: u.alias,
          checked_at: u.checkedAt.toISOString(),
        })),
        errorDetails: checkSummary.errors.map(u => ({
          user_id: u.userId,
          error: u.error,
          timestamp: u.checkedAt.toISOString(),
        })),
        dayOverDayChange: retentionMetrics.dayOverDayChange,
        weeklyChurnRate: retentionMetrics.weeklyChurnRate,
        monthlyChurnRate: retentionMetrics.monthlyChurnRate,
        checkStartedAt: new Date(startTime),
        checkCompletedAt,
        checkDurationMs,
      };

      await saveDailyStatistics(dailyStats);

      const report = generateDailyReport(dailyStats);
      await logScheduledJob(
        "🔍 User Account Check (Daily Status Verification)",
        "completed",
        `Checked ${checkSummary.totalChecked} users: ${checkSummary.blockedUsers.length} blocked bot, ${checkSummary.deactivatedUsers.length} deactivated, ${archivedCount} archived`
      );

      await sendBotLog(report);

      logger.info(
        `[USER_CHECK] Job complete. Duration: ${(checkDurationMs / 1000).toFixed(1)}s, ` +
        `Blocked: ${checkSummary.blockedUsers.length}, Deactivated: ${checkSummary.deactivatedUsers.length}, ` +
        `Archived: ${archivedCount}`
      );

    } catch (error) {
      logger.error("Error in user account check job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🔍 User Account Check (Daily Status Verification)", "failed", errorMsg);
      await logCriticalError(`User account check job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("User Account Check");
      logger.info(`User Account Check job completed in ${Date.now() - startTime}ms`);
    }
  });
}
