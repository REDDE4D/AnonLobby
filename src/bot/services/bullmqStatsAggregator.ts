// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * BullMQ Stats Aggregator
 *
 * Aggregates statistics from all BullMQ queues for monitoring and debugging.
 * Provides a unified view of queue health across:
 * - Relay Queue (single messages)
 * - Media Group Queue (albums)
 * - Admin Ops Queue (admin operations)
 * - Approval Ops Queue (approval workflow)
 */

import { getQueueStats } from "../../queue";

/**
 * Health status indicator for queue monitoring
 */
export enum QueueHealth {
  HEALTHY = "healthy",
  WARNING = "warning",
  CRITICAL = "critical",
}

/**
 * Individual BullMQ queue stats with health indicator
 */
export interface BullMQQueueStats {
  waiting: number;
  active: number;
  failed: number;
  health: QueueHealth;
  utilizationPercent?: number;
}

/**
 * Aggregated stats from all BullMQ queues
 */
export interface BullMQAggregatedStats {
  relay: BullMQQueueStats;
  mediaGroup: BullMQQueueStats;
  adminOps: BullMQQueueStats;
  approvalOps: BullMQQueueStats;
  overallHealth: QueueHealth;
  timestamp: Date;
}

/**
 * Thresholds for health status determination (waiting jobs)
 */
const HEALTH_THRESHOLDS = {
  WARNING: 50, // 50+ waiting jobs
  CRITICAL: 200, // 200+ waiting jobs
};

/**
 * Determine health status based on waiting job count
 */
function getHealthStatus(waitingCount: number): QueueHealth {
  if (waitingCount >= HEALTH_THRESHOLDS.CRITICAL) {
    return QueueHealth.CRITICAL;
  } else if (waitingCount >= HEALTH_THRESHOLDS.WARNING) {
    return QueueHealth.WARNING;
  }
  return QueueHealth.HEALTHY;
}

/**
 * Get aggregated statistics from all BullMQ queues
 */
export async function getAggregatedBullMQStats(): Promise<BullMQAggregatedStats> {
  // Get stats from all BullMQ queues
  const queueStats = await getQueueStats();

  // Build stats for relay queue
  const relayHealth = getHealthStatus(queueStats.relay.waiting);
  const relay: BullMQQueueStats = {
    waiting: queueStats.relay.waiting,
    active: queueStats.relay.active,
    failed: queueStats.relay.failed,
    health: relayHealth,
    utilizationPercent: queueStats.relay.waiting / HEALTH_THRESHOLDS.CRITICAL,
  };

  // Build stats for media group queue
  const mediaGroupHealth = getHealthStatus(queueStats.mediaGroup.waiting);
  const mediaGroup: BullMQQueueStats = {
    waiting: queueStats.mediaGroup.waiting,
    active: queueStats.mediaGroup.active,
    failed: queueStats.mediaGroup.failed,
    health: mediaGroupHealth,
    utilizationPercent:
      queueStats.mediaGroup.waiting / HEALTH_THRESHOLDS.CRITICAL,
  };

  // Build stats for admin ops queue
  const adminOpsHealth = getHealthStatus(queueStats.adminOps.waiting);
  const adminOps: BullMQQueueStats = {
    waiting: queueStats.adminOps.waiting,
    active: queueStats.adminOps.active,
    failed: queueStats.adminOps.failed,
    health: adminOpsHealth,
    utilizationPercent: queueStats.adminOps.waiting / HEALTH_THRESHOLDS.CRITICAL,
  };

  // Build stats for approval ops queue
  const approvalOpsHealth = getHealthStatus(queueStats.approvalOps.waiting);
  const approvalOps: BullMQQueueStats = {
    waiting: queueStats.approvalOps.waiting,
    active: queueStats.approvalOps.active,
    failed: queueStats.approvalOps.failed,
    health: approvalOpsHealth,
    utilizationPercent:
      queueStats.approvalOps.waiting / HEALTH_THRESHOLDS.CRITICAL,
  };

  // Determine overall health (worst health among all queues)
  const allHealthStatuses = [
    relay.health,
    mediaGroup.health,
    adminOps.health,
    approvalOps.health,
  ];

  let overallHealth = QueueHealth.HEALTHY;
  if (allHealthStatuses.includes(QueueHealth.CRITICAL)) {
    overallHealth = QueueHealth.CRITICAL;
  } else if (allHealthStatuses.includes(QueueHealth.WARNING)) {
    overallHealth = QueueHealth.WARNING;
  }

  return {
    relay,
    mediaGroup,
    adminOps,
    approvalOps,
    overallHealth,
    timestamp: new Date(),
  };
}

/**
 * Get a human-readable emoji for health status
 */
export function getHealthEmoji(health: QueueHealth): string {
  switch (health) {
    case QueueHealth.HEALTHY:
      return "✅";
    case QueueHealth.WARNING:
      return "⚠️";
    case QueueHealth.CRITICAL:
      return "🚨";
    default:
      return "❓";
  }
}

/**
 * Format queue stats as a readable string (for logging)
 */
export function formatQueueStats(stats: BullMQAggregatedStats): string {
  const lines: string[] = [
    "📊 BullMQ Queue Statistics",
    "",
    `🔄 Relay Queue: ${stats.relay.waiting} waiting, ${stats.relay.active} active, ${stats.relay.failed} failed`,
    `   Health: ${getHealthEmoji(stats.relay.health)}`,
    "",
    `📸 Media Group Queue: ${stats.mediaGroup.waiting} waiting, ${stats.mediaGroup.active} active, ${stats.mediaGroup.failed} failed`,
    `   Health: ${getHealthEmoji(stats.mediaGroup.health)}`,
    "",
    `🔧 Admin Ops Queue: ${stats.adminOps.waiting} waiting, ${stats.adminOps.active} active, ${stats.adminOps.failed} failed`,
    `   Health: ${getHealthEmoji(stats.adminOps.health)}`,
    "",
    `✅ Approval Ops Queue: ${stats.approvalOps.waiting} waiting, ${stats.approvalOps.active} active, ${stats.approvalOps.failed} failed`,
    `   Health: ${getHealthEmoji(stats.approvalOps.health)}`,
    "",
    `Overall: ${getHealthEmoji(stats.overallHealth)} ${stats.overallHealth.toUpperCase()}`,
  ];

  return lines.join("\n");
}
