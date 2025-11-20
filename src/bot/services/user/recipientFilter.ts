import { queryMany } from "../../../db";
import { User } from "../../../types/database";

/**
 * Get all users who should receive a relayed message from the sender
 *
 * This function implements the core relay filtering logic with optimized SQL joins to avoid N+1 queries.
 *
 * **Exclusion criteria:**
 * - Banned users (is_banned = TRUE)
 * - Users without aliases (alias IS NULL)
 * - The sender themselves
 * - Users who have blocked the sender
 * - Users with pending approval status
 * - Users who were rejected from the lobby
 * - Users still in initial onboarding (unless whitelisted)
 *
 * Results are sorted by last_active_at DESC for optimal relay order.
 *
 * @param senderUserId - The database ID of the user sending the message
 * @returns Promise resolving to array of User objects who should receive the message
 */
export async function getRecipientsForRelay(
  senderUserId: number
): Promise<User[]> {
  const { config } = await import("../../../utils/config");

  return queryMany<User>(
    `SELECT u.* FROM users u
     LEFT JOIN blocks b ON (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.id != $1
       AND b.id IS NULL
       AND pa_pending.id IS NULL
       AND pa_rejected.id IS NULL
       AND (u.initial_media_count >= $2 OR u.is_whitelisted = TRUE)
     ORDER BY u.last_active_at DESC`,
    [senderUserId, config.initialMediaRequirement]
  );
}
