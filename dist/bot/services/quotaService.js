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
exports.incrementInitialMediaCount = incrementInitialMediaCount;
exports.incrementWeeklyMediaCount = incrementWeeklyMediaCount;
exports.hasMetInitialQuota = hasMetInitialQuota;
exports.isAwaitingApproval = isAwaitingApproval;
exports.isInitialWindowExpired = isInitialWindowExpired;
exports.needsWeeklyReset = needsWeeklyReset;
exports.resetWeeklyQuota = resetWeeklyQuota;
exports.getWeeklyQuotaForUser = getWeeklyQuotaForUser;
exports.hasMetWeeklyQuota = hasMetWeeklyQuota;
exports.getUsersFailingWeeklyQuota = getUsersFailingWeeklyQuota;
exports.getUsersFailingInitialQuota = getUsersFailingInitialQuota;
exports.getUsersWithLowQuota = getUsersWithLowQuota;
exports.getQuotaProgress = getQuotaProgress;
exports.getUsersApproachingQuotaDeadline = getUsersApproachingQuotaDeadline;
exports.createPendingQuotaWarning = createPendingQuotaWarning;
exports.getUserPendingQuotaWarning = getUserPendingQuotaWarning;
exports.acknowledgeQuotaWarning = acknowledgeQuotaWarning;
exports.updateQuotaWarningMessageId = updateQuotaWarningMessageId;
exports.autoAcknowledgeQuotaWarning = autoAcknowledgeQuotaWarning;
const db_1 = require("../../db");
const settingsManager_1 = require("../../utils/settingsManager");
const time_1 = require("../../utils/time");
const rankService_1 = require("./rankService");
const config_1 = require("../../utils/config");
const logger_1 = require("../../utils/logger");
const roleService_1 = require("./roleService");
/**
 * Increment user's initial media count towards onboarding requirement
 *
 * Used during the initial onboarding window (default: 30 minutes) to track
 * whether user has submitted enough media to trigger approval request.
 *
 * @param userId - Database ID of the user
 * @param count - Number to increment by (default: 1)
 * @returns Promise resolving to the new initial_media_count value
 */
async function incrementInitialMediaCount(userId, count = 1) {
    const result = await (0, db_1.queryOne)(`UPDATE users 
     SET initial_media_count = initial_media_count + $1 
     WHERE id = $2 
     RETURNING initial_media_count`, [count, userId]);
    return result?.initial_media_count || 0;
}
/**
 * Increment user's weekly media count and reputation points
 *
 * Increments both weekly_media_count (for quota tracking) and reputation (for rank calculation).
 * These counters track media submissions during the rolling 7-day window.
 * Weekly count resets after 7 days, but reputation accumulates permanently.
 *
 * IMPORTANT: Invalidates rank cache after updating reputation to ensure rank perks reflect new reputation.
 *
 * @param userId - Database ID of the user
 * @param mediaCount - Number to increment by (default: 1, can be higher for albums)
 */
async function incrementWeeklyMediaCount(userId, mediaCount = 1) {
    const result = await (0, db_1.queryOne)(`UPDATE users
     SET weekly_media_count = weekly_media_count + $1,
         reputation = reputation + $1
     WHERE id = $2
     RETURNING reputation, backup_invite_sent_at, telegram_id, alias, weekly_media_count, weekly_period_start`, [mediaCount, userId]);
    if (!result)
        return;
    // Invalidate rank cache for this user's reputation value
    if (result.reputation !== undefined) {
        (0, rankService_1.invalidateRankCache)(result.reputation);
        // Check if user just crossed 250 reputation threshold for backup invite
        if (config_1.config.backupGroupChatId) {
            await checkAndEnqueueBackupInvite(userId, result);
        }
    }
    // Auto-acknowledge pending quota warning if user now meets their quota
    if (result.weekly_period_start) {
        const requiredQuota = settingsManager_1.settingsManager.getWeeklyMediaRequirement();
        if (result.weekly_media_count >= requiredQuota) {
            try {
                const acked = await autoAcknowledgeQuotaWarning(userId);
                if (acked) {
                    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("./user/recipientFilter")));
                    invalidateRecipientCache();
                    logger_1.logger.info(`Auto-acknowledged quota warning for user ${userId} (met quota)`);
                }
            }
            catch (error) {
                logger_1.logger.error("Failed to auto-acknowledge quota warning", { error, userId });
            }
        }
    }
}
/**
 * Check if user should receive backup invite and enqueue job
 * Called after reputation increment, checks configured threshold
 */
async function checkAndEnqueueBackupInvite(userId, userData) {
    // Skip if already sent or below threshold or no alias
    if (userData.backup_invite_sent_at !== null || userData.reputation < config_1.config.backupGroupReputationThreshold || !userData.alias) {
        return;
    }
    // Enqueue job asynchronously (non-blocking)
    try {
        const { enqueueBackupInviteJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
        await enqueueBackupInviteJob({
            userId: userId,
            userAlias: userData.alias,
            userReputation: userData.reputation,
            userTelegramId: userData.telegram_id,
            createdAt: Date.now(),
        });
        logger_1.logger.info(`Enqueued backup invite for user ${userData.alias} (rep: ${userData.reputation})`);
    }
    catch (error) {
        logger_1.logger.error("Failed to enqueue backup invite job", { error, userId });
    }
}
/**
 * Check if user has met initial onboarding quota
 *
 * Returns true if:
 * - User is already approved (is_approved = TRUE), OR
 * - User has submitted enough initial media
 *
 * This ensures approved users can always send messages regardless of
 * their initial_media_count (e.g., users approved via introduction-only mode).
 */
function hasMetInitialQuota(user) {
    // If user is already approved, they've completed onboarding
    if (user.is_approved) {
        return true;
    }
    return (user.initial_media_count >= settingsManager_1.settingsManager.getInitialMediaRequirement());
}
/**
 * Check if user is in initial approval pending state
 */
async function isAwaitingApproval(userId) {
    const count = await (0, db_1.queryCount)(`SELECT COUNT(*) as count FROM pending_approvals
     WHERE user_id = $1 AND status = 'pending'`, [userId]);
    return count > 0;
}
/**
 * Check if user's initial window has expired
 */
function isInitialWindowExpired(user) {
    if (!user.initial_window_expires_at) {
        return false;
    }
    return (0, time_1.isExpired)(user.initial_window_expires_at);
}
/**
 * Check if user needs weekly reset
 */
function needsWeeklyReset(user) {
    if (!user.weekly_period_start) {
        return true;
    }
    return (0, time_1.hasWeekPassed)(user.weekly_period_start);
}
/**
 * Reset user's weekly quota
 */
async function resetWeeklyQuota(userId) {
    await (0, db_1.query)(`UPDATE users 
     SET weekly_media_count = 0,
         weekly_period_start = NOW()
     WHERE id = $1`, [userId]);
}
/**
 * Get weekly media quota requirement for a specific user based on their rank
 * Users whose role has bypass_weekly_quota, whitelisted users (VIPs), and Immortal rank (quotaExempt) always return 0
 * Quota is calculated as: globalWeeklyRequirement * rankMultiplier
 */
function getWeeklyQuotaForUser(user) {
    // Check role-based quota bypass (replaces hardcoded admin/mod check)
    const role = (0, roleService_1.getUserRole)(user);
    if (role?.bypass_weekly_quota) {
        return 0;
    }
    // Whitelisted users (VIPs) bypass all quotas
    if (user.is_whitelisted) {
        return 0;
    }
    // Get rank-based quota (calculated from global setting * rank multiplier)
    return (0, rankService_1.getQuotaForRank)(user.reputation);
}
/**
 * Check if user has met weekly quota
 * Now uses rank-based quota requirements
 */
function hasMetWeeklyQuota(user) {
    const requiredQuota = getWeeklyQuotaForUser(user);
    // If quota is 0 (whitelisted or Immortal rank), always met
    if (requiredQuota === 0) {
        return true;
    }
    return user.weekly_media_count >= requiredQuota;
}
/**
 * Get all users who failed to meet their weekly media quota
 *
 * Returns users who:
 * - Are not whitelisted (VIPs)
 * - Are not admins or mods
 * - Are not banned
 * - Have an alias (joined the lobby)
 * - Started their weekly period more than 7 days ago
 * - Have submitted fewer media items than the global weekly requirement
 *
 * Used by the daily quota enforcement cron job to identify users for removal.
 *
 * NOTE: All users must meet the same global quota requirement.
 * Only Immortal rank (7000+ rep) is exempt and never returned.
 *
 * @returns Promise resolving to array of User objects failing weekly quota
 */
async function getUsersFailingWeeklyQuota() {
    const weekAgo = (0, time_1.addDays)(new Date(), -7);
    // Fetch all non-whitelisted, non-quota-exempt, non-banned, approved users with aliases who started their period over a week ago
    // Users whose role has bypass_weekly_quota and whitelisted users (VIPs) are exempt from quota enforcement
    // Only enforce on approved users - unapproved users (e.g., in re-approval flow) can't participate yet
    const result = await (0, db_1.query)(`SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_weekly_quota, FALSE) = FALSE
     AND u.is_banned = FALSE
     AND u.is_approved = TRUE
     AND u.is_archived = FALSE
     AND u.alias IS NOT NULL
     AND u.weekly_period_start < $1`, [weekAgo]);
    // Filter users based on global quota requirement
    // Only Immortal rank (7000+ rep) is exempt (quota = 0)
    const failingUsers = result.rows.filter((user) => {
        const requiredQuota = getWeeklyQuotaForUser(user);
        // Quota 0 = exempt (Immortal rank, whitelisted, or staff)
        if (requiredQuota === 0) {
            return false;
        }
        // Check if user failed to meet the global quota
        return user.weekly_media_count < requiredQuota;
    });
    return failingUsers;
}
/**
 * Get all users who failed to meet their initial onboarding quota
 *
 * Returns users who:
 * - Are NOT approved (approved users already completed onboarding)
 * - Are not awaiting approval (have a pending approval request)
 * - Are not whitelisted (VIPs are exempt)
 * - Are not admins or mods (staff are exempt)
 * - Have an expired initial window (default: 30 minutes)
 * - Submitted fewer media items than required for onboarding
 * - Have set an alias (started onboarding)
 * - Have a joined_at timestamp
 * - Are not banned
 *
 * Used by the hourly quota enforcement cron job to remove users who didn't complete onboarding.
 *
 * @returns Promise resolving to array of User objects failing initial quota
 */
async function getUsersFailingInitialQuota() {
    const now = new Date();
    const users = await (0, db_1.query)(`SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.initial_window_expires_at < $1
     AND u.initial_media_count < $2
     AND u.is_approved = FALSE
     AND u.alias IS NOT NULL
     AND u.joined_at IS NOT NULL
     AND u.is_banned = FALSE
     AND u.is_archived = FALSE
     AND u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_initial_quota, FALSE) = FALSE
     AND NOT EXISTS (
       SELECT 1 FROM pending_approvals pa
       WHERE pa.user_id = u.id AND pa.status = 'pending'
     )`, [now, settingsManager_1.settingsManager.getInitialMediaRequirement()]);
    return users.rows;
}
/**
 * Get users with low quota progress (at risk of failing weekly quota)
 *
 * Returns users who:
 * - Are regular users (not admin/mod/whitelisted)
 * - Have an active weekly period
 * - Are below a certain percentage of their quota requirement
 *
 * @param progressThreshold - Maximum progress percentage to include (default: 50%)
 * @param limit - Maximum number of users to return (default: 20)
 * @returns Promise resolving to array of UserQuotaInfo sorted by quota progress ascending
 */
async function getUsersWithLowQuota(progressThreshold = 50, limit = 20) {
    // Fetch all non-whitelisted, non-quota-exempt, non-banned users with active weekly periods
    const result = await (0, db_1.query)(`SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_weekly_quota, FALSE) = FALSE
     AND u.is_banned = FALSE
     AND u.is_archived = FALSE
     AND u.alias IS NOT NULL
     AND u.weekly_period_start IS NOT NULL
     ORDER BY u.weekly_media_count ASC`);
    const now = new Date();
    const usersWithQuotaInfo = [];
    for (const user of result.rows) {
        const requiredQuota = getWeeklyQuotaForUser(user);
        // Skip quota-exempt users (Immortal rank)
        if (requiredQuota === 0) {
            continue;
        }
        // Calculate days remaining in period
        const periodStart = new Date(user.weekly_period_start);
        const periodEnd = (0, time_1.addDays)(periodStart, 7);
        const daysRemaining = Math.max(0, Math.ceil((periodEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
        // Calculate progress percentage
        const quotaProgress = Math.round((user.weekly_media_count / requiredQuota) * 100);
        // Only include users below threshold who haven't already met quota
        if (quotaProgress < progressThreshold && user.weekly_media_count < requiredQuota) {
            usersWithQuotaInfo.push({
                user,
                requiredQuota,
                quotaProgress,
                daysRemaining,
            });
        }
    }
    // Sort by progress (lowest first) and limit results
    return usersWithQuotaInfo
        .sort((a, b) => a.quotaProgress - b.quotaProgress)
        .slice(0, limit);
}
/**
 * Calculate quota progress message
 * Shows global weekly quota (all ranks except Immortal must meet same requirement)
 */
function getQuotaProgress(user) {
    const weeklyQuota = getWeeklyQuotaForUser(user);
    // Special message for quota-exempt users (whitelisted, role-exempt, or Immortal rank)
    const weeklyProgress = weeklyQuota === 0
        ? `${user.weekly_media_count} (quota exempt)`
        : `${user.weekly_media_count}/${weeklyQuota}`;
    if (!user.initial_window_expires_at || hasMetInitialQuota(user)) {
        return `Weekly: ${weeklyProgress}`;
    }
    const initialProgress = `${user.initial_media_count}/${settingsManager_1.settingsManager.getInitialMediaRequirement()}`;
    return `Initial: ${initialProgress}, Weekly: ${weeklyProgress}`;
}
// ============================================================================
// Quota Warning Functions (12-hour pre-removal warnings)
// ============================================================================
/**
 * Get users approaching their weekly quota deadline (within 12 hours)
 * who have NOT yet met their quota and have NOT already been warned for this period.
 *
 * Uses weekly_period_start + 6.5 days < NOW() to mean "deadline is within 12 hours"
 * and weekly_period_start + 7 days >= NOW() to mean "deadline hasn't passed yet"
 */
async function getUsersApproachingQuotaDeadline() {
    const now = new Date();
    const sixAndHalfDaysAgo = new Date(now.getTime() - 6.5 * 24 * 60 * 60 * 1000);
    const sevenDaysAgo = (0, time_1.addDays)(now, -7);
    const result = await (0, db_1.query)(`SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE u.is_whitelisted = FALSE
     AND COALESCE(r.bypass_weekly_quota, FALSE) = FALSE
     AND u.is_banned = FALSE
     AND u.is_approved = TRUE
     AND u.is_archived = FALSE
     AND u.alias IS NOT NULL
     AND u.weekly_period_start IS NOT NULL
     AND u.weekly_period_start < $1
     AND u.weekly_period_start >= $2
     AND NOT EXISTS (
       SELECT 1 FROM pending_quota_warnings pqw
       WHERE pqw.user_id = u.id
       AND pqw.weekly_period_start = u.weekly_period_start
     )`, [sixAndHalfDaysAgo, sevenDaysAgo]);
    return result.rows.filter((user) => {
        const requiredQuota = getWeeklyQuotaForUser(user);
        if (requiredQuota === 0)
            return false;
        return user.weekly_media_count < requiredQuota;
    });
}
/**
 * Create a pending quota warning record.
 * Uses ON CONFLICT to ensure idempotency (one warning per user per period).
 */
async function createPendingQuotaWarning(userId, weeklyPeriodStart) {
    const result = await (0, db_1.queryOne)(`INSERT INTO pending_quota_warnings (user_id, weekly_period_start)
     VALUES ($1, $2)
     ON CONFLICT (user_id, weekly_period_start) DO NOTHING
     RETURNING *`, [userId, weeklyPeriodStart]);
    if (!result) {
        const existing = await (0, db_1.queryOne)(`SELECT * FROM pending_quota_warnings
       WHERE user_id = $1 AND weekly_period_start = $2`, [userId, weeklyPeriodStart]);
        return existing;
    }
    return result;
}
/**
 * Get the active (pending/unacknowledged) quota warning for a user.
 */
async function getUserPendingQuotaWarning(userId) {
    return (0, db_1.queryOne)(`SELECT * FROM pending_quota_warnings
     WHERE user_id = $1 AND status = 'pending'
     ORDER BY created_at DESC
     LIMIT 1`, [userId]);
}
/**
 * Acknowledge a quota warning - user can resume sending/receiving messages.
 */
async function acknowledgeQuotaWarning(pendingQuotaWarningId) {
    await (0, db_1.query)(`UPDATE pending_quota_warnings
     SET status = 'acknowledged', acknowledged_at = NOW()
     WHERE id = $1`, [pendingQuotaWarningId]);
}
/**
 * Update the notification_message_id for a quota warning.
 */
async function updateQuotaWarningMessageId(warningId, messageId) {
    await (0, db_1.query)(`UPDATE pending_quota_warnings
     SET notification_message_id = $1
     WHERE id = $2`, [messageId, warningId]);
}
/**
 * Auto-acknowledge pending quota warnings for a user who has met their quota.
 * Returns true if any warnings were acknowledged.
 */
async function autoAcknowledgeQuotaWarning(userId) {
    const result = await (0, db_1.query)(`UPDATE pending_quota_warnings
     SET status = 'acknowledged', acknowledged_at = NOW()
     WHERE user_id = $1 AND status = 'pending'`, [userId]);
    return (result.rowCount || 0) > 0;
}
