/**
 * User Archive Service
 * Handles archiving of user records before deletion
 */

import { query } from "../../db";
import { getUserById } from "./user/userCrud";
import { logger } from "../../utils/logger";

export type DeletionReason = 'quota_weekly' | 'quota_initial' | 'incomplete' | 'admin_manual' | 'account_blocked_bot' | 'account_deactivated' | 'other';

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

    // Insert into archived_users with all user fields
    await query(
      `INSERT INTO archived_users (
        deletion_reason,
        deleted_by_admin_id,
        id, telegram_id, alias, created_at, joined_at, last_active_at,
        role, is_banned, ban_reason, banned_until, is_whitelisted, reputation,
        initial_media_count, initial_window_expires_at,
        weekly_media_count, weekly_period_start,
        alias_changed_at, last_media_at,
        first_name, last_name, username, language_code,
        has_submitted_intro, intro_submitted_at,
        needs_reapproval,
        profile_bio, custom_reactions,
        pinned_messages_used_this_week, pinned_messages_reset_at,
        last_archive_purchase_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
        $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32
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
