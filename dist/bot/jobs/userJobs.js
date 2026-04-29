"use strict";
/**
 * User Jobs
 * Cron jobs for warning unblock, mute expiry, and user account checks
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
exports.setupUserJobs = setupUserJobs;
const node_cron_1 = __importDefault(require("node-cron"));
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const time_1 = require("../../utils/time");
const jobMutex_1 = require("./jobMutex");
function setupUserJobs(getBotInstance) {
    // Auto-unblock users after 30-minute warning timeout (run every 5 minutes)
    node_cron_1.default.schedule("*/5 * * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Warning Auto-Unblock"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Warning Auto-Unblock");
        logger_1.logger.info("Running Warning Auto-Unblock check (every 5 minutes)");
        try {
            const { getUsersWithExpiredWarningBlock, clearExpiredPendingWarning } = await Promise.resolve().then(() => __importStar(require("../services/moderationService")));
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../services/user/recipientFilter")));
            const { getUserById } = await Promise.resolve().then(() => __importStar(require("../services/user")));
            const { sendMessageRateLimited } = await Promise.resolve().then(() => __importStar(require("../services/rateLimit")));
            const botInstance = getBotInstance();
            if (!botInstance) {
                logger_1.logger.warn("Bot instance not set, skipping warning unblock job");
                return;
            }
            const expiredWarnings = await getUsersWithExpiredWarningBlock();
            let unblockedCount = 0;
            for (const pendingWarning of expiredWarnings) {
                try {
                    await clearExpiredPendingWarning(pendingWarning.id);
                    unblockedCount++;
                    const user = await getUserById(pendingWarning.user_id);
                    if (user) {
                        await sendMessageRateLimited(botInstance.api, user.telegram_id, `✅ <b>You Are Unblocked</b>\n\n` +
                            `Your 30-minute warning timeout has expired.\n` +
                            `You can now send and receive messages again.\n\n` +
                            `Please remember to follow the lobby rules.`, { parse_mode: "HTML" });
                    }
                    logger_1.logger.info(`Auto-unblocked user ${pendingWarning.user_id} after warning timeout`);
                }
                catch (error) {
                    logger_1.logger.error(`Failed to unblock user ${pendingWarning.user_id}`, { error });
                }
            }
            if (unblockedCount > 0) {
                invalidateRecipientCache();
                logger_1.logger.info(`Auto-unblocked ${unblockedCount} users after warning timeout`);
                await (0, auditLog_1.logScheduledJob)("🔓 Warning Auto-Unblock (Every 5 Minutes)", "completed", `Unblocked ${unblockedCount} user${unblockedCount !== 1 ? 's' : ''} after warning acceptance timeout`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in warning unblock job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🔓 Warning Auto-Unblock (Every 5 Minutes)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Warning auto-unblock job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Warning Auto-Unblock");
            logger_1.logger.info(`Warning Auto-Unblock job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Check for expired mutes and invalidate cache (run every 5 minutes)
    node_cron_1.default.schedule("*/5 * * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Mute Expiry Check"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Mute Expiry Check");
        logger_1.logger.info("Running Mute Expiry Check (every 5 minutes)");
        try {
            const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../services/user/recipientFilter")));
            const result = await query(`SELECT COUNT(*) as count
         FROM mutes
         WHERE is_active = TRUE
         AND muted_until <= NOW()
         AND muted_until > NOW() - INTERVAL '5 minutes'`);
            const expiredCount = parseInt(result.rows[0]?.count || "0", 10);
            if (expiredCount > 0) {
                invalidateRecipientCache();
                logger_1.logger.info(`Found ${expiredCount} recently expired mute(s), invalidated recipient cache`);
                await (0, auditLog_1.logScheduledJob)("🔓 Mute Expiry Check (Every 5 Minutes)", "completed", `Invalidated cache for ${expiredCount} expired mute${expiredCount !== 1 ? 's' : ''} to restore lobby access`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in mute expiry check job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🔓 Mute Expiry Check (Every 5 Minutes)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Mute expiry check job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Mute Expiry Check");
            logger_1.logger.info(`Mute Expiry Check job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Run daily at midnight - User account check (blocked/deactivated accounts)
    node_cron_1.default.schedule("0 0 * * *", async () => {
        const USER_CHECK_ENABLED = process.env.USER_CHECK_ENABLED === "true";
        if (!USER_CHECK_ENABLED) {
            logger_1.logger.info("⏭️ User account check is disabled (USER_CHECK_ENABLED=false), skipping");
            return;
        }
        if (!jobMutex_1.jobMutex.tryAcquire("User Account Check"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("User Account Check");
        const checkDate = new Date();
        logger_1.logger.info("Running User Account Check job (daily check for blocked/deactivated accounts)");
        await (0, auditLog_1.logScheduledJob)("🔍 User Account Check (Daily Status Verification)", "started");
        try {
            const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../db")));
            const { batchCheckUsers, calculateRetentionMetrics, saveDailyStatistics, generateDailyReport, } = await Promise.resolve().then(() => __importStar(require("../services/userStatisticsService")));
            const { archiveUser } = await Promise.resolve().then(() => __importStar(require("../services/userArchiveService")));
            const { deleteUser } = await Promise.resolve().then(() => __importStar(require("../services/user")));
            const { sendBotLog } = await Promise.resolve().then(() => __importStar(require("../../utils/auditLog")));
            const botInstance = getBotInstance();
            if (!botInstance) {
                throw new Error("Bot instance not available for user account checks");
            }
            const activeUsers = await queryMany(`SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL AND is_archived = FALSE`);
            const totalActiveUsers = activeUsers.length;
            logger_1.logger.info(`[USER_CHECK] Found ${totalActiveUsers} active users to check`);
            const checkSummary = await batchCheckUsers(botInstance.api, activeUsers);
            let archivedCount = 0;
            for (const blocked of checkSummary.blockedUsers) {
                try {
                    const archived = await archiveUser(blocked.userId, 'account_blocked_bot');
                    if (archived) {
                        await deleteUser(blocked.userId);
                        archivedCount++;
                        logger_1.logger.info(`[USER_CHECK] Archived and deleted user ${blocked.alias} (blocked bot)`);
                    }
                    await (0, time_1.delay)(50);
                }
                catch (error) {
                    logger_1.logger.error(`[USER_CHECK] Failed to archive blocked user ${blocked.userId}`, { error });
                }
            }
            for (const deactivated of checkSummary.deactivatedUsers) {
                try {
                    const archived = await archiveUser(deactivated.userId, 'account_deactivated');
                    if (archived) {
                        await deleteUser(deactivated.userId);
                        archivedCount++;
                        logger_1.logger.info(`[USER_CHECK] Archived and deleted user ${deactivated.alias} (deactivated account)`);
                    }
                    await (0, time_1.delay)(50);
                }
                catch (error) {
                    logger_1.logger.error(`[USER_CHECK] Failed to archive deactivated user ${deactivated.userId}`, { error });
                }
            }
            const retentionMetrics = await calculateRetentionMetrics();
            const checkCompletedAt = new Date();
            const checkDurationMs = checkCompletedAt.getTime() - startTime;
            const dailyStats = {
                checkDate,
                totalActiveUsers,
                totalChecked: checkSummary.totalChecked,
                blockedCount: checkSummary.blockedUsers.length,
                deactivatedCount: checkSummary.deactivatedUsers.length,
                archivedCount,
                checkErrors: checkSummary.errors.length,
                blockedUsers: checkSummary.blockedUsers.map(u => ({
                    user_id: u.userId,
                    telegram_id: u.telegramId,
                    alias: u.alias,
                    checked_at: u.checkedAt.toISOString(),
                })),
                deactivatedUsers: checkSummary.deactivatedUsers.map(u => ({
                    user_id: u.userId,
                    telegram_id: u.telegramId,
                    alias: u.alias,
                    checked_at: u.checkedAt.toISOString(),
                })),
                errorDetails: checkSummary.errors.map(u => ({
                    user_id: u.userId,
                    error: u.error,
                    timestamp: u.checkedAt.toISOString(),
                })),
                dayOverDayChange: retentionMetrics.dayOverDayChange,
                weeklyChurnRate: retentionMetrics.weeklyChurnRate,
                monthlyChurnRate: retentionMetrics.monthlyChurnRate,
                checkStartedAt: new Date(startTime),
                checkCompletedAt,
                checkDurationMs,
            };
            await saveDailyStatistics(dailyStats);
            const report = generateDailyReport(dailyStats);
            await (0, auditLog_1.logScheduledJob)("🔍 User Account Check (Daily Status Verification)", "completed", `Checked ${checkSummary.totalChecked} users: ${checkSummary.blockedUsers.length} blocked bot, ${checkSummary.deactivatedUsers.length} deactivated, ${archivedCount} archived`);
            await sendBotLog(report);
            logger_1.logger.info(`[USER_CHECK] Job complete. Duration: ${(checkDurationMs / 1000).toFixed(1)}s, ` +
                `Blocked: ${checkSummary.blockedUsers.length}, Deactivated: ${checkSummary.deactivatedUsers.length}, ` +
                `Archived: ${archivedCount}`);
        }
        catch (error) {
            logger_1.logger.error("Error in user account check job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🔍 User Account Check (Daily Status Verification)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`User account check job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("User Account Check");
            logger_1.logger.info(`User Account Check job completed in ${Date.now() - startTime}ms`);
        }
    });
}
