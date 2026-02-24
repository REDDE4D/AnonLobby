/**
 * Main Queue Module
 *
 * Central interface for enqueueing jobs and managing BullMQ queues.
 * This module is used by the main bot to enqueue relay jobs.
 */

import { Queue } from "bullmq";
import { QueueNames } from "./queueNames";
import { RelayJobData, MediaGroupRelayJobData, AdminOpsJobData, ApprovalOpsJobData, RatingUpdateJobData, BackupInviteJobData, MessageMappingPersistJobData, ArchiveDeliveryJobData } from "./jobSchemas";
import { defaultQueueOptions } from "./queueConfig";
import {
  canEnqueueJob,
  RateLimitResult,
} from "./rateLimiter";
import { logger } from "../utils/logger";
import { formatJobId, formatLockKey } from "../bot/middleware/relay/dedupKey";
import { isLocked as isRedisLocked } from "../utils/redisLock";
import { roleCache } from "../bot/services/roleService";

/**
 * Calculate BullMQ job priority based on sender role and whitelist status.
 * Lower number = higher priority. Uses role's relay_priority from roleCache.
 * Falls back to hierarchy_level-based priority if relay_priority is default.
 *
 * - Higher hierarchy_level = higher priority (lower number)
 * - Whitelisted (non-staff): 3
 * - Regular user: 5
 */
function getRelayJobPriority(roleId: number, isWhitelisted: boolean): number {
  const role = roleCache.getById(roleId);
  if (role) {
    // Use relay_priority from role definition (lower = higher priority)
    // Default relay_priority is 100, so check if it's been customized
    if (role.relay_priority !== 100) {
      return role.relay_priority;
    }
    // Fall back to hierarchy-based priority
    // hierarchy_level 100 (admin) -> priority 1
    // hierarchy_level 50 (mod) -> priority 2
    if (role.hierarchy_level >= 100) return 1;
    if (role.hierarchy_level >= 50) return 2;
  }
  if (isWhitelisted) return 3;
  return 5;
}

/**
 * BullMQ queue for single message relay jobs
 */
export const relayQueue = new Queue<RelayJobData>(
  QueueNames.RELAY,
  defaultQueueOptions
);

/**
 * BullMQ queue for media group relay jobs
 */
export const mediaGroupRelayQueue = new Queue<MediaGroupRelayJobData>(
  QueueNames.MEDIA_GROUP_RELAY,
  defaultQueueOptions
);

/**
 * BullMQ queue for admin operations
 */
export const adminOpsQueue = new Queue<AdminOpsJobData>(
  QueueNames.ADMIN_OPS,
  defaultQueueOptions
);

/**
 * BullMQ queue for approval operations
 */
export const approvalOpsQueue = new Queue<ApprovalOpsJobData>(
  QueueNames.APPROVAL_OPS,
  defaultQueueOptions
);

/**
 * BullMQ queue for rating update operations
 */
export const ratingUpdateQueue = new Queue<RatingUpdateJobData>(
  QueueNames.RATING_UPDATE,
  defaultQueueOptions
);

/**
 * BullMQ queue for backup invite operations
 */
export const backupInviteQueue = new Queue<BackupInviteJobData>(
  QueueNames.BACKUP_INVITE,
  defaultQueueOptions
);

/**
 * BullMQ queue for message mapping persistence
 * Handles write-behind persistence from Redis to PostgreSQL
 */
export const messageMappingPersistQueue = new Queue<MessageMappingPersistJobData>(
  QueueNames.MESSAGE_MAPPING_PERSIST,
  defaultQueueOptions
);

/**
 * BullMQ queue for archive delivery jobs
 * Downloads files, bundles into ZIP, and sends to user
 */
export const archiveDeliveryQueue = new Queue<ArchiveDeliveryJobData>(
  QueueNames.ARCHIVE_DELIVERY,
  defaultQueueOptions
);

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
 * Result of enqueueing a job
 */
export interface EnqueueResult {
  /** Whether the job was successfully enqueued */
  success: boolean;

  /** Job ID if enqueued */
  jobId?: string;

  /** Rate limit result */
  rateLimit: RateLimitResult;

  /** Error message if failed */
  error?: string;

  /** Whether job was skipped due to duplicate detection */
  duplicate?: boolean;
}

/**
 * OLD DATABASE-BASED DEDUPLICATION (REPLACED BY REDIS LOCKS)
 *
 * This function is no longer used. Duplicate detection now uses:
 * 1. Redis distributed locks (sub-millisecond latency)
 * 2. BullMQ job ID deduplication (idempotent job IDs)
 * 3. Worker-level Redis lock acquisition
 *
 * The database-based approach was too slow (~10-50ms latency) and caused
 * race conditions with multiple workers. Kept for reference only.
 */
// async function isDuplicateRelayJob(dbMessageId: number): Promise<boolean> {
//   try {
//     // Check if message is currently being processed
//     const processingResult = await query(
//       `SELECT status FROM relay_processing WHERE message_id = $1`,
//       [dbMessageId]
//     );
//
//     if (processingResult.rows.length > 0) {
//       const status = processingResult.rows[0].status;
//       if (status === 'processing') {
//         logger.warn(
//           `[QUEUE] Message ${dbMessageId} already being processed, skipping duplicate enqueue`
//         );
//         return true;
//       }
//     }
//
//     // Check if message already relayed
//     const mappingResult = await query(
//       `SELECT COUNT(*) as count FROM relayed_messages WHERE message_id = $1`,
//       [dbMessageId]
//     );
//
//     if (mappingResult.rows[0].count > 0) {
//       logger.warn(
//         `[QUEUE] Message ${dbMessageId} already relayed (${mappingResult.rows[0].count} mappings), skipping duplicate enqueue`
//       );
//       return true;
//     }
//
//     return false;
//   } catch (error) {
//     logger.error(`[QUEUE] Error checking for duplicate job: ${error}`, {
//       error,
//     });
//     return false; // On error, allow enqueue (fail-safe)
//   }
// }

/**
 * Enqueue a single message relay job
 *
 * Uses Redis distributed locking and deduplication keys to prevent duplicate processing:
 * - Redis lock check: Prevents enqueueing if already locked by another worker
 * - BullMQ job ID: Uses dedup key (idempotent) to prevent duplicate jobs in queue
 * - Worker lock: Workers acquire Redis lock before processing (see relayJobProcessor.ts)
 *
 * @param data - Relay job data (must include dedupKey)
 * @returns EnqueueResult with success status and rate limit info
 */
export async function enqueueRelayJob(
  data: RelayJobData
): Promise<EnqueueResult> {
  const jobId = formatJobId(data.dedupKey); // Use dedup key as job ID (idempotent)
  const lockKey = formatLockKey(data.dedupKey);

  // Layer 1: Check Redis lock BEFORE enqueueing
  // This prevents enqueueing if another worker is already processing this message
  const locked = await isRedisLocked(lockKey);
  if (locked) {
    logger.info(
      `[QUEUE] Skipping enqueue - already locked: ${data.dedupKey} (user: ${data.userId})`
    );
    // Don't penalize user for duplicate detection
    return {
      success: false,
      duplicate: true,
      rateLimit: { allowed: true },
    };
  }

  // Check rate limit
  const rateLimitCheck = canEnqueueJob(data.userId);
  if (!rateLimitCheck.allowed) {
    logger.warn(
      `[QUEUE] Rate limit exceeded for user ${data.userId}: ${rateLimitCheck.reason}`
    );
    return {
      success: false,
      rateLimit: rateLimitCheck,
    };
  }

  try {
    // Layer 2: BullMQ job ID deduplication
    // Using dedup key as job ID makes it idempotent (same message = same job ID)
    // BullMQ will reject if job with same ID already exists in waiting/active state
    const priority = getRelayJobPriority(data.senderRoleId, data.senderIsWhitelisted);
    const job = await relayQueue.add(
      "relay-message", // Job name
      data,
      {
        jobId, // Idempotent job ID (no timestamp/nonce)
        priority,
      }
    );

    logger.info(
      `[QUEUE] Enqueued: ${jobId} (dedupKey: ${data.dedupKey}, user: ${data.userId}, type: ${data.messageType}, priority: ${priority})`
    );

    return {
      success: true,
      jobId: job.id,
      rateLimit: rateLimitCheck,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue relay job for user ${data.userId}:`,
      error
    );
    return {
      success: false,
      rateLimit: rateLimitCheck,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
}

/**
 * Enqueue a media group relay job
 *
 * Uses Redis distributed locking and deduplication keys to prevent duplicate processing:
 * - Redis lock check: Prevents enqueueing if already locked by another worker
 * - BullMQ job ID: Uses dedup key (idempotent) to prevent duplicate jobs in queue
 * - Worker lock: Workers acquire Redis lock before processing (see mediaGroupJobProcessor.ts)
 *
 * @param data - Media group relay job data (must include dedupKey)
 * @returns EnqueueResult with success status and rate limit info
 */
export async function enqueueMediaGroupRelayJob(
  data: MediaGroupRelayJobData
): Promise<EnqueueResult> {
  const jobId = formatJobId(data.dedupKey); // Use dedup key as job ID (idempotent)
  const lockKey = formatLockKey(data.dedupKey);

  // Layer 1: Check Redis lock BEFORE enqueueing
  // This prevents enqueueing if another worker is already processing this media group
  const locked = await isRedisLocked(lockKey);
  if (locked) {
    logger.info(
      `[QUEUE] Skipping media group enqueue - already locked: ${data.dedupKey} (user: ${data.userId})`
    );
    // Don't penalize user for duplicate detection
    return {
      success: false,
      duplicate: true,
      rateLimit: { allowed: true },
    };
  }

  // Check rate limit
  const rateLimitCheck = canEnqueueJob(data.userId);
  if (!rateLimitCheck.allowed) {
    logger.warn(
      `[QUEUE] Rate limit exceeded for user ${data.userId}: ${rateLimitCheck.reason}`
    );
    return {
      success: false,
      rateLimit: rateLimitCheck,
    };
  }

  try {
    // Layer 2: BullMQ job ID deduplication
    // Using dedup key as job ID makes it idempotent (same media group = same job ID)
    // BullMQ will reject if job with same ID already exists in waiting/active state
    const priority = getRelayJobPriority(data.senderRoleId, data.senderIsWhitelisted);
    const job = await mediaGroupRelayQueue.add(
      "relay-media-group", // Job name
      data,
      {
        jobId, // Idempotent job ID (no timestamp/nonce)
        priority,
      }
    );

    logger.info(
      `[QUEUE] Enqueued media group: ${jobId} (dedupKey: ${data.dedupKey}, user: ${data.userId}, items: ${data.messageIds.length}, priority: ${priority})`
    );

    return {
      success: true,
      jobId: job.id,
      rateLimit: rateLimitCheck,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue media group relay job for user ${data.userId}:`,
      error
    );
    return {
      success: false,
      rateLimit: rateLimitCheck,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
}

/**
 * Enqueue an admin operation job
 *
 * @param data - Admin operation job data
 * @returns EnqueueResult with success status (no rate limiting for admin ops)
 */
export async function enqueueAdminOpsJob(
  data: AdminOpsJobData
): Promise<Omit<EnqueueResult, "rateLimit">> {
  try {
    // Enqueue job with unique ID (deduplication)
    const job = await adminOpsQueue.add(
      `admin-${data.operation}`, // Job name
      data,
      {
        jobId: `admin-${data.operation}-${data.adminUserId}-${data.createdAt}`, // Unique ID prevents duplicates
      }
    );

    logger.info(
      `[QUEUE] Enqueued admin ops job ${job.id} for admin ${data.adminAlias}, operation: ${data.operation}`
    );

    return {
      success: true,
      jobId: job.id,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue admin ops job for admin ${data.adminAlias}:`,
      error
    );
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
}

/**
 * Enqueue an approval operation job
 *
 * @param data - Approval operation job data
 * @returns EnqueueResult with success status (no rate limiting for approval ops)
 */
export async function enqueueApprovalOpsJob(
  data: ApprovalOpsJobData
): Promise<Omit<EnqueueResult, "rateLimit">> {
  try {
    // Enqueue job with unique ID (deduplication)
    const job = await approvalOpsQueue.add(
      `approval-${data.operation}`, // Job name
      data,
      {
        jobId: `approval-${data.operation}-${data.userId}-${data.createdAt}`, // Unique ID prevents duplicates
      }
    );

    logger.info(
      `[QUEUE] Enqueued approval ops job ${job.id} for user ${data.userAlias}, operation: ${data.operation}`
    );

    return {
      success: true,
      jobId: job.id,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue approval ops job for user ${data.userAlias}:`,
      error
    );
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
}

/**
 * Enqueue a rating update job
 *
 * @param data - Rating update job data
 * @returns EnqueueResult with success status (no rate limiting for rating updates)
 */
export async function enqueueRatingUpdateJob(
  data: RatingUpdateJobData
): Promise<Omit<EnqueueResult, "rateLimit">> {
  try {
    // Enqueue job with unique ID (deduplication by messageId + timestamp)
    const job = await ratingUpdateQueue.add(
      "update-ratings", // Job name
      data,
      {
        jobId: `rating-${data.messageId}-${data.createdAt}`, // Unique ID prevents duplicates
      }
    );

    logger.info(
      `[QUEUE] Enqueued rating update job ${job.id} for message ${data.messageId} (${data.ratingType} by user ${data.raterUserId})`
    );

    return {
      success: true,
      jobId: job.id,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue rating update job for message ${data.messageId}:`,
      error
    );
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
}

/**
 * Enqueue a backup invite job
 *
 * @param data - Backup invite job data
 * @returns EnqueueResult with success status (no rate limiting for backup invites)
 */
export async function enqueueBackupInviteJob(
  data: BackupInviteJobData
): Promise<Omit<EnqueueResult, "rateLimit">> {
  try {
    // Enqueue job with unique ID (deduplication by userId + timestamp)
    const job = await backupInviteQueue.add(
      "send-backup-invite", // Job name
      data,
      {
        jobId: `backup-invite-${data.userId}-${data.createdAt}`, // Unique ID prevents duplicates
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      }
    );

    logger.info(
      `[QUEUE] Enqueued backup invite job ${job.id} for user ${data.userAlias} (rep: ${data.userReputation})`
    );

    return {
      success: true,
      jobId: job.id,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue backup invite job for user ${data.userAlias}:`,
      error
    );
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
}

/**
 * Enqueue a message mapping persistence job
 *
 * Used for write-behind persistence: mappings are first written to Redis
 * for immediate cross-process availability, then this job persists them
 * to PostgreSQL for long-term storage.
 *
 * @param data - Message mapping persistence job data
 * @returns EnqueueResult with success status (no rate limiting)
 */
export async function enqueueMessageMappingPersistJob(
  data: MessageMappingPersistJobData
): Promise<Omit<EnqueueResult, "rateLimit">> {
  // Skip empty batches
  if (data.mappings.length === 0) {
    return { success: true };
  }

  try {
    // Enqueue job with unique ID (timestamp-based, allows multiple batches)
    const job = await messageMappingPersistQueue.add(
      "persist-mappings", // Job name
      data,
      {
        jobId: `mapping-persist-${data.createdAt}-${data.mappings.length}`, // Unique ID
        // Higher priority to ensure mappings are available for deletion quickly
        priority: 3,
      }
    );

    logger.debug(
      `[QUEUE] Enqueued message mapping persist job ${job.id} with ${data.mappings.length} mappings`
    );

    return {
      success: true,
      jobId: job.id,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue message mapping persist job:`,
      error
    );
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
}

/**
 * Enqueue an archive delivery job
 *
 * Downloads files, bundles into ZIP archive, and sends to user.
 * Runs in a background worker to avoid blocking the main bot process.
 *
 * @param data - Archive delivery job data
 * @returns EnqueueResult with success status (no rate limiting)
 */
export async function enqueueArchiveDeliveryJob(
  data: ArchiveDeliveryJobData
): Promise<Omit<EnqueueResult, "rateLimit">> {
  try {
    const job = await archiveDeliveryQueue.add(
      "deliver-archive",
      data,
      {
        jobId: `archive-delivery-${data.purchaseId}`, // Deduplicate by purchase ID
        attempts: 5,
        backoff: { type: "exponential", delay: 5000 },
      }
    );

    logger.info(
      `[QUEUE] Enqueued archive delivery job ${job.id} for user ${data.userAlias} (purchase ${data.purchaseId}, type: ${data.purchaseType})`
    );

    return {
      success: true,
      jobId: job.id,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue archive delivery job for user ${data.userAlias}:`,
      error
    );
    return {
      success: false,
      error:
        error instanceof Error
          ? error.message
          : "Unknown error enqueueing job",
    };
  }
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
    ]);
    logger.info("[QUEUE] All queues closed successfully");
  } catch (error) {
    logger.error("[QUEUE] Error closing queues:", error);
  }
}

// Re-export types and utilities
export { RelayJobData, MediaGroupRelayJobData, AdminOpsJobData, ApprovalOpsJobData, RatingUpdateJobData, BackupInviteJobData, MessageMappingPersistJobData, ArchiveDeliveryJobData } from "./jobSchemas";
export { QueueNames } from "./queueNames";
export { RateLimitResult } from "./rateLimiter";
