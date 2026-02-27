import { queryMany, queryOne } from "../../../db";
import { User } from "../../../types/database";

/**
 * Get active members for member list (users who can receive messages)
 * These are users who are fully onboarded (is_approved = TRUE), not banned, and not awaiting approval
 */
export async function getActiveMembersForList(): Promise<User[]> {
  return queryMany<User>(
    `SELECT u.* FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_archived = FALSE
       AND pa_pending.id IS NULL
       AND pa_rejected.id IS NULL
       AND u.is_approved = TRUE
     ORDER BY u.alias ASC`
  );
}

/**
 * Get inactive members for member list (users who are not yet approved or have pending/rejected approval)
 * Includes users with pending/rejected approval or who haven't been approved yet (excluding banned)
 */
export async function getInactiveMembersForList(): Promise<User[]> {
  return queryMany<User>(
    `SELECT DISTINCT u.* FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_archived = FALSE
       AND (
         pa_pending.id IS NOT NULL
         OR pa_rejected.id IS NOT NULL
         OR u.is_approved = FALSE
       )
     ORDER BY u.alias ASC`
  );
}

/**
 * Get banned members for member list
 */
export async function getBannedMembers(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE is_banned = TRUE AND is_archived = FALSE
     ORDER BY alias ASC NULLS LAST`
  );
}

/**
 * Get total banned count including archived users
 * Archived users are removed from the users table but their ban status is preserved
 */
export async function getTotalBannedCount(): Promise<number> {
  const result = await queryOne<{ count: string }>(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE is_banned = TRUE AND is_archived = FALSE) +
       (SELECT COUNT(*) FROM archived_users WHERE is_banned = TRUE)
     AS count`
  );
  return parseInt(result?.count || "0");
}
