/**
 * Scheduled Jobs
 * Cron job definitions for quota enforcement, weekly resets, and maintenance
 */

import cron from "node-cron";
import { settingsManager } from "../utils/settingsManager";
import { logger } from "../utils/logger";
import { config } from "../utils/config";
import {
  logScheduledJob,
  logQuotaEnforcement,
  logCriticalError,
} from "../utils/auditLog";
import { delay } from "../utils/time";
import {
  getUsersFailingWeeklyQuota,
  getUsersFailingInitialQuota,
  resetWeeklyQuota,
  needsWeeklyReset,
  hasMetWeeklyQuota,
} from "./services/quotaService";
import { deleteUserWithReason } from "./services/user";
import { archiveUser } from "./services/userArchiveService";
import { createUserRemoval } from "./services/removalService";
import { User } from "../types/database";
import type { Telegraf } from "telegraf";
import type { BotContext } from "./middleware/auth";

// Bot instance for sending notifications
let botInstance: Telegraf<BotContext> | null = null;

/**
 * Set the bot instance for scheduled job operations
 */
export function setJobsBotInstance(bot: Telegraf<BotContext>): void {
  botInstance = bot;
}

// Timing constants for cron jobs
const QUOTA_ENFORCEMENT_DELAY_MS = 100; // Delay between user deletions to prevent rate limiting

/**
 * Mutex flags to prevent concurrent cron job execution
 * Prevents data corruption and resource exhaustion from overlapping jobs
 */
let quotaEnforcementRunning = false;
let weeklyResetRunning = false;
let topicCleanupRunning = false;
let pollMaintenanceRunning = false;
let messageMappingCleanupRunning = false;
let warningUnblockRunning = false;
let muteExpiryCheckRunning = false;
let relayProcessingCleanupRunning = false;
let userAccountCheckRunning = false;
let maintenanceUpdateRunning = false;
let quotaWarningRunning = false;
let scheduledAnnouncementRunning = false;

/**
 * Timestamps for cron job start times (for stuck detection)
 * If a job hasn't completed in MAX_JOB_DURATION_MS, force reset the flag
 */
let quotaEnforcementStartTime = 0;
let weeklyResetStartTime = 0;
let topicCleanupStartTime = 0;
let pollMaintenanceStartTime = 0;
let messageMappingCleanupStartTime = 0;
let warningUnblockStartTime = 0;
let muteExpiryCheckStartTime = 0;
let relayProcessingCleanupStartTime = 0;
let userAccountCheckStartTime = 0;
let maintenanceUpdateStartTime = 0;
let quotaWarningStartTime = 0;
let scheduledAnnouncementStartTime = 0;

/**
 * Maximum duration for cron jobs before considering them stuck (2 hours)
 */
const MAX_JOB_DURATION_MS = 2 * 60 * 60 * 1000;

/**
 * Check and reset stuck cron job flags
 * Prevents permanent deadlock if a job crashes without clearing its flag
 */
function checkStuckJobs(): void {
  const now = Date.now();

  if (quotaEnforcementRunning && quotaEnforcementStartTime > 0) {
    if (now - quotaEnforcementStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Remove Inactive Users job is stuck", {
        duration: Math.round((now - quotaEnforcementStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      quotaEnforcementRunning = false;
      quotaEnforcementStartTime = 0;
    }
  }

  if (weeklyResetRunning && weeklyResetStartTime > 0) {
    if (now - weeklyResetStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Weekly Activity Reset job is stuck", {
        duration: Math.round((now - weeklyResetStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      weeklyResetRunning = false;
      weeklyResetStartTime = 0;
    }
  }

  if (topicCleanupRunning && topicCleanupStartTime > 0) {
    if (now - topicCleanupStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Database Maintenance job is stuck", {
        duration: Math.round((now - topicCleanupStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      topicCleanupRunning = false;
      topicCleanupStartTime = 0;
    }
  }

  if (pollMaintenanceRunning && pollMaintenanceStartTime > 0) {
    if (now - pollMaintenanceStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Poll Maintenance job is stuck", {
        duration: Math.round((now - pollMaintenanceStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      pollMaintenanceRunning = false;
      pollMaintenanceStartTime = 0;
    }
  }

  if (messageMappingCleanupRunning && messageMappingCleanupStartTime > 0) {
    if (now - messageMappingCleanupStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Message Mapping Cleanup job is stuck", {
        duration: Math.round((now - messageMappingCleanupStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      messageMappingCleanupRunning = false;
      messageMappingCleanupStartTime = 0;
    }
  }

  if (warningUnblockRunning && warningUnblockStartTime > 0) {
    if (now - warningUnblockStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Warning Auto-Unblock job is stuck", {
        duration: Math.round((now - warningUnblockStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      warningUnblockRunning = false;
      warningUnblockStartTime = 0;
    }
  }

  if (muteExpiryCheckRunning && muteExpiryCheckStartTime > 0) {
    if (now - muteExpiryCheckStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Mute Expiry Check job is stuck", {
        duration: Math.round((now - muteExpiryCheckStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      muteExpiryCheckRunning = false;
      muteExpiryCheckStartTime = 0;
    }
  }

  if (relayProcessingCleanupRunning && relayProcessingCleanupStartTime > 0) {
    if (now - relayProcessingCleanupStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Relay Processing Cleanup job is stuck", {
        duration: Math.round((now - relayProcessingCleanupStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      relayProcessingCleanupRunning = false;
      relayProcessingCleanupStartTime = 0;
    }
  }

  if (userAccountCheckRunning && userAccountCheckStartTime > 0) {
    if (now - userAccountCheckStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: User Account Check job is stuck", {
        duration: Math.round((now - userAccountCheckStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      userAccountCheckRunning = false;
      userAccountCheckStartTime = 0;
    }
  }

  if (maintenanceUpdateRunning && maintenanceUpdateStartTime > 0) {
    if (now - maintenanceUpdateStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Maintenance Update job is stuck", {
        duration: Math.round((now - maintenanceUpdateStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      maintenanceUpdateRunning = false;
      maintenanceUpdateStartTime = 0;
    }
  }

  if (quotaWarningRunning && quotaWarningStartTime > 0) {
    if (now - quotaWarningStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Quota Warning job is stuck", {
        duration: Math.round((now - quotaWarningStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      quotaWarningRunning = false;
      quotaWarningStartTime = 0;
    }
  }

  if (scheduledAnnouncementRunning && scheduledAnnouncementStartTime > 0) {
    if (now - scheduledAnnouncementStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Scheduled Announcement job is stuck", {
        duration: Math.round((now - scheduledAnnouncementStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      scheduledAnnouncementRunning = false;
      scheduledAnnouncementStartTime = 0;
    }
  }
}

/**
 * Setup all scheduled jobs
 * Call this function once during bot initialization
 */
export function setupScheduledJobs(): void {
  // Check for stuck jobs every 30 minutes
  setInterval(checkStuckJobs, 30 * 60 * 1000);

  // Run hourly - Remove inactive users who failed quota
  cron.schedule("0 * * * *", async () => {
    // Check if quota enforcement is enabled
    if (!settingsManager.getQuotaEnforcementEnabled()) {
      logger.info("⏭️ Quota enforcement is disabled, skipping user removal");
      await logScheduledJob(
        "🧹 Remove Inactive Users (Hourly Activity Check)",
        "completed",
        "Quota enforcement is disabled - no users removed"
      );
      return;
    }

    // Prevent concurrent execution
    if (quotaEnforcementRunning) {
      logger.warn("⚠️ Remove Inactive Users job already running, skipping this execution to prevent conflicts");
      return;
    }

    quotaEnforcementRunning = true;
    quotaEnforcementStartTime = Date.now();
    const startTime = quotaEnforcementStartTime;

    logger.info("Running Remove Inactive Users job (hourly activity check)");
    await logScheduledJob("🧹 Remove Inactive Users (Hourly Activity Check)", "started");

    try {
      // Get cooldown setting for quota failures
      const cooldownMinutes = settingsManager.getQuotaFailureCooldownMinutes();

      // Check weekly quota failures
      const weeklyFailures = await getUsersFailingWeeklyQuota();
      const failedWeeklyDeletes: typeof weeklyFailures = [];

      for (const user of weeklyFailures) {
        try {
          // Create removal record BEFORE deleting (persists by telegram_id)
          await createUserRemoval(
            user.telegram_id,
            'quota_weekly',
            'Failed to meet weekly media quota',
            user.alias,
            user.id,
            cooldownMinutes
          );
          await deleteUserWithReason(user.id, 'quota_weekly');
          logger.info(`Deleted user ${user.alias} for failing weekly quota (cooldown: ${cooldownMinutes} minutes)`);
          await delay(QUOTA_ENFORCEMENT_DELAY_MS);
        } catch (error) {
          logger.error(`Error deleting user ${user.id}`, { error });
          failedWeeklyDeletes.push(user);
          await logCriticalError(
            `Failed to delete user ${user.alias} (ID: ${user.id}) for weekly quota failure`,
            { error: error instanceof Error ? error.message : String(error) }
          ).catch(() => {});
        }
      }

      // Retry failed deletions once after a delay
      if (failedWeeklyDeletes.length > 0) {
        logger.warn(`Retrying ${failedWeeklyDeletes.length} failed weekly quota deletions after delay`);
        await delay(5000);

        for (const user of failedWeeklyDeletes) {
          try {
            // Removal record already created in first attempt, just retry deletion
            await deleteUserWithReason(user.id, 'quota_weekly');
            logger.info(`[RETRY] Successfully deleted user ${user.alias} for failing weekly quota`);
            await delay(QUOTA_ENFORCEMENT_DELAY_MS);
          } catch (error) {
            logger.error(`[RETRY] Still failed to delete user ${user.id} after retry`, { error });
          }
        }
      }

      // Check initial quota failures
      const initialFailures = await getUsersFailingInitialQuota();
      const failedInitialDeletes: typeof initialFailures = [];

      for (const user of initialFailures) {
        try {
          // Create removal record BEFORE deleting (persists by telegram_id)
          await createUserRemoval(
            user.telegram_id,
            'quota_initial',
            'Failed to meet initial media quota during onboarding',
            user.alias,
            user.id,
            cooldownMinutes
          );
          await deleteUserWithReason(user.id, 'quota_initial');
          logger.info(`Deleted user ${user.alias} for failing initial quota (cooldown: ${cooldownMinutes} minutes)`);
          await delay(QUOTA_ENFORCEMENT_DELAY_MS);
        } catch (error) {
          logger.error(`Error deleting user ${user.id}`, { error });
          failedInitialDeletes.push(user);
          await logCriticalError(
            `Failed to delete user ${user.alias} (ID: ${user.id}) for initial quota failure`,
            { error: error instanceof Error ? error.message : String(error) }
          ).catch(() => {});
        }
      }

      // Retry failed deletions once after a delay
      if (failedInitialDeletes.length > 0) {
        logger.warn(`Retrying ${failedInitialDeletes.length} failed initial quota deletions after delay`);
        await delay(5000);

        for (const user of failedInitialDeletes) {
          try {
            // Removal record already created in first attempt, just retry deletion
            await deleteUserWithReason(user.id, 'quota_initial');
            logger.info(`[RETRY] Successfully deleted user ${user.alias} for failing initial quota`);
            await delay(QUOTA_ENFORCEMENT_DELAY_MS);
          } catch (error) {
            logger.error(`[RETRY] Still failed to delete user ${user.id} after retry`, { error });
          }
        }
      }

      // Remove incomplete users (null alias AND null joined_at)
      const { query, queryMany } = await import("../db");

      // First, fetch incomplete users to archive them
      const incompleteUsers = await queryMany<User>(
        `SELECT * FROM users WHERE alias IS NULL AND joined_at IS NULL`
      );

      // Archive incomplete users before deletion
      for (const user of incompleteUsers) {
        await archiveUser(user.id, 'incomplete');
      }

      // Then delete them
      const incompleteResult = await query(
        `DELETE FROM users
         WHERE alias IS NULL
         AND joined_at IS NULL
         RETURNING id, telegram_id`
      );
      const incompleteDeleted = incompleteResult.rowCount || 0;

      if (incompleteDeleted > 0) {
        logger.info(`Archived and deleted ${incompleteDeleted} incomplete users who never started approval flow`);
      }

      const totalDeleted = weeklyFailures.length + initialFailures.length + incompleteDeleted;
      logger.info(
        `Quota enforcement complete. Weekly failures: ${weeklyFailures.length}, Initial failures: ${initialFailures.length}, Incomplete users: ${incompleteDeleted}`
      );
      await logScheduledJob(
        "🧹 Remove Inactive Users (Hourly Activity Check)",
        "completed",
        `Removed ${totalDeleted} inactive users: ${weeklyFailures.length} didn't meet weekly activity, ${initialFailures.length} didn't complete onboarding, ${incompleteDeleted} never started`
      );
      await logQuotaEnforcement(totalDeleted, weeklyFailures, initialFailures, incompleteDeleted);
    } catch (error) {
      logger.error("Error in quota enforcement job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🧹 Remove Inactive Users (Hourly Activity Check)", "failed", errorMsg);
      await logCriticalError(`Quota enforcement job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      quotaEnforcementRunning = false;
      quotaEnforcementStartTime = 0;
      logger.info(`Remove Inactive Users job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Reset weekly quotas for users who need it (run every hour)
  cron.schedule("0 * * * *", async () => {
    if (weeklyResetRunning) {
      logger.warn("⚠️ Weekly Activity Reset job already running, skipping this execution to prevent conflicts");
      return;
    }

    weeklyResetRunning = true;
    weeklyResetStartTime = Date.now();
    const startTime = weeklyResetStartTime;

    logger.info("Running Weekly Activity Reset check (hourly)");

    try {
      const { queryMany } = await import("../db");
      const users = await queryMany<User>("SELECT * FROM users WHERE weekly_period_start IS NOT NULL");

      let resetCount = 0;
      let skippedForQuota = 0;
      for (const user of users) {
        try {
          if (needsWeeklyReset(user)) {
            // CRITICAL: Only reset if user has met their quota!
            // Users who haven't met quota should NOT be reset - they'll be caught
            // by the enforcement job and deleted. Resetting them would let them
            // escape quota enforcement indefinitely.
            if (!hasMetWeeklyQuota(user)) {
              skippedForQuota++;
              logger.debug(`Skipping quota reset for user ${user.alias} (${user.id}) - hasn't met quota (${user.weekly_media_count} media)`);
              continue;
            }
            await resetWeeklyQuota(user.id);
            resetCount++;
            await delay(50);
          }
        } catch (error) {
          logger.error(`Failed to reset quota for user ${user.id}`, { error });
        }
      }

      if (skippedForQuota > 0) {
        logger.info(`Skipped quota reset for ${skippedForQuota} users who haven't met their weekly requirement (pending enforcement)`);
      }

      if (resetCount > 0) {
        logger.info(`Reset weekly quota for ${resetCount} users`);
        await logScheduledJob(
          "🔄 Renew Weekly Activity Requirements (Hourly Check)",
          "completed",
          `Renewed activity period for ${resetCount} users (resets their 7-day activity counter)`
        );
      }
    } catch (error) {
      logger.error("Error in weekly quota reset job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🔄 Renew Weekly Activity Requirements (Hourly Check)", "failed", errorMsg);
      await logCriticalError(`Weekly quota reset job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      weeklyResetRunning = false;
      weeklyResetStartTime = 0;
      logger.info(`Weekly Activity Reset job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Clean up old topic messages from database (run every 6 hours)
  cron.schedule("0 */6 * * *", async () => {
    if (topicCleanupRunning) {
      logger.warn("⚠️ Database Maintenance job already running, skipping this execution to prevent conflicts");
      return;
    }

    topicCleanupRunning = true;
    topicCleanupStartTime = Date.now();
    const startTime = topicCleanupStartTime;

    logger.info("Running Database Maintenance job (clean old admin messages)");
    await logScheduledJob("🗄️ Database Maintenance (Clean Old Admin Messages)", "started");

    try {
      const { cleanupOldTopicMessages } = await import("../db");
      const deletedCount = await cleanupOldTopicMessages();

      if (deletedCount > 0) {
        logger.info(`Cleaned up ${deletedCount} old topic message records from database`);
      }
      await logScheduledJob(
        "🗄️ Database Maintenance (Clean Old Admin Messages)",
        "completed",
        `Removed ${deletedCount} old message records to keep database clean and fast`
      );
    } catch (error) {
      logger.error("Error in topic message cleanup job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🗄️ Database Maintenance (Clean Old Admin Messages)", "failed", errorMsg);
      await logCriticalError(`Topic message cleanup job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      topicCleanupRunning = false;
      topicCleanupStartTime = 0;
      logger.info(`Database Maintenance job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Poll maintenance: auto-close expired polls and auto-repost active polls (run every 5 minutes)
  cron.schedule("*/5 * * * *", async () => {
    if (pollMaintenanceRunning) {
      logger.warn("⚠️ Poll Maintenance job already running, skipping this execution to prevent conflicts");
      return;
    }

    pollMaintenanceRunning = true;
    pollMaintenanceStartTime = Date.now();
    const startTime = pollMaintenanceStartTime;

    logger.info("Running Poll Maintenance check (every 5 minutes)");

    try {
      const { getExpiredActivePolls, closePoll, getPollsDueForRepost } = await import("./services/pollService");
      const { enqueueAdminOpsJob } = await import("../queue");

      // Check for expired polls to close
      const expiredPolls = await getExpiredActivePolls();
      let closedCount = 0;

      if (expiredPolls.length > 0) {
        logger.info(`Found ${expiredPolls.length} expired polls to close`);

        for (const poll of expiredPolls) {
          try {
            await closePoll(poll.id);
            closedCount++;
            logger.info(`Auto-closed poll ${poll.id}: "${poll.question}"`);
          } catch (error) {
            logger.error(`Failed to auto-close poll ${poll.id}`, { error });
          }
        }
      }

      // Check for polls due for repost
      const duePolls = await getPollsDueForRepost();
      let repostedCount = 0;

      if (duePolls.length > 0) {
        logger.info(`Found ${duePolls.length} polls due for automatic repost`);

        for (const poll of duePolls) {
          try {
            const result = await enqueueAdminOpsJob({
              adminUserId: poll.created_by_user_id,
              adminChatId: 0,
              adminAlias: poll.created_by_alias,
              operation: "repostPoll",
              data: {
                pollId: poll.id,
                isManualRepost: false,
              },
              createdAt: Date.now(),
            });

            if (result.success) {
              repostedCount++;
              logger.info(`Queued auto-repost for poll ${poll.id}: "${poll.question}" (job: ${result.jobId})`);
            } else {
              logger.warn(`Failed to queue auto-repost for poll ${poll.id}: ${result.error}`);
            }
          } catch (error) {
            logger.error(`Failed to auto-repost poll ${poll.id}`, { error });
          }
        }
      }

      // Only log to bot log topic if there was actual work done
      if (closedCount > 0 || repostedCount > 0) {
        const actions = [];
        if (closedCount > 0) {
          actions.push(`closed ${closedCount} expired poll${closedCount !== 1 ? "s" : ""}`);
        }
        if (repostedCount > 0) {
          actions.push(`reposted ${repostedCount} active poll${repostedCount !== 1 ? "s" : ""}`);
        }

        await logScheduledJob(
          "📊 Poll Maintenance (Every 5 Minutes)",
          "completed",
          `${actions.join(" and ").charAt(0).toUpperCase() + actions.join(" and ").slice(1)}`
        );
      }
    } catch (error) {
      logger.error("Error in poll maintenance job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("📊 Poll Maintenance (Every 5 Minutes)", "failed", errorMsg);
      await logCriticalError(`Poll maintenance job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      pollMaintenanceRunning = false;
      pollMaintenanceStartTime = 0;
      logger.info(`Poll Maintenance job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Clean up old message mappings (run every 6 hours)
  // Configurable retention period balances DB size with reaction functionality
  // Older mappings are cleaned up to prevent unbounded table growth
  cron.schedule("0 */6 * * *", async () => {
    if (messageMappingCleanupRunning) {
      logger.warn("⚠️ Message Mapping Cleanup job already running, skipping this execution to prevent conflicts");
      return;
    }

    messageMappingCleanupRunning = true;
    messageMappingCleanupStartTime = Date.now();
    const startTime = messageMappingCleanupStartTime;

    logger.info("Running Message Mapping Cleanup job (clean old relayed_messages)");
    await logScheduledJob("🗄️ Message Mapping Cleanup (Clean Old Message Mappings)", "started");

    try {
      const { query } = await import("../db");
      const retentionDays = config.messageMappingRetentionDays;

      // Delete message mappings older than the configured retention period
      const result = await query(
        `DELETE FROM relayed_messages
         WHERE created_at < NOW() - INTERVAL '${retentionDays} days'
         RETURNING id`
      );
      const deletedCount = result.rowCount || 0;

      if (deletedCount > 0) {
        logger.info(`Cleaned up ${deletedCount} old message mapping records (>${retentionDays} days old)`);
      }

      await logScheduledJob(
        "🗄️ Message Mapping Cleanup (Clean Old Message Mappings)",
        "completed",
        `Removed ${deletedCount} old message mappings (older than ${retentionDays} days)`
      );
    } catch (error) {
      logger.error("Error in message mapping cleanup job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🗄️ Message Mapping Cleanup (Clean Old Message Mappings)", "failed", errorMsg);
      await logCriticalError(`Message mapping cleanup job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      messageMappingCleanupRunning = false;
      messageMappingCleanupStartTime = 0;
      logger.info(`Message Mapping Cleanup job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Auto-unblock users after 30-minute warning timeout (run every 5 minutes)
  cron.schedule("*/5 * * * *", async () => {
    if (warningUnblockRunning) {
      logger.warn("⚠️ Warning Auto-Unblock job already running, skipping this execution to prevent conflicts");
      return;
    }

    warningUnblockRunning = true;
    warningUnblockStartTime = Date.now();
    const startTime = warningUnblockStartTime;

    logger.info("Running Warning Auto-Unblock check (every 5 minutes)");

    try {
      const { getUsersWithExpiredWarningBlock, clearExpiredPendingWarning } =
        await import("./services/moderationService");
      const { invalidateRecipientCache } =
        await import("./services/user/recipientFilter");
      const { getUserById } = await import("./services/user");
      const { sendMessageRateLimited } = await import("./services/rateLimit");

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

          // Notify user they're unblocked
          const user = await getUserById(pendingWarning.user_id);

          if (user) {
            await sendMessageRateLimited(
              botInstance.telegram,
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

      // Invalidate recipient cache if any users were unblocked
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
      warningUnblockRunning = false;
      warningUnblockStartTime = 0;
      logger.info(`Warning Auto-Unblock job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Check for expired mutes and invalidate cache (run every 5 minutes)
  cron.schedule("*/5 * * * *", async () => {
    if (muteExpiryCheckRunning) {
      logger.warn("⚠️ Mute Expiry Check job already running, skipping this execution to prevent conflicts");
      return;
    }

    muteExpiryCheckRunning = true;
    muteExpiryCheckStartTime = Date.now();
    const startTime = muteExpiryCheckStartTime;

    logger.info("Running Mute Expiry Check (every 5 minutes)");

    try {
      const { query } = await import("../db");
      const { invalidateRecipientCache } = await import("./services/user/recipientFilter");

      // Find mutes that have expired in the last 5 minutes
      // This ensures we catch any mutes that expired since the last check
      const result = await query(
        `SELECT COUNT(*) as count
         FROM mutes
         WHERE is_active = TRUE
         AND muted_until <= NOW()
         AND muted_until > NOW() - INTERVAL '5 minutes'`
      );

      const expiredCount = parseInt(result.rows[0]?.count || "0", 10);

      if (expiredCount > 0) {
        // Invalidate recipient cache so users with expired mutes can relay messages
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
      muteExpiryCheckRunning = false;
      muteExpiryCheckStartTime = 0;
      logger.info(`Mute Expiry Check job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Cleanup stuck relay processing locks (run every 30 minutes)
  cron.schedule("*/30 * * * *", async () => {
    if (relayProcessingCleanupRunning) {
      logger.warn("⚠️ Relay Processing Cleanup job already running, skipping this execution to prevent conflicts");
      return;
    }

    relayProcessingCleanupRunning = true;
    relayProcessingCleanupStartTime = Date.now();
    const startTime = relayProcessingCleanupStartTime;

    logger.info("Running Relay Processing Cleanup (every 30 minutes)");

    try {
      const { query } = await import("../db");

      // Delete completed/failed records older than 1 hour
      const deleteResult = await query(
        `DELETE FROM relay_processing
         WHERE completed_at IS NOT NULL
         AND completed_at < NOW() - INTERVAL '1 hour'`
      );

      const deletedCount = deleteResult.rowCount || 0;
      if (deletedCount > 0) {
        logger.info(`[RELAY_CLEANUP] Cleaned up ${deletedCount} old relay processing records`);
      }

      // Warn about stuck processing (started >1 hour ago, still processing)
      const stuckResult = await query(
        `SELECT message_id, worker_id, started_at
         FROM relay_processing
         WHERE status = 'processing'
         AND started_at < NOW() - INTERVAL '1 hour'`
      );

      const stuckCount = stuckResult.rows.length;
      if (stuckCount > 0) {
        logger.warn(
          `[RELAY_CLEANUP] Found ${stuckCount} stuck relay processing locks (started >1h ago)`,
          { stuckRecords: stuckResult.rows }
        );

        // Mark as failed to allow retry
        const failedResult = await query(
          `UPDATE relay_processing
           SET status = 'failed', completed_at = NOW()
           WHERE status = 'processing'
           AND started_at < NOW() - INTERVAL '1 hour'`
        );

        const failedCount = failedResult.rowCount || 0;
        logger.info(`[RELAY_CLEANUP] Marked ${failedCount} stuck locks as failed`);

        await logScheduledJob(
          "🧹 Relay Processing Cleanup (Every 30 Minutes)",
          "completed",
          `Deleted ${deletedCount} old records, marked ${failedCount} stuck locks as failed`
        );
      } else if (deletedCount > 0) {
        await logScheduledJob(
          "🧹 Relay Processing Cleanup (Every 30 Minutes)",
          "completed",
          `Deleted ${deletedCount} old relay processing records`
        );
      }
    } catch (error) {
      logger.error("Error in relay processing cleanup job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🧹 Relay Processing Cleanup (Every 30 Minutes)", "failed", errorMsg);
      await logCriticalError(`Relay processing cleanup job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      relayProcessingCleanupRunning = false;
      relayProcessingCleanupStartTime = 0;
      logger.info(`Relay Processing Cleanup job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Run daily at midnight - User account check (blocked/deactivated accounts)
  cron.schedule("0 0 * * *", async () => {
    // Check if user account checks are enabled
    const USER_CHECK_ENABLED = process.env.USER_CHECK_ENABLED === "true";

    if (!USER_CHECK_ENABLED) {
      logger.info("⏭️ User account check is disabled (USER_CHECK_ENABLED=false), skipping");
      return;
    }

    // Prevent concurrent execution
    if (userAccountCheckRunning) {
      logger.warn("⚠️ User Account Check job already running, skipping this execution to prevent conflicts");
      return;
    }

    userAccountCheckRunning = true;
    userAccountCheckStartTime = Date.now();
    const startTime = userAccountCheckStartTime;
    const checkDate = new Date();

    logger.info("Running User Account Check job (daily check for blocked/deactivated accounts)");
    await logScheduledJob("🔍 User Account Check (Daily Status Verification)", "started");

    try {
      // Dynamic imports to avoid circular dependencies
      const { queryMany } = await import("../db");
      const {
        batchCheckUsers,
        calculateRetentionMetrics,
        saveDailyStatistics,
        generateDailyReport,
      } = await import("./services/userStatisticsService");
      const { archiveUser } = await import("./services/userArchiveService");
      const { deleteUser } = await import("./services/user");
      const { sendBotLog } = await import("../utils/auditLog");

      if (!botInstance) {
        throw new Error("Bot instance not available for user account checks");
      }

      // Fetch all active users (non-banned, has alias)
      const activeUsers = await queryMany<User>(
        `SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL`
      );

      const totalActiveUsers = activeUsers.length;
      logger.info(`[USER_CHECK] Found ${totalActiveUsers} active users to check`);

      // Batch check all users
      const checkSummary = await batchCheckUsers(botInstance.telegram, activeUsers);

      // Archive and delete blocked/deactivated users
      let archivedCount = 0;

      // Process blocked users
      for (const blocked of checkSummary.blockedUsers) {
        try {
          const archived = await archiveUser(blocked.userId, 'account_blocked_bot');
          if (archived) {
            await deleteUser(blocked.userId);
            archivedCount++;
            logger.info(`[USER_CHECK] Archived and deleted user ${blocked.alias} (blocked bot)`);
          }
          await delay(50); // Small delay between deletions
        } catch (error) {
          logger.error(`[USER_CHECK] Failed to archive blocked user ${blocked.userId}`, { error });
        }
      }

      // Process deactivated users
      for (const deactivated of checkSummary.deactivatedUsers) {
        try {
          const archived = await archiveUser(deactivated.userId, 'account_deactivated');
          if (archived) {
            await deleteUser(deactivated.userId);
            archivedCount++;
            logger.info(`[USER_CHECK] Archived and deleted user ${deactivated.alias} (deactivated account)`);
          }
          await delay(50); // Small delay between deletions
        } catch (error) {
          logger.error(`[USER_CHECK] Failed to archive deactivated user ${deactivated.userId}`, { error });
        }
      }

      // Calculate retention metrics
      const retentionMetrics = await calculateRetentionMetrics();

      // Prepare statistics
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

      // Save statistics to database
      await saveDailyStatistics(dailyStats);

      // Generate and send admin notification
      const report = generateDailyReport(dailyStats);
      await logScheduledJob(
        "🔍 User Account Check (Daily Status Verification)",
        "completed",
        `Checked ${checkSummary.totalChecked} users: ${checkSummary.blockedUsers.length} blocked bot, ${checkSummary.deactivatedUsers.length} deactivated, ${archivedCount} archived`
      );

      // Send detailed report to bot log topic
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
      userAccountCheckRunning = false;
      userAccountCheckStartTime = 0;
      logger.info(`User Account Check job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Maintenance mode: update notification messages and auto-end (run every 10 minutes)
  cron.schedule("*/10 * * * *", async () => {
    if (maintenanceUpdateRunning) {
      logger.warn("⚠️ Maintenance Update job already running, skipping this execution to prevent conflicts");
      return;
    }

    maintenanceUpdateRunning = true;
    maintenanceUpdateStartTime = Date.now();
    const startTime = maintenanceUpdateStartTime;

    try {
      const maintenanceMode = settingsManager.getMaintenanceMode();
      if (!maintenanceMode) {
        return; // No maintenance active, nothing to do
      }

      logger.info("Running Maintenance Update check (every 10 minutes)");

      const { getMaintenanceStatus, endMaintenance, updateMaintenanceMessages } =
        await import("./services/maintenanceService");

      const status = getMaintenanceStatus();

      // Check if maintenance should auto-end (end time passed)
      if (status.endTime && status.endTime <= new Date()) {
        logger.info("[Maintenance] End time passed, auto-disabling maintenance mode");

        // Auto-end with system as the actor (use 0 for system)
        await endMaintenance(0, "System (auto-end)");

        await logScheduledJob(
          "🛠️ Maintenance Auto-End (Every 10 Minutes)",
          "completed",
          "Maintenance period ended, automatically restored normal operation"
        );
        return;
      }

      // Update all user notification messages with current time remaining
      const updatedCount = await updateMaintenanceMessages();

      if (updatedCount > 0) {
        logger.info(`[Maintenance] Updated ${updatedCount} notification messages with remaining time`);
      }

    } catch (error) {
      logger.error("Error in maintenance update job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🛠️ Maintenance Update (Every 10 Minutes)", "failed", errorMsg);
      await logCriticalError(`Maintenance update job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      maintenanceUpdateRunning = false;
      maintenanceUpdateStartTime = 0;
      logger.debug(`Maintenance Update job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Send 12-hour quota warnings to users approaching deadline (run every 30 minutes)
  cron.schedule("15,45 * * * *", async () => {
    if (!settingsManager.getQuotaEnforcementEnabled()) {
      return;
    }

    if (quotaWarningRunning) {
      logger.warn("⚠️ Quota Warning job already running, skipping");
      return;
    }

    quotaWarningRunning = true;
    quotaWarningStartTime = Date.now();
    const startTime = quotaWarningStartTime;

    logger.info("Running Quota Warning check (every 30 minutes)");

    try {
      const {
        getUsersApproachingQuotaDeadline,
        createPendingQuotaWarning,
        getWeeklyQuotaForUser,
        updateQuotaWarningMessageId,
      } = await import("./services/quotaService");
      const { invalidateRecipientCache } = await import(
        "./services/user/recipientFilter"
      );
      const { sendMessageRateLimited } = await import("./services/rateLimit");
      const { Markup } = await import("telegraf");

      if (!botInstance) {
        logger.warn("Bot instance not set, skipping quota warning job");
        return;
      }

      const approachingUsers = await getUsersApproachingQuotaDeadline();

      if (approachingUsers.length === 0) {
        logger.debug("No users approaching quota deadline");
        return;
      }

      let warnedCount = 0;

      for (const user of approachingUsers) {
        try {
          const requiredQuota = getWeeklyQuotaForUser(user);
          const remaining = requiredQuota - user.weekly_media_count;
          const periodEnd = new Date(
            new Date(user.weekly_period_start!).getTime() +
              7 * 24 * 60 * 60 * 1000
          );

          // Create pending quota warning record (idempotent)
          const pendingWarning = await createPendingQuotaWarning(
            user.id,
            user.weekly_period_start!
          );

          // Skip if notification was already sent
          if (pendingWarning.notification_message_id) {
            continue;
          }

          // Send warning message with Acknowledge button
          const sentMessage = await sendMessageRateLimited(
            botInstance!.telegram,
            user.telegram_id,
            `⚠️ <b>Quota Warning - Action Required</b>\n\n` +
              `Your weekly media quota deadline is approaching!\n\n` +
              `📊 <b>Progress:</b> ${user.weekly_media_count}/${requiredQuota}\n` +
              `📉 <b>Still needed:</b> ${remaining} more media\n` +
              `⏰ <b>Deadline:</b> ${periodEnd.toLocaleString()}\n\n` +
              `<b>You will be removed from the lobby if you do not meet your quota.</b>\n\n` +
              `⚠️ <b>You cannot send or receive messages until you acknowledge this warning.</b>\n\n` +
              `After acknowledging, send photos or videos to the lobby to meet your requirement.`,
            {
              parse_mode: "HTML",
              reply_markup: Markup.inlineKeyboard([
                [
                  Markup.button.callback(
                    "✅ I Understand",
                    `quota_warning_ack:${pendingWarning.id}`
                  ),
                ],
              ]).reply_markup,
            }
          );

          // Store the sent message ID
          if (
            sentMessage &&
            typeof sentMessage === "object" &&
            "message_id" in sentMessage
          ) {
            await updateQuotaWarningMessageId(
              pendingWarning.id,
              (sentMessage as any).message_id
            );
          }

          warnedCount++;
          await delay(100);
        } catch (error) {
          logger.error(`Failed to send quota warning to user ${user.id}`, {
            error,
          });
        }
      }

      if (warnedCount > 0) {
        invalidateRecipientCache();
        logger.info(`Sent ${warnedCount} quota deadline warnings`);

        await logScheduledJob(
          "⚠️ Quota Deadline Warnings (Every 30 Minutes)",
          "completed",
          `Warned ${warnedCount} user${warnedCount !== 1 ? "s" : ""} approaching quota deadline`
        );
      }
    } catch (error) {
      logger.error("Error in quota warning job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob(
        "⚠️ Quota Deadline Warnings (Every 30 Minutes)",
        "failed",
        errorMsg
      );
      await logCriticalError(`Quota warning job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      quotaWarningRunning = false;
      quotaWarningStartTime = 0;
      logger.info(
        `Quota Warning job completed in ${Date.now() - startTime}ms`
      );
    }
  });

  // Invitation expiry: expire overdue invitation codes (run every hour at minute 30)
  let invitationExpiryRunning = false;
  cron.schedule("30 * * * *", async () => {
    if (invitationExpiryRunning) {
      logger.warn("⚠️ Invitation Expiry job already running, skipping");
      return;
    }

    invitationExpiryRunning = true;
    try {
      const { expireOverdueInvitations } = await import("./services/invitationService");
      const expiredCount = await expireOverdueInvitations();
      if (expiredCount > 0) {
        logger.info(`Expired ${expiredCount} overdue invitation(s)`);
      }
    } catch (error) {
      logger.error("Error in invitation expiry job", { error });
    } finally {
      invitationExpiryRunning = false;
    }
  });

  // Scheduled announcements: check for due announcements every minute
  cron.schedule("* * * * *", async () => {
    if (scheduledAnnouncementRunning) {
      logger.warn("⚠️ Scheduled Announcement job already running, skipping");
      return;
    }

    scheduledAnnouncementRunning = true;
    scheduledAnnouncementStartTime = Date.now();

    try {
      const {
        getDueAnnouncements,
        markAnnouncementSent,
        markAnnouncementFailed,
      } = await import("./services/scheduledAnnouncementService");
      const { enqueueAdminOpsJob } = await import("../queue");

      const dueAnnouncements = await getDueAnnouncements();

      if (dueAnnouncements.length === 0) return;

      for (const ann of dueAnnouncements) {
        try {
          const result = await enqueueAdminOpsJob({
            adminUserId: ann.created_by_user_id ?? 0,
            adminChatId: ann.created_by_telegram_id ?? 0,
            adminAlias: ann.created_by_alias ?? "Scheduled",
            operation: "announce",
            data: { announcement: ann.message },
            createdAt: Date.now(),
          });

          if (result.success) {
            await markAnnouncementSent(ann.id, result.jobId!);
            logger.info(
              `📢 Scheduled announcement ${ann.id} enqueued (job: ${result.jobId})`
            );
          } else {
            await markAnnouncementFailed(
              ann.id,
              result.error || "Failed to enqueue"
            );
          }
        } catch (error) {
          const errorMsg =
            error instanceof Error ? error.message : String(error);
          await markAnnouncementFailed(ann.id, errorMsg);
          logger.error(`Failed to process scheduled announcement ${ann.id}`, {
            error,
          });
        }
      }

      await logScheduledJob(
        "📢 Scheduled Announcements (Every Minute)",
        "completed",
        `Enqueued ${dueAnnouncements.length} scheduled announcement(s)`
      );
    } catch (error) {
      logger.error("Error in scheduled announcement job", { error });
    } finally {
      scheduledAnnouncementRunning = false;
      scheduledAnnouncementStartTime = 0;
    }
  });

  logger.info("✅ All automated maintenance jobs scheduled successfully");
}
