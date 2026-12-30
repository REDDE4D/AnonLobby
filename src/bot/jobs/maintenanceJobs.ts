// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Maintenance Jobs
 * Cron jobs for database cleanup, message mapping cleanup, relay processing,
 * poll maintenance, and maintenance mode updates
 */

import cron from "node-cron";
import { settingsManager } from "../../utils/settingsManager";
import { logger } from "../../utils/logger";
import * as dynamicSettings from "../../utils/dynamicSettings";
import {
  logScheduledJob,
  logCriticalError,
} from "../../utils/auditLog";
import { jobMutex } from "./jobMutex";

export function setupMaintenanceJobs(): void {
  // Clean up old topic messages from database (run every 6 hours)
  cron.schedule("0 */6 * * *", async () => {
    if (!jobMutex.tryAcquire("Database Maintenance")) return;
    const startTime = jobMutex.getStartTime("Database Maintenance");

    logger.info("Running Database Maintenance job (clean old admin messages)");
    await logScheduledJob("🗄️ Database Maintenance (Clean Old Admin Messages)", "started");

    try {
      const { cleanupOldTopicMessages } = await import("../../db");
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
      jobMutex.release("Database Maintenance");
      logger.info(`Database Maintenance job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Poll maintenance: auto-close expired polls and auto-repost active polls (run every 5 minutes)
  cron.schedule("*/5 * * * *", async () => {
    if (!jobMutex.tryAcquire("Poll Maintenance")) return;
    const startTime = jobMutex.getStartTime("Poll Maintenance");

    logger.info("Running Poll Maintenance check (every 5 minutes)");

    try {
      const { getExpiredActivePolls, closePoll, getPollsDueForRepost } = await import("../services/pollService");
      const { enqueueAdminOpsJob } = await import("../../queue");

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
      jobMutex.release("Poll Maintenance");
      logger.info(`Poll Maintenance job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Clean up old message mappings (run every 6 hours)
  cron.schedule("0 */6 * * *", async () => {
    if (!jobMutex.tryAcquire("Message Mapping Cleanup")) return;
    const startTime = jobMutex.getStartTime("Message Mapping Cleanup");

    logger.info("Running Message Mapping Cleanup job (clean old relayed_messages)");
    await logScheduledJob("🗄️ Message Mapping Cleanup (Clean Old Message Mappings)", "started");

    try {
      const { query } = await import("../../db");
      const retentionDays = dynamicSettings.getMessageMappingRetentionDays();
      // Bound retentionDays defensively — used in INTERVAL literal below.
      const safeDays = Math.max(1, Math.min(3650, Math.floor(Number(retentionDays) || 30)));

      // Delete in batches to avoid long-running locks on the relayed_messages table,
      // which is on the hot path for reply/reaction lookups.
      const BATCH_SIZE = 10000;
      const MAX_BATCHES = 200; // safety cap: 2M rows per run
      let deletedCount = 0;
      let batch = 0;

      while (batch < MAX_BATCHES) {
        const result = await query(
          `DELETE FROM relayed_messages
           WHERE id IN (
             SELECT id FROM relayed_messages
             WHERE created_at < NOW() - INTERVAL '${safeDays} days'
             LIMIT $1
           )`,
          [BATCH_SIZE]
        );
        const rows = result.rowCount || 0;
        deletedCount += rows;
        batch++;
        if (rows < BATCH_SIZE) break;
      }

      if (deletedCount > 0) {
        logger.info(
          `Cleaned up ${deletedCount} old message mapping records (>${safeDays} days old) in ${batch} batches`
        );
      }

      await logScheduledJob(
        "🗄️ Message Mapping Cleanup (Clean Old Message Mappings)",
        "completed",
        `Removed ${deletedCount} old message mappings (older than ${safeDays} days)`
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
      jobMutex.release("Message Mapping Cleanup");
      logger.info(`Message Mapping Cleanup job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Clean up old federation inbox dedup records (run every 6 hours, retain 24 hours)
  cron.schedule("0 */6 * * *", async () => {
    if (!jobMutex.tryAcquire("Federation Inbox Dedup Cleanup")) return;
    const startTime = jobMutex.getStartTime("Federation Inbox Dedup Cleanup");

    logger.info("Running Federation Inbox Dedup Cleanup job");

    try {
      const { query } = await import("../../db");
      const result = await query(
        `DELETE FROM federation_inbox_dedup
         WHERE received_at < NOW() - INTERVAL '24 hours'`
      );
      const deletedCount = result.rowCount || 0;
      if (deletedCount > 0) {
        logger.info(`Cleaned up ${deletedCount} old federation inbox dedup records`);
      }
    } catch (error) {
      logger.error("Error in federation inbox dedup cleanup job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logCriticalError(`Federation inbox dedup cleanup job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("Federation Inbox Dedup Cleanup");
      logger.info(`Federation Inbox Dedup Cleanup job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Cleanup stuck relay processing locks (run every 30 minutes)
  cron.schedule("*/30 * * * *", async () => {
    if (!jobMutex.tryAcquire("Relay Processing Cleanup")) return;
    const startTime = jobMutex.getStartTime("Relay Processing Cleanup");

    logger.info("Running Relay Processing Cleanup (every 30 minutes)");

    try {
      const { query } = await import("../../db");

      const deleteResult = await query(
        `DELETE FROM relay_processing
         WHERE completed_at IS NOT NULL
         AND completed_at < NOW() - INTERVAL '1 hour'`
      );

      const deletedCount = deleteResult.rowCount || 0;
      if (deletedCount > 0) {
        logger.info(`[RELAY_CLEANUP] Cleaned up ${deletedCount} old relay processing records`);
      }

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
      jobMutex.release("Relay Processing Cleanup");
      logger.info(`Relay Processing Cleanup job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Maintenance mode: update notification messages and auto-end (run every 10 minutes)
  cron.schedule("*/10 * * * *", async () => {
    if (!jobMutex.tryAcquire("Maintenance Update")) return;
    const startTime = jobMutex.getStartTime("Maintenance Update");

    try {
      const maintenanceMode = settingsManager.getMaintenanceMode();
      if (!maintenanceMode) {
        return;
      }

      logger.info("Running Maintenance Update check (every 10 minutes)");

      const { getMaintenanceStatus, endMaintenance, updateMaintenanceMessages } =
        await import("../services/maintenanceService");

      const status = getMaintenanceStatus();

      if (status.endTime && status.endTime <= new Date()) {
        logger.info("[Maintenance] End time passed, auto-disabling maintenance mode");

        await endMaintenance(0, "System (auto-end)");

        await logScheduledJob(
          "🛠️ Maintenance Auto-End (Every 10 Minutes)",
          "completed",
          "Maintenance period ended, automatically restored normal operation"
        );
        return;
      }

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
      jobMutex.release("Maintenance Update");
      logger.debug(`Maintenance Update job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Sweep expired dispute candidates every hour at :15
  cron.schedule("15 * * * *", async () => {
    if (!jobMutex.tryAcquire("Dispute Candidate Sweep")) return;
    const startTime = jobMutex.getStartTime("Dispute Candidate Sweep");
    logger.info("Running Dispute Candidate Sweep");
    await logScheduledJob("🧹 Dispute Candidate Sweep", "started");
    try {
      const { sweepExpiredCandidates } = await import(
        "../services/disputeService"
      );
      const n = await sweepExpiredCandidates();
      await logScheduledJob(
        "🧹 Dispute Candidate Sweep",
        "completed",
        `Removed ${n} expired dispute candidate(s)`
      );
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      logger.error("Dispute candidate sweep failed", { error });
      await logScheduledJob("🧹 Dispute Candidate Sweep", "failed", errorMsg);
      await logCriticalError(`Dispute candidate sweep failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      jobMutex.release("Dispute Candidate Sweep");
      logger.debug(`Dispute Candidate Sweep job completed in ${Date.now() - startTime}ms`);
    }
  });
}
