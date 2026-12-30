// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Queue lifecycle + stats: aggregate counts, cleanup, per-user/per-message
 * cancellation, and graceful shutdown.
 */

import { logger } from "../utils/logger";
import {
  relayQueue,
  mediaGroupRelayQueue,
  adminOpsQueue,
  approvalOpsQueue,
  ratingUpdateQueue,
  backupInviteQueue,
  messageMappingPersistQueue,
  archiveDeliveryQueue,
  federationFanoutQueue,
} from "./queues";

/**
 * Queue statistics
 */
export interface QueueStats {
  relay: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
  mediaGroup: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
  adminOps: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
  approvalOps: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
  ratingUpdate: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
  backupInvite: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
  archiveDelivery: {
    waiting: number;
    active: number;
    completed: number;
    failed: number;
  };
}

/**
 * Get queue statistics
 *
 * @returns QueueStats with counts for all queues
 */
export async function getQueueStats(): Promise<QueueStats> {
  try {
    const [relayWaiting, relayActive, relayCompleted, relayFailed] =
      await Promise.all([
        relayQueue.getWaitingCount(),
        relayQueue.getActiveCount(),
        relayQueue.getCompletedCount(),
        relayQueue.getFailedCount(),
      ]);

    const [
      mediaGroupWaiting,
      mediaGroupActive,
      mediaGroupCompleted,
      mediaGroupFailed,
    ] = await Promise.all([
      mediaGroupRelayQueue.getWaitingCount(),
      mediaGroupRelayQueue.getActiveCount(),
      mediaGroupRelayQueue.getCompletedCount(),
      mediaGroupRelayQueue.getFailedCount(),
    ]);

    const [
      adminOpsWaiting,
      adminOpsActive,
      adminOpsCompleted,
      adminOpsFailed,
    ] = await Promise.all([
      adminOpsQueue.getWaitingCount(),
      adminOpsQueue.getActiveCount(),
      adminOpsQueue.getCompletedCount(),
      adminOpsQueue.getFailedCount(),
    ]);

    const [
      approvalOpsWaiting,
      approvalOpsActive,
      approvalOpsCompleted,
      approvalOpsFailed,
    ] = await Promise.all([
      approvalOpsQueue.getWaitingCount(),
      approvalOpsQueue.getActiveCount(),
      approvalOpsQueue.getCompletedCount(),
      approvalOpsQueue.getFailedCount(),
    ]);

    const [
      ratingUpdateWaiting,
      ratingUpdateActive,
      ratingUpdateCompleted,
      ratingUpdateFailed,
    ] = await Promise.all([
      ratingUpdateQueue.getWaitingCount(),
      ratingUpdateQueue.getActiveCount(),
      ratingUpdateQueue.getCompletedCount(),
      ratingUpdateQueue.getFailedCount(),
    ]);

    const [
      backupInviteWaiting,
      backupInviteActive,
      backupInviteCompleted,
      backupInviteFailed,
    ] = await Promise.all([
      backupInviteQueue.getWaitingCount(),
      backupInviteQueue.getActiveCount(),
      backupInviteQueue.getCompletedCount(),
      backupInviteQueue.getFailedCount(),
    ]);

    const [
      archiveDeliveryWaiting,
      archiveDeliveryActive,
      archiveDeliveryCompleted,
      archiveDeliveryFailed,
    ] = await Promise.all([
      archiveDeliveryQueue.getWaitingCount(),
      archiveDeliveryQueue.getActiveCount(),
      archiveDeliveryQueue.getCompletedCount(),
      archiveDeliveryQueue.getFailedCount(),
    ]);

    return {
      relay: {
        waiting: relayWaiting,
        active: relayActive,
        completed: relayCompleted,
        failed: relayFailed,
      },
      mediaGroup: {
        waiting: mediaGroupWaiting,
        active: mediaGroupActive,
        completed: mediaGroupCompleted,
        failed: mediaGroupFailed,
      },
      adminOps: {
        waiting: adminOpsWaiting,
        active: adminOpsActive,
        completed: adminOpsCompleted,
        failed: adminOpsFailed,
      },
      approvalOps: {
        waiting: approvalOpsWaiting,
        active: approvalOpsActive,
        completed: approvalOpsCompleted,
        failed: approvalOpsFailed,
      },
      ratingUpdate: {
        waiting: ratingUpdateWaiting,
        active: ratingUpdateActive,
        completed: ratingUpdateCompleted,
        failed: ratingUpdateFailed,
      },
      backupInvite: {
        waiting: backupInviteWaiting,
        active: backupInviteActive,
        completed: backupInviteCompleted,
        failed: backupInviteFailed,
      },
      archiveDelivery: {
        waiting: archiveDeliveryWaiting,
        active: archiveDeliveryActive,
        completed: archiveDeliveryCompleted,
        failed: archiveDeliveryFailed,
      },
    };
  } catch (error) {
    logger.error("[QUEUE] Failed to get queue stats:", error);
    // Return zeros on error
    return {
      relay: { waiting: 0, active: 0, completed: 0, failed: 0 },
      mediaGroup: { waiting: 0, active: 0, completed: 0, failed: 0 },
      adminOps: { waiting: 0, active: 0, completed: 0, failed: 0 },
      approvalOps: { waiting: 0, active: 0, completed: 0, failed: 0 },
      ratingUpdate: { waiting: 0, active: 0, completed: 0, failed: 0 },
      backupInvite: { waiting: 0, active: 0, completed: 0, failed: 0 },
      archiveDelivery: { waiting: 0, active: 0, completed: 0, failed: 0 },
    };
  }
}

/**
 * Emergency cleanup - obliterate all queues
 * WARNING: This deletes ALL jobs (waiting, active, completed, failed)
 * Use only for debugging or catastrophic recovery
 */
export async function cleanupQueues(): Promise<void> {
  logger.warn("[QUEUE] EMERGENCY CLEANUP: Obliterating all queues");

  try {
    await Promise.all([
      relayQueue.obliterate({ force: true }),
      mediaGroupRelayQueue.obliterate({ force: true }),
      adminOpsQueue.obliterate({ force: true }),
      approvalOpsQueue.obliterate({ force: true }),
      ratingUpdateQueue.obliterate({ force: true }),
      backupInviteQueue.obliterate({ force: true }),
      messageMappingPersistQueue.obliterate({ force: true }),
      archiveDeliveryQueue.obliterate({ force: true }),
      federationFanoutQueue.obliterate({ force: true }),
    ]);
    logger.info("[QUEUE] All queues obliterated successfully");
  } catch (error) {
    logger.error("[QUEUE] Failed to obliterate queues:", error);
    throw error;
  }
}

/**
 * Cancel all pending jobs for a specific user
 * Used when a user blocks the bot or deactivates their account
 *
 * @param userId - Database user ID
 * @returns Number of jobs canceled
 */
export async function cancelAllJobsForUser(userId: number): Promise<number> {
  logger.info(`[QUEUE] Canceling all jobs for user ${userId}`);

  let totalCanceled = 0;

  try {
    // Cancel relay jobs
    const relayJobs = await relayQueue.getJobs(['waiting', 'active', 'delayed']);
    for (const job of relayJobs) {
      if (job.data.userId === userId) {
        await job.remove();
        totalCanceled++;
        logger.debug(`[QUEUE] Canceled relay job ${job.id} for user ${userId}`);
      }
    }

    // Cancel media group jobs
    const mediaGroupJobs = await mediaGroupRelayQueue.getJobs(['waiting', 'active', 'delayed']);
    for (const job of mediaGroupJobs) {
      if (job.data.userId === userId) {
        await job.remove();
        totalCanceled++;
        logger.debug(`[QUEUE] Canceled media group job ${job.id} for user ${userId}`);
      }
    }

    // Cancel approval ops jobs
    const approvalJobs = await approvalOpsQueue.getJobs(['waiting', 'active', 'delayed']);
    for (const job of approvalJobs) {
      if (job.data.userId === userId) {
        await job.remove();
        totalCanceled++;
        logger.debug(`[QUEUE] Canceled approval job ${job.id} for user ${userId}`);
      }
    }

    // Cancel admin ops jobs initiated by this user
    const adminJobs = await adminOpsQueue.getJobs(['waiting', 'active', 'delayed']);
    for (const job of adminJobs) {
      if (job.data.adminUserId === userId) {
        await job.remove();
        totalCanceled++;
        logger.debug(`[QUEUE] Canceled admin ops job ${job.id} for user ${userId}`);
      }
    }

    logger.info(`[QUEUE] Canceled ${totalCanceled} jobs for user ${userId}`);
    return totalCanceled;
  } catch (error) {
    logger.error(`[QUEUE] Error canceling jobs for user ${userId}:`, error);
    throw error;
  }
}

/**
 * Cancel pending relay jobs for a specific message.
 * Used when an admin deletes a message that may still be queued for relay.
 * Only removes waiting/delayed jobs - active jobs are handled by the
 * inter-batch deletion check in the relay worker.
 *
 * @param dbMessageId - Database message ID
 * @returns Number of jobs canceled
 */
export async function cancelRelayJobsForMessage(dbMessageId: number): Promise<number> {
  let totalCanceled = 0;

  try {
    // Check relay queue for waiting/delayed jobs with this message ID
    const relayJobs = await relayQueue.getJobs(['waiting', 'delayed']);
    for (const job of relayJobs) {
      if (job.data.dbMessageId === dbMessageId) {
        await job.remove();
        totalCanceled++;
        logger.info(`[QUEUE] Canceled relay job ${job.id} for deleted message ${dbMessageId}`);
      }
    }

    // Check media group relay queue too
    const mediaGroupJobs = await mediaGroupRelayQueue.getJobs(['waiting', 'delayed']);
    for (const job of mediaGroupJobs) {
      if (job.data.messageIds && job.data.messageIds.includes(dbMessageId)) {
        await job.remove();
        totalCanceled++;
        logger.info(`[QUEUE] Canceled media group job ${job.id} for deleted message ${dbMessageId}`);
      }
    }

    if (totalCanceled > 0) {
      logger.info(`[QUEUE] Canceled ${totalCanceled} pending relay job(s) for message ${dbMessageId}`);
    }
    return totalCanceled;
  } catch (error) {
    logger.error(`[QUEUE] Error canceling relay jobs for message ${dbMessageId}:`, error);
    return 0; // Non-fatal, deletion still proceeds
  }
}

/**
 * Gracefully close all queues
 * Call this during bot shutdown
 */
export async function closeQueues(): Promise<void> {
  logger.info("[QUEUE] Closing all queues...");

  try {
    await Promise.all([
      relayQueue.close(),
      mediaGroupRelayQueue.close(),
      adminOpsQueue.close(),
      approvalOpsQueue.close(),
      ratingUpdateQueue.close(),
      backupInviteQueue.close(),
      messageMappingPersistQueue.close(),
      archiveDeliveryQueue.close(),
      federationFanoutQueue.close(),
    ]);
    logger.info("[QUEUE] All queues closed successfully");
  } catch (error) {
    logger.error("[QUEUE] Error closing queues:", error);
  }
}
