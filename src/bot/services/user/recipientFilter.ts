import { queryMany } from "../../../db";
import { User } from "../../../types/database";
import { LRUCache } from "../../../utils/lruCache";
import { logger } from "../../../utils/logger";
import { settingsManager } from "../../../utils/settingsManager";

/**
 * Cache for recipient lists with 60-second TTL
 * This dramatically reduces database queries during high-volume periods
 * Cache key is the sender's user ID
 */
const recipientCache = new LRUCache<number, User[]>({
  maxSize: 1000, // Cache for up to 1000 different senders
  ttlMs: 60 * 1000, // 60 second TTL (increased from 10s for better performance)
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
 * - Users with pending warnings (must respond before receiving messages)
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
    logger.debug(`[PERF] Recipient cache HIT for sender ${senderUserId}`);
    return cached;
  }

  // Fetch from database with performance monitoring
  const startTime = Date.now();

  // Optimized query using NOT EXISTS instead of LEFT JOINs
  // SELECT only needed columns (id, telegram_id, alias) instead of all fields
  const recipients = await queryMany<User>(
    `SELECT u.id, u.telegram_id, u.alias
     FROM users u
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.id != $1
       AND (u.initial_media_count >= $2 OR u.is_whitelisted = TRUE)
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE b.blocker_user_id = u.id AND b.blocked_user_id = $1
       )
       AND NOT EXISTS (
         SELECT 1 FROM pending_approvals pa
         WHERE pa.user_id = u.id AND pa.status IN ('pending', 'rejected')
       )
       AND NOT EXISTS (
         SELECT 1 FROM pending_warnings pw
         WHERE pw.user_id = u.id
           AND pw.status IN ('pending', 'accepted')
           AND (pw.unblock_at IS NULL OR pw.unblock_at > NOW())
       )
     ORDER BY u.last_active_at DESC`,
    [senderUserId, settingsManager.getInitialMediaRequirement()]
  );

  const queryTime = Date.now() - startTime;
  logger.info(
    `[PERF] getRecipientsForRelay query took ${queryTime}ms for ${recipients.length} recipients (sender: ${senderUserId})`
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
