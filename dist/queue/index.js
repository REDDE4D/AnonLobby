"use strict";
/**
 * Main Queue Module
 *
 * Central interface for enqueueing jobs and managing BullMQ queues.
 * This module is used by the main bot to enqueue relay jobs.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.QueueNames = exports.archiveDeliveryQueue = exports.messageMappingPersistQueue = exports.backupInviteQueue = exports.ratingUpdateQueue = exports.approvalOpsQueue = exports.adminOpsQueue = exports.mediaGroupRelayQueue = exports.relayQueue = void 0;
exports.enqueueRelayJob = enqueueRelayJob;
exports.enqueueMediaGroupRelayJob = enqueueMediaGroupRelayJob;
exports.enqueueAdminOpsJob = enqueueAdminOpsJob;
exports.enqueueApprovalOpsJob = enqueueApprovalOpsJob;
exports.enqueueRatingUpdateJob = enqueueRatingUpdateJob;
exports.enqueueBackupInviteJob = enqueueBackupInviteJob;
exports.enqueueMessageMappingPersistJob = enqueueMessageMappingPersistJob;
exports.enqueueArchiveDeliveryJob = enqueueArchiveDeliveryJob;
exports.getQueueStats = getQueueStats;
exports.cleanupQueues = cleanupQueues;
exports.cancelAllJobsForUser = cancelAllJobsForUser;
exports.cancelRelayJobsForMessage = cancelRelayJobsForMessage;
exports.closeQueues = closeQueues;
const bullmq_1 = require("bullmq");
const queueNames_1 = require("./queueNames");
const queueConfig_1 = require("./queueConfig");
const rateLimiter_1 = require("./rateLimiter");
const logger_1 = require("../utils/logger");
const dedupKey_1 = require("../bot/middleware/relay/dedupKey");
const redisLock_1 = require("../utils/redisLock");
const roleService_1 = require("../bot/services/roleService");
/**
 * Calculate BullMQ job priority based on sender role and whitelist status.
 * Lower number = higher priority. Uses role's relay_priority from roleCache.
 * Falls back to hierarchy_level-based priority if relay_priority is default.
 *
 * - Higher hierarchy_level = higher priority (lower number)
 * - Whitelisted (non-staff): 3
 * - Regular user: 5
 */
function getRelayJobPriority(roleId, isWhitelisted) {
    const role = roleService_1.roleCache.getById(roleId);
    if (role) {
        // Use relay_priority from role definition (lower = higher priority)
        // Default relay_priority is 100, so check if it's been customized
        if (role.relay_priority !== 100) {
            return role.relay_priority;
        }
        // Fall back to hierarchy-based priority
        // hierarchy_level 100 (admin) -> priority 1
        // hierarchy_level 50 (mod) -> priority 2
        if (role.hierarchy_level >= 100)
            return 1;
        if (role.hierarchy_level >= 50)
            return 2;
    }
    if (isWhitelisted)
        return 3;
    return 5;
}
/**
 * BullMQ queue for single message relay jobs
 */
exports.relayQueue = new bullmq_1.Queue(queueNames_1.QueueNames.RELAY, queueConfig_1.defaultQueueOptions);
/**
 * BullMQ queue for media group relay jobs
 */
exports.mediaGroupRelayQueue = new bullmq_1.Queue(queueNames_1.QueueNames.MEDIA_GROUP_RELAY, queueConfig_1.defaultQueueOptions);
/**
 * BullMQ queue for admin operations
 */
exports.adminOpsQueue = new bullmq_1.Queue(queueNames_1.QueueNames.ADMIN_OPS, queueConfig_1.defaultQueueOptions);
/**
 * BullMQ queue for approval operations
 */
exports.approvalOpsQueue = new bullmq_1.Queue(queueNames_1.QueueNames.APPROVAL_OPS, queueConfig_1.defaultQueueOptions);
/**
 * BullMQ queue for rating update operations
 */
exports.ratingUpdateQueue = new bullmq_1.Queue(queueNames_1.QueueNames.RATING_UPDATE, queueConfig_1.defaultQueueOptions);
/**
 * BullMQ queue for backup invite operations
 */
exports.backupInviteQueue = new bullmq_1.Queue(queueNames_1.QueueNames.BACKUP_INVITE, queueConfig_1.defaultQueueOptions);
/**
 * BullMQ queue for message mapping persistence
 * Handles write-behind persistence from Redis to PostgreSQL
 */
exports.messageMappingPersistQueue = new bullmq_1.Queue(queueNames_1.QueueNames.MESSAGE_MAPPING_PERSIST, queueConfig_1.defaultQueueOptions);
/**
 * BullMQ queue for archive delivery jobs
 * Downloads files, bundles into ZIP, and sends to user
 */
exports.archiveDeliveryQueue = new bullmq_1.Queue(queueNames_1.QueueNames.ARCHIVE_DELIVERY, queueConfig_1.defaultQueueOptions);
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
async function enqueueRelayJob(data) {
    const jobId = (0, dedupKey_1.formatJobId)(data.dedupKey); // Use dedup key as job ID (idempotent)
    const lockKey = (0, dedupKey_1.formatLockKey)(data.dedupKey);
    // Layer 1: Check Redis lock BEFORE enqueueing
    // This prevents enqueueing if another worker is already processing this message
    const locked = await (0, redisLock_1.isLocked)(lockKey);
    if (locked) {
        logger_1.logger.info(`[QUEUE] Skipping enqueue - already locked: ${data.dedupKey} (user: ${data.userId})`);
        // Don't penalize user for duplicate detection
        return {
            success: false,
            duplicate: true,
            rateLimit: { allowed: true },
        };
    }
    // Check rate limit
    const rateLimitCheck = (0, rateLimiter_1.canEnqueueJob)(data.userId);
    if (!rateLimitCheck.allowed) {
        logger_1.logger.warn(`[QUEUE] Rate limit exceeded for user ${data.userId}: ${rateLimitCheck.reason}`);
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
        const job = await exports.relayQueue.add("relay-message", // Job name
        data, {
            jobId, // Idempotent job ID (no timestamp/nonce)
            priority,
        });
        logger_1.logger.info(`[QUEUE] Enqueued: ${jobId} (dedupKey: ${data.dedupKey}, user: ${data.userId}, type: ${data.messageType}, priority: ${priority})`);
        return {
            success: true,
            jobId: job.id,
            rateLimit: rateLimitCheck,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue relay job for user ${data.userId}:`, error);
        return {
            success: false,
            rateLimit: rateLimitCheck,
            error: error instanceof Error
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
async function enqueueMediaGroupRelayJob(data) {
    const jobId = (0, dedupKey_1.formatJobId)(data.dedupKey); // Use dedup key as job ID (idempotent)
    const lockKey = (0, dedupKey_1.formatLockKey)(data.dedupKey);
    // Layer 1: Check Redis lock BEFORE enqueueing
    // This prevents enqueueing if another worker is already processing this media group
    const locked = await (0, redisLock_1.isLocked)(lockKey);
    if (locked) {
        logger_1.logger.info(`[QUEUE] Skipping media group enqueue - already locked: ${data.dedupKey} (user: ${data.userId})`);
        // Don't penalize user for duplicate detection
        return {
            success: false,
            duplicate: true,
            rateLimit: { allowed: true },
        };
    }
    // Check rate limit
    const rateLimitCheck = (0, rateLimiter_1.canEnqueueJob)(data.userId);
    if (!rateLimitCheck.allowed) {
        logger_1.logger.warn(`[QUEUE] Rate limit exceeded for user ${data.userId}: ${rateLimitCheck.reason}`);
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
        const job = await exports.mediaGroupRelayQueue.add("relay-media-group", // Job name
        data, {
            jobId, // Idempotent job ID (no timestamp/nonce)
            priority,
        });
        logger_1.logger.info(`[QUEUE] Enqueued media group: ${jobId} (dedupKey: ${data.dedupKey}, user: ${data.userId}, items: ${data.messageIds.length}, priority: ${priority})`);
        return {
            success: true,
            jobId: job.id,
            rateLimit: rateLimitCheck,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue media group relay job for user ${data.userId}:`, error);
        return {
            success: false,
            rateLimit: rateLimitCheck,
            error: error instanceof Error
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
async function enqueueAdminOpsJob(data) {
    try {
        // Enqueue job with unique ID (deduplication)
        const job = await exports.adminOpsQueue.add(`admin-${data.operation}`, // Job name
        data, {
            jobId: `admin-${data.operation}-${data.adminUserId}-${data.createdAt}`, // Unique ID prevents duplicates
        });
        logger_1.logger.info(`[QUEUE] Enqueued admin ops job ${job.id} for admin ${data.adminAlias}, operation: ${data.operation}`);
        return {
            success: true,
            jobId: job.id,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue admin ops job for admin ${data.adminAlias}:`, error);
        return {
            success: false,
            error: error instanceof Error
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
async function enqueueApprovalOpsJob(data) {
    try {
        // Enqueue job with unique ID (deduplication)
        const job = await exports.approvalOpsQueue.add(`approval-${data.operation}`, // Job name
        data, {
            jobId: `approval-${data.operation}-${data.userId}-${data.createdAt}`, // Unique ID prevents duplicates
        });
        logger_1.logger.info(`[QUEUE] Enqueued approval ops job ${job.id} for user ${data.userAlias}, operation: ${data.operation}`);
        return {
            success: true,
            jobId: job.id,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue approval ops job for user ${data.userAlias}:`, error);
        return {
            success: false,
            error: error instanceof Error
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
async function enqueueRatingUpdateJob(data) {
    try {
        // Enqueue job with unique ID (deduplication by messageId + timestamp)
        const job = await exports.ratingUpdateQueue.add("update-ratings", // Job name
        data, {
            jobId: `rating-${data.messageId}-${data.createdAt}`, // Unique ID prevents duplicates
        });
        logger_1.logger.info(`[QUEUE] Enqueued rating update job ${job.id} for message ${data.messageId} (${data.ratingType} by user ${data.raterUserId})`);
        return {
            success: true,
            jobId: job.id,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue rating update job for message ${data.messageId}:`, error);
        return {
            success: false,
            error: error instanceof Error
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
async function enqueueBackupInviteJob(data) {
    try {
        // Enqueue job with unique ID (deduplication by userId + timestamp)
        const job = await exports.backupInviteQueue.add("send-backup-invite", // Job name
        data, {
            jobId: `backup-invite-${data.userId}-${data.createdAt}`, // Unique ID prevents duplicates
            attempts: 3,
            backoff: { type: "exponential", delay: 2000 },
        });
        logger_1.logger.info(`[QUEUE] Enqueued backup invite job ${job.id} for user ${data.userAlias} (rep: ${data.userReputation})`);
        return {
            success: true,
            jobId: job.id,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue backup invite job for user ${data.userAlias}:`, error);
        return {
            success: false,
            error: error instanceof Error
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
async function enqueueMessageMappingPersistJob(data) {
    // Skip empty batches
    if (data.mappings.length === 0) {
        return { success: true };
    }
    try {
        // Enqueue job with unique ID (timestamp-based, allows multiple batches)
        const job = await exports.messageMappingPersistQueue.add("persist-mappings", // Job name
        data, {
            jobId: `mapping-persist-${data.createdAt}-${data.mappings.length}`, // Unique ID
            // Higher priority to ensure mappings are available for deletion quickly
            priority: 3,
        });
        logger_1.logger.debug(`[QUEUE] Enqueued message mapping persist job ${job.id} with ${data.mappings.length} mappings`);
        return {
            success: true,
            jobId: job.id,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue message mapping persist job:`, error);
        return {
            success: false,
            error: error instanceof Error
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
async function enqueueArchiveDeliveryJob(data) {
    try {
        const job = await exports.archiveDeliveryQueue.add("deliver-archive", data, {
            jobId: `archive-delivery-${data.purchaseId}`, // Deduplicate by purchase ID
            attempts: 5,
            backoff: { type: "exponential", delay: 5000 },
        });
        logger_1.logger.info(`[QUEUE] Enqueued archive delivery job ${job.id} for user ${data.userAlias} (purchase ${data.purchaseId}, type: ${data.purchaseType})`);
        return {
            success: true,
            jobId: job.id,
        };
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Failed to enqueue archive delivery job for user ${data.userAlias}:`, error);
        return {
            success: false,
            error: error instanceof Error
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
async function getQueueStats() {
    try {
        const [relayWaiting, relayActive, relayCompleted, relayFailed] = await Promise.all([
            exports.relayQueue.getWaitingCount(),
            exports.relayQueue.getActiveCount(),
            exports.relayQueue.getCompletedCount(),
            exports.relayQueue.getFailedCount(),
        ]);
        const [mediaGroupWaiting, mediaGroupActive, mediaGroupCompleted, mediaGroupFailed,] = await Promise.all([
            exports.mediaGroupRelayQueue.getWaitingCount(),
            exports.mediaGroupRelayQueue.getActiveCount(),
            exports.mediaGroupRelayQueue.getCompletedCount(),
            exports.mediaGroupRelayQueue.getFailedCount(),
        ]);
        const [adminOpsWaiting, adminOpsActive, adminOpsCompleted, adminOpsFailed,] = await Promise.all([
            exports.adminOpsQueue.getWaitingCount(),
            exports.adminOpsQueue.getActiveCount(),
            exports.adminOpsQueue.getCompletedCount(),
            exports.adminOpsQueue.getFailedCount(),
        ]);
        const [approvalOpsWaiting, approvalOpsActive, approvalOpsCompleted, approvalOpsFailed,] = await Promise.all([
            exports.approvalOpsQueue.getWaitingCount(),
            exports.approvalOpsQueue.getActiveCount(),
            exports.approvalOpsQueue.getCompletedCount(),
            exports.approvalOpsQueue.getFailedCount(),
        ]);
        const [ratingUpdateWaiting, ratingUpdateActive, ratingUpdateCompleted, ratingUpdateFailed,] = await Promise.all([
            exports.ratingUpdateQueue.getWaitingCount(),
            exports.ratingUpdateQueue.getActiveCount(),
            exports.ratingUpdateQueue.getCompletedCount(),
            exports.ratingUpdateQueue.getFailedCount(),
        ]);
        const [backupInviteWaiting, backupInviteActive, backupInviteCompleted, backupInviteFailed,] = await Promise.all([
            exports.backupInviteQueue.getWaitingCount(),
            exports.backupInviteQueue.getActiveCount(),
            exports.backupInviteQueue.getCompletedCount(),
            exports.backupInviteQueue.getFailedCount(),
        ]);
        const [archiveDeliveryWaiting, archiveDeliveryActive, archiveDeliveryCompleted, archiveDeliveryFailed,] = await Promise.all([
            exports.archiveDeliveryQueue.getWaitingCount(),
            exports.archiveDeliveryQueue.getActiveCount(),
            exports.archiveDeliveryQueue.getCompletedCount(),
            exports.archiveDeliveryQueue.getFailedCount(),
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
    }
    catch (error) {
        logger_1.logger.error("[QUEUE] Failed to get queue stats:", error);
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
async function cleanupQueues() {
    logger_1.logger.warn("[QUEUE] EMERGENCY CLEANUP: Obliterating all queues");
    try {
        await Promise.all([
            exports.relayQueue.obliterate({ force: true }),
            exports.mediaGroupRelayQueue.obliterate({ force: true }),
            exports.adminOpsQueue.obliterate({ force: true }),
            exports.approvalOpsQueue.obliterate({ force: true }),
            exports.ratingUpdateQueue.obliterate({ force: true }),
            exports.backupInviteQueue.obliterate({ force: true }),
            exports.messageMappingPersistQueue.obliterate({ force: true }),
            exports.archiveDeliveryQueue.obliterate({ force: true }),
        ]);
        logger_1.logger.info("[QUEUE] All queues obliterated successfully");
    }
    catch (error) {
        logger_1.logger.error("[QUEUE] Failed to obliterate queues:", error);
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
async function cancelAllJobsForUser(userId) {
    logger_1.logger.info(`[QUEUE] Canceling all jobs for user ${userId}`);
    let totalCanceled = 0;
    try {
        // Cancel relay jobs
        const relayJobs = await exports.relayQueue.getJobs(['waiting', 'active', 'delayed']);
        for (const job of relayJobs) {
            if (job.data.userId === userId) {
                await job.remove();
                totalCanceled++;
                logger_1.logger.debug(`[QUEUE] Canceled relay job ${job.id} for user ${userId}`);
            }
        }
        // Cancel media group jobs
        const mediaGroupJobs = await exports.mediaGroupRelayQueue.getJobs(['waiting', 'active', 'delayed']);
        for (const job of mediaGroupJobs) {
            if (job.data.userId === userId) {
                await job.remove();
                totalCanceled++;
                logger_1.logger.debug(`[QUEUE] Canceled media group job ${job.id} for user ${userId}`);
            }
        }
        // Cancel approval ops jobs
        const approvalJobs = await exports.approvalOpsQueue.getJobs(['waiting', 'active', 'delayed']);
        for (const job of approvalJobs) {
            if (job.data.userId === userId) {
                await job.remove();
                totalCanceled++;
                logger_1.logger.debug(`[QUEUE] Canceled approval job ${job.id} for user ${userId}`);
            }
        }
        // Cancel admin ops jobs initiated by this user
        const adminJobs = await exports.adminOpsQueue.getJobs(['waiting', 'active', 'delayed']);
        for (const job of adminJobs) {
            if (job.data.adminUserId === userId) {
                await job.remove();
                totalCanceled++;
                logger_1.logger.debug(`[QUEUE] Canceled admin ops job ${job.id} for user ${userId}`);
            }
        }
        logger_1.logger.info(`[QUEUE] Canceled ${totalCanceled} jobs for user ${userId}`);
        return totalCanceled;
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Error canceling jobs for user ${userId}:`, error);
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
async function cancelRelayJobsForMessage(dbMessageId) {
    let totalCanceled = 0;
    try {
        // Check relay queue for waiting/delayed jobs with this message ID
        const relayJobs = await exports.relayQueue.getJobs(['waiting', 'delayed']);
        for (const job of relayJobs) {
            if (job.data.dbMessageId === dbMessageId) {
                await job.remove();
                totalCanceled++;
                logger_1.logger.info(`[QUEUE] Canceled relay job ${job.id} for deleted message ${dbMessageId}`);
            }
        }
        // Check media group relay queue too
        const mediaGroupJobs = await exports.mediaGroupRelayQueue.getJobs(['waiting', 'delayed']);
        for (const job of mediaGroupJobs) {
            if (job.data.messageIds && job.data.messageIds.includes(dbMessageId)) {
                await job.remove();
                totalCanceled++;
                logger_1.logger.info(`[QUEUE] Canceled media group job ${job.id} for deleted message ${dbMessageId}`);
            }
        }
        if (totalCanceled > 0) {
            logger_1.logger.info(`[QUEUE] Canceled ${totalCanceled} pending relay job(s) for message ${dbMessageId}`);
        }
        return totalCanceled;
    }
    catch (error) {
        logger_1.logger.error(`[QUEUE] Error canceling relay jobs for message ${dbMessageId}:`, error);
        return 0; // Non-fatal, deletion still proceeds
    }
}
/**
 * Gracefully close all queues
 * Call this during bot shutdown
 */
async function closeQueues() {
    logger_1.logger.info("[QUEUE] Closing all queues...");
    try {
        await Promise.all([
            exports.relayQueue.close(),
            exports.mediaGroupRelayQueue.close(),
            exports.adminOpsQueue.close(),
            exports.approvalOpsQueue.close(),
            exports.ratingUpdateQueue.close(),
            exports.backupInviteQueue.close(),
            exports.messageMappingPersistQueue.close(),
            exports.archiveDeliveryQueue.close(),
        ]);
        logger_1.logger.info("[QUEUE] All queues closed successfully");
    }
    catch (error) {
        logger_1.logger.error("[QUEUE] Error closing queues:", error);
    }
}
var queueNames_2 = require("./queueNames");
Object.defineProperty(exports, "QueueNames", { enumerable: true, get: function () { return queueNames_2.QueueNames; } });
