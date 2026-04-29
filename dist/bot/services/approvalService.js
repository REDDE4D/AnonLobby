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
exports.createPendingApproval = createPendingApproval;
exports.createPendingApprovalEnhanced = createPendingApprovalEnhanced;
exports.updateApprovalNotificationMessageId = updateApprovalNotificationMessageId;
exports.getPendingApproval = getPendingApproval;
exports.updateApprovalStatus = updateApprovalStatus;
exports.getUserPendingApprovals = getUserPendingApprovals;
exports.deletePendingApproval = deletePendingApproval;
exports.hasBeenRejected = hasBeenRejected;
exports.getAllPendingApprovals = getAllPendingApprovals;
exports.getPendingApprovalCount = getPendingApprovalCount;
exports.approveUserWithCapacityCheck = approveUserWithCapacityCheck;
exports.markUserForReapproval = markUserForReapproval;
const db_1 = require("../../db");
/**
 * Create a pending approval request
 *
 * If a pending approval already exists for this user (due to race condition),
 * returns null instead of throwing an error. The unique constraint on the
 * database ensures atomicity.
 */
async function createPendingApproval(userId, messageIds) {
    try {
        const approval = await (0, db_1.queryOne)(`INSERT INTO pending_approvals (user_id, message_ids)
       VALUES ($1, $2)
       RETURNING *`, [userId, JSON.stringify(messageIds)]);
        if (!approval) {
            throw new Error(`Failed to create pending approval for user_id=${userId}, ` +
                `message_count=${messageIds.length}. ` +
                `Database returned null. Check constraints.`);
        }
        return approval;
    }
    catch (error) {
        // Check if error is a unique constraint violation (duplicate pending approval)
        // PostgreSQL error code 23505 = unique_violation
        if (error.code === "23505") {
            // Check if it's specifically the unique pending approval constraint
            if (error.constraint?.includes("pending") ||
                error.constraint?.includes("idx_pending_approvals_unique_user_pending")) {
                // This is expected during race conditions - another concurrent process
                // already created the approval. Return null to indicate "already exists"
                // Log at debug level to avoid polluting error logs
                const { logger } = await Promise.resolve().then(() => __importStar(require("../../utils/logger")));
                logger.debug(`Duplicate pending approval prevented by database constraint for user_id=${userId}`, { constraint: error.constraint });
                return null;
            }
        }
        // Re-throw any other errors
        throw error;
    }
}
/**
 * Create a pending approval request with enhanced fields
 *
 * This version accepts additional context including Telegram account details,
 * introduction text, and approval mode. Used by the configurable approval system.
 *
 * If a pending approval already exists for this user (due to race condition),
 * returns null instead of throwing an error.
 *
 * @param params - Enhanced approval parameters
 * @returns Created approval record or null if duplicate
 */
async function createPendingApprovalEnhanced(params) {
    try {
        const approval = await (0, db_1.queryOne)(`INSERT INTO pending_approvals (
        user_id,
        message_ids,
        approval_mode,
        introduction_text,
        telegram_account_age_days,
        telegram_username,
        telegram_is_premium,
        telegram_language_code
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *`, [
            params.userId,
            JSON.stringify(params.messageIds),
            params.approvalMode,
            params.introductionText || null,
            params.telegramAccountAgeDays || null,
            params.telegramUsername || null,
            params.telegramIsPremium || false,
            params.telegramLanguageCode || null,
        ]);
        if (!approval) {
            throw new Error(`Failed to create enhanced pending approval for user_id=${params.userId}. ` +
                `Database returned null. Check constraints.`);
        }
        return approval;
    }
    catch (error) {
        // Check if error is a unique constraint violation (duplicate pending approval)
        if (error.code === "23505") {
            if (error.constraint?.includes("pending") ||
                error.constraint?.includes("idx_pending_approvals_unique_user_pending")) {
                const { logger } = await Promise.resolve().then(() => __importStar(require("../../utils/logger")));
                logger.debug(`Duplicate pending approval prevented for user_id=${params.userId}`, { constraint: error.constraint });
                return null;
            }
        }
        // Re-throw any other errors
        throw error;
    }
}
/**
 * Update the notification message ID for an approval
 * This is called after sending the approval notification to track the message for cleanup
 */
async function updateApprovalNotificationMessageId(approvalId, messageId) {
    await (0, db_1.query)("UPDATE pending_approvals SET notification_message_id = $1 WHERE id = $2", [messageId, approvalId]);
}
/**
 * Get pending approval by ID
 */
async function getPendingApproval(id) {
    return (0, db_1.queryOne)("SELECT * FROM pending_approvals WHERE id = $1", [id]);
}
/**
 * Update approval status with optimistic locking
 * Only updates if the approval is currently pending
 * Returns null if the approval was already processed (race condition protection)
 */
async function updateApprovalStatus(id, status, reviewedByAdminId) {
    const approval = await (0, db_1.queryOne)(`UPDATE pending_approvals
     SET status = $1, updated_at = NOW(), reviewed_by_admin_id = $3
     WHERE id = $2 AND status = 'pending'
     RETURNING *`, [status, id, reviewedByAdminId ?? null]);
    // Returns null if no rows were updated (already processed)
    return approval;
}
/**
 * Get pending approvals for a user
 */
async function getUserPendingApprovals(userId) {
    return (0, db_1.queryMany)(`SELECT * FROM pending_approvals 
     WHERE user_id = $1 AND status = 'pending'
     ORDER BY created_at DESC`, [userId]);
}
/**
 * Delete pending approval
 */
async function deletePendingApproval(id) {
    const result = await (0, db_1.query)("DELETE FROM pending_approvals WHERE id = $1", [
        id,
    ]);
    return (result.rowCount || 0) > 0;
}
/**
 * Check if user has been rejected
 */
async function hasBeenRejected(userId) {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM pending_approvals
     WHERE user_id = $1 AND status = 'rejected'`, [userId]);
    return parseInt(result?.count || "0") > 0;
}
/**
 * Get all pending approvals
 */
async function getAllPendingApprovals() {
    return (0, db_1.queryMany)(`SELECT * FROM pending_approvals
     WHERE status = 'pending'
     ORDER BY created_at ASC`);
}
/**
 * Get count of pending approvals
 * More efficient than fetching all approvals when only count is needed
 */
async function getPendingApprovalCount() {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM pending_approvals
     WHERE status = 'pending'`);
    return parseInt(result?.count || "0", 10);
}
/**
 * Atomically approve a user if lobby capacity allows
 *
 * This function uses a conditional UPDATE that only succeeds if:
 * 1. The user is not already approved
 * 2. The lobby has capacity (active user count < max lobby size)
 *
 * This prevents race conditions where multiple concurrent approvals
 * could exceed the lobby capacity limit.
 *
 * @param userId - The database ID of the user to approve
 * @returns Object with success status and capacity info
 */
async function approveUserWithCapacityCheck(userId) {
    const { logger } = await Promise.resolve().then(() => __importStar(require("../../utils/logger")));
    const { default: settingsManager } = await Promise.resolve().then(() => __importStar(require("../../utils/settingsManager")));
    const maxLobbySize = settingsManager.getMaxLobbySize();
    logger.debug(`[APPROVAL] approveUserWithCapacityCheck called for userId=${userId}, maxLobbySize=${maxLobbySize}`);
    // If unlimited (0), just approve directly
    if (maxLobbySize === 0) {
        const result = await (0, db_1.query)(`UPDATE users SET is_approved = TRUE, needs_reapproval = FALSE,
       weekly_period_start = NOW(), weekly_media_count = 0, initial_media_count = 0,
       initial_window_expires_at = NULL
       WHERE id = $1 AND is_approved = FALSE RETURNING id`, [userId]);
        logger.debug(`[APPROVAL] Unlimited mode UPDATE result: rowCount=${result.rowCount}`);
        if ((result.rowCount || 0) === 0) {
            // Verify why - could be already approved or user doesn't exist
            const verifyUser = await (0, db_1.queryOne)(`SELECT is_approved, alias FROM users WHERE id = $1`, [userId]);
            if (!verifyUser) {
                logger.error(`[APPROVAL] CRITICAL: User ${userId} not found in database!`);
                return { success: false, reason: "capacity_full" }; // Fail safe
            }
            if (verifyUser.is_approved) {
                logger.debug(`[APPROVAL] User ${userId} was already approved`);
                return { success: false, reason: "already_approved" };
            }
            // User exists, not approved, but UPDATE didn't match - this shouldn't happen
            logger.error(`[APPROVAL] UNEXPECTED: User ${userId} exists with is_approved=${verifyUser.is_approved} but UPDATE returned 0 rows`);
            return { success: false, reason: "capacity_full" }; // Fail safe
        }
        // Verify the update actually persisted
        const verifyResult = await (0, db_1.queryOne)(`SELECT is_approved FROM users WHERE id = $1`, [userId]);
        if (!verifyResult?.is_approved) {
            logger.error(`[APPROVAL] CRITICAL: UPDATE reported success but is_approved is still FALSE for user ${userId}!`);
            return { success: false, reason: "capacity_full" }; // Fail safe
        }
        logger.info(`[APPROVAL] Successfully set is_approved=TRUE for user ${userId} (unlimited mode)`);
        return { success: true };
    }
    // Get current count before attempting update for logging
    const preCountResult = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM users
     WHERE is_banned = FALSE AND alias IS NOT NULL AND is_approved = TRUE AND is_archived = FALSE`);
    const preCount = parseInt(preCountResult?.count || "0", 10);
    logger.debug(`[APPROVAL] Pre-update count: ${preCount}/${maxLobbySize} approved users`);
    // Use atomic conditional update - only approves if capacity allows
    // The subquery count is evaluated atomically with the update
    // Also clears needs_reapproval and resets weekly quota to give a fresh 7-day period from approval
    const result = await (0, db_1.query)(`UPDATE users
     SET is_approved = TRUE, needs_reapproval = FALSE,
         weekly_period_start = NOW(), weekly_media_count = 0, initial_media_count = 0,
         initial_window_expires_at = NULL
     WHERE id = $1
       AND is_approved = FALSE
       AND (
         SELECT COUNT(*) FROM users
         WHERE is_banned = FALSE AND alias IS NOT NULL AND is_approved = TRUE AND is_archived = FALSE
       ) < $2
     RETURNING id`, [userId, maxLobbySize]);
    logger.debug(`[APPROVAL] Capacity-checked UPDATE result: rowCount=${result.rowCount}`);
    if ((result.rowCount || 0) > 0) {
        // Verify the update actually persisted
        const verifyResult = await (0, db_1.queryOne)(`SELECT is_approved FROM users WHERE id = $1`, [userId]);
        if (!verifyResult?.is_approved) {
            logger.error(`[APPROVAL] CRITICAL: UPDATE reported success but is_approved is still FALSE for user ${userId}!`);
            return { success: false, reason: "capacity_full" }; // Fail safe
        }
        logger.info(`[APPROVAL] Successfully set is_approved=TRUE for user ${userId} (capacity: ${preCount + 1}/${maxLobbySize})`);
        return { success: true };
    }
    // Update failed - determine why
    // Check if user was already approved
    const user = await (0, db_1.queryOne)(`SELECT is_approved, alias FROM users WHERE id = $1`, [userId]);
    if (!user) {
        logger.error(`[APPROVAL] CRITICAL: User ${userId} not found in database during approval!`);
        return { success: false, reason: "capacity_full" }; // Fail safe
    }
    if (user.is_approved) {
        logger.debug(`[APPROVAL] User ${userId} was already approved`);
        return { success: false, reason: "already_approved" };
    }
    // User not approved and update failed = capacity full
    const countResult = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM users
     WHERE is_banned = FALSE AND alias IS NOT NULL AND is_approved = TRUE AND is_archived = FALSE`);
    const activeCount = parseInt(countResult?.count || "0", 10);
    logger.warn(`[APPROVAL] Capacity full: cannot approve user ${userId}. Current: ${activeCount}/${maxLobbySize}`);
    return {
        success: false,
        reason: "capacity_full",
        activeCount,
        maxLobbySize,
    };
}
/**
 * Mark a user as needing re-approval (e.g., after being kicked)
 *
 * This function:
 * 1. Sets the needs_reapproval flag to TRUE
 * 2. Deletes any existing approval records
 * 3. Resets quota tracking fields
 *
 * The user's alias and other data are preserved.
 *
 * @param userId - The database ID of the user to mark for re-approval
 */
async function markUserForReapproval(userId) {
    await (0, db_1.transaction)(async (client) => {
        // 1. Set needs_reapproval flag, clear approval, and reset quota tracking atomically
        await client.query(`UPDATE users
       SET needs_reapproval = TRUE,
           is_approved = FALSE,
           initial_media_count = 0,
           initial_window_expires_at = NULL,
           has_submitted_intro = FALSE,
           intro_submitted_at = NULL
       WHERE id = $1`, [userId]);
        // 2. Delete existing approval records
        await client.query(`DELETE FROM pending_approvals WHERE user_id = $1`, [userId]);
    });
}
