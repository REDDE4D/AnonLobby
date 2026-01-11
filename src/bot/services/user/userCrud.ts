import { query, queryOne, queryMany } from "../../../db";
import { addMinutes } from "../../../utils/time";
import { config } from "../../../utils/config";
import { settingsManager } from "../../../utils/settingsManager";
import { User } from "../../../types/database";
import { archiveUser, type DeletionReason } from "../userArchiveService";

/**
 * Get user by Telegram ID
 * @param telegramId - The Telegram user ID to search for
 * @returns Promise resolving to User object or null if not found
 */
export async function getUserByTelegramId(
  telegramId: number
): Promise<User | null> {
  return queryOne<User>("SELECT * FROM users WHERE telegram_id = $1", [
    telegramId,
  ]);
}

/**
 * Get user by database ID
 * @param id - The internal database ID of the user
 * @returns Promise resolving to User object or null if not found
 * @throws Error on database query failure
 */
export async function getUserById(id: number): Promise<User | null> {
  return queryOne<User>("SELECT * FROM users WHERE id = $1", [id]);
}

/**
 * Get user by their alias
 * @param alias - The user's alias to search for (case-sensitive)
 * @returns Promise resolving to User object or null if not found
 */
export async function getUserByAlias(alias: string): Promise<User | null> {
  // Import logger for debugging
  const { logger } = await import("../../../utils/logger");

  // Debug logging to investigate encoding issues
  logger.debug(`getUserByAlias - searching for: "${alias}"`, {
    aliasLength: alias.length,
    aliasBytes: Buffer.from(alias).toString("hex"),
    codePoints: Array.from(alias).map((c) => c.codePointAt(0)),
  });

  const result = await queryOne<User>("SELECT * FROM users WHERE alias = $1", [
    alias,
  ]);

  logger.debug(`getUserByAlias - result: ${result ? "found" : "not found"}`, {
    searchedAlias: alias,
    foundAlias: result?.alias,
  });

  return result;
}

/**
 * Create a new user or update existing user on reconnect
 *
 * Uses ON CONFLICT to handle race conditions when the same user connects multiple times simultaneously.
 * For the initial admin (configured via INITIAL_ADMIN_TELEGRAM_ID), automatically sets role to 'admin'.
 * On reconnect, updates last_active_at and user profile fields while preserving elevated roles.
 *
 * @param telegramId - The user's Telegram ID
 * @param firstName - Optional first name from Telegram profile
 * @param lastName - Optional last name from Telegram profile
 * @param username - Optional username from Telegram profile
 * @param languageCode - Optional language code from Telegram
 * @returns Promise resolving to the created or updated User object
 * @throws {Error} If user creation/update fails
 */
export async function createUser(
  telegramId: number,
  firstName?: string,
  lastName?: string,
  username?: string,
  languageCode?: string
): Promise<User> {
  const now = new Date();
  const initialWindowExpires = addMinutes(
    now,
    settingsManager.getInitialMediaWindowMinutes()
  );

  // Check if this user should be the initial admin
  const isInitialAdmin =
    config.initialAdminTelegramId &&
    telegramId.toString() === config.initialAdminTelegramId;

  const role = isInitialAdmin ? "admin" : "user";

  // Use ON CONFLICT to handle race conditions
  // Role logic: Only upgrade from 'user' to 'admin' for initial admin, never downgrade
  const user = await queryOne<User>(
    `INSERT INTO users (
      telegram_id,
      created_at,
      last_active_at,
      initial_window_expires_at,
      weekly_period_start,
      role,
      first_name,
      last_name,
      username,
      language_code
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (telegram_id) DO UPDATE
    SET last_active_at = EXCLUDED.last_active_at,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        username = EXCLUDED.username,
        language_code = EXCLUDED.language_code,
        role = CASE
          WHEN users.role IN ('admin', 'mod') THEN users.role
          WHEN EXCLUDED.role = 'admin' THEN 'admin'
          ELSE users.role
        END
    RETURNING *`,
    [
      telegramId,
      now,
      now,
      initialWindowExpires,
      now,
      role,
      firstName || null,
      lastName || null,
      username || null,
      languageCode || null,
    ]
  );

  if (!user) {
    throw new Error(
      `Failed to create user with telegram_id=${telegramId}. ` +
        `Database returned null. Check for constraint violations or connection issues.`
    );
  }

  return user;
}

/**
 * Update user's last active timestamp
 */
export async function updateLastActive(userId: number): Promise<void> {
  await query("UPDATE users SET last_active_at = NOW() WHERE id = $1", [
    userId,
  ]);
}

/**
 * Update user's Telegram information (name, username)
 */
export async function updateTelegramInfo(
  userId: number,
  firstName?: string,
  lastName?: string,
  username?: string,
  languageCode?: string
): Promise<void> {
  await query(
    `UPDATE users
     SET first_name = $2,
         last_name = $3,
         username = $4,
         language_code = $5
     WHERE id = $1`,
    [
      userId,
      firstName || null,
      lastName || null,
      username || null,
      languageCode || null,
    ]
  );
}

/**
 * Update user's last media timestamp
 */
export async function updateLastMediaAt(userId: number): Promise<void> {
  await query("UPDATE users SET last_media_at = NOW() WHERE id = $1", [userId]);
}

/**
 * Delete a user from the database (permanent)
 * This will cascade delete all related records (messages, blocks, warnings, etc.)
 * Archives the user record before deletion with reason='other' (use deleteUserWithReason for better tracking)
 * @param userId - The user's database ID
 * @returns Promise resolving to true if user was deleted, false if user not found
 * @throws Error on database query failure
 */
export async function deleteUser(userId: number): Promise<boolean> {
  // Archive before deletion (default to 'other' if reason not specified)
  // This is a fallback - callers should use deleteUserWithReason() for better tracking
  await archiveUser(userId, 'other');

  const result = await query(`DELETE FROM users WHERE id = $1`, [userId]);

  return (result.rowCount ?? 0) > 0;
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
export async function deleteUserWithReason(
  userId: number,
  reason: DeletionReason,
  deletedByAdminId: number | null = null
): Promise<boolean> {
  // Archive first
  await archiveUser(userId, reason, deletedByAdminId);

  // Then delete
  const result = await query(`DELETE FROM users WHERE id = $1`, [userId]);

  return (result.rowCount ?? 0) > 0;
}

/**
 * Get all active users (not banned, has alias)
 */
export async function getActiveUsers(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE is_banned = FALSE
     AND alias IS NOT NULL
     ORDER BY last_active_at DESC`
  );
}

/**
 * Get all users for admin/mod panel
 */
export async function getAllUsers(): Promise<User[]> {
  return queryMany<User>("SELECT * FROM users ORDER BY created_at DESC");
}

/**
 * Get all admin users
 */
export async function getAllAdmins(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE role IN ('admin')
     ORDER BY last_active_at DESC`
  );
}

/**
 * Get all moderators
 */
export async function getAllMods(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE role IN ('mod')
     ORDER BY last_active_at DESC`
  );
}

/**
 * Get all whitelisted users
 */
export async function getAllWhitelistedUsers(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE is_whitelisted = TRUE
     ORDER BY last_active_at DESC`
  );
}
