/**
 * Queue Stats Aggregator
 *
 * Aggregates statistics from all queue systems in the bot for monitoring and debugging.
 * Provides a unified view of queue health across:
 * - Telegram API Rate Limit Queue
 * - Sender Throttle Queue
 * - Media Group Buffer
 * - Relay Processing State
 */

import { getQueueStats } from "../../services/rateLimit/telegramRateLimit";
import { getAllSenderQueueStats } from "./senderThrottle";
import { mediaGroupBuffers, processingMediaGroups } from "./mediaGroupProcessor";
import { processingMessages } from "./relayOrchestrator";

/**
 * Health status indicator for queue monitoring
 */
export enum QueueHealth {
  HEALTHY = "healthy",
  WARNING = "warning",
  CRITICAL = "critical",
}

/**
 * Individual queue stats with health indicator
 */
export interface QueueStats {
  totalItems: number;
  maxCapacity?: number;
  utilizationPercent?: number;
  health: QueueHealth;
  details: Record<string, number>;
}

/**
 * Aggregated stats from all queue systems
 */
export interface AggregatedQueueStats {
  telegramApiQueue: QueueStats;
  senderThrottleQueue: QueueStats;
  mediaGroupBuffer: QueueStats;
  relayProcessing: QueueStats;
  overallHealth: QueueHealth;
  timestamp: Date;
}

/**
 * Thresholds for health status determination
 */
const HEALTH_THRESHOLDS = {
  WARNING: 0.75, // 75% capacity
  CRITICAL: 0.9, // 90% capacity
};

/**
 * Max queue capacities (from respective modules)
 */
const MAX_QUEUE_SIZE_PER_USER = 200;
const MAX_QUEUE_SIZE_PER_SENDER = 50;
const MAX_MEDIA_GROUP_BUFFERS = 1000;

/**
 * Determine health status based on utilization percentage
 */
function getHealthStatus(utilizationPercent: number | undefined): QueueHealth {
  if (utilizationPercent === undefined) {
    return QueueHealth.HEALTHY;
  }

  if (utilizationPercent >= HEALTH_THRESHOLDS.CRITICAL) {
    return QueueHealth.CRITICAL;
  } else if (utilizationPercent >= HEALTH_THRESHOLDS.WARNING) {
    return QueueHealth.WARNING;
  }
  return QueueHealth.HEALTHY;
}

/**
 * Get aggregated statistics from all queue systems
 */
export function getAggregatedQueueStats(): AggregatedQueueStats {
  // Get stats from Telegram API queue
  const telegramStats = getQueueStats();

  // Calculate max capacity based on activeUsers (each can have up to MAX_QUEUE_SIZE_PER_USER)
  const telegramMaxCapacity = telegramStats.activeUsers > 0
    ? telegramStats.activeUsers * MAX_QUEUE_SIZE_PER_USER
    : MAX_QUEUE_SIZE_PER_USER;
  const telegramUtilization = telegramMaxCapacity > 0
    ? telegramStats.queueLength / telegramMaxCapacity
    : 0;

  const telegramApiQueue: QueueStats = {
    totalItems: telegramStats.queueLength,
    maxCapacity: telegramMaxCapacity,
    utilizationPercent: telegramUtilization,
    health: getHealthStatus(telegramUtilization),
    details: {
      queueLength: telegramStats.queueLength,
      activeUsers: telegramStats.activeUsers,
      processingUsers: telegramStats.processingUsers,
      trackedChats: telegramStats.trackedChats,
    },
  };

  // Get stats from Sender Throttle queue
  const senderStats = getAllSenderQueueStats();

  // Calculate max capacity based on totalSenders
  const senderMaxCapacity = senderStats.totalSenders > 0
    ? senderStats.totalSenders * MAX_QUEUE_SIZE_PER_SENDER
    : MAX_QUEUE_SIZE_PER_SENDER;
  const senderUtilization = senderMaxCapacity > 0
    ? senderStats.totalQueued / senderMaxCapacity
    : 0;

  const senderThrottleQueue: QueueStats = {
    totalItems: senderStats.totalQueued,
    maxCapacity: senderMaxCapacity,
    utilizationPercent: senderUtilization,
    health: getHealthStatus(senderUtilization),
    details: {
      totalSenders: senderStats.totalSenders,
      totalQueued: senderStats.totalQueued,
      processing: senderStats.processing,
    },
  };

  // Get stats from Media Group Buffer
  const bufferCount = mediaGroupBuffers.size();
  const processingCount = processingMediaGroups.size;
  const bufferUtilization = bufferCount / MAX_MEDIA_GROUP_BUFFERS;

  const mediaGroupBuffer: QueueStats = {
    totalItems: bufferCount + processingCount,
    maxCapacity: MAX_MEDIA_GROUP_BUFFERS,
    utilizationPercent: bufferUtilization,
    health: getHealthStatus(bufferUtilization),
    details: {
      buffering: bufferCount,
      processing: processingCount,
    },
  };

  // Get stats from Relay Processing
  const relayProcessingCount = processingMessages.size;

  const relayProcessing: QueueStats = {
    totalItems: relayProcessingCount,
    health: QueueHealth.HEALTHY, // No hard limit, just tracking
    details: {
      activeRelays: relayProcessingCount,
    },
  };

  // Determine overall health (worst health among all queues)
  const allHealthStatuses = [
    telegramApiQueue.health,
    senderThrottleQueue.health,
    mediaGroupBuffer.health,
    relayProcessing.health,
  ];

  let overallHealth = QueueHealth.HEALTHY;
  if (allHealthStatuses.includes(QueueHealth.CRITICAL)) {
    overallHealth = QueueHealth.CRITICAL;
  } else if (allHealthStatuses.includes(QueueHealth.WARNING)) {
    overallHealth = QueueHealth.WARNING;
  }

  return {
    telegramApiQueue,
    senderThrottleQueue,
    mediaGroupBuffer,
    relayProcessing,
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
      return "❌";
    default:
      return "❓";
  }
}

/**
 * Format queue stats as a readable string (for logging)
 */
export function formatQueueStats(stats: AggregatedQueueStats): string {
  const lines: string[] = [
    "📊 Queue Statistics",
    "",
    `🔄 Telegram API Queue: ${stats.telegramApiQueue.totalItems} messages`,
    `   Active Users: ${stats.telegramApiQueue.details.activeUsers}`,
    `   Processing: ${stats.telegramApiQueue.details.processingUsers}`,
    `   Health: ${getHealthEmoji(stats.telegramApiQueue.health)}`,
    "",
    `👤 Sender Throttle: ${stats.senderThrottleQueue.totalItems} messages`,
    `   Senders: ${stats.senderThrottleQueue.details.totalSenders}`,
    `   Processing: ${stats.senderThrottleQueue.details.processing}`,
    `   Health: ${getHealthEmoji(stats.senderThrottleQueue.health)}`,
    "",
    `📸 Media Group Buffer: ${stats.mediaGroupBuffer.totalItems} groups`,
    `   Buffering: ${stats.mediaGroupBuffer.details.buffering}`,
    `   Processing: ${stats.mediaGroupBuffer.details.processing}`,
    `   Health: ${getHealthEmoji(stats.mediaGroupBuffer.health)}`,
    "",
    `⚡ Relay Processing: ${stats.relayProcessing.totalItems} active`,
    `   Health: ${getHealthEmoji(stats.relayProcessing.health)}`,
    "",
    `Overall: ${getHealthEmoji(stats.overallHealth)} ${stats.overallHealth.toUpperCase()}`,
  ];

  return lines.join("\n");
}
