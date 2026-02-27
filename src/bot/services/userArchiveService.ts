/**
 * User Archive Service
 * Handles archiving of user records before deletion
 */

import { query, queryOne, queryMany } from "../../db";
import { getUserById } from "./user/userCrud";
import { User } from "../../types/database";
import { logger } from "../../utils/logger";
import { roleCache } from "./roleService";

export type DeletionReason = 'quota_weekly' | 'quota_initial' | 'incomplete' | 'admin_manual' | 'account_blocked_bot' | 'account_deactivated' | 'bot_migration' | 'preban' | 'other';

/**
 * Archive a user before deletion
 * Creates a complete snapshot of the user record in archived_users table
 *
 * @param userId - Database ID of the user to archive
 * @param reason - Reason for deletion (quota_weekly, quota_initial, incomplete, admin_manual, other)
 * @param deletedByAdminId - Database ID of admin who deleted the user (null for automated deletions)
 * @returns Promise resolving to true if archived successfully, false if user not found or error occurred
 */
export async function archiveUser(
  userId: number,
  reason: DeletionReason,
  deletedByAdminId: number | null = null
): Promise<boolean> {
  try {
    // Fetch complete user record
    const user = await getUserById(userId);

    if (!user) {
      logger.warn(`Cannot archive user ${userId}: User not found in database`);
      return false;
    }

    // Compute daily media activity before deletion (messages use ON DELETE CASCADE)
    let dailyMediaActivity: object[] | null = null;
    try {
      const rows = await queryMany<{ date: string; type: string; count: string }>(
        `SELECT DATE(created_at) as date, type, COUNT(*) as count
         FROM messages
         WHERE sender_user_id = $1
         GROUP BY DATE(created_at), type
         ORDER BY date`,
        [userId]
      );
      if (rows.length > 0) {
        const byDate = new Map<string, Record<string, number>>();
        for (const row of rows) {
          const dateStr = new Date(row.date).toISOString().split('T')[0];
          if (!byDate.has(dateStr)) {
            byDate.set(dateStr, { total: 0 });
          }
          const entry = byDate.get(dateStr)!;
          const count = parseInt(row.count);
          entry[row.type] = (entry[row.type] || 0) + count;
          entry.total += count;
        }
        dailyMediaActivity = Array.from(byDate.entries()).map(([date, counts]) => ({
          date,
          ...counts,
        }));
      }
    } catch (err) {
      logger.warn(`Failed to compute daily activity for user ${userId}`, { error: err });
    }

    // Insert into archived_users with all user fields (including role_id for custom roles)
    await query(
      `INSERT INTO archived_users (
        deletion_reason,
        deleted_by_admin_id,
        id, telegram_id, alias, created_at, joined_at, last_active_at,
        role, role_id, is_banned, ban_reason, banned_until, is_whitelisted, reputation,
        initial_media_count, initial_window_expires_at,
        weekly_media_count, weekly_period_start,
        alias_changed_at, last_media_at,
        first_name, last_name, username, language_code,
        has_submitted_intro, intro_submitted_at,
        needs_reapproval,
        profile_bio, custom_reactions,
        pinned_messages_used_this_week, pinned_messages_reset_at,
        last_archive_purchase_at,
        daily_media_activity
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34
      )`,
      [
        reason,
        deletedByAdminId,
        user.id,
        user.telegram_id,
        user.alias || null,
        user.created_at,
        user.joined_at || null,
        user.last_active_at,
        user.role,
        user.role_id,
        user.is_banned,
        user.ban_reason || null,
        user.banned_until || null,
        user.is_whitelisted,
        user.reputation,
        user.initial_media_count,
        user.initial_window_expires_at || null,
        user.weekly_media_count,
        user.weekly_period_start || null,
        user.alias_changed_at || null,
        user.last_media_at || null,
        user.first_name || null,
        user.last_name || null,
        user.username || null,
        user.language_code || null,
        user.has_submitted_intro || null,
        user.intro_submitted_at || null,
        user.needs_reapproval || null,
        user.profile_bio || null,
        user.custom_reactions || null,
        user.pinned_messages_used_this_week || null,
        user.pinned_messages_reset_at || null,
        user.last_archive_purchase_at || null,
        dailyMediaActivity ? JSON.stringify(dailyMediaActivity) : null,
      ]
    );

    logger.info(`Archived user ${userId} (${user.alias || 'no alias'}) with reason: ${reason}`);
    return true;
  } catch (error) {
    logger.error(`Failed to archive user ${userId}`, { error, reason, deletedByAdminId });
    return false;
  }
}

/**
 * Archive multiple users in batch
 * Used for bulk deletion operations (e.g., admin cleaning up blocked users)
 *
 * @param userIds - Array of user database IDs to archive
 * @param reason - Reason for deletion
 * @param deletedByAdminId - Admin who deleted these users (null for automated)
 * @returns Promise resolving to count of successfully archived users
 */
export async function batchArchiveUsers(
  userIds: number[],
  reason: DeletionReason,
  deletedByAdminId: number | null = null
): Promise<number> {
  let successCount = 0;

  for (const userId of userIds) {
    const archived = await archiveUser(userId, reason, deletedByAdminId);
    if (archived) successCount++;
  }

  logger.info(`Batch archived ${successCount}/${userIds.length} users with reason: ${reason}`);
  return successCount;
}

/**
 * Archived user data returned for restoration
 */
export interface ArchivedUserData {
  archiveId: number;
  telegramId: number;
  alias: string | null;
  role: string;
  roleId: number | null;
  reputation: number;
  isWhitelisted: boolean;
  profileBio: string | null;
  customReactions: any;
  archivedAt: Date;
  deletionReason: DeletionReason;
  joinedAt: Date | null;
}

/**
 * Find the most recent archived record for a Telegram user
 * Used when a user returns to check if they should be restored
 *
 * @param telegramId - The user's Telegram ID
 * @returns Promise resolving to archived user data or null if not found
 */
export async function findArchivedUser(telegramId: number): Promise<ArchivedUserData | null> {
  try {
    const archived = await queryOne<{
      archive_id: number;
      telegram_id: number;
      alias: string | null;
      role: string;
      role_id: number | null;
      reputation: number;
      is_whitelisted: boolean;
      profile_bio: string | null;
      custom_reactions: any;
      archived_at: Date;
      deletion_reason: DeletionReason;
      restored_at: Date | null;
      joined_at: Date | null;
    }>(
      `SELECT archive_id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
              profile_bio, custom_reactions, archived_at, deletion_reason, restored_at, joined_at
       FROM archived_users
       WHERE telegram_id = $1
       AND restored_at IS NULL
       ORDER BY archived_at DESC
       LIMIT 1`,
      [telegramId]
    );

    if (!archived) {
      return null;
    }

    return {
      archiveId: archived.archive_id,
      telegramId: archived.telegram_id,
      alias: archived.alias,
      role: archived.role,
      roleId: archived.role_id,
      reputation: archived.reputation,
      isWhitelisted: archived.is_whitelisted,
      profileBio: archived.profile_bio,
      customReactions: archived.custom_reactions,
      archivedAt: archived.archived_at,
      deletionReason: archived.deletion_reason,
      joinedAt: archived.joined_at,
    };
  } catch (error) {
    logger.error(`Failed to find archived user for telegram_id ${telegramId}`, { error });
    return null;
  }
}

/**
 * Find an active preban record for a Telegram user
 * Used in auth middleware to block prebanned users from joining
 *
 * @param telegramId - The user's Telegram ID
 * @returns Promise resolving to the preban archive record or null
 */
export async function findActivePreban(telegramId: number): Promise<{
  archiveId: number;
  banReason: string | null;
  bannedUntil: Date | null;
  archivedAt: Date;
} | null> {
  try {
    const preban = await queryOne<{
      archive_id: number;
      ban_reason: string | null;
      banned_until: Date | null;
      archived_at: Date;
    }>(
      `SELECT archive_id, ban_reason, banned_until, archived_at
       FROM archived_users
       WHERE telegram_id = $1
       AND deletion_reason = 'preban'
       AND is_banned = TRUE
       AND restored_at IS NULL
       ORDER BY archived_at DESC
       LIMIT 1`,
      [telegramId]
    );

    if (!preban) {
      return null;
    }

    return {
      archiveId: preban.archive_id,
      banReason: preban.ban_reason,
      bannedUntil: preban.banned_until,
      archivedAt: preban.archived_at,
    };
  } catch (error) {
    logger.error(`Failed to find active preban for telegram_id ${telegramId}`, { error });
    return null;
  }
}

/**
 * Create a preban archive record directly
 * Used when prebanning a user who hasn't joined yet.
 * Stores a minimal archived_users record with is_banned=TRUE.
 *
 * @param telegramId - The Telegram ID to preban
 * @param banReason - Reason for the ban
 * @param bannedByAdminId - Database ID of the admin who issued the preban
 * @returns Promise resolving to the archive_id or null on failure
 */
export async function createPrebanArchive(
  telegramId: number,
  banReason: string,
  bannedByAdminId: number
): Promise<number | null> {
  try {
    const now = new Date();
    const tempAlias = `PreBanned_${telegramId}`;

    // Resolve default 'user' role_id
    const userRole = roleCache.getByName('user');
    const roleId = userRole?.id ?? null;

    const result = await queryOne<{ archive_id: number }>(
      `INSERT INTO archived_users (
        deletion_reason, deleted_by_admin_id,
        id, telegram_id, alias, created_at, joined_at, last_active_at,
        role, role_id, is_banned, ban_reason, banned_until, is_whitelisted, reputation,
        initial_media_count, initial_window_expires_at,
        weekly_media_count, weekly_period_start,
        alias_changed_at, last_media_at,
        first_name, last_name, username, language_code,
        has_submitted_intro, intro_submitted_at,
        needs_reapproval,
        profile_bio, custom_reactions,
        pinned_messages_used_this_week, pinned_messages_reset_at,
        last_archive_purchase_at,
        daily_media_activity
      ) VALUES (
        'preban', $1,
        0, $2, $3, $4, NULL, $4,
        'user', $5, TRUE, $6, NULL, FALSE, 0,
        0, NULL,
        0, NULL,
        NULL, NULL,
        NULL, NULL, NULL, NULL,
        NULL, NULL,
        NULL,
        NULL, NULL,
        NULL, NULL,
        NULL,
        NULL
      ) RETURNING archive_id`,
      [bannedByAdminId, telegramId, tempAlias, now, roleId, banReason]
    );

    if (!result) {
      logger.error(`Failed to create preban archive for telegram_id ${telegramId}`);
      return null;
    }

    logger.info(`Created preban archive record ${result.archive_id} for telegram_id ${telegramId}`);
    return result.archive_id;
  } catch (error) {
    logger.error(`Failed to create preban archive for telegram_id ${telegramId}`, { error });
    return null;
  }
}

/**
 * Mark an archived record as restored
 * Called after successfully restoring a user from archive
 *
 * @param archiveId - The archive_id of the record to mark as restored
 */
export async function markArchiveAsRestored(archiveId: number): Promise<void> {
  try {
    await query(
      `UPDATE archived_users SET restored_at = NOW() WHERE archive_id = $1`,
      [archiveId]
    );
    logger.info(`Marked archive record ${archiveId} as restored`);
  } catch (error) {
    logger.error(`Failed to mark archive ${archiveId} as restored`, { error });
  }
}

/**
 * Check if a user should be restored from archive
 * Returns true for restorable deletion reasons (incomplete onboarding only)
 * Returns false for quota failures (require re-approval) and admin actions
 *
 * Note: Quota failures used to be restorable, but now require re-approval
 * with cooldown period. See removalService.ts for the new flow.
 *
 * @param reason - The deletion reason from the archived record
 */
export function isRestorableReason(reason: DeletionReason): boolean {
  // Incomplete users (never finished onboarding) and bot migration users are auto-restored.
  // Bot migration users get full restoration (alias, reputation, role, whitelist, bio, etc.)
  // with is_approved = TRUE, no cooldown, and no acknowledgment needed.
  // Quota failures require re-approval through the standard flow (see isReapprovableReason)
  const restorableReasons: DeletionReason[] = ['incomplete', 'bot_migration'];
  return restorableReasons.includes(reason);
}

/**
 * Check if a deletion reason allows re-approval (restore with needs_reapproval flag)
 * These users get their alias and reputation restored but must go through the
 * re-approval process before they can rejoin the lobby.
 *
 * @param reason - The deletion reason from the archived record
 */
export function isReapprovableReason(reason: DeletionReason): boolean {
  const reapprovableReasons: DeletionReason[] = ['quota_weekly', 'quota_initial'];
  return reapprovableReasons.includes(reason);
}

/**
 * Extended archived user data for admin restoration
 */
export interface ArchivedUserDataExtended extends ArchivedUserData {
  originalId: number;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  languageCode: string | null;
}

/**
 * Find the most recent archived record for a user by alias
 * Used by admins to manually restore archived users
 *
 * @param alias - The user's alias to search for
 * @returns Promise resolving to archived user data or null if not found
 */
export async function findArchivedUserByAlias(alias: string): Promise<ArchivedUserDataExtended | null> {
  try {
    const archived = await queryOne<{
      archive_id: number;
      id: number;
      telegram_id: number;
      alias: string | null;
      role: string;
      role_id: number | null;
      reputation: number;
      is_whitelisted: boolean;
      profile_bio: string | null;
      custom_reactions: any;
      archived_at: Date;
      deletion_reason: DeletionReason;
      restored_at: Date | null;
      joined_at: Date | null;
      first_name: string | null;
      last_name: string | null;
      username: string | null;
      language_code: string | null;
    }>(
      `SELECT archive_id, id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
              profile_bio, custom_reactions, archived_at, deletion_reason, restored_at, joined_at,
              first_name, last_name, username, language_code
       FROM archived_users
       WHERE alias = $1
       AND restored_at IS NULL
       ORDER BY archived_at DESC
       LIMIT 1`,
      [alias]
    );

    if (!archived) {
      return null;
    }

    return {
      archiveId: archived.archive_id,
      originalId: archived.id,
      telegramId: archived.telegram_id,
      alias: archived.alias,
      role: archived.role,
      roleId: archived.role_id,
      reputation: archived.reputation,
      isWhitelisted: archived.is_whitelisted,
      profileBio: archived.profile_bio,
      customReactions: archived.custom_reactions,
      archivedAt: archived.archived_at,
      deletionReason: archived.deletion_reason,
      joinedAt: archived.joined_at,
      firstName: archived.first_name,
      lastName: archived.last_name,
      username: archived.username,
      languageCode: archived.language_code,
    };
  } catch (error) {
    logger.error(`Failed to find archived user by alias ${alias}`, { error });
    return null;
  }
}

/**
 * Restore an archived user by admin action
 * Creates a new user record with preserved data and marks them as approved
 *
 * @param archivedUser - The archived user data to restore
 * @param restoredByAdminId - Database ID of admin performing the restoration
 * @returns Promise resolving to the restored user or null on failure
 */
/**
 * Un-archive a soft-deleted user, restoring their active status.
 * Preserves the same user ID and all FK-linked data (topic threads, messages, etc.)
 *
 * @param userId - Database ID of the soft-deleted user
 * @param options - Optional flags to reset quota or require re-approval
 * @returns The restored user, or null if the user wasn't found/archived
 */
export async function unarchiveUser(
  userId: number,
  options?: { resetWeeklyQuota?: boolean; requireReapproval?: boolean }
): Promise<User | null> {
  const setClauses: string[] = [
    "is_archived = FALSE",
    "archived_at = NULL",
    "archived_reason = NULL",
    "last_active_at = NOW()",
  ];

  if (options?.resetWeeklyQuota) {
    setClauses.push("weekly_period_start = NOW()", "weekly_media_count = 0");
  }

  if (options?.requireReapproval) {
    setClauses.push("is_approved = FALSE", "needs_reapproval = TRUE");
  } else {
    // Ensure user is approved and doesn't need re-approval
    setClauses.push("is_approved = TRUE", "needs_reapproval = FALSE");
  }

  // Check for alias conflict: if another active user took this alias while archived
  const aliasConflict = await queryOne<{ id: number }>(
    `SELECT u2.id FROM users u1
     JOIN users u2 ON u2.alias = u1.alias AND u2.id != u1.id AND u2.is_archived = FALSE
     WHERE u1.id = $1`,
    [userId]
  );

  if (aliasConflict) {
    // Clear alias — user will be prompted to set a new one via requireAliasMiddleware
    setClauses.push("alias = NULL");
    logger.info(`Clearing alias for user ${userId} on unarchive: alias taken by user ${aliasConflict.id}`);
  }

  const user = await queryOne<User>(
    `UPDATE users SET ${setClauses.join(", ")}
     WHERE id = $1 AND is_archived = TRUE
     RETURNING *`,
    [userId]
  );

  if (user) {
    logger.info(`Unarchived user ${userId}: alias=${user.alias}, is_approved=${user.is_approved}`);
  }

  return user;
}

export async function restoreArchivedUserByAdmin(
  archivedUser: ArchivedUserDataExtended,
  restoredByAdminId: number
): Promise<any | null> {
  try {
    // Try soft-unarchive first (user row still exists from soft-delete)
    const existingUser = await queryOne<User>(
      "SELECT * FROM users WHERE telegram_id = $1",
      [archivedUser.telegramId]
    );

    if (existingUser?.is_archived) {
      // Soft-deleted user: just flip the flag — preserves same ID and all FK references
      const user = await unarchiveUser(existingUser.id, { resetWeeklyQuota: true });

      if (user) {
        await markArchiveAsRestored(archivedUser.archiveId);

        // Acknowledge any pending user_removals
        try {
          await query(
            `UPDATE user_removals SET acknowledged_at = NOW()
             WHERE telegram_id = $1 AND acknowledged_at IS NULL`,
            [archivedUser.telegramId]
          );
        } catch (ackError) {
          logger.warn(`Failed to acknowledge removals for telegram_id ${archivedUser.telegramId}`, { error: ackError });
        }

        logger.info(
          `Admin restored archived user (soft-unarchive): id=${user.id}, alias=${user.alias}, ` +
          `reputation=${user.reputation}, role=${user.role}, restoredBy=${restoredByAdminId}`
        );
      }

      return user;
    }

    // Fallback for legacy hard-deleted users: INSERT new record
    const now = new Date();

    // Determine role - preserve elevated roles
    let restoredRole = 'user';
    if (archivedUser.role === 'admin' || archivedUser.role === 'mod') {
      restoredRole = archivedUser.role;
    }

    // Resolve role_id: prefer archived role_id, fall back to cache lookup
    let restoredRoleId = archivedUser.roleId;
    if (!restoredRoleId) {
      const roleObj = roleCache.getByName(restoredRole);
      restoredRoleId = roleObj?.id ?? null;
    }

    // Get the initial media requirement - set to this value so user bypasses onboarding
    const { settingsManager } = await import("../../utils/settingsManager");
    const initialMediaRequirement = settingsManager.getInitialMediaRequirement();

    // Create user with restored data, immediately approved (dual-write role + role_id)
    const user = await queryOne<any>(
      `INSERT INTO users (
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
      SET alias = EXCLUDED.alias,
          last_active_at = EXCLUDED.last_active_at,
          joined_at = COALESCE(EXCLUDED.joined_at, users.joined_at),
          initial_media_count = EXCLUDED.initial_media_count,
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
          is_approved = TRUE,
          profile_bio = EXCLUDED.profile_bio,
          custom_reactions = EXCLUDED.custom_reactions,
          first_name = EXCLUDED.first_name,
          last_name = EXCLUDED.last_name,
          username = EXCLUDED.username,
          language_code = EXCLUDED.language_code
      RETURNING *`,
      [
        archivedUser.telegramId,
        archivedUser.alias,
        now,
        now,
        archivedUser.joinedAt, // Restore original join date
        null, // No initial window - they were already approved before
        now, // Fresh weekly period start
        0, // Reset weekly count
        initialMediaRequirement, // Set to requirement so they bypass onboarding quota checks
        restoredRole,
        restoredRoleId,
        archivedUser.reputation, // Preserve reputation
        archivedUser.isWhitelisted,
        true, // is_approved = TRUE for immediate chat access
        archivedUser.profileBio,
        archivedUser.customReactions,
        archivedUser.firstName,
        archivedUser.lastName,
        archivedUser.username,
        archivedUser.languageCode,
      ]
    );

    if (!user) {
      logger.error(`Failed to restore archived user: database returned null`, {
        telegramId: archivedUser.telegramId,
        alias: archivedUser.alias,
      });
      return null;
    }

    // Mark the archive record as restored
    await markArchiveAsRestored(archivedUser.archiveId);

    // Acknowledge any pending user_removals for this telegram_id
    // This prevents the user from getting stuck on an "acknowledge removal" screen
    try {
      await query(
        `UPDATE user_removals SET acknowledged_at = NOW()
         WHERE telegram_id = $1 AND acknowledged_at IS NULL`,
        [archivedUser.telegramId]
      );
    } catch (ackError) {
      // Non-fatal: log but don't fail the restore
      logger.warn(`Failed to acknowledge removals for telegram_id ${archivedUser.telegramId}`, { error: ackError });
    }

    logger.info(
      `Admin restored archived user (legacy INSERT): id=${user.id}, alias=${user.alias}, ` +
      `reputation=${user.reputation}, role=${user.role}, restoredBy=${restoredByAdminId}`
    );

    return user;
  } catch (error) {
    logger.error(`Failed to restore archived user by admin`, {
      error,
      archivedUser: archivedUser.alias,
      restoredByAdminId,
    });
    return null;
  }
}
