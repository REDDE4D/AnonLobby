// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Archive (write) — snapshot user rows into archived_users before deletion,
 * including batch and preban-only archival paths.
 */

import { PoolClient, QueryResultRow } from "pg";
import { query, queryOne } from "../../../db";
import { User } from "../../../types/database";
import { logger } from "../../../utils/logger";
import { roleCache } from "../roleService";
import { DeletionReason } from "./types";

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
  deletedByAdminId: number | null = null,
  client?: PoolClient
): Promise<boolean> {
  // When a PoolClient is provided (inside a transaction), use it directly;
  // otherwise fall back to the pool-level helpers.
  const q = client
    ? async <T extends QueryResultRow>(text: string, params?: unknown[]) => (await client.query<T>(text, params)).rows
    : async <T extends QueryResultRow>(text: string, params?: unknown[]) => (await query<T>(text, params)).rows;
  const qOne = client
    ? async <T extends QueryResultRow>(text: string, params?: unknown[]) => { const r = await client.query<T>(text, params); return r.rows[0] ?? null; }
    : queryOne;

  try {
    // Fetch complete user record
    const user = await qOne<User>("SELECT * FROM users WHERE id = $1", [userId]);

    if (!user) {
      logger.warn(`Cannot archive user ${userId}: User not found in database`);
      return false;
    }

    // Compute daily media activity before deletion (messages use ON DELETE CASCADE)
    let dailyMediaActivity: object[] | null = null;
    try {
      const rows = await q<{ date: string; type: string; count: string }>(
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

    // Upsert into archived_users — ON CONFLICT enforces the one-entry-per-user invariant.
    // If the user already has an archived_users row (e.g. from a previous failed archival),
    // it is replaced with the latest snapshot instead of creating a duplicate.
    await q(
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
      )
      ON CONFLICT (telegram_id) DO UPDATE SET
        deletion_reason = EXCLUDED.deletion_reason,
        deleted_by_admin_id = EXCLUDED.deleted_by_admin_id,
        id = EXCLUDED.id,
        alias = EXCLUDED.alias,
        created_at = EXCLUDED.created_at,
        joined_at = EXCLUDED.joined_at,
        last_active_at = EXCLUDED.last_active_at,
        role = EXCLUDED.role,
        role_id = EXCLUDED.role_id,
        is_banned = EXCLUDED.is_banned,
        ban_reason = EXCLUDED.ban_reason,
        banned_until = EXCLUDED.banned_until,
        is_whitelisted = EXCLUDED.is_whitelisted,
        reputation = EXCLUDED.reputation,
        initial_media_count = EXCLUDED.initial_media_count,
        initial_window_expires_at = EXCLUDED.initial_window_expires_at,
        weekly_media_count = EXCLUDED.weekly_media_count,
        weekly_period_start = EXCLUDED.weekly_period_start,
        alias_changed_at = EXCLUDED.alias_changed_at,
        last_media_at = EXCLUDED.last_media_at,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        username = EXCLUDED.username,
        language_code = EXCLUDED.language_code,
        has_submitted_intro = EXCLUDED.has_submitted_intro,
        intro_submitted_at = EXCLUDED.intro_submitted_at,
        needs_reapproval = EXCLUDED.needs_reapproval,
        profile_bio = EXCLUDED.profile_bio,
        custom_reactions = EXCLUDED.custom_reactions,
        pinned_messages_used_this_week = EXCLUDED.pinned_messages_used_this_week,
        pinned_messages_reset_at = EXCLUDED.pinned_messages_reset_at,
        last_archive_purchase_at = EXCLUDED.last_archive_purchase_at,
        daily_media_activity = EXCLUDED.daily_media_activity,
        archived_at = NOW()`,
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

    // Log this archival event to history for audit trail
    await q(
      `INSERT INTO user_archive_history (
        telegram_id, user_id, alias, role, reputation, joined_at, last_active_at,
        event_type, deletion_reason, deleted_by_admin_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'archived', $8, $9)`,
      [
        user.telegram_id,
        user.id,
        user.alias || null,
        user.role,
        user.reputation,
        user.joined_at || null,
        user.last_active_at,
        reason,
        deletedByAdminId,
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
      )
      ON CONFLICT (telegram_id) DO UPDATE SET
        deletion_reason = 'preban',
        deleted_by_admin_id = EXCLUDED.deleted_by_admin_id,
        is_banned = TRUE,
        ban_reason = EXCLUDED.ban_reason,
        archived_at = NOW()
      RETURNING archive_id`,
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
