"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createUserRemoval = createUserRemoval;
exports.getUnacknowledgedRemoval = getUnacknowledgedRemoval;
exports.acknowledgeRemoval = acknowledgeRemoval;
exports.canUserReapply = canUserReapply;
exports.getUserRemovalHistory = getUserRemovalHistory;
exports.getRecentRemovals = getRecentRemovals;
exports.formatRemovalReason = formatRemovalReason;
exports.formatCooldownMessage = formatCooldownMessage;
exports.updateCooldownsByReason = updateCooldownsByReason;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
/**
 * Create a user removal record
 * This persists by telegram_id so it survives user deletion
 *
 * @param telegramId - User's Telegram ID
 * @param reason - Type of removal
 * @param reasonText - Human-readable reason (e.g., specific rejection reason)
 * @param userAlias - User's alias at time of removal
 * @param userId - User's database ID (will be orphaned after deletion)
 * @param cooldownMinutes - Minutes before user can reapply (0 = immediate)
 * @param adminTelegramId - Admin who performed the action
 * @param adminAlias - Admin's alias
 */
async function createUserRemoval(telegramId, reason, reasonText, userAlias, userId, cooldownMinutes = 0, adminTelegramId = null, adminAlias = null) {
    // Use parameterized query with CASE WHEN to safely handle cooldown interval
    // This avoids SQL injection by never interpolating cooldownMinutes into the SQL string
    const removal = await (0, db_1.queryOne)(`INSERT INTO user_removals
     (telegram_id, reason, reason_text, user_alias, user_id,
      can_reapply_at, removed_by_admin_telegram_id, removed_by_admin_alias)
     VALUES ($1, $2, $3, $4, $5,
       CASE WHEN $6 > 0 THEN NOW() + ($6 * INTERVAL '1 minute') ELSE NULL END,
       $7, $8)
     RETURNING *`, [
        telegramId,
        reason,
        reasonText,
        userAlias,
        userId,
        cooldownMinutes,
        adminTelegramId,
        adminAlias,
    ]);
    if (!removal) {
        throw new Error(`Failed to create user removal for telegram_id=${telegramId}`);
    }
    logger_1.logger.info(`Created removal record for telegram_id ${telegramId}`, {
        reason,
        reasonText,
        cooldownMinutes,
        adminAlias,
    });
    return removal;
}
/**
 * Get the most recent unacknowledged removal for a user
 * Used to show the removal reason when a user returns
 */
async function getUnacknowledgedRemoval(telegramId) {
    return (0, db_1.queryOne)(`SELECT * FROM user_removals
     WHERE telegram_id = $1 AND acknowledged_at IS NULL
     ORDER BY removed_at DESC
     LIMIT 1`, [telegramId]);
}
/**
 * Mark a removal as acknowledged by the user
 * This allows them to proceed with reapplication (subject to cooldown)
 */
async function acknowledgeRemoval(removalId) {
    await (0, db_1.query)(`UPDATE user_removals SET acknowledged_at = NOW() WHERE id = $1`, [
        removalId,
    ]);
    logger_1.logger.debug(`Acknowledged removal ${removalId}`);
}
/**
 * Check if user can reapply
 * Returns whether they can reapply and when if not
 */
async function canUserReapply(telegramId) {
    // First check for unacknowledged removals
    const unacknowledged = await getUnacknowledgedRemoval(telegramId);
    if (unacknowledged) {
        return {
            canReapply: false,
            lastRemoval: unacknowledged,
            needsAcknowledgment: true,
        };
    }
    // Check for cooldown on most recent removal
    const lastRemoval = await (0, db_1.queryOne)(`SELECT * FROM user_removals
     WHERE telegram_id = $1
     ORDER BY removed_at DESC
     LIMIT 1`, [telegramId]);
    if (!lastRemoval) {
        return { canReapply: true };
    }
    // Check if cooldown has passed
    if (lastRemoval.can_reapply_at) {
        const canReapplyAt = new Date(lastRemoval.can_reapply_at);
        if (canReapplyAt > new Date()) {
            return {
                canReapply: false,
                waitUntil: canReapplyAt,
                lastRemoval,
            };
        }
    }
    return { canReapply: true, lastRemoval };
}
/**
 * Get all removals for a user (for audit/history)
 */
async function getUserRemovalHistory(telegramId) {
    return (0, db_1.queryMany)(`SELECT * FROM user_removals
     WHERE telegram_id = $1
     ORDER BY removed_at DESC`, [telegramId]);
}
/**
 * Get recent removals for admin dashboard
 */
async function getRecentRemovals(limit = 50) {
    return (0, db_1.queryMany)(`SELECT * FROM user_removals
     ORDER BY removed_at DESC
     LIMIT $1`, [limit]);
}
/**
 * Format removal reason for display to user
 */
function formatRemovalReason(removal) {
    const reasonLabels = {
        rejected: "Application Rejected",
        quota_weekly: "Weekly Quota Not Met",
        quota_initial: "Initial Quota Not Met",
        kicked: "Kicked from Lobby",
        banned: "Banned",
        other: "Removed",
    };
    const label = reasonLabels[removal.reason] || "Removed";
    const text = removal.reason_text ? `\n\n<b>Reason:</b> ${removal.reason_text}` : "";
    const date = new Date(removal.removed_at).toLocaleDateString();
    return `<b>${label}</b>${text}\n<i>Date: ${date}</i>`;
}
/**
 * Format cooldown message for display
 */
function formatCooldownMessage(waitUntil) {
    const now = new Date();
    const diffMs = waitUntil.getTime() - now.getTime();
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    const diffHours = Math.ceil(diffMs / (1000 * 60 * 60));
    if (diffDays > 1) {
        return `You must wait ${diffDays} days before you can reapply.`;
    }
    else if (diffHours > 1) {
        return `You must wait ${diffHours} hours before you can reapply.`;
    }
    else {
        const diffMinutes = Math.ceil(diffMs / (1000 * 60));
        return `You must wait ${diffMinutes} minutes before you can reapply.`;
    }
}
/**
 * Update can_reapply_at for all removals matching given reason(s)
 * Used when cooldown settings are changed to apply retroactively
 *
 * @param reasons - Array of removal reasons to update (e.g., ['quota_weekly', 'quota_initial'])
 * @param newCooldownMinutes - New cooldown in minutes (0 = remove cooldown)
 * @returns Number of records updated
 */
async function updateCooldownsByReason(reasons, newCooldownMinutes) {
    if (reasons.length === 0) {
        return 0;
    }
    // Build parameterized query for multiple reasons
    const reasonPlaceholders = reasons.map((_, i) => `$${i + 1}`).join(", ");
    let result;
    if (newCooldownMinutes === 0) {
        // Remove cooldown (set to NULL)
        result = await (0, db_1.query)(`UPDATE user_removals
       SET can_reapply_at = NULL
       WHERE reason IN (${reasonPlaceholders})
       AND can_reapply_at IS NOT NULL`, reasons);
    }
    else {
        // Recalculate cooldown from removed_at timestamp
        const cooldownParam = reasons.length + 1;
        result = await (0, db_1.query)(`UPDATE user_removals
       SET can_reapply_at = removed_at + ($${cooldownParam} * INTERVAL '1 minute')
       WHERE reason IN (${reasonPlaceholders})`, [...reasons, newCooldownMinutes]);
    }
    const updatedCount = result.rowCount || 0;
    if (updatedCount > 0) {
        logger_1.logger.info(`Updated cooldown for ${updatedCount} removal records`, {
            reasons,
            newCooldownMinutes,
        });
    }
    return updatedCount;
}
