"use strict";
/**
 * Deactivated User Handler Module
 *
 * Handles cleanup of users who have deactivated their accounts or blocked the bot.
 * Automatically removes deactivated users from the database and logs the action.
 *
 * Uses a Redis cache to prevent race conditions where multiple concurrent relay
 * jobs try to send to the same blocked user. When a "blocked" error is detected,
 * the user is immediately marked in Redis so other jobs can skip them.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.markUserAsBlockedImmediate = markUserAsBlockedImmediate;
exports.removeDeactivatedUsers = removeDeactivatedUsers;
exports.extractDeactivatedUserIds = extractDeactivatedUserIds;
exports.countDeactivatedRelays = countDeactivatedRelays;
const user_1 = require("../../services/user");
const queue_1 = require("../../../queue");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const blockedUsersCache_1 = require("../../../utils/blockedUsersCache");
/**
 * Mark a user as blocked in Redis cache immediately
 *
 * Called as soon as a "blocked bot" error is detected, BEFORE the relay job
 * completes. This allows other concurrent relay jobs to skip this user
 * without hitting the Telegram API again.
 *
 * @param telegramId Telegram ID of the user who blocked the bot
 */
async function markUserAsBlockedImmediate(telegramId) {
    await (0, blockedUsersCache_1.markUserAsBlocked)(telegramId);
    logger_1.logger.info(`[DEACTIVATED_USERS] Marked user ${telegramId} as blocked in Redis cache`);
}
/**
 * Remove deactivated users from the database (archives them first)
 * Called when relay operations detect 403 errors (user blocked bot or deactivated account)
 *
 * This is called at the END of the relay job. Users are already marked as blocked
 * in Redis cache (via markUserAsBlockedImmediate) so other concurrent jobs skip them.
 *
 * @param deactivatedUserTelegramIds Array of Telegram IDs of deactivated users
 */
async function removeDeactivatedUsers(deactivatedUserTelegramIds) {
    if (deactivatedUserTelegramIds.length === 0) {
        return;
    }
    logger_1.logger.info(`[DEACTIVATED_USERS] Archiving and removing ${deactivatedUserTelegramIds.length} deactivated users from database`, { telegramIds: deactivatedUserTelegramIds });
    for (const telegramId of deactivatedUserTelegramIds) {
        try {
            const userToDelete = await (0, user_1.getUserByTelegramId)(telegramId);
            if (userToDelete) {
                // Cancel all pending jobs for this user before deletion
                const canceledJobs = await (0, queue_1.cancelAllJobsForUser)(userToDelete.id);
                logger_1.logger.info(`[DEACTIVATED_USERS] Canceled ${canceledJobs} pending jobs for user ${userToDelete.id}`, { userId: userToDelete.id, telegramId, canceledJobs });
                // Archive and delete user from database with proper reason
                await (0, user_1.deleteUserWithReason)(userToDelete.id, 'account_blocked_bot');
                logger_1.logger.info(`[DEACTIVATED_USERS] Archived and removed user: ${userToDelete.alias || "Unknown"} (telegram_id: ${telegramId})`, { userId: userToDelete.id, telegramId });
                // Clean up Redis cache entry (TTL would handle this, but cleanup is cleaner)
                await (0, blockedUsersCache_1.removeFromBlockedCache)(telegramId);
                // Log to BotLog for admin visibility
                await (0, auditLog_1.logCriticalError)(`User archived and removed due to bot blocking`, {
                    userId: userToDelete.id,
                    telegramId,
                    alias: userToDelete.alias,
                    reason: "User blocked the bot",
                    canceledJobs,
                    archived: true,
                });
            }
            else {
                // User already deleted (by another job), just clean up cache
                await (0, blockedUsersCache_1.removeFromBlockedCache)(telegramId);
                logger_1.logger.debug(`[DEACTIVATED_USERS] User ${telegramId} already removed, cleaned up cache`);
            }
        }
        catch (error) {
            logger_1.logger.error(`[DEACTIVATED_USERS] Failed to remove deactivated user ${telegramId}`, {
                error,
                telegramId,
            });
        }
    }
}
/**
 * Extract deactivated user IDs from relay results
 * Filters relay results to find users who were marked as deactivated
 *
 * @param relayResults Array of relay promise results
 * @returns Array of Telegram IDs of deactivated users
 */
function extractDeactivatedUserIds(relayResults) {
    const deactivatedIds = [];
    for (const result of relayResults) {
        if (result.status === "fulfilled" &&
            result.value.isDeactivated &&
            result.value.recipientTelegramId) {
            deactivatedIds.push(result.value.recipientTelegramId);
        }
    }
    return deactivatedIds;
}
/**
 * Count deactivated relays from results
 * Used for statistics and logging
 *
 * @param relayResults Array of relay promise results
 * @returns Number of deactivated users detected
 */
function countDeactivatedRelays(relayResults) {
    return relayResults.filter((r) => r.status === "fulfilled" && r.value.isDeactivated).length;
}
