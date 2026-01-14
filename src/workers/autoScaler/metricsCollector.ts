/**
 * Metrics Collector
 *
 * Aggregates queue metrics from BullMQ and calculates utilization statistics
 * used by the auto-scaler to make scaling decisions.
 */

import { QueueMetrics } from "../../utils/autoscalerConfig";
import { getQueueStats } from "../../queue";
import {
  relayQueue,
  mediaGroupRelayQueue,
  adminOpsQueue,
  approvalOpsQueue,
  ratingUpdateQueue,
  backupInviteQueue,
} from "../../queue";
import { logger } from "../../utils/logger";
import { config } from "../../utils/config";

/**
 * Number of queues processed by each worker
 */
const QUEUES_PER_WORKER = 6;

/**
 * Collect and aggregate queue metrics
 *
 * @param currentWorkers - Current number of worker processes
 * @returns Aggregated queue metrics
 */
export async function collectQueueMetrics(currentWorkers: number): Promise<QueueMetrics> {
  try {
    // Get stats for all queues
    const stats = await getQueueStats();

    // Calculate totals across all queues
    const totalWaiting =
      stats.relay.waiting +
      stats.mediaGroup.waiting +
      stats.adminOps.waiting +
      stats.approvalOps.waiting +
      stats.ratingUpdate.waiting +
      stats.backupInvite.waiting;

    const totalActive =
      stats.relay.active +
      stats.mediaGroup.active +
      stats.adminOps.active +
      stats.approvalOps.active +
      stats.ratingUpdate.active +
      stats.backupInvite.active;

    // Calculate oldest job wait time across all queues
    const oldestJobWaitTime = await getOldestJobWaitTime();

    // Calculate worker capacity
    // Each worker processes all queues with concurrency per queue
    const capacity = currentWorkers * config.queueWorkerConcurrency * QUEUES_PER_WORKER;

    // Calculate current utilization (0.0 to 1.0)
    const currentUtilization = capacity > 0 ? totalActive / capacity : 0;

    logger.debug("[METRICS_COLLECTOR] Collected queue metrics", {
      totalWaiting,
      totalActive,
      oldestJobWaitTime,
      capacity,
      currentUtilization: `${(currentUtilization * 100).toFixed(1)}%`,
      queueBreakdown: {
        relay: { waiting: stats.relay.waiting, active: stats.relay.active },
        mediaGroup: { waiting: stats.mediaGroup.waiting, active: stats.mediaGroup.active },
        adminOps: { waiting: stats.adminOps.waiting, active: stats.adminOps.active },
        approvalOps: { waiting: stats.approvalOps.waiting, active: stats.approvalOps.active },
        ratingUpdate: { waiting: stats.ratingUpdate.waiting, active: stats.ratingUpdate.active },
        backupInvite: { waiting: stats.backupInvite.waiting, active: stats.backupInvite.active },
      },
    });

    return {
      totalWaiting,
      totalActive,
      oldestJobWaitTime,
      currentUtilization,
      capacity,
    };
  } catch (error) {
    logger.error("[METRICS_COLLECTOR] Failed to collect queue metrics", { error });
    // Return safe defaults on error
    return {
      totalWaiting: 0,
      totalActive: 0,
      oldestJobWaitTime: 0,
      currentUtilization: 0,
      capacity: 0,
    };
  }
}

/**
 * Get the oldest job wait time across all queues
 *
 * @returns Wait time in seconds for the oldest waiting job
 */
async function getOldestJobWaitTime(): Promise<number> {
  try {
    const queues = [
      relayQueue,
      mediaGroupRelayQueue,
      adminOpsQueue,
      approvalOpsQueue,
      ratingUpdateQueue,
      backupInviteQueue,
    ];

    let oldestWaitTime = 0;

    // Check each queue for the oldest waiting job
    for (const queue of queues) {
      try {
        // Get the first waiting job (oldest)
        const waiting = await queue.getWaiting(0, 0);

        if (waiting.length > 0) {
          const job = waiting[0];
          // Calculate wait time in seconds
          const waitTime = job.timestamp ? (Date.now() - job.timestamp) / 1000 : 0;
          oldestWaitTime = Math.max(oldestWaitTime, waitTime);

          logger.debug(`[METRICS_COLLECTOR] Queue ${queue.name} oldest job wait time: ${waitTime.toFixed(1)}s`, {
            jobId: job.id,
            timestamp: job.timestamp,
          });
        }
      } catch (error) {
        // Log but don't fail if one queue has issues
        logger.warn(`[METRICS_COLLECTOR] Failed to check wait time for queue ${queue.name}`, { error });
      }
    }

    return oldestWaitTime;
  } catch (error) {
    logger.error("[METRICS_COLLECTOR] Failed to get oldest job wait time", { error });
    return 0;
  }
}

/**
 * Format metrics for logging
 *
 * @param metrics - Queue metrics
 * @returns Formatted string
 */
export function formatMetrics(metrics: QueueMetrics): string {
  return `Waiting: ${metrics.totalWaiting}, Active: ${metrics.totalActive}, ` +
    `Utilization: ${(metrics.currentUtilization * 100).toFixed(1)}%, ` +
    `Oldest Wait: ${metrics.oldestJobWaitTime.toFixed(1)}s, ` +
    `Capacity: ${metrics.capacity}`;
}
