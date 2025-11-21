import { queryMany } from "../../../db";
import { User } from "../../../types/database";
import { LRUCache } from "../../../utils/lruCache";

/**
 * Cache for recipient lists with 10-second TTL
 * This dramatically reduces database queries during high-volume periods
 * Cache key is the sender's user ID
 */
const recipientCache = new LRUCache<number, User[]>({
  maxSize: 1000, // Cache for up to 1000 different senders
  ttlMs: 10 * 1000, // 10 second TTL
});

// Start automatic cleanup every 30 seconds
recipientCache.startAutoCleanup(30 * 1000);

/**
 * Get all users who should receive a relayed message from the sender
 *
 * This function implements the core relay filtering logic with optimized SQL joins to avoid N+1 queries.
 * Results are cached for 10 seconds to reduce database load during high-volume periods.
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
  // Check cache first
  const cached = recipientCache.get(senderUserId);
  if (cached) {
    return cached;
  }

  const { config } = await import("../../../utils/config");

  // Fetch from database
  const recipients = await queryMany<User>(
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

  // Store in cache
  recipientCache.set(senderUserId, recipients);

  return recipients;
}

/**
 * Invalidate the recipient cache
 * Call this when user states change (ban/unban, alias change, block/unblock, etc.)
 * to ensure cache consistency
 */
export function invalidateRecipientCache(): void {
  recipientCache.clear();
}
