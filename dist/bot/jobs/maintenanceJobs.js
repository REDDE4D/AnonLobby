"use strict";
/**
 * Maintenance Jobs
 * Cron jobs for database cleanup, message mapping cleanup, relay processing,
 * poll maintenance, and maintenance mode updates
 */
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setupMaintenanceJobs = setupMaintenanceJobs;
const node_cron_1 = __importDefault(require("node-cron"));
const settingsManager_1 = require("../../utils/settingsManager");
const logger_1 = require("../../utils/logger");
const config_1 = require("../../utils/config");
const auditLog_1 = require("../../utils/auditLog");
const jobMutex_1 = require("./jobMutex");
function setupMaintenanceJobs() {
    // Clean up old topic messages from database (run every 6 hours)
    node_cron_1.default.schedule("0 */6 * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Database Maintenance"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Database Maintenance");
        logger_1.logger.info("Running Database Maintenance job (clean old admin messages)");
        await (0, auditLog_1.logScheduledJob)("🗄️ Database Maintenance (Clean Old Admin Messages)", "started");
        try {
            const { cleanupOldTopicMessages } = await Promise.resolve().then(() => __importStar(require("../../db")));
            const deletedCount = await cleanupOldTopicMessages();
            if (deletedCount > 0) {
                logger_1.logger.info(`Cleaned up ${deletedCount} old topic message records from database`);
            }
            await (0, auditLog_1.logScheduledJob)("🗄️ Database Maintenance (Clean Old Admin Messages)", "completed", `Removed ${deletedCount} old message records to keep database clean and fast`);
        }
        catch (error) {
            logger_1.logger.error("Error in topic message cleanup job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🗄️ Database Maintenance (Clean Old Admin Messages)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Topic message cleanup job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Database Maintenance");
            logger_1.logger.info(`Database Maintenance job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Poll maintenance: auto-close expired polls and auto-repost active polls (run every 5 minutes)
    node_cron_1.default.schedule("*/5 * * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Poll Maintenance"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Poll Maintenance");
        logger_1.logger.info("Running Poll Maintenance check (every 5 minutes)");
        try {
            const { getExpiredActivePolls, closePoll, getPollsDueForRepost } = await Promise.resolve().then(() => __importStar(require("../services/pollService")));
            const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
            const expiredPolls = await getExpiredActivePolls();
            let closedCount = 0;
            if (expiredPolls.length > 0) {
                logger_1.logger.info(`Found ${expiredPolls.length} expired polls to close`);
                for (const poll of expiredPolls) {
                    try {
                        await closePoll(poll.id);
                        closedCount++;
                        logger_1.logger.info(`Auto-closed poll ${poll.id}: "${poll.question}"`);
                    }
                    catch (error) {
                        logger_1.logger.error(`Failed to auto-close poll ${poll.id}`, { error });
                    }
                }
            }
            const duePolls = await getPollsDueForRepost();
            let repostedCount = 0;
            if (duePolls.length > 0) {
                logger_1.logger.info(`Found ${duePolls.length} polls due for automatic repost`);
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
                            logger_1.logger.info(`Queued auto-repost for poll ${poll.id}: "${poll.question}" (job: ${result.jobId})`);
                        }
                        else {
                            logger_1.logger.warn(`Failed to queue auto-repost for poll ${poll.id}: ${result.error}`);
                        }
                    }
                    catch (error) {
                        logger_1.logger.error(`Failed to auto-repost poll ${poll.id}`, { error });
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
                await (0, auditLog_1.logScheduledJob)("📊 Poll Maintenance (Every 5 Minutes)", "completed", `${actions.join(" and ").charAt(0).toUpperCase() + actions.join(" and ").slice(1)}`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in poll maintenance job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("📊 Poll Maintenance (Every 5 Minutes)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Poll maintenance job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Poll Maintenance");
            logger_1.logger.info(`Poll Maintenance job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Clean up old message mappings (run every 6 hours)
    node_cron_1.default.schedule("0 */6 * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Message Mapping Cleanup"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Message Mapping Cleanup");
        logger_1.logger.info("Running Message Mapping Cleanup job (clean old relayed_messages)");
        await (0, auditLog_1.logScheduledJob)("🗄️ Message Mapping Cleanup (Clean Old Message Mappings)", "started");
        try {
            const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
            const retentionDays = config_1.config.messageMappingRetentionDays;
            // Bound retentionDays defensively — used in INTERVAL literal below.
            const safeDays = Math.max(1, Math.min(3650, Math.floor(Number(retentionDays) || 30)));
            // Delete in batches to avoid long-running locks on the relayed_messages table,
            // which is on the hot path for reply/reaction lookups.
            const BATCH_SIZE = 10000;
            const MAX_BATCHES = 200; // safety cap: 2M rows per run
            let deletedCount = 0;
            let batch = 0;
            while (batch < MAX_BATCHES) {
                const result = await query(`DELETE FROM relayed_messages
           WHERE id IN (
             SELECT id FROM relayed_messages
             WHERE created_at < NOW() - INTERVAL '${safeDays} days'
             LIMIT $1
           )`, [BATCH_SIZE]);
                const rows = result.rowCount || 0;
                deletedCount += rows;
                batch++;
                if (rows < BATCH_SIZE)
                    break;
            }
            if (deletedCount > 0) {
                logger_1.logger.info(`Cleaned up ${deletedCount} old message mapping records (>${safeDays} days old) in ${batch} batches`);
            }
            await (0, auditLog_1.logScheduledJob)("🗄️ Message Mapping Cleanup (Clean Old Message Mappings)", "completed", `Removed ${deletedCount} old message mappings (older than ${safeDays} days)`);
        }
        catch (error) {
            logger_1.logger.error("Error in message mapping cleanup job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🗄️ Message Mapping Cleanup (Clean Old Message Mappings)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Message mapping cleanup job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Message Mapping Cleanup");
            logger_1.logger.info(`Message Mapping Cleanup job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Cleanup stuck relay processing locks (run every 30 minutes)
    node_cron_1.default.schedule("*/30 * * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Relay Processing Cleanup"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Relay Processing Cleanup");
        logger_1.logger.info("Running Relay Processing Cleanup (every 30 minutes)");
        try {
            const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
            const deleteResult = await query(`DELETE FROM relay_processing
         WHERE completed_at IS NOT NULL
         AND completed_at < NOW() - INTERVAL '1 hour'`);
            const deletedCount = deleteResult.rowCount || 0;
            if (deletedCount > 0) {
                logger_1.logger.info(`[RELAY_CLEANUP] Cleaned up ${deletedCount} old relay processing records`);
            }
            const stuckResult = await query(`SELECT message_id, worker_id, started_at
         FROM relay_processing
         WHERE status = 'processing'
         AND started_at < NOW() - INTERVAL '1 hour'`);
            const stuckCount = stuckResult.rows.length;
            if (stuckCount > 0) {
                logger_1.logger.warn(`[RELAY_CLEANUP] Found ${stuckCount} stuck relay processing locks (started >1h ago)`, { stuckRecords: stuckResult.rows });
                const failedResult = await query(`UPDATE relay_processing
           SET status = 'failed', completed_at = NOW()
           WHERE status = 'processing'
           AND started_at < NOW() - INTERVAL '1 hour'`);
                const failedCount = failedResult.rowCount || 0;
                logger_1.logger.info(`[RELAY_CLEANUP] Marked ${failedCount} stuck locks as failed`);
                await (0, auditLog_1.logScheduledJob)("🧹 Relay Processing Cleanup (Every 30 Minutes)", "completed", `Deleted ${deletedCount} old records, marked ${failedCount} stuck locks as failed`);
            }
            else if (deletedCount > 0) {
                await (0, auditLog_1.logScheduledJob)("🧹 Relay Processing Cleanup (Every 30 Minutes)", "completed", `Deleted ${deletedCount} old relay processing records`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in relay processing cleanup job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🧹 Relay Processing Cleanup (Every 30 Minutes)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Relay processing cleanup job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Relay Processing Cleanup");
            logger_1.logger.info(`Relay Processing Cleanup job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Maintenance mode: update notification messages and auto-end (run every 10 minutes)
    node_cron_1.default.schedule("*/10 * * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Maintenance Update"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Maintenance Update");
        try {
            const maintenanceMode = settingsManager_1.settingsManager.getMaintenanceMode();
            if (!maintenanceMode) {
                return;
            }
            logger_1.logger.info("Running Maintenance Update check (every 10 minutes)");
            const { getMaintenanceStatus, endMaintenance, updateMaintenanceMessages } = await Promise.resolve().then(() => __importStar(require("../services/maintenanceService")));
            const status = getMaintenanceStatus();
            if (status.endTime && status.endTime <= new Date()) {
                logger_1.logger.info("[Maintenance] End time passed, auto-disabling maintenance mode");
                await endMaintenance(0, "System (auto-end)");
                await (0, auditLog_1.logScheduledJob)("🛠️ Maintenance Auto-End (Every 10 Minutes)", "completed", "Maintenance period ended, automatically restored normal operation");
                return;
            }
            const updatedCount = await updateMaintenanceMessages();
            if (updatedCount > 0) {
                logger_1.logger.info(`[Maintenance] Updated ${updatedCount} notification messages with remaining time`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in maintenance update job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🛠️ Maintenance Update (Every 10 Minutes)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Maintenance update job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Maintenance Update");
            logger_1.logger.debug(`Maintenance Update job completed in ${Date.now() - startTime}ms`);
        }
    });
}
