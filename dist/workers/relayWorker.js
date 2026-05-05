"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
// Deactivation check — reads .env directly before dotenv loads
const fs_1 = require("fs");
const path_1 = require("path");
try {
    const envContent = (0, fs_1.readFileSync)((0, path_1.join)(__dirname, '../.env'), 'utf-8');
    if (/^BOT_DEACTIVATED=true$/m.test(envContent)) {
        console.error('[Worker] Bot is deactivated. Remove BOT_DEACTIVATED from .env or activate via dashboard to start.');
        process.exit(0);
    }
}
catch {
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
const bullmq_1 = require("bullmq");
const queueNames_1 = require("../queue/queueNames");
const queueConfig_1 = require("../queue/queueConfig");
const relayJobProcessor_1 = require("./processors/relayJobProcessor");
const mediaGroupJobProcessor_1 = require("./processors/mediaGroupJobProcessor");
const admin_1 = require("./processors/admin");
const approvalOpsJobProcessor_1 = require("./processors/approvalOpsJobProcessor");
const ratingUpdateJobProcessor_1 = require("./processors/ratingUpdateJobProcessor");
const backupInviteProcessor_1 = require("./processors/backupInviteProcessor");
const messageMappingPersistProcessor_1 = require("./processors/messageMappingPersistProcessor");
const archiveDeliveryProcessor_1 = require("./processors/archiveDeliveryProcessor");
const botClient_1 = require("./shared/botClient");
const pool_1 = require("../db/pool");
const logger_1 = require("../utils/logger");
const settingsManager_1 = require("../utils/settingsManager");
const redisLock_1 = require("../utils/redisLock");
const blockedUsersCache_1 = require("../utils/blockedUsersCache");
const messageMappingCache_1 = require("../utils/messageMappingCache");
const crosspostService_1 = require("../bot/services/crosspostService");
/**
 * Worker instances
 */
let relayWorker = null;
let mediaGroupWorker = null;
let adminOpsWorker = null;
let approvalOpsWorker = null;
let ratingUpdateWorker = null;
let backupInviteWorker = null;
let messageMappingPersistWorker = null;
let archiveDeliveryWorker = null;
/**
 * Graceful shutdown flag
 */
let isShuttingDown = false;
/**
 * Background interval handles captured so they can be cleared on shutdown.
 * Uncleared intervals keep the event loop alive and block process.exit.
 */
let crosspostRefreshInterval = null;
/**
 * Start the relay worker
 */
async function startWorker() {
    logger_1.logger.info("[RELAY_WORKER] Starting relay worker...");
    try {
        // Wait for Redis to be available (handles startup order after reboot)
        await (0, queueConfig_1.waitForRedis)();
        // Initialize settings manager
        logger_1.logger.info("[RELAY_WORKER] Initializing settings manager...");
        await settingsManager_1.settingsManager.initialize();
        // Initialize role cache (custom roles system)
        const { roleCache } = await Promise.resolve().then(() => __importStar(require("../bot/services/roleService")));
        await roleCache.initialize();
        roleCache.startAutoRefresh(5 * 60 * 1000);
        logger_1.logger.info("[RELAY_WORKER] Role cache initialized");
        // Initialize recipient cache invalidation bus (cross-process invalidation via Redis pub/sub)
        const { initializeRecipientCacheBus } = await Promise.resolve().then(() => __importStar(require("../bot/services/user/recipientCacheBus")));
        const { applyRecipientCacheInvalidationMessage } = await Promise.resolve().then(() => __importStar(require("../bot/services/user/recipientFilter")));
        await initializeRecipientCacheBus(applyRecipientCacheInvalidationMessage);
        logger_1.logger.info("[RELAY_WORKER] Recipient cache bus initialized");
        // Initialize crosspost settings from dashboard
        try {
            await (0, crosspostService_1.refreshSettings)(true);
            logger_1.logger.info("[RELAY_WORKER] Crosspost settings initialized");
        }
        catch (error) {
            logger_1.logger.warn("[RELAY_WORKER] Failed to initialize crosspost settings (will retry periodically)", { error });
        }
        // Periodically refresh crosspost settings (every 5 minutes)
        crosspostRefreshInterval = setInterval(async () => {
            try {
                await (0, crosspostService_1.refreshSettings)();
            }
            catch (error) {
                logger_1.logger.warn("[RELAY_WORKER] Failed to refresh crosspost settings", { error });
            }
        }, 5 * 60 * 1000);
        // Apply log level from settings
        const logLevel = settingsManager_1.settingsManager.getLogLevel();
        logger_1.logger.level = logLevel;
        logger_1.logger.info(`[RELAY_WORKER] Log level set to: ${logLevel}`);
        // Create BullMQ Worker for relay queue (single messages)
        relayWorker = new bullmq_1.Worker(queueNames_1.QueueNames.RELAY, async (job, token) => {
            await (0, relayJobProcessor_1.processRelayJob)(job, token);
        }, queueConfig_1.defaultWorkerOptions);
        // Create BullMQ Worker for media group relay queue
        mediaGroupWorker = new bullmq_1.Worker(queueNames_1.QueueNames.MEDIA_GROUP_RELAY, async (job, token) => {
            await (0, mediaGroupJobProcessor_1.processMediaGroupJob)(job, token);
        }, queueConfig_1.defaultWorkerOptions);
        // Create BullMQ Worker for admin operations queue
        adminOpsWorker = new bullmq_1.Worker(queueNames_1.QueueNames.ADMIN_OPS, async (job) => {
            await (0, admin_1.processAdminOpsJob)(job);
        }, queueConfig_1.defaultWorkerOptions);
        // Create BullMQ Worker for approval operations queue
        approvalOpsWorker = new bullmq_1.Worker(queueNames_1.QueueNames.APPROVAL_OPS, async (job) => {
            await (0, approvalOpsJobProcessor_1.processApprovalOpsJob)(job);
        }, queueConfig_1.defaultWorkerOptions);
        // Create BullMQ Worker for rating update operations queue
        ratingUpdateWorker = new bullmq_1.Worker(queueNames_1.QueueNames.RATING_UPDATE, async (job) => {
            await (0, ratingUpdateJobProcessor_1.processRatingUpdateJob)(job);
        }, queueConfig_1.defaultWorkerOptions);
        // Create BullMQ Worker for backup invite operations queue
        backupInviteWorker = new bullmq_1.Worker(queueNames_1.QueueNames.BACKUP_INVITE, async (job) => {
            await (0, backupInviteProcessor_1.processBackupInviteOperation)(job);
        }, queueConfig_1.defaultWorkerOptions);
        // Create BullMQ Worker for message mapping persistence queue
        // Low concurrency (1) to allow natural batching and reduce DB load
        messageMappingPersistWorker = new bullmq_1.Worker(queueNames_1.QueueNames.MESSAGE_MAPPING_PERSIST, async (job) => {
            await (0, messageMappingPersistProcessor_1.processMessageMappingPersistJob)(job);
        }, {
            ...queueConfig_1.defaultWorkerOptions,
            concurrency: 1, // Single worker for batching efficiency
        });
        // Create BullMQ Worker for archive delivery queue
        // Low concurrency (1) since ZIP creation is I/O heavy
        // Longer lock duration (30 min) for large archives
        archiveDeliveryWorker = new bullmq_1.Worker(queueNames_1.QueueNames.ARCHIVE_DELIVERY, async (job) => {
            await (0, archiveDeliveryProcessor_1.processArchiveDeliveryJob)(job);
        }, {
            ...queueConfig_1.defaultWorkerOptions,
            concurrency: 1,
            lockDuration: 30 * 60 * 1000, // 30 minutes
        });
        // Set up event handlers for relay worker
        relayWorker.on("completed", (job) => {
            logger_1.logger.info(`[RELAY_WORKER] Job ${job.id} completed successfully (user ${job.data.userId})`);
        });
        relayWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[RELAY_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userId}): ${error.message}`, { error, jobData: job.data });
            }
            else {
                logger_1.logger.error(`[RELAY_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        relayWorker.on("error", (error) => {
            logger_1.logger.error(`[RELAY_WORKER] Worker error: ${error.message}`, { error });
        });
        relayWorker.on("active", (job) => {
            logger_1.logger.debug(`[RELAY_WORKER] Processing job ${job.id} (user ${job.data.userId}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        relayWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[RELAY_WORKER] Job ${jobId} stalled (timeout)`);
        });
        // Set up event handlers for media group worker
        mediaGroupWorker.on("completed", (job) => {
            logger_1.logger.info(`[MEDIA_GROUP_WORKER] Job ${job.id} completed successfully (user ${job.data.userId}, ${job.data.messageIds.length} items)`);
        });
        mediaGroupWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[MEDIA_GROUP_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userId}): ${error.message}`, { error, jobData: job.data });
            }
            else {
                logger_1.logger.error(`[MEDIA_GROUP_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        mediaGroupWorker.on("error", (error) => {
            logger_1.logger.error(`[MEDIA_GROUP_WORKER] Worker error: ${error.message}`, { error });
        });
        mediaGroupWorker.on("active", (job) => {
            logger_1.logger.debug(`[MEDIA_GROUP_WORKER] Processing job ${job.id} (user ${job.data.userId}, ${job.data.messageIds.length} items, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        mediaGroupWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[MEDIA_GROUP_WORKER] Job ${jobId} stalled (timeout)`);
        });
        // Set up event handlers for admin ops worker
        adminOpsWorker.on("completed", (job) => {
            logger_1.logger.info(`[ADMIN_OPS_WORKER] Job ${job.id} completed successfully (admin ${job.data.adminAlias}, operation: ${job.data.operation})`);
        });
        adminOpsWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[ADMIN_OPS_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (admin ${job.data.adminAlias}, operation: ${job.data.operation}): ${error.message}`, { error, jobData: job.data });
            }
            else {
                logger_1.logger.error(`[ADMIN_OPS_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        adminOpsWorker.on("error", (error) => {
            logger_1.logger.error(`[ADMIN_OPS_WORKER] Worker error: ${error.message}`, { error });
        });
        adminOpsWorker.on("active", (job) => {
            logger_1.logger.debug(`[ADMIN_OPS_WORKER] Processing job ${job.id} (admin ${job.data.adminAlias}, operation: ${job.data.operation}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        adminOpsWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[ADMIN_OPS_WORKER] Job ${jobId} stalled (timeout)`);
        });
        // Set up event handlers for approval ops worker
        approvalOpsWorker.on("completed", (job) => {
            logger_1.logger.info(`[APPROVAL_OPS_WORKER] Job ${job.id} completed successfully (user ${job.data.userAlias}, operation: ${job.data.operation})`);
        });
        approvalOpsWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[APPROVAL_OPS_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userAlias}, operation: ${job.data.operation}): ${error.message}`, { error, jobData: job.data });
            }
            else {
                logger_1.logger.error(`[APPROVAL_OPS_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        approvalOpsWorker.on("error", (error) => {
            logger_1.logger.error(`[APPROVAL_OPS_WORKER] Worker error: ${error.message}`, { error });
        });
        approvalOpsWorker.on("active", (job) => {
            logger_1.logger.debug(`[APPROVAL_OPS_WORKER] Processing job ${job.id} (user ${job.data.userAlias}, operation: ${job.data.operation}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        approvalOpsWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[APPROVAL_OPS_WORKER] Job ${jobId} stalled (timeout)`);
        });
        // Set up event handlers for rating update worker
        ratingUpdateWorker.on("completed", (job) => {
            logger_1.logger.info(`[RATING_UPDATE_WORKER] Job ${job.id} completed successfully (message ${job.data.messageId}, ${job.data.ratingType} by user ${job.data.raterUserId})`);
        });
        ratingUpdateWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[RATING_UPDATE_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (message ${job.data.messageId}): ${error.message}`, { error, jobData: job.data });
            }
            else {
                logger_1.logger.error(`[RATING_UPDATE_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        ratingUpdateWorker.on("error", (error) => {
            logger_1.logger.error(`[RATING_UPDATE_WORKER] Worker error: ${error.message}`, { error });
        });
        ratingUpdateWorker.on("active", (job) => {
            logger_1.logger.debug(`[RATING_UPDATE_WORKER] Processing job ${job.id} (message ${job.data.messageId}, ${job.data.ratingType}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        ratingUpdateWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[RATING_UPDATE_WORKER] Job ${jobId} stalled (timeout)`);
        });
        // Set up event handlers for backup invite worker
        backupInviteWorker.on("completed", (job) => {
            logger_1.logger.info(`[BACKUP_INVITE_WORKER] Job ${job.id} completed successfully (user ${job.data.userAlias}, rep: ${job.data.userReputation})`);
        });
        backupInviteWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[BACKUP_INVITE_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userAlias}): ${error.message}`, { error, jobData: job.data });
            }
            else {
                logger_1.logger.error(`[BACKUP_INVITE_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        backupInviteWorker.on("error", (error) => {
            logger_1.logger.error(`[BACKUP_INVITE_WORKER] Worker error: ${error.message}`, { error });
        });
        backupInviteWorker.on("active", (job) => {
            logger_1.logger.debug(`[BACKUP_INVITE_WORKER] Processing job ${job.id} (user ${job.data.userAlias}, rep: ${job.data.userReputation}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        backupInviteWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[BACKUP_INVITE_WORKER] Job ${jobId} stalled (timeout)`);
        });
        // Set up event handlers for message mapping persist worker
        messageMappingPersistWorker.on("completed", (job) => {
            logger_1.logger.debug(`[MAPPING_PERSIST_WORKER] Job ${job.id} completed successfully (${job.data.mappings.length} mappings)`);
        });
        messageMappingPersistWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[MAPPING_PERSIST_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (${job.data.mappings.length} mappings): ${error.message}`, { error });
            }
            else {
                logger_1.logger.error(`[MAPPING_PERSIST_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        messageMappingPersistWorker.on("error", (error) => {
            logger_1.logger.error(`[MAPPING_PERSIST_WORKER] Worker error: ${error.message}`, { error });
        });
        messageMappingPersistWorker.on("active", (job) => {
            logger_1.logger.debug(`[MAPPING_PERSIST_WORKER] Processing job ${job.id} (${job.data.mappings.length} mappings, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        messageMappingPersistWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[MAPPING_PERSIST_WORKER] Job ${jobId} stalled (timeout)`);
        });
        // Set up event handlers for archive delivery worker
        archiveDeliveryWorker.on("completed", (job) => {
            logger_1.logger.info(`[ARCHIVE_DELIVERY_WORKER] Job ${job.id} completed successfully (user ${job.data.userAlias}, purchase ${job.data.purchaseId})`);
        });
        archiveDeliveryWorker.on("failed", (job, error) => {
            if (job) {
                logger_1.logger.error(`[ARCHIVE_DELIVERY_WORKER] Job ${job.id} failed after ${job.attemptsMade} attempts (user ${job.data.userAlias}, purchase ${job.data.purchaseId}): ${error.message}`, { error, jobData: job.data });
            }
            else {
                logger_1.logger.error(`[ARCHIVE_DELIVERY_WORKER] Job failed: ${error.message}`, { error });
            }
        });
        archiveDeliveryWorker.on("error", (error) => {
            logger_1.logger.error(`[ARCHIVE_DELIVERY_WORKER] Worker error: ${error.message}`, { error });
        });
        archiveDeliveryWorker.on("active", (job) => {
            logger_1.logger.info(`[ARCHIVE_DELIVERY_WORKER] Processing job ${job.id} (user ${job.data.userAlias}, purchase ${job.data.purchaseId}, attempt ${job.attemptsMade + 1}/${job.opts.attempts})`);
        });
        archiveDeliveryWorker.on("stalled", (jobId) => {
            logger_1.logger.warn(`[ARCHIVE_DELIVERY_WORKER] Job ${jobId} stalled (timeout)`);
        });
        logger_1.logger.info(`[RELAY_WORKER] Workers started successfully (concurrency: ${queueConfig_1.defaultWorkerOptions.concurrency})`);
    }
    catch (error) {
        logger_1.logger.error(`[RELAY_WORKER] Failed to start worker: ${error instanceof Error ? error.message : String(error)}`, { error });
        process.exit(1);
    }
}
/**
 * Graceful shutdown
 */
async function shutdown(signal) {
    if (isShuttingDown) {
        logger_1.logger.warn(`[RELAY_WORKER] Already shutting down, ignoring ${signal}`);
        return;
    }
    isShuttingDown = true;
    logger_1.logger.info(`[RELAY_WORKER] Received ${signal}, starting graceful shutdown...`);
    try {
        // Stop background intervals so they don't keep the event loop alive after workers close.
        if (crosspostRefreshInterval) {
            clearInterval(crosspostRefreshInterval);
            crosspostRefreshInterval = null;
        }
        try {
            const { stopRateLimitWatchdog } = await Promise.resolve().then(() => __importStar(require("../bot/services/rateLimit/telegramRateLimit")));
            stopRateLimitWatchdog();
        }
        catch (error) {
            logger_1.logger.warn("[RELAY_WORKER] Failed to stop rate limit watchdog", { error });
        }
        // Note: settingsManager.stop() may not exist in all versions
        // If it doesn't exist, the auto-refresh will stop when process exits
        logger_1.logger.info("[RELAY_WORKER] Stopping settings auto-refresh...");
        if (typeof settingsManager_1.settingsManager.stop === 'function') {
            await settingsManager_1.settingsManager.stop();
        }
        // Close workers (waits for active jobs to complete)
        if (relayWorker) {
            logger_1.logger.info("[RELAY_WORKER] Closing relay worker (waiting for active jobs)...");
            await relayWorker.close();
            logger_1.logger.info("[RELAY_WORKER] Relay worker closed");
        }
        if (mediaGroupWorker) {
            logger_1.logger.info("[MEDIA_GROUP_WORKER] Closing media group worker (waiting for active jobs)...");
            await mediaGroupWorker.close();
            logger_1.logger.info("[MEDIA_GROUP_WORKER] Media group worker closed");
        }
        if (adminOpsWorker) {
            logger_1.logger.info("[ADMIN_OPS_WORKER] Closing admin ops worker (waiting for active jobs)...");
            await adminOpsWorker.close();
            logger_1.logger.info("[ADMIN_OPS_WORKER] Admin ops worker closed");
        }
        if (approvalOpsWorker) {
            logger_1.logger.info("[APPROVAL_OPS_WORKER] Closing approval ops worker (waiting for active jobs)...");
            await approvalOpsWorker.close();
            logger_1.logger.info("[APPROVAL_OPS_WORKER] Approval ops worker closed");
        }
        if (ratingUpdateWorker) {
            logger_1.logger.info("[RATING_UPDATE_WORKER] Closing rating update worker (waiting for active jobs)...");
            await ratingUpdateWorker.close();
            logger_1.logger.info("[RATING_UPDATE_WORKER] Rating update worker closed");
        }
        if (backupInviteWorker) {
            logger_1.logger.info("[BACKUP_INVITE_WORKER] Closing backup invite worker (waiting for active jobs)...");
            await backupInviteWorker.close();
            logger_1.logger.info("[BACKUP_INVITE_WORKER] Backup invite worker closed");
        }
        if (messageMappingPersistWorker) {
            logger_1.logger.info("[MAPPING_PERSIST_WORKER] Closing message mapping persist worker (waiting for active jobs)...");
            await messageMappingPersistWorker.close();
            logger_1.logger.info("[MAPPING_PERSIST_WORKER] Message mapping persist worker closed");
        }
        if (archiveDeliveryWorker) {
            logger_1.logger.info("[ARCHIVE_DELIVERY_WORKER] Closing archive delivery worker (waiting for active jobs)...");
            await archiveDeliveryWorker.close();
            logger_1.logger.info("[ARCHIVE_DELIVERY_WORKER] Archive delivery worker closed");
        }
        // Close Redis clients
        logger_1.logger.info("[RELAY_WORKER] Closing Redis lock client...");
        await (0, redisLock_1.closeLockClient)();
        logger_1.logger.info("[RELAY_WORKER] Closing blocked users cache client...");
        await (0, blockedUsersCache_1.closeBlockedCacheClient)();
        logger_1.logger.info("[RELAY_WORKER] Closing message mapping cache client...");
        await (0, messageMappingCache_1.closeMappingCacheClient)();
        logger_1.logger.info("[RELAY_WORKER] Closing recipient cache bus...");
        const { shutdownRecipientCacheBus } = await Promise.resolve().then(() => __importStar(require("../bot/services/user/recipientCacheBus")));
        await shutdownRecipientCacheBus();
        // Close bot client
        logger_1.logger.info("[RELAY_WORKER] Closing bot client...");
        await (0, botClient_1.closeWorkerBotClient)();
        // Close database pool
        logger_1.logger.info("[RELAY_WORKER] Closing database pool...");
        await (0, pool_1.closePool)();
        logger_1.logger.info("[RELAY_WORKER] Graceful shutdown complete");
        process.exit(0);
    }
    catch (error) {
        logger_1.logger.error(`[RELAY_WORKER] Error during shutdown: ${error instanceof Error ? error.message : String(error)}`, { error });
        process.exit(1);
    }
}
/**
 * Handle uncaught errors
 */
process.on("unhandledRejection", (reason, promise) => {
    logger_1.logger.error("[RELAY_WORKER] Unhandled Rejection:", {
        reason,
        promise,
    });
});
process.on("uncaughtException", (error) => {
    logger_1.logger.error(`[RELAY_WORKER] Uncaught Exception: ${error.message}`, {
        error,
        stack: error.stack,
    });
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
    logger_1.logger.error(`[RELAY_WORKER] Fatal error starting worker: ${error instanceof Error ? error.message : String(error)}`, { error });
    process.exit(1);
});
