// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Restore (un-archive) — bring archived users back to active state via admin
 * action, /unban, or soft-unarchive, clearing bans/warnings and logging history.
 */

import { query, queryOne } from "../../../db";
import { User } from "../../../types/database";
import { logger } from "../../../utils/logger";
import { roleCache } from "../roleService";
import { ArchivedUserDataExtended } from "./types";

/**
 * Mark an archived record as restored by removing it from archived_users and logging to history.
 * Called after successfully restoring a user from archive.
 *
 * @param archiveId - The archive_id of the record to remove
 * @param restoredByAdminId - Optional admin ID who performed the restoration
 */
export async function markArchiveAsRestored(archiveId: number, restoredByAdminId?: number | null): Promise<void> {
  try {
    // Fetch the record before deleting so we can log it to history
    const archived = await queryOne<{
      telegram_id: number;
      id: number;
      alias: string | null;
      role: string;
      reputation: number;
    }>(
      `SELECT telegram_id, id, alias, role, reputation FROM archived_users WHERE archive_id = $1`,
      [archiveId]
    );

    if (archived) {
      // Log restoration event to history
      await query(
        `INSERT INTO user_archive_history (
          telegram_id, user_id, alias, role, reputation,
          event_type, restored_by_admin_id
        ) VALUES ($1, $2, $3, $4, $5, 'restored', $6)`,
        [
          archived.telegram_id,
          archived.id,
          archived.alias,
          archived.role,
          archived.reputation,
          restoredByAdminId ?? null,
        ]
      );
    }

    // Remove from archived_users — the user is no longer archived
    await query(`DELETE FROM archived_users WHERE archive_id = $1`, [archiveId]);
    logger.info(`Removed archive record ${archiveId} (user restored)`);
  } catch (error) {
    logger.error(`Failed to remove archive record ${archiveId} on restoration`, { error });
  }
}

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
  options?: {
    resetWeeklyQuota?: boolean;
    requireReapproval?: boolean;
    requireOnboarding?: boolean;
  }
): Promise<User | null> {
  const setClauses: string[] = [
    "is_archived = FALSE",
    "archived_at = NULL",
    "archived_reason = NULL",
    "last_active_at = NOW()",
    "is_banned = FALSE",
    "ban_reason = NULL",
    "banned_until = NULL",
  ];

  if (options?.resetWeeklyQuota) {
    setClauses.push("weekly_period_start = NOW()", "weekly_media_count = 0");
  }

  if (options?.requireOnboarding) {
    // User was archived as 'incomplete' (never finished initial approval).
    // Restore them to a brand-new-user state: they must go through onboarding
    // (alias + initial media + admin review) before they can chat. NOT a
    // re-approval — initial approval, so needs_reapproval stays FALSE.
    setClauses.push(
      "is_approved = FALSE",
      "needs_reapproval = FALSE",
      "joined_at = NULL",
      "initial_media_count = 0",
      "initial_window_expires_at = NULL",
      "has_submitted_intro = FALSE",
      "intro_submitted_at = NULL"
    );
  } else if (options?.requireReapproval) {
    setClauses.push(
      "is_approved = FALSE",
      "needs_reapproval = TRUE",
      "initial_media_count = 0",
      "initial_window_expires_at = NULL",
      "has_submitted_intro = FALSE",
      "intro_submitted_at = NULL"
    );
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
    // Clear any lingering pending warnings/quota warnings that would block relay
    try {
      await query(`DELETE FROM pending_warnings WHERE user_id = $1`, [user.id]);
      await query(
        `UPDATE pending_quota_warnings SET status = 'acknowledged', acknowledged_at = NOW()
         WHERE user_id = $1 AND status = 'pending'`,
        [user.id]
      );
    } catch (clearError) {
      logger.warn(`Failed to clear pending warnings on unarchive for user ${user.id}`, { error: clearError });
    }

    logger.info(`Unarchived user ${userId}: alias=${user.alias}, is_approved=${user.is_approved}`);
  }

  return user;
}

/**
 * Restore an archived user whose archive came from a ban (executeBan archives
 * with reason='admin_manual'). Un-archives the row (which also clears
 * is_banned / ban_reason / banned_until), soft-deletes the most recent ban
 * record, and marks the archive entry as restored.
 *
 * If the archived user was never approved (joinedAt IS NULL — e.g., blocked
 * during approval), they're put back into the re-approval flow so /start
 * walks them through it cleanly. Otherwise they're restored as approved.
 *
 * @returns the unarchived User row, or null if the user couldn't be restored.
 */
export async function restoreArchivedBan(
  archivedUser: ArchivedUserDataExtended,
  restoredByAdminId: number | null
): Promise<User | null> {
  const existingUser = await queryOne<User>(
    "SELECT id, is_archived FROM users WHERE telegram_id = $1",
    [archivedUser.telegramId]
  );

  if (!existingUser?.is_archived) {
    // Row was hard-deleted at some point — restore via the full admin-restore
    // path so reputation/role/etc. are reinstated from the archive snapshot.
    return restoreArchivedUserByAdmin(archivedUser, restoredByAdminId ?? 0);
  }

  // Blocked-during-approval users have joined_at = NULL — require re-approval
  // so they can't bypass the onboarding flow they never finished.
  const wasApproved = archivedUser.joinedAt !== null;
  const user = await unarchiveUser(existingUser.id, {
    resetWeeklyQuota: true,
    requireReapproval: !wasApproved,
  });

  if (!user) {
    return null;
  }

  // Soft-delete the most recent ban row so /banhistory and audit views reflect
  // the unban. Non-critical if missing.
  try {
    const { deleteLastBan } = await import("../moderationService");
    await deleteLastBan(user.id);
  } catch (error) {
    logger.warn(`Failed to soft-delete last ban for restored user ${user.id}`, { error });
  }

  await markArchiveAsRestored(archivedUser.archiveId, restoredByAdminId);

  // Acknowledge any pending user_removals so they don't gate /start.
  try {
    await query(
      `UPDATE user_removals SET acknowledged_at = NOW()
       WHERE telegram_id = $1 AND acknowledged_at IS NULL`,
      [archivedUser.telegramId]
    );
  } catch (error) {
    logger.warn(
      `Failed to acknowledge removals for telegram_id ${archivedUser.telegramId}`,
      { error }
    );
  }

  logger.info(
    `Restored ban-archived user via /unban: id=${user.id}, alias=${user.alias}, ` +
      `archiveReason=${archivedUser.deletionReason}, wasApproved=${wasApproved}, restoredBy=${restoredByAdminId}`
  );

  return user;
}

/**
 * Restore an archived user by admin action
 * Creates a new user record with preserved data and marks them as approved
 *
 * @param archivedUser - The archived user data to restore
 * @param restoredByAdminId - Database ID of admin performing the restoration
 * @returns Promise resolving to the restored user or null on failure
 */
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
        await markArchiveAsRestored(archivedUser.archiveId, restoredByAdminId);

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
    const { settingsManager } = await import("../../../utils/settingsManager");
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
          is_archived = FALSE,
          is_banned = FALSE,
          ban_reason = NULL,
          banned_until = NULL,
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
    await markArchiveAsRestored(archivedUser.archiveId, restoredByAdminId);

    // Clear any pending warnings/quota warnings that would block message relay
    try {
      await query(
        `DELETE FROM pending_warnings WHERE user_id = $1`,
        [user.id]
      );
      await query(
        `UPDATE pending_quota_warnings SET status = 'acknowledged', acknowledged_at = NOW()
         WHERE user_id = $1 AND status = 'pending'`,
        [user.id]
      );
    } catch (clearError) {
      logger.warn(`Failed to clear pending warnings for user ${user.id}`, { error: clearError });
    }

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
