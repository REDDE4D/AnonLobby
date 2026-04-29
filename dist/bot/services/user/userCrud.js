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
exports.getUserByTelegramId = getUserByTelegramId;
exports.getUserByTelegramIdIncludeArchived = getUserByTelegramIdIncludeArchived;
exports.getUserByTelegramIdForAuth = getUserByTelegramIdForAuth;
exports.getUserById = getUserById;
exports.getUserByIdForRelay = getUserByIdForRelay;
exports.getUsersByIdsForRelay = getUsersByIdsForRelay;
exports.getUserByAlias = getUserByAlias;
exports.getUserByUsername = getUserByUsername;
exports.createUser = createUser;
exports.updateLastActive = updateLastActive;
exports.updateTelegramInfo = updateTelegramInfo;
exports.updateLastMediaAt = updateLastMediaAt;
exports.deleteUser = deleteUser;
exports.deleteUserWithReason = deleteUserWithReason;
exports.replaceTelegramId = replaceTelegramId;
exports.getActiveUsers = getActiveUsers;
exports.getActiveUserCount = getActiveUserCount;
exports.getActiveUsersForList = getActiveUsersForList;
exports.getAllUsers = getAllUsers;
exports.getAllUsersForList = getAllUsersForList;
exports.getAllAdmins = getAllAdmins;
exports.getAllMods = getAllMods;
exports.getAllWhitelistedUsers = getAllWhitelistedUsers;
exports.getInactiveUsersWithMissedQuota = getInactiveUsersWithMissedQuota;
const db_1 = require("../../../db");
const time_1 = require("../../../utils/time");
const config_1 = require("../../../utils/config");
const settingsManager_1 = require("../../../utils/settingsManager");
const logger_1 = require("../../../utils/logger");
const roleService_1 = require("../roleService");
const userArchiveService_1 = require("../userArchiveService");
const recipientFilter_1 = require("./recipientFilter");
/**
 * Get user by Telegram ID
 * @param telegramId - The Telegram user ID to search for
 * @returns Promise resolving to User object or null if not found
 */
async function getUserByTelegramId(telegramId) {
    return (0, db_1.queryOne)("SELECT * FROM users WHERE telegram_id = $1 AND is_archived = FALSE", [
        telegramId,
    ]);
}
/**
 * Get user by Telegram ID including archived users
 * Used by the restoration flow to detect soft-deleted users
 */
async function getUserByTelegramIdIncludeArchived(telegramId) {
    return (0, db_1.queryOne)("SELECT * FROM users WHERE telegram_id = $1", [
        telegramId,
    ]);
}
/**
 * Get user by Telegram ID - optimized for auth checks (fewer columns)
 * Use this for middleware auth checks where full user data isn't needed
 */
async function getUserByTelegramIdForAuth(telegramId) {
    return (0, db_1.queryOne)(`SELECT id, telegram_id, alias, role, is_banned, is_whitelisted
     FROM users WHERE telegram_id = $1 AND is_archived = FALSE`, [telegramId]);
}
/**
 * Get user by database ID
 * @param id - The internal database ID of the user
 * @returns Promise resolving to User object or null if not found
 * @throws Error on database query failure
 */
async function getUserById(id) {
    return (0, db_1.queryOne)("SELECT * FROM users WHERE id = $1", [id]);
}
/**
 * Get user by database ID - optimized for relay operations (fewer columns)
 * Use this for relay message mapping where full user data isn't needed
 */
async function getUserByIdForRelay(id) {
    return (0, db_1.queryOne)(`SELECT id, telegram_id, alias FROM users WHERE id = $1`, [id]);
}
/**
 * Get multiple users by IDs - optimized batch lookup for relay operations
 * Significantly more efficient than multiple single queries
 */
async function getUsersByIdsForRelay(ids) {
    if (ids.length === 0)
        return [];
    return (0, db_1.queryMany)(`SELECT id, telegram_id, alias FROM users WHERE id = ANY($1)`, [ids]);
}
/**
 * Get user by their alias
 * @param alias - The user's alias to search for (case-sensitive)
 * @returns Promise resolving to User object or null if not found
 */
async function getUserByAlias(alias) {
    // Import logger for debugging
    const { logger } = await Promise.resolve().then(() => __importStar(require("../../../utils/logger")));
    // Debug logging to investigate encoding issues
    logger.debug(`getUserByAlias - searching for: "${alias}"`, {
        aliasLength: alias.length,
        aliasBytes: Buffer.from(alias).toString("hex"),
        codePoints: Array.from(alias).map((c) => c.codePointAt(0)),
    });
    const result = await (0, db_1.queryOne)("SELECT * FROM users WHERE LOWER(alias) = LOWER($1) AND is_archived = FALSE", [
        alias,
    ]);
    logger.debug(`getUserByAlias - result: ${result ? "found" : "not found"}`, {
        searchedAlias: alias,
        foundAlias: result?.alias,
    });
    return result;
}
/**
 * Get user by their Telegram username (case-insensitive)
 * @param username - The Telegram username to search for (without @ prefix)
 * @returns Promise resolving to User object or null if not found
 */
async function getUserByUsername(username) {
    return (0, db_1.queryOne)("SELECT * FROM users WHERE LOWER(username) = LOWER($1) AND is_archived = FALSE", [username]);
}
/**
 * Create a new user or update existing user on reconnect
 *
 * Uses ON CONFLICT to handle race conditions when the same user connects multiple times simultaneously.
 * For the initial admin (configured via INITIAL_ADMIN_TELEGRAM_ID), automatically sets role to 'admin'.
 * On reconnect, updates last_active_at and user profile fields while preserving elevated roles.
 *
 * IMPORTANT: If the user was previously archived (e.g., removed for quota failure), this function
 * will restore their data from the archive, preserving their reputation and other earned attributes.
 *
 * @param telegramId - The user's Telegram ID
 * @param firstName - Optional first name from Telegram profile
 * @param lastName - Optional last name from Telegram profile
 * @param username - Optional username from Telegram profile
 * @param languageCode - Optional language code from Telegram
 * @returns Promise resolving to the created or updated User object
 * @throws {Error} If user creation/update fails
 */
async function createUser(telegramId, firstName, lastName, username, languageCode) {
    const now = new Date();
    const initialWindowExpires = (0, time_1.addMinutes)(now, settingsManager_1.settingsManager.getInitialMediaWindowMinutes());
    // Check if this user should be the initial admin
    const isInitialAdmin = config_1.config.initialAdminTelegramId &&
        telegramId.toString() === config_1.config.initialAdminTelegramId;
    const role = isInitialAdmin ? "admin" : "user";
    // Check if user has an archived record that can be restored
    const archivedUser = await (0, userArchiveService_1.findArchivedUser)(telegramId);
    if (archivedUser && (0, userArchiveService_1.isRestorableReason)(archivedUser.deletionReason)) {
        // User was previously removed - restore from archive
        logger_1.logger.info(`Restoring user from archive: telegram_id=${telegramId}, ` +
            `previous_alias=${archivedUser.alias}, reputation=${archivedUser.reputation}, ` +
            `archived_reason=${archivedUser.deletionReason}`);
        // Try soft-unarchive first (user row still exists from soft-delete)
        const existingUser = await getUserByTelegramIdIncludeArchived(telegramId);
        if (existingUser?.is_archived) {
            const user = await (0, userArchiveService_1.unarchiveUser)(existingUser.id, { resetWeeklyQuota: true });
            if (user) {
                await (0, userArchiveService_1.markArchiveAsRestored)(archivedUser.archiveId);
                await updateTelegramInfo(user.id, firstName, lastName, username, languageCode);
                logger_1.logger.info(`Successfully unarchived user: id=${user.id}, alias=${user.alias}, ` +
                    `reputation=${user.reputation}, role=${user.role}`);
                return user;
            }
        }
        // Fallback for legacy hard-deleted users: INSERT new record
        // Determine the role: preserve admin/mod roles, use archived role if it was elevated
        let restoredRole = role; // Default to current role calculation
        if (archivedUser.role === 'admin' || archivedUser.role === 'mod') {
            restoredRole = archivedUser.role;
        }
        // Look up role_id for dual-write
        const restoredRoleObj = roleService_1.roleCache.getByName(restoredRole);
        const restoredRoleId = restoredRoleObj?.id ?? null;
        // Create user with restored data
        // Note: We restore reputation and some attributes but reset quota counters
        // so the user starts fresh with their weekly requirement
        const user = await (0, db_1.queryOne)(`INSERT INTO users (
        telegram_id,
        alias,
        created_at,
        last_active_at,
        joined_at,
        initial_window_expires_at,
        weekly_period_start,
        weekly_media_count,
        initial_media_count,
        role,
        role_id,
        reputation,
        is_whitelisted,
        is_approved,
        profile_bio,
        custom_reactions,
        first_name,
        last_name,
        username,
        language_code
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
      ON CONFLICT (telegram_id) DO UPDATE
      SET last_active_at = EXCLUDED.last_active_at,
          alias = EXCLUDED.alias,
          joined_at = EXCLUDED.joined_at,
          initial_window_expires_at = EXCLUDED.initial_window_expires_at,
          weekly_period_start = EXCLUDED.weekly_period_start,
          weekly_media_count = EXCLUDED.weekly_media_count,
          initial_media_count = EXCLUDED.initial_media_count,
          is_archived = FALSE,
          archived_at = NULL,
          archived_reason = NULL,
          is_banned = FALSE,
          ban_reason = NULL,
          banned_until = NULL,
          role = CASE
            WHEN users.role IN ('admin', 'mod') THEN users.role
            ELSE EXCLUDED.role
          END,
          role_id = CASE
            WHEN users.role IN ('admin', 'mod') THEN users.role_id
            ELSE EXCLUDED.role_id
          END,
          reputation = EXCLUDED.reputation,
          is_whitelisted = EXCLUDED.is_whitelisted,
          is_approved = EXCLUDED.is_approved,
          profile_bio = EXCLUDED.profile_bio,
          custom_reactions = EXCLUDED.custom_reactions,
          first_name = EXCLUDED.first_name,
          last_name = EXCLUDED.last_name,
          username = EXCLUDED.username,
          language_code = EXCLUDED.language_code
      RETURNING *`, [
            telegramId,
            archivedUser.alias, // Restore their previous alias
            now,
            now,
            archivedUser.joinedAt, // Restore their original joined_at timestamp
            null, // No initial window - they already completed onboarding before
            now, // Fresh weekly period start
            0, // Reset weekly count to 0
            settingsManager_1.settingsManager.getInitialMediaRequirement(), // Already met initial requirement
            restoredRole,
            restoredRoleId,
            archivedUser.reputation, // Preserve reputation!
            archivedUser.isWhitelisted,
            true, // Restored users were previously approved
            archivedUser.profileBio,
            archivedUser.customReactions,
            firstName || null,
            lastName || null,
            username || null,
            languageCode || null,
        ]);
        if (!user) {
            throw new Error(`Failed to restore user from archive with telegram_id=${telegramId}. ` +
                `Database returned null. Check for constraint violations or connection issues.`);
        }
        // Clear any lingering pending warnings/quota warnings
        try {
            await (0, db_1.query)(`DELETE FROM pending_warnings WHERE user_id = $1`, [user.id]);
            await (0, db_1.query)(`UPDATE pending_quota_warnings SET status = 'acknowledged', acknowledged_at = NOW()
         WHERE user_id = $1 AND status = 'pending'`, [user.id]);
        }
        catch (clearError) {
            logger_1.logger.warn(`Failed to clear pending warnings for restored user ${user.id}`, { error: clearError });
        }
        // Mark the archive record as restored
        await (0, userArchiveService_1.markArchiveAsRestored)(archivedUser.archiveId);
        logger_1.logger.info(`Successfully restored user from archive (legacy): id=${user.id}, alias=${user.alias}, ` +
            `reputation=${user.reputation}, role=${user.role}`);
        return user;
    }
    if (archivedUser && (0, userArchiveService_1.isReapprovableReason)(archivedUser.deletionReason)) {
        // Quota failure user returning - restore alias + reputation but require re-approval
        logger_1.logger.info(`Restoring quota-failed user for re-approval: telegram_id=${telegramId}, ` +
            `previous_alias=${archivedUser.alias}, reputation=${archivedUser.reputation}, ` +
            `archived_reason=${archivedUser.deletionReason}`);
        // Try soft-unarchive first (user row still exists from soft-delete)
        const existingUser = await getUserByTelegramIdIncludeArchived(telegramId);
        if (existingUser?.is_archived) {
            const user = await (0, userArchiveService_1.unarchiveUser)(existingUser.id, {
                resetWeeklyQuota: true,
                requireReapproval: true,
            });
            if (user) {
                await (0, userArchiveService_1.markArchiveAsRestored)(archivedUser.archiveId);
                await updateTelegramInfo(user.id, firstName, lastName, username, languageCode);
                logger_1.logger.info(`Unarchived quota-failed user for re-approval: id=${user.id}, alias=${user.alias}, ` +
                    `reputation=${user.reputation}, needs_reapproval=true`);
                return user;
            }
        }
        // Fallback for legacy hard-deleted users: INSERT new record
        let restoredRole = role;
        if (archivedUser.role === 'admin' || archivedUser.role === 'mod') {
            restoredRole = archivedUser.role;
        }
        // Look up role_id for dual-write
        const reapprovalRoleObj = roleService_1.roleCache.getByName(restoredRole);
        const reapprovalRoleId = reapprovalRoleObj?.id ?? null;
        const user = await (0, db_1.queryOne)(`INSERT INTO users (
        telegram_id,
        alias,
        created_at,
        last_active_at,
        joined_at,
        initial_window_expires_at,
        weekly_period_start,
        weekly_media_count,
        initial_media_count,
        role,
        role_id,
        reputation,
        is_whitelisted,
        is_approved,
        needs_reapproval,
        profile_bio,
        custom_reactions,
        first_name,
        last_name,
        username,
        language_code
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
      ON CONFLICT (telegram_id) DO UPDATE
      SET last_active_at = EXCLUDED.last_active_at,
          alias = EXCLUDED.alias,
          joined_at = EXCLUDED.joined_at,
          initial_window_expires_at = EXCLUDED.initial_window_expires_at,
          weekly_period_start = EXCLUDED.weekly_period_start,
          weekly_media_count = EXCLUDED.weekly_media_count,
          initial_media_count = EXCLUDED.initial_media_count,
          is_archived = FALSE,
          archived_at = NULL,
          archived_reason = NULL,
          is_banned = FALSE,
          ban_reason = NULL,
          banned_until = NULL,
          role = CASE
            WHEN users.role IN ('admin', 'mod') THEN users.role
            ELSE EXCLUDED.role
          END,
          role_id = CASE
            WHEN users.role IN ('admin', 'mod') THEN users.role_id
            ELSE EXCLUDED.role_id
          END,
          reputation = EXCLUDED.reputation,
          is_whitelisted = EXCLUDED.is_whitelisted,
          needs_reapproval = TRUE,
          is_approved = FALSE,
          profile_bio = EXCLUDED.profile_bio,
          custom_reactions = EXCLUDED.custom_reactions,
          first_name = EXCLUDED.first_name,
          last_name = EXCLUDED.last_name,
          username = EXCLUDED.username,
          language_code = EXCLUDED.language_code
      RETURNING *`, [
            telegramId,
            archivedUser.alias,
            now,
            now,
            archivedUser.joinedAt,
            null, // No initial window yet - will be set during re-approval flow
            now,
            0,
            0, // Reset initial media count - they need to redo approval
            restoredRole,
            reapprovalRoleId,
            archivedUser.reputation,
            archivedUser.isWhitelisted,
            false, // NOT approved - needs re-approval
            true, // needs_reapproval flag triggers re-approval flow in /start
            archivedUser.profileBio,
            archivedUser.customReactions,
            firstName || null,
            lastName || null,
            username || null,
            languageCode || null,
        ]);
        if (!user) {
            throw new Error(`Failed to restore user from archive for re-approval with telegram_id=${telegramId}. ` +
                `Database returned null. Check for constraint violations or connection issues.`);
        }
        // Clear any lingering pending warnings/quota warnings
        try {
            await (0, db_1.query)(`DELETE FROM pending_warnings WHERE user_id = $1`, [user.id]);
            await (0, db_1.query)(`UPDATE pending_quota_warnings SET status = 'acknowledged', acknowledged_at = NOW()
         WHERE user_id = $1 AND status = 'pending'`, [user.id]);
        }
        catch (clearError) {
            logger_1.logger.warn(`Failed to clear pending warnings for re-approval user ${user.id}`, { error: clearError });
        }
        await (0, userArchiveService_1.markArchiveAsRestored)(archivedUser.archiveId);
        logger_1.logger.info(`Restored quota-failed user for re-approval (legacy): id=${user.id}, alias=${user.alias}, ` +
            `reputation=${user.reputation}, needs_reapproval=true`);
        return user;
    }
    // No archive to restore - create new user normally
    // Use ON CONFLICT to handle race conditions
    // Role logic: Only upgrade from 'user' to 'admin' for initial admin, never downgrade
    // Look up role_id from roleCache for dual-write
    const roleObj = roleService_1.roleCache.getByName(role);
    const roleId = roleObj?.id ?? null;
    const user = await (0, db_1.queryOne)(`INSERT INTO users (
      telegram_id,
      created_at,
      last_active_at,
      initial_window_expires_at,
      weekly_period_start,
      role,
      role_id,
      first_name,
      last_name,
      username,
      language_code
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    ON CONFLICT (telegram_id) DO UPDATE
    SET last_active_at = EXCLUDED.last_active_at,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        username = EXCLUDED.username,
        language_code = EXCLUDED.language_code,
        is_archived = FALSE,
        archived_at = NULL,
        archived_reason = NULL,
        initial_media_count = 0,
        initial_window_expires_at = EXCLUDED.initial_window_expires_at,
        role = CASE
          WHEN users.role IN ('admin', 'mod') THEN users.role
          WHEN EXCLUDED.role = 'admin' THEN 'admin'
          ELSE users.role
        END,
        role_id = CASE
          WHEN users.role IN ('admin', 'mod') THEN users.role_id
          WHEN EXCLUDED.role = 'admin' THEN EXCLUDED.role_id
          ELSE users.role_id
        END
    RETURNING *`, [
        telegramId,
        now,
        now,
        initialWindowExpires,
        now,
        role,
        roleId,
        firstName || null,
        lastName || null,
        username || null,
        languageCode || null,
    ]);
    if (!user) {
        throw new Error(`Failed to create user with telegram_id=${telegramId}. ` +
            `Database returned null. Check for constraint violations or connection issues.`);
    }
    return user;
}
/**
 * Update user's last active timestamp
 */
async function updateLastActive(userId) {
    await (0, db_1.query)("UPDATE users SET last_active_at = NOW() WHERE id = $1", [
        userId,
    ]);
}
/**
 * Update user's Telegram information (name, username)
 */
async function updateTelegramInfo(userId, firstName, lastName, username, languageCode) {
    await (0, db_1.query)(`UPDATE users
     SET first_name = $2,
         last_name = $3,
         username = $4,
         language_code = $5
     WHERE id = $1`, [
        userId,
        firstName || null,
        lastName || null,
        username || null,
        languageCode || null,
    ]);
}
/**
 * Update user's last media timestamp
 */
async function updateLastMediaAt(userId) {
    await (0, db_1.query)("UPDATE users SET last_media_at = NOW() WHERE id = $1", [userId]);
}
/**
 * Delete a user from the database (permanent)
 * This will cascade delete all related records (messages, blocks, warnings, etc.)
 * Archives the user record before deletion with reason='other' (use deleteUserWithReason for better tracking)
 * @param userId - The user's database ID
 * @returns Promise resolving to true if user was deleted, false if user not found
 * @throws Error on database query failure
 */
async function deleteUser(userId) {
    // Archive + soft-delete in a single transaction to prevent the user
    // from ending up in both users (active) and archived_users tables
    const deleted = await (0, db_1.transaction)(async (client) => {
        await (0, userArchiveService_1.archiveUser)(userId, 'other', null, client);
        const result = await client.query(`UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = 'other'
       WHERE id = $1 AND is_archived = FALSE`, [userId]);
        return (result.rowCount ?? 0) > 0;
    });
    (0, recipientFilter_1.invalidateRecipientCache)();
    return deleted;
}
/**
 * Delete a user with explicit archiving reason (preferred method)
 * Archives the user record before deletion with specified reason for better audit trail
 * @param userId - The user's database ID
 * @param reason - Deletion reason (quota_weekly, quota_initial, incomplete, admin_manual, other)
 * @param deletedByAdminId - Admin ID who deleted the user (null for automated deletions)
 * @returns Promise resolving to true if user was deleted, false if user not found
 * @throws Error on database query failure
 */
async function deleteUserWithReason(userId, reason, deletedByAdminId = null) {
    // Archive + soft-delete in a single transaction to prevent the user
    // from ending up in both users (active) and archived_users tables.
    // If archiving fails, the transaction rolls back and the user is preserved.
    const deleted = await (0, db_1.transaction)(async (client) => {
        const archived = await (0, userArchiveService_1.archiveUser)(userId, reason, deletedByAdminId, client);
        if (!archived) {
            throw new Error(`Cannot delete user ${userId}: archiving failed (reason: ${reason}). ` +
                `User record preserved to prevent data loss.`);
        }
        const result = await client.query(`UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = $2
       WHERE id = $1 AND is_archived = FALSE`, [userId, reason]);
        return (result.rowCount ?? 0) > 0;
    });
    (0, recipientFilter_1.invalidateRecipientCache)();
    return deleted;
}
/**
 * Replace a user's Telegram ID (e.g. when their old account is deleted and they create a new one).
 * Updates the main users table and all auxiliary tables that store telegram_id as a data value.
 * All changes are wrapped in a single transaction for atomicity.
 */
async function replaceTelegramId(userId, oldTelegramId, newTelegramId) {
    await (0, db_1.transaction)(async (client) => {
        // Core update — always required
        await client.query(`UPDATE users SET telegram_id = $1 WHERE id = $2`, [newTelegramId, userId]);
        // Auxiliary tables that store telegram_id as data values.
        // Not all bot instances have every table (e.g. ticket_messages),
        // so we use SAVEPOINTs to skip missing tables without aborting the transaction.
        const auxiliaryUpdates = [
            { sql: `UPDATE staff_notification_messages SET telegram_id = $1 WHERE telegram_id = $2`, params: [newTelegramId, oldTelegramId] },
            { sql: `UPDATE poll_votes SET telegram_id = $1 WHERE telegram_id = $2`, params: [newTelegramId, oldTelegramId] },
            { sql: `UPDATE ticket_messages SET sender_telegram_id = $1 WHERE sender_telegram_id = $2`, params: [newTelegramId, oldTelegramId] },
            { sql: `UPDATE scheduled_announcements SET created_by_telegram_id = $1 WHERE created_by_telegram_id = $2`, params: [newTelegramId, oldTelegramId] },
        ];
        for (let i = 0; i < auxiliaryUpdates.length; i++) {
            const { sql, params } = auxiliaryUpdates[i];
            const sp = `sp_replace_tid_${i}`;
            await client.query(`SAVEPOINT ${sp}`);
            try {
                await client.query(sql, params);
                await client.query(`RELEASE SAVEPOINT ${sp}`);
            }
            catch (err) {
                await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
                // 42P01 = undefined_table — skip if table doesn't exist on this instance
                if (err?.code === "42P01") {
                    logger_1.logger.debug(`[replaceTelegramId] Skipping missing table: ${sql.match(/UPDATE (\S+)/)?.[1]}`);
                    continue;
                }
                throw err;
            }
        }
    });
}
/**
 * Get all active users (not banned, has alias)
 */
async function getActiveUsers() {
    return (0, db_1.queryMany)(`SELECT * FROM users
     WHERE is_banned = FALSE
     AND alias IS NOT NULL
     AND is_archived = FALSE
     ORDER BY last_active_at DESC`);
}
/**
 * Get count of active users (not banned, has alias, approved)
 * More efficient than fetching all users when only count is needed
 * Used for lobby capacity checks
 */
async function getActiveUserCount() {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM users
     WHERE is_banned = FALSE AND alias IS NOT NULL AND is_approved = TRUE AND is_archived = FALSE`);
    return parseInt(result?.count || '0', 10);
}
async function getActiveUsersForList() {
    return (0, db_1.queryMany)(`SELECT id, telegram_id, alias, role, reputation, is_whitelisted, last_active_at
     FROM users
     WHERE is_banned = FALSE AND alias IS NOT NULL AND is_archived = FALSE
     ORDER BY last_active_at DESC`);
}
/**
 * Get all users for admin/mod panel
 */
async function getAllUsers() {
    return (0, db_1.queryMany)("SELECT * FROM users WHERE is_archived = FALSE ORDER BY created_at DESC");
}
/**
 * Get all users - minimal fields for admin list displays
 */
async function getAllUsersForList() {
    return (0, db_1.queryMany)(`SELECT id, telegram_id, alias, role, reputation, is_whitelisted, last_active_at
     FROM users
     WHERE is_archived = FALSE
     ORDER BY created_at DESC`);
}
/**
 * Get all admin users
 * Queries by both legacy role ENUM and role_id (via roles table) for compatibility
 */
async function getAllAdmins() {
    return (0, db_1.queryMany)(`SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE (u.role = 'admin' OR r.name = 'admin') AND u.is_archived = FALSE
     ORDER BY u.last_active_at DESC`);
}
/**
 * Get all moderators
 * Queries by both legacy role ENUM and role_id (via roles table) for compatibility
 */
async function getAllMods() {
    return (0, db_1.queryMany)(`SELECT u.* FROM users u
     LEFT JOIN roles r ON u.role_id = r.id
     WHERE (u.role = 'mod' OR r.name = 'mod') AND u.is_archived = FALSE
     ORDER BY u.last_active_at DESC`);
}
/**
 * Get all whitelisted users
 */
async function getAllWhitelistedUsers() {
    return (0, db_1.queryMany)(`SELECT * FROM users
     WHERE is_whitelisted = TRUE AND is_archived = FALSE
     ORDER BY last_active_at DESC`);
}
/**
 * Get inactive users who have missed their weekly quota.
 * Excludes admins, mods, and whitelisted users.
 * @param inactiveDays - Number of days of inactivity (default: 7)
 * @returns Promise resolving to array of inactive users with missed quota
 */
async function getInactiveUsersWithMissedQuota(inactiveDays = 7) {
    const weeklyRequirement = settingsManager_1.settingsManager.getWeeklyMediaRequirement();
    return (0, db_1.queryMany)(`SELECT * FROM users
     WHERE is_banned = FALSE
     AND alias IS NOT NULL
     AND role = 'user'
     AND is_whitelisted = FALSE
     AND is_archived = FALSE
     AND last_active_at < NOW() - INTERVAL '1 day' * $1
     AND weekly_media_count < $2
     ORDER BY last_active_at ASC`, [inactiveDays, weeklyRequirement]);
}
