// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Job enqueue functions — one per queue.
 *
 * Each returns an EnqueueResult. Dedup/lock checks happen here BEFORE the job
 * is added, so a duplicate never reaches a worker. Priority comes from
 * getRelayJobPriority (lower number = higher priority).
 */

import { RelayJobData, MediaGroupRelayJobData, AdminOpsJobData, ApprovalOpsJobData, RatingUpdateJobData, BackupInviteJobData, MessageMappingPersistJobData, ArchiveDeliveryJobData, FederationFanoutJobData, PerceptualHashJobData } from "./jobSchemas";
import {
  canEnqueueJob,
  RateLimitResult,
} from "./rateLimiter";
import { logger } from "../utils/logger";
import { formatJobId, formatLockKey } from "../bot/middleware/relay/dedupKey";
import { isLocked as isRedisLocked } from "../utils/redisLock";
import {
  getRelayJobPriority,
  relayQueue,
  mediaGroupRelayQueue,
  adminOpsQueue,
  approvalOpsQueue,
  ratingUpdateQueue,
  backupInviteQueue,
  messageMappingPersistQueue,
  archiveDeliveryQueue,
  federationFanoutQueue,
  perceptualHashQueue,
} from "./queues";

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
 * Enqueue a perceptual-hash compute job. Fire-and-forget: failure to enqueue
 * is logged but never blocks the calling code (the file is still relayed and
 * usable; it just won't be tier-2 candidate material).
 */
export async function enqueuePerceptualHashJob(
  data: PerceptualHashJobData
): Promise<void> {
  try {
    await perceptualHashQueue.add("compute-phash", data, {
      // BullMQ rejects ':' in custom job IDs ("Custom Id cannot contain :")
      // because it uses ':' internally as the key separator. Use '-' instead.
      jobId: `phash-${data.fileId}`, // idempotent — duplicates collapse.
    });
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue pHash job for fileId=${data.fileId}: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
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
 * Enqueue a federation fanout job
 *
 * Sends a bot-to-bot message to a peer in the synced-relay federation.
 * One call per peer per message. The processor applies a 5-minute TTL drop
 * to avoid stale relay after queue buildup or worker restart.
 *
 * @param data - Federation fanout job data
 * @returns EnqueueResult with success status (no rate limiting)
 */
export async function enqueueFederationFanoutJob(
  data: FederationFanoutJobData
): Promise<Omit<EnqueueResult, "rateLimit">> {
  try {
    // Unique job ID: peer + origin message (idempotent per peer per message)
    const jobId = `fanout-${data.peerBotId}-${data.originMessageId}`;
    const job = await federationFanoutQueue.add(
      "federation-fanout",
      data,
      { jobId }
    );

    logger.debug(
      `[QUEUE] Enqueued federation fanout job ${job.id} to peer ${data.peerBotId} (origin message ${data.originMessageId})`
    );

    return {
      success: true,
      jobId: job.id,
    };
  } catch (error) {
    logger.error(
      `[QUEUE] Failed to enqueue federation fanout job to peer ${data.peerBotId}:`,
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
