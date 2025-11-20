import { queryMany } from "../../../db";
import { User } from "../../../types/database";

/**
 * Get active members for member list (users who can receive messages)
 * These are users who are fully onboarded, not banned, not awaiting approval, and have met quotas
 */
export async function getActiveMembersForList(): Promise<User[]> {
  const { config } = await import("../../../utils/config");

  return queryMany<User>(
    `SELECT u.* FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND pa_pending.id IS NULL
       AND pa_rejected.id IS NULL
       AND (u.initial_media_count >= $1 OR u.is_whitelisted = TRUE)
     ORDER BY u.alias ASC`,
    [config.initialMediaRequirement]
  );
}

/**
 * Get inactive members for member list (users who were onboarded but no longer qualify as active)
 * Includes users with pending/rejected approval or who haven't met initial quota (excluding banned)
 */
export async function getInactiveMembersForList(): Promise<User[]> {
  const { config } = await import("../../../utils/config");

  return queryMany<User>(
    `SELECT DISTINCT u.* FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND (
         pa_pending.id IS NOT NULL
         OR pa_rejected.id IS NOT NULL
         OR (u.initial_media_count < $1 AND u.is_whitelisted = FALSE)
       )
     ORDER BY u.alias ASC`,
    [config.initialMediaRequirement]
  );
}

/**
 * Get banned members for member list
 */
export async function getBannedMembers(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE is_banned = TRUE
     ORDER BY alias ASC NULLS LAST`
  );
}
