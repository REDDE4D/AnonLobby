"use strict";
/**
 * Quota Jobs
 * Cron jobs for quota enforcement, weekly resets, and quota warnings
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
exports.setupQuotaJobs = setupQuotaJobs;
const node_cron_1 = __importDefault(require("node-cron"));
const settingsManager_1 = require("../../utils/settingsManager");
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const time_1 = require("../../utils/time");
const quotaService_1 = require("../services/quotaService");
const user_1 = require("../services/user");
const userArchiveService_1 = require("../services/userArchiveService");
const removalService_1 = require("../services/removalService");
const jobMutex_1 = require("./jobMutex");
const QUOTA_ENFORCEMENT_DELAY_MS = 100;
function setupQuotaJobs(getBotInstance) {
    // Run hourly - Remove inactive users who failed quota
    node_cron_1.default.schedule("0 * * * *", async () => {
        if (!settingsManager_1.settingsManager.getQuotaEnforcementEnabled()) {
            logger_1.logger.info("⏭️ Quota enforcement is disabled, skipping user removal");
            await (0, auditLog_1.logScheduledJob)("🧹 Remove Inactive Users (Hourly Activity Check)", "completed", "Quota enforcement is disabled - no users removed");
            return;
        }
        if (!jobMutex_1.jobMutex.tryAcquire("Remove Inactive Users"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Remove Inactive Users");
        logger_1.logger.info("Running Remove Inactive Users job (hourly activity check)");
        await (0, auditLog_1.logScheduledJob)("🧹 Remove Inactive Users (Hourly Activity Check)", "started");
        try {
            const cooldownMinutes = settingsManager_1.settingsManager.getQuotaFailureCooldownMinutes();
            // Check weekly quota failures
            const weeklyFailures = await (0, quotaService_1.getUsersFailingWeeklyQuota)();
            const failedWeeklyDeletes = [];
            for (const user of weeklyFailures) {
                try {
                    await (0, removalService_1.createUserRemoval)(user.telegram_id, 'quota_weekly', 'Failed to meet weekly media quota', user.alias, user.id, cooldownMinutes);
                    await (0, user_1.deleteUserWithReason)(user.id, 'quota_weekly');
                    logger_1.logger.info(`Deleted user ${user.alias} for failing weekly quota (cooldown: ${cooldownMinutes} minutes)`);
                    await (0, time_1.delay)(QUOTA_ENFORCEMENT_DELAY_MS);
                }
                catch (error) {
                    logger_1.logger.error(`Error deleting user ${user.id}`, { error });
                    failedWeeklyDeletes.push(user);
                    await (0, auditLog_1.logCriticalError)(`Failed to delete user ${user.alias} (ID: ${user.id}) for weekly quota failure`, { error: error instanceof Error ? error.message : String(error) }).catch(() => { });
                }
            }
            // Retry failed deletions once after a delay
            if (failedWeeklyDeletes.length > 0) {
                logger_1.logger.warn(`Retrying ${failedWeeklyDeletes.length} failed weekly quota deletions after delay`);
                await (0, time_1.delay)(5000);
                for (const user of failedWeeklyDeletes) {
                    try {
                        await (0, user_1.deleteUserWithReason)(user.id, 'quota_weekly');
                        logger_1.logger.info(`[RETRY] Successfully deleted user ${user.alias} for failing weekly quota`);
                        await (0, time_1.delay)(QUOTA_ENFORCEMENT_DELAY_MS);
                    }
                    catch (error) {
                        logger_1.logger.error(`[RETRY] Still failed to delete user ${user.id} after retry`, { error });
                    }
                }
            }
            // Check initial quota failures
            const initialFailures = await (0, quotaService_1.getUsersFailingInitialQuota)();
            const failedInitialDeletes = [];
            for (const user of initialFailures) {
                try {
                    await (0, removalService_1.createUserRemoval)(user.telegram_id, 'quota_initial', 'Failed to meet initial media quota during onboarding', user.alias, user.id, cooldownMinutes);
                    await (0, user_1.deleteUserWithReason)(user.id, 'quota_initial');
                    logger_1.logger.info(`Deleted user ${user.alias} for failing initial quota (cooldown: ${cooldownMinutes} minutes)`);
                    await (0, time_1.delay)(QUOTA_ENFORCEMENT_DELAY_MS);
                }
                catch (error) {
                    logger_1.logger.error(`Error deleting user ${user.id}`, { error });
                    failedInitialDeletes.push(user);
                    await (0, auditLog_1.logCriticalError)(`Failed to delete user ${user.alias} (ID: ${user.id}) for initial quota failure`, { error: error instanceof Error ? error.message : String(error) }).catch(() => { });
                }
            }
            // Retry failed deletions once after a delay
            if (failedInitialDeletes.length > 0) {
                logger_1.logger.warn(`Retrying ${failedInitialDeletes.length} failed initial quota deletions after delay`);
                await (0, time_1.delay)(5000);
                for (const user of failedInitialDeletes) {
                    try {
                        await (0, user_1.deleteUserWithReason)(user.id, 'quota_initial');
                        logger_1.logger.info(`[RETRY] Successfully deleted user ${user.alias} for failing initial quota`);
                        await (0, time_1.delay)(QUOTA_ENFORCEMENT_DELAY_MS);
                    }
                    catch (error) {
                        logger_1.logger.error(`[RETRY] Still failed to delete user ${user.id} after retry`, { error });
                    }
                }
            }
            // Remove incomplete users (null alias AND null joined_at)
            const { query, queryMany } = await Promise.resolve().then(() => __importStar(require("../../db")));
            const incompleteUsers = await queryMany(`SELECT * FROM users WHERE alias IS NULL AND joined_at IS NULL AND is_archived = FALSE`);
            for (const user of incompleteUsers) {
                await (0, userArchiveService_1.archiveUser)(user.id, 'incomplete');
            }
            const incompleteResult = await query(`UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = 'incomplete'
         WHERE alias IS NULL
         AND joined_at IS NULL
         AND is_archived = FALSE
         RETURNING id, telegram_id`);
            const incompleteDeleted = incompleteResult.rowCount || 0;
            if (incompleteDeleted > 0) {
                logger_1.logger.info(`Archived ${incompleteDeleted} incomplete users who never started approval flow`);
            }
            const totalDeleted = weeklyFailures.length + initialFailures.length + incompleteDeleted;
            logger_1.logger.info(`Quota enforcement complete. Weekly failures: ${weeklyFailures.length}, Initial failures: ${initialFailures.length}, Incomplete users: ${incompleteDeleted}`);
            await (0, auditLog_1.logScheduledJob)("🧹 Remove Inactive Users (Hourly Activity Check)", "completed", `Removed ${totalDeleted} inactive users: ${weeklyFailures.length} didn't meet weekly activity, ${initialFailures.length} didn't complete onboarding, ${incompleteDeleted} never started`);
            await (0, auditLog_1.logQuotaEnforcement)(totalDeleted, weeklyFailures, initialFailures, incompleteDeleted);
        }
        catch (error) {
            logger_1.logger.error("Error in quota enforcement job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🧹 Remove Inactive Users (Hourly Activity Check)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Quota enforcement job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Remove Inactive Users");
            logger_1.logger.info(`Remove Inactive Users job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Reset weekly quotas for users who need it (run every hour)
    node_cron_1.default.schedule("0 * * * *", async () => {
        if (!jobMutex_1.jobMutex.tryAcquire("Weekly Activity Reset"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Weekly Activity Reset");
        logger_1.logger.info("Running Weekly Activity Reset check (hourly)");
        try {
            const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../db")));
            const users = await queryMany("SELECT * FROM users WHERE weekly_period_start IS NOT NULL AND is_archived = FALSE");
            let resetCount = 0;
            let skippedForQuota = 0;
            for (const user of users) {
                try {
                    if ((0, quotaService_1.needsWeeklyReset)(user)) {
                        if (!(0, quotaService_1.hasMetWeeklyQuota)(user)) {
                            skippedForQuota++;
                            logger_1.logger.debug(`Skipping quota reset for user ${user.alias} (${user.id}) - hasn't met quota (${user.weekly_media_count} media)`);
                            continue;
                        }
                        await (0, quotaService_1.resetWeeklyQuota)(user.id);
                        resetCount++;
                        await (0, time_1.delay)(50);
                    }
                }
                catch (error) {
                    logger_1.logger.error(`Failed to reset quota for user ${user.id}`, { error });
                }
            }
            if (skippedForQuota > 0) {
                logger_1.logger.info(`Skipped quota reset for ${skippedForQuota} users who haven't met their weekly requirement (pending enforcement)`);
            }
            if (resetCount > 0) {
                logger_1.logger.info(`Reset weekly quota for ${resetCount} users`);
                await (0, auditLog_1.logScheduledJob)("🔄 Renew Weekly Activity Requirements (Hourly Check)", "completed", `Renewed activity period for ${resetCount} users (resets their 7-day activity counter)`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in weekly quota reset job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("🔄 Renew Weekly Activity Requirements (Hourly Check)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Weekly quota reset job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Weekly Activity Reset");
            logger_1.logger.info(`Weekly Activity Reset job completed in ${Date.now() - startTime}ms`);
        }
    });
    // Send 12-hour quota warnings to users approaching deadline (run every 30 minutes)
    node_cron_1.default.schedule("15,45 * * * *", async () => {
        if (!settingsManager_1.settingsManager.getQuotaEnforcementEnabled())
            return;
        if (!jobMutex_1.jobMutex.tryAcquire("Quota Warning"))
            return;
        const startTime = jobMutex_1.jobMutex.getStartTime("Quota Warning");
        logger_1.logger.info("Running Quota Warning check (every 30 minutes)");
        try {
            const { getUsersApproachingQuotaDeadline, createPendingQuotaWarning, getWeeklyQuotaForUser, updateQuotaWarningMessageId, } = await Promise.resolve().then(() => __importStar(require("../services/quotaService")));
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../services/user/recipientFilter")));
            const { sendMessageRateLimited } = await Promise.resolve().then(() => __importStar(require("../services/rateLimit")));
            const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
            const botInstance = getBotInstance();
            if (!botInstance) {
                logger_1.logger.warn("Bot instance not set, skipping quota warning job");
                return;
            }
            const approachingUsers = await getUsersApproachingQuotaDeadline();
            if (approachingUsers.length === 0) {
                logger_1.logger.debug("No users approaching quota deadline");
                return;
            }
            let warnedCount = 0;
            for (const user of approachingUsers) {
                try {
                    const requiredQuota = getWeeklyQuotaForUser(user);
                    const remaining = requiredQuota - user.weekly_media_count;
                    const periodEnd = new Date(new Date(user.weekly_period_start).getTime() +
                        7 * 24 * 60 * 60 * 1000);
                    const pendingWarning = await createPendingQuotaWarning(user.id, user.weekly_period_start);
                    if (pendingWarning.notification_message_id) {
                        continue;
                    }
                    const sentMessage = await sendMessageRateLimited(botInstance.api, user.telegram_id, `⚠️ <b>Quota Warning - Action Required</b>\n\n` +
                        `Your weekly media quota deadline is approaching!\n\n` +
                        `📊 <b>Progress:</b> ${user.weekly_media_count}/${requiredQuota}\n` +
                        `📉 <b>Still needed:</b> ${remaining} more media\n` +
                        `⏰ <b>Deadline:</b> ${periodEnd.toLocaleString()}\n\n` +
                        `<b>You will be removed from the lobby if you do not meet your quota.</b>\n\n` +
                        `⚠️ <b>You cannot send or receive messages until you acknowledge this warning.</b>\n\n` +
                        `After acknowledging, send photos or videos to the lobby to meet your requirement.`, {
                        parse_mode: "HTML",
                        reply_markup: new InlineKeyboard()
                            .text("✅ I Understand", `quota_warning_ack:${pendingWarning.id}`),
                    });
                    if (sentMessage &&
                        typeof sentMessage === "object" &&
                        "message_id" in sentMessage) {
                        await updateQuotaWarningMessageId(pendingWarning.id, sentMessage.message_id);
                    }
                    warnedCount++;
                    await (0, time_1.delay)(100);
                }
                catch (error) {
                    logger_1.logger.error(`Failed to send quota warning to user ${user.id}`, {
                        error,
                    });
                }
            }
            if (warnedCount > 0) {
                invalidateRecipientCache();
                logger_1.logger.info(`Sent ${warnedCount} quota deadline warnings`);
                await (0, auditLog_1.logScheduledJob)("⚠️ Quota Deadline Warnings (Every 30 Minutes)", "completed", `Warned ${warnedCount} user${warnedCount !== 1 ? "s" : ""} approaching quota deadline`);
            }
        }
        catch (error) {
            logger_1.logger.error("Error in quota warning job", { error });
            const errorMsg = error instanceof Error ? error.message : String(error);
            await (0, auditLog_1.logScheduledJob)("⚠️ Quota Deadline Warnings (Every 30 Minutes)", "failed", errorMsg);
            await (0, auditLog_1.logCriticalError)(`Quota warning job failed: ${errorMsg}`, {
                error: errorMsg,
                stack: error instanceof Error ? error.stack : undefined,
            }).catch(() => { });
        }
        finally {
            jobMutex_1.jobMutex.release("Quota Warning");
            logger_1.logger.info(`Quota Warning job completed in ${Date.now() - startTime}ms`);
        }
    });
}
