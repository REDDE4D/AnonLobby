// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// Deactivation check — reads .env directly before dotenv loads
import { readFileSync } from 'fs';
import { join } from 'path';
try {
  const envContent = readFileSync(join(__dirname, '../.env'), 'utf-8');
  if (/^BOT_DEACTIVATED=true$/m.test(envContent)) {
    console.error('[Worker] Bot is deactivated. Remove BOT_DEACTIVATED from .env or activate via dashboard to start.');
    process.exit(0);
  }
} catch {
  // .env not found, proceed normally
}

/**
 * Relay Worker Entry Point
 *
 * Standalone Node.js process that consumes relay jobs from the BullMQ queue.
 * This worker processes message relay operations independently from the main bot,
 * allowing the bot to stay responsive during bulk relay operations.
 *
 * Start with: npm run start:worker (production) or npm run dev:worker (development)
 */

import { Worker } from "bullmq";
import { QueueNames } from "../queue/queueNames";
import { RelayJobData, MediaGroupRelayJobData, AdminOpsJobData, ApprovalOpsJobData, RatingUpdateJobData, BackupInviteJobData, MessageMappingPersistJobData, ArchiveDeliveryJobData, FederationFanoutJobData, PerceptualHashJobData } from "../queue/jobSchemas";
import { defaultWorkerOptions, waitForRedis } from "../queue/queueConfig";
import { processRelayJob } from "./processors/relayJobProcessor";
import { processMediaGroupJob } from "./processors/mediaGroupJobProcessor";
import { processAdminOpsJob } from "./processors/admin";
import { processApprovalOpsJob } from "./processors/approvalOpsJobProcessor";
import { processRatingUpdateJob } from "./processors/ratingUpdateJobProcessor";
import { processBackupInviteOperation } from "./processors/backupInviteProcessor";
import { processMessageMappingPersistJob } from "./processors/messageMappingPersistProcessor";
import { processArchiveDeliveryJob } from "./processors/archiveDeliveryProcessor";
import { processFederationFanoutJob } from "./processors/federationFanoutJobProcessor";
import { processPerceptualHashJob } from "./processors/perceptualHashJobProcessor";
import { closeWorkerBotClient } from "./shared/botClient";
import { closePool } from "../db/pool";
import { logger } from "../utils/logger";
import { isContainerRestartEnabled, subscribeToWorkerRestart } from "../utils/containerRestart";
import { settingsManager } from "../utils/settingsManager";
import { closeLockClient } from "../utils/redisLock";
import { closeBlockedCacheClient } from "../utils/blockedUsersCache";
import { closeMappingCacheClient } from "../utils/messageMappingCache";
import { refreshSettings as refreshCrosspostSettings } from "../bot/services/crosspostService";

/**
 * Worker instances
 */
let relayWorker: Worker<RelayJobData> | null = null;
let mediaGroupWorker: Worker<MediaGroupRelayJobData> | null = null;
let adminOpsWorker: Worker<AdminOpsJobData> | null = null;
let approvalOpsWorker: Worker<ApprovalOpsJobData> | null = null;
let ratingUpdateWorker: Worker<RatingUpdateJobData> | null = null;
let backupInviteWorker: Worker<BackupInviteJobData> | null = null;
let messageMappingPersistWorker: Worker<MessageMappingPersistJobData> | null = null;
let archiveDeliveryWorker: Worker<ArchiveDeliveryJobData> | null = null;
let federationFanoutWorker: Worker<FederationFanoutJobData> | null = null;
let perceptualHashWorker: Worker<PerceptualHashJobData> | null = null;

/**
 * Graceful shutdown flag
 */
let isShuttingDown = false;
let restartSubscriber: Awaited<ReturnType<typeof subscribeToWorkerRestart>> | undefined;

/**
 * Background interval handles captured so they can be cleared on shutdown.
 * Uncleared intervals keep the event loop alive and block process.exit.
 */
let crosspostRefreshInterval: NodeJS.Timeout | null = null;

/**
 * Start the relay worker
 */
async function startWorker() {
  logger.info("[RELAY_WORKER] Starting relay worker...");

  try {
    // Wait for Redis to be available (handles startup order after reboot)
    await waitForRedis();

    // Initialize settings manager
    logger.info("[RELAY_WORKER] Initializing settings manager...");
    await settingsManager.initialize();

    // Initialize role cache (custom roles system)
    const { roleCache } = await import("../bot/services/roleService");
    await roleCache.initialize();
    roleCache.startAutoRefresh(5 * 60 * 1000);
    logger.info("[RELAY_WORKER] Role cache initialized");

    // Initialize recipient cache invalidation bus (cross-process invalidation via Redis pub/sub)
    const { initializeRecipientCacheBus } = await import(
      "../bot/services/user/recipientCacheBus"
    );
    const { applyRecipientCacheInvalidationMessage } = await import(
      "../bot/services/user/recipientFilter"
    );
    await initializeRecipientCacheBus(applyRecipientCacheInvalidationMessage);
    logger.info("[RELAY_WORKER] Recipient cache bus initialized");

    // Initialize crosspost settings from dashboard
    try {
      await refreshCrosspostSettings(true);
      logger.info("[RELAY_WORKER] Crosspost settings initialized");
    } catch (error) {
      logger.warn("[RELAY_WORKER] Failed to initialize crosspost settings (will retry periodically)", { error });
    }

    // Periodically refresh crosspost settings (every 5 minutes)
    crosspostRefreshInterval = setInterval(async () => {
      try {
        await refreshCrosspostSettings();
      } catch (error) {
        logger.warn("[RELAY_WORKER] Failed to refresh crosspost settings", { error });
      }
    }, 5 * 60 * 1000);

    // Apply log level from settings
    const logLevel = settingsManager.getLogLevel();
    logger.level = logLevel;
    logger.info(`[RELAY_WORKER] Log level set to: ${logLevel}`);

    // Create BullMQ Worker for relay queue (single messages)
    relayWorker = new Worker<RelayJobData>(
      QueueNames.RELAY,
      async (job, token) => {
        await processRelayJob(job, token);
      },
      defaultWorkerOptions
    );

    // Create BullMQ Worker for media group relay queue
    mediaGroupWorker = new Worker<MediaGroupRelayJobData>(
      QueueNames.MEDIA_GROUP_RELAY,
      async (job, token) => {
        await processMediaGroupJob(job, token);
      },
      defaultWorkerOptions
    );

    // Create BullMQ Worker for admin operations queue
    adminOpsWorker = new Worker<AdminOpsJobData>(
      QueueNames.ADMIN_OPS,
      async (job) => {
        await processAdminOpsJob(job);
      },
      defaultWorkerOptions
    );

    // Create BullMQ Worker for approval operations queue
    approvalOpsWorker = new Worker<ApprovalOpsJobData>(
      QueueNames.APPROVAL_OPS,
      async (job) => {
        await processApprovalOpsJob(job);
      },
      defaultWorkerOptions
    );

    // Create BullMQ Worker for rating update operations queue
    ratingUpdateWorker = new Worker<RatingUpdateJobData>(
      QueueNames.RATING_UPDATE,
      async (job) => {
        await processRatingUpdateJob(job);
      },
      defaultWorkerOptions
    );

    // Create BullMQ Worker for backup invite operations queue
    backupInviteWorker = new Worker<BackupInviteJobData>(
      QueueNames.BACKUP_INVITE,
      async (job) => {
        await processBackupInviteOperation(job);
      },
      defaultWorkerOptions
    );

    // Create BullMQ Worker for message mapping persistence queue
    // Low concurrency (1) to allow natural batching and reduce DB load
    messageMappingPersistWorker = new Worker<MessageMappingPersistJobData>(
      QueueNames.MESSAGE_MAPPING_PERSIST,
      async (job) => {
        await processMessageMappingPersistJob(job);
      },
      {
        ...defaultWorkerOptions,
        concurrency: 1, // Single worker for batching efficiency
      }
    );

    // Create BullMQ Worker for archive delivery queue
    // Low concurrency (1) since ZIP creation is I/O heavy
    // Longer lock duration (30 min) for large archives
    archiveDeliveryWorker = new Worker<ArchiveDeliveryJobData>(
      QueueNames.ARCHIVE_DELIVERY,
      async (job) => {
        await processArchiveDeliveryJob(job);
      },
      {
        ...defaultWorkerOptions,
        concurrency: 1,
        lockDuration: 30 * 60 * 1000, // 30 minutes
      }
    );

    // Create BullMQ Worker for federation fanout queue (synced-relay mode)
    // Higher concurrency (4) since jobs are independent bot-to-bot sends
    federationFanoutWorker = new Worker<FederationFanoutJobData>(
      QueueNames.FEDERATION_FANOUT,
      async (job) => {
        await processFederationFanoutJob(job);
      },
      {
        ...defaultWorkerOptions,
        concurrency: 4,
      }
    );

    // Create BullMQ Worker for perceptual-hash compute queue
    // Concurrency 2: image hashing is CPU-light (~100-300ms) and I/O-bound on download.
    // lockDuration 60s: generous headroom over the ~5s p99 expected runtime.
    perceptualHashWorker = new Worker<PerceptualHashJobData>(
      QueueNames.PERCEPTUAL_HASH,
      async (job) => {
        await processPerceptualHashJob(job);
      },
      {
        ...defaultWorkerOptions,
        concurrency: 2,
        lockDuration: 60 * 1000, // 60 seconds
      }
    );

    // Set up event handlers for relay worker
    relayWorker.on("completed", (job) => {
      logger.info(
        `[RELAY_WORKER] Job ${job.id} completed successfully (user ${job.data.userId})`
      );
    });

    relayWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[RELAY_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userId}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[RELAY_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    relayWorker.on("error", (error) => {
      logger.error(`[RELAY_WORKER] Worker error: ${error.message}`, { error });
    });

    relayWorker.on("active", (job) => {
      logger.debug(
        `[RELAY_WORKER] Processing job ${job.id} (user ${job.data.userId}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    relayWorker.on("stalled", (jobId) => {
      logger.warn(`[RELAY_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for media group worker
    mediaGroupWorker.on("completed", (job) => {
      logger.info(
        `[MEDIA_GROUP_WORKER] Job ${job.id} completed successfully (user ${job.data.userId}, ${job.data.messageIds.length} items)`
      );
    });

    mediaGroupWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[MEDIA_GROUP_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userId}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[MEDIA_GROUP_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    mediaGroupWorker.on("error", (error) => {
      logger.error(`[MEDIA_GROUP_WORKER] Worker error: ${error.message}`, { error });
    });

    mediaGroupWorker.on("active", (job) => {
      logger.debug(
        `[MEDIA_GROUP_WORKER] Processing job ${job.id} (user ${job.data.userId}, ${job.data.messageIds.length} items, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    mediaGroupWorker.on("stalled", (jobId) => {
      logger.warn(`[MEDIA_GROUP_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for admin ops worker
    adminOpsWorker.on("completed", (job) => {
      logger.info(
        `[ADMIN_OPS_WORKER] Job ${job.id} completed successfully (admin ${job.data.adminAlias}, operation: ${job.data.operation})`
      );
    });

    adminOpsWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[ADMIN_OPS_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (admin ${job.data.adminAlias}, operation: ${job.data.operation}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[ADMIN_OPS_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    adminOpsWorker.on("error", (error) => {
      logger.error(`[ADMIN_OPS_WORKER] Worker error: ${error.message}`, { error });
    });

    adminOpsWorker.on("active", (job) => {
      logger.debug(
        `[ADMIN_OPS_WORKER] Processing job ${job.id} (admin ${job.data.adminAlias}, operation: ${job.data.operation}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    adminOpsWorker.on("stalled", (jobId) => {
      logger.warn(`[ADMIN_OPS_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for approval ops worker
    approvalOpsWorker.on("completed", (job) => {
      logger.info(
        `[APPROVAL_OPS_WORKER] Job ${job.id} completed successfully (user ${job.data.userAlias}, operation: ${job.data.operation})`
      );
    });

    approvalOpsWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[APPROVAL_OPS_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userAlias}, operation: ${job.data.operation}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[APPROVAL_OPS_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    approvalOpsWorker.on("error", (error) => {
      logger.error(`[APPROVAL_OPS_WORKER] Worker error: ${error.message}`, { error });
    });

    approvalOpsWorker.on("active", (job) => {
      logger.debug(
        `[APPROVAL_OPS_WORKER] Processing job ${job.id} (user ${job.data.userAlias}, operation: ${job.data.operation}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    approvalOpsWorker.on("stalled", (jobId) => {
      logger.warn(`[APPROVAL_OPS_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for rating update worker
    ratingUpdateWorker.on("completed", (job) => {
      logger.info(
        `[RATING_UPDATE_WORKER] Job ${job.id} completed successfully (message ${job.data.messageId}, ${job.data.ratingType} by user ${job.data.raterUserId})`
      );
    });

    ratingUpdateWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[RATING_UPDATE_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (message ${job.data.messageId}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[RATING_UPDATE_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    ratingUpdateWorker.on("error", (error) => {
      logger.error(`[RATING_UPDATE_WORKER] Worker error: ${error.message}`, { error });
    });

    ratingUpdateWorker.on("active", (job) => {
      logger.debug(
        `[RATING_UPDATE_WORKER] Processing job ${job.id} (message ${job.data.messageId}, ${job.data.ratingType}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    ratingUpdateWorker.on("stalled", (jobId) => {
      logger.warn(`[RATING_UPDATE_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for backup invite worker
    backupInviteWorker.on("completed", (job) => {
      logger.info(
        `[BACKUP_INVITE_WORKER] Job ${job.id} completed successfully (user ${job.data.userAlias}, rep: ${job.data.userReputation})`
      );
    });

    backupInviteWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[BACKUP_INVITE_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userAlias}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[BACKUP_INVITE_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    backupInviteWorker.on("error", (error) => {
      logger.error(`[BACKUP_INVITE_WORKER] Worker error: ${error.message}`, { error });
    });

    backupInviteWorker.on("active", (job) => {
      logger.debug(
        `[BACKUP_INVITE_WORKER] Processing job ${job.id} (user ${job.data.userAlias}, rep: ${job.data.userReputation}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    backupInviteWorker.on("stalled", (jobId) => {
      logger.warn(`[BACKUP_INVITE_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for message mapping persist worker
    messageMappingPersistWorker.on("completed", (job) => {
      logger.debug(
        `[MAPPING_PERSIST_WORKER] Job ${job.id} completed successfully (${job.data.mappings.length} mappings)`
      );
    });

    messageMappingPersistWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[MAPPING_PERSIST_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (${job.data.mappings.length} mappings): ${error.message}`,
          { error }
        );
      } else {
        logger.error(`[MAPPING_PERSIST_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    messageMappingPersistWorker.on("error", (error) => {
      logger.error(`[MAPPING_PERSIST_WORKER] Worker error: ${error.message}`, { error });
    });

    messageMappingPersistWorker.on("active", (job) => {
      logger.debug(
        `[MAPPING_PERSIST_WORKER] Processing job ${job.id} (${job.data.mappings.length} mappings, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    messageMappingPersistWorker.on("stalled", (jobId) => {
      logger.warn(`[MAPPING_PERSIST_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for archive delivery worker
    archiveDeliveryWorker.on("completed", (job) => {
      logger.info(
        `[ARCHIVE_DELIVERY_WORKER] Job ${job.id} completed successfully (user ${job.data.userAlias}, purchase ${job.data.purchaseId})`
      );
    });

    archiveDeliveryWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[ARCHIVE_DELIVERY_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userAlias}, purchase ${job.data.purchaseId}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[ARCHIVE_DELIVERY_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    archiveDeliveryWorker.on("error", (error) => {
      logger.error(`[ARCHIVE_DELIVERY_WORKER] Worker error: ${error.message}`, { error });
    });

    archiveDeliveryWorker.on("active", (job) => {
      logger.info(
        `[ARCHIVE_DELIVERY_WORKER] Processing job ${job.id} (user ${job.data.userAlias}, purchase ${job.data.purchaseId}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    archiveDeliveryWorker.on("stalled", (jobId) => {
      logger.warn(`[ARCHIVE_DELIVERY_WORKER] Job ${jobId} stalled (timeout)`);
    });

    // Set up event handlers for federation fanout worker
    federationFanoutWorker.on("completed", (job) => {
      logger.debug(
        `[FANOUT_WORKER] Job ${job.id} completed (peer: ${job.data.peerBotId}, origin: ${job.data.originMessageId})`
      );
    });

    federationFanoutWorker.on("failed", (job, error) => {
      if (job) {
        logger.error(
          `[FANOUT_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (peer: ${job.data.peerBotId}): ${error.message}`,
          { error, jobData: job.data }
        );
      } else {
        logger.error(`[FANOUT_WORKER] Job failed: ${error.message}`, { error });
      }
    });

    federationFanoutWorker.on("error", (error) => {
      logger.error(`[FANOUT_WORKER] Worker error: ${error.message}`, { error });
    });

    federationFanoutWorker.on("active", (job) => {
      logger.debug(
        `[FANOUT_WORKER] Processing job ${job.id} (peer: ${job.data.peerBotId}, origin: ${job.data.originMessageId}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`
      );
    });

    federationFanoutWorker.on("stalled", (jobId) => {
      logger.warn(`[FANOUT_WORKER] Job ${jobId} stalled (timeout)`);
    });

    if (isContainerRestartEnabled()) {
      try {
        restartSubscriber = await subscribeToWorkerRestart(() => {
          void shutdown("Telegram restart request");
        });
      } catch (error) {
        logger.warn("[RELAY_WORKER] Could not listen for Telegram restart requests", { error });
      }
    }

    logger.info(
      `[RELAY_WORKER] Workers started successfully (concurrency: ${defaultWorkerOptions.concurrency})`
    );
  } catch (error) {
    logger.error(
      `[RELAY_WORKER] Failed to start worker: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    process.exit(1);
  }
}

/**
 * Graceful shutdown
 */
async function shutdown(signal: string) {
  if (isShuttingDown) {
    logger.warn(`[RELAY_WORKER] Already shutting down, ignoring ${signal}`);
    return;
  }

  isShuttingDown = true;
  restartSubscriber?.disconnect();
  logger.info(`[RELAY_WORKER] Received ${signal}, starting graceful shutdown...`);

  try {
    // Stop background intervals so they don't keep the event loop alive after workers close.
    if (crosspostRefreshInterval) {
      clearInterval(crosspostRefreshInterval);
      crosspostRefreshInterval = null;
    }
    try {
      const { stopRateLimitWatchdog } = await import(
        "../bot/services/rateLimit/telegramRateLimit"
      );
      stopRateLimitWatchdog();
    } catch (error) {
      logger.warn("[RELAY_WORKER] Failed to stop rate limit watchdog", { error });
    }

    // Note: settingsManager.stop() may not exist in all versions
    // If it doesn't exist, the auto-refresh will stop when process exits
    logger.info("[RELAY_WORKER] Stopping settings auto-refresh...");
    if (typeof (settingsManager as any).stop === 'function') {
      await (settingsManager as any).stop();
    }

    // Close workers (waits for active jobs to complete)
    if (relayWorker) {
      logger.info("[RELAY_WORKER] Closing relay worker (waiting for active jobs)...");
      await relayWorker.close();
      logger.info("[RELAY_WORKER] Relay worker closed");
    }

    if (mediaGroupWorker) {
      logger.info("[MEDIA_GROUP_WORKER] Closing media group worker (waiting for active jobs)...");
      await mediaGroupWorker.close();
      logger.info("[MEDIA_GROUP_WORKER] Media group worker closed");
    }

    if (adminOpsWorker) {
      logger.info("[ADMIN_OPS_WORKER] Closing admin ops worker (waiting for active jobs)...");
      await adminOpsWorker.close();
      logger.info("[ADMIN_OPS_WORKER] Admin ops worker closed");
    }

    if (approvalOpsWorker) {
      logger.info("[APPROVAL_OPS_WORKER] Closing approval ops worker (waiting for active jobs)...");
      await approvalOpsWorker.close();
      logger.info("[APPROVAL_OPS_WORKER] Approval ops worker closed");
    }

    if (ratingUpdateWorker) {
      logger.info("[RATING_UPDATE_WORKER] Closing rating update worker (waiting for active jobs)...");
      await ratingUpdateWorker.close();
      logger.info("[RATING_UPDATE_WORKER] Rating update worker closed");
    }

    if (backupInviteWorker) {
      logger.info("[BACKUP_INVITE_WORKER] Closing backup invite worker (waiting for active jobs)...");
      await backupInviteWorker.close();
      logger.info("[BACKUP_INVITE_WORKER] Backup invite worker closed");
    }

    if (messageMappingPersistWorker) {
      logger.info("[MAPPING_PERSIST_WORKER] Closing message mapping persist worker (waiting for active jobs)...");
      await messageMappingPersistWorker.close();
      logger.info("[MAPPING_PERSIST_WORKER] Message mapping persist worker closed");
    }

    if (archiveDeliveryWorker) {
      logger.info("[ARCHIVE_DELIVERY_WORKER] Closing archive delivery worker (waiting for active jobs)...");
      await archiveDeliveryWorker.close();
      logger.info("[ARCHIVE_DELIVERY_WORKER] Archive delivery worker closed");
    }

    if (federationFanoutWorker) {
      logger.info("[FANOUT_WORKER] Closing federation fanout worker (waiting for active jobs)...");
      await federationFanoutWorker.close();
      logger.info("[FANOUT_WORKER] Federation fanout worker closed");
    }

    if (perceptualHashWorker) {
      logger.info("[PERCEPTUAL_HASH_WORKER] Closing perceptual hash worker (waiting for active jobs)...");
      await perceptualHashWorker.close();
      logger.info("[PERCEPTUAL_HASH_WORKER] Perceptual hash worker closed");
    }

    // Close Redis clients
    logger.info("[RELAY_WORKER] Closing Redis lock client...");
    await closeLockClient();
    logger.info("[RELAY_WORKER] Closing global Telegram rate limiter client...");
    const { closeGlobalTelegramRateLimit } = await import(
      "../bot/services/rateLimit/globalTelegramRateLimit"
    );
    await closeGlobalTelegramRateLimit();
    logger.info("[RELAY_WORKER] Closing blocked users cache client...");
    await closeBlockedCacheClient();
    logger.info("[RELAY_WORKER] Closing message mapping cache client...");
    await closeMappingCacheClient();
    logger.info("[RELAY_WORKER] Closing recipient cache bus...");
    const { shutdownRecipientCacheBus } = await import(
      "../bot/services/user/recipientCacheBus"
    );
    await shutdownRecipientCacheBus();

    // Close bot client
    logger.info("[RELAY_WORKER] Closing bot client...");
    await closeWorkerBotClient();

    // Close database pool
    logger.info("[RELAY_WORKER] Closing database pool...");
    await closePool();

    logger.info("[RELAY_WORKER] Graceful shutdown complete");
    process.exit(0);
  } catch (error) {
    logger.error(
      `[RELAY_WORKER] Error during shutdown: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    process.exit(1);
  }
}

/**
 * Handle uncaught errors
 */
process.on("unhandledRejection", (reason, promise) => {
  logger.error("[RELAY_WORKER] Unhandled Rejection:", {
    reason,
    promise,
  });
});

process.on("uncaughtException", (error) => {
  logger.error(
    `[RELAY_WORKER] Uncaught Exception: ${error.message}`,
    {
      error,
      stack: error.stack,
    }
  );
  // Exit on uncaught exception (let process manager restart)
  process.exit(1);
});

/**
 * Handle shutdown signals
 */
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

/**
 * Start the worker
 */
startWorker().catch((error) => {
  logger.error(
    `[RELAY_WORKER] Fatal error starting worker: ${
      error instanceof Error ? error.message : String(error)
    }`,
    { error }
  );
  process.exit(1);
});
