// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryMany } from "../../../db";
import { User } from "../../../types/database";
import { LRUCache } from "../../../utils/lruCache";
import { logger } from "../../../utils/logger";
import {
  publishInvalidateRecipientCache,
  RecipientCacheInvalidateMessage,
} from "./recipientCacheBus";

/**
 * Cache for recipient lists with 60-second TTL
 * This dramatically reduces database queries during high-volume periods
 *
 * Cache key is a string: the base entry is `"<senderId>"`, and topic-scoped
 * entries are `"<senderId>:<topicId>"`. String keys (rather than the previous
 * `senderId * 100000 + topicId` arithmetic) avoid two problems:
 *   1. Collisions between a topic-scoped key and a different sender's base key.
 *   2. The inability to find/invalidate every topic entry for a given sender.
 * Invalidation deletes the base key plus all `"<senderId>:*"` entries.
 */
const recipientCache = new LRUCache<string, User[]>({
  maxSize: 1000, // Cache for up to 1000 different senders
  ttlMs: 60 * 1000, // 60 second TTL (increased from 10s for better performance)
});

// Start automatic cleanup every 30 seconds
recipientCache.startAutoCleanup(30 * 1000);

/** Build the cache key for a sender, optionally scoped to a topic. */
function recipientCacheKey(senderUserId: number, topicId?: number): string {
  return topicId ? `${senderUserId}:${topicId}` : `${senderUserId}`;
}

/**
 * Get all users who should receive a relayed message from the sender
 *
 * This function implements the core relay filtering logic with optimized SQL queries.
 * Results are cached for 60 seconds to reduce database load during high-volume periods.
 *
 * **Exclusion criteria:**
 * - Banned users (is_banned = TRUE)
 * - Users without aliases (alias IS NULL)
 * - Users not approved (is_approved = FALSE)
 * - The sender themselves
 * - Users who have blocked the sender
 * - Users with pending warnings (must respond before receiving messages)
 *
 * Results are sorted by last_active_at DESC for optimal relay order.
 *
 * @param senderUserId - The database ID of the user sending the message
 * @returns Promise resolving to array of User objects who should receive the message
 */
export async function getRecipientsForRelay(
  senderUserId: number,
  topicId?: number
): Promise<User[]> {
  // Cache key includes topicId to separate topic-scoped recipient lists
  const cacheKey = recipientCacheKey(senderUserId, topicId);

  // Check cache first
  const cached = recipientCache.get(cacheKey);
  if (cached) {
    logger.debug(`[PERF] Recipient cache HIT for sender ${senderUserId}${topicId ? ` topic ${topicId}` : ''}`);
    return cached;
  }

  // Fetch from database with performance monitoring
  const startTime = Date.now();

  // Build query with optional topic filtering
  let query = `SELECT u.id, u.telegram_id, u.alias, u.role, u.role_id, u.is_whitelisted,
            r.protect_content_exempt
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_approved = TRUE
       AND u.is_archived = FALSE
       AND u.federation_transferred_to IS NULL
       AND u.id != $1
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE b.blocker_user_id = u.id AND b.blocked_user_id = $1
       )
       AND NOT EXISTS (
         SELECT 1 FROM pending_warnings pw
         WHERE pw.user_id = u.id
           AND pw.status IN ('pending', 'accepted')
           AND (pw.unblock_at IS NULL OR pw.unblock_at > NOW())
       )
       AND NOT EXISTS (
         SELECT 1 FROM pending_quota_warnings pqw
         WHERE pqw.user_id = u.id
           AND pqw.status = 'pending'
       )`;

  const params: any[] = [senderUserId];

  if (topicId) {
    // NOTE: We intentionally do NOT filter by user_topic_threads here.
    // All eligible recipients receive the message regardless of whether they
    // have a thread mapping. The relay logic routes to the correct thread
    // (or General if no mapping exists). This prevents messages being silently
    // dropped when topic sync hasn't completed for all users yet.

    // Check if topic is admin-only — if so, only include mod+ users (and whitelisted if allow_whitelisted)
    query += `
       AND (
         NOT EXISTS (SELECT 1 FROM lobby_topics lt WHERE lt.id = $2 AND lt.is_admin_only = TRUE)
         OR r.hierarchy_level >= 50
         OR (u.is_whitelisted = TRUE AND EXISTS (SELECT 1 FROM lobby_topics lt WHERE lt.id = $2 AND lt.allow_whitelisted = TRUE))
       )`;

    // Exclude users who have blocked (muted) this topic
    query += `
       AND NOT EXISTS (
         SELECT 1 FROM user_topic_blocks utb
         WHERE utb.user_id = u.id AND utb.lobby_topic_id = $2
       )`;
    params.push(topicId);
  }

  query += `
     ORDER BY
       r.relay_priority ASC,
       u.is_whitelisted DESC,
       u.last_active_at DESC`;

  // Optimized query using is_approved flag and NOT EXISTS for blocks/warnings
  // SELECT only needed columns instead of all fields
  // role, role_id, is_whitelisted needed for per-recipient protect_content exemptions
  // JOIN roles table for relay_priority ordering and protect_content_exempt flag
  const recipients = await queryMany<User>(query, params);

  const queryTime = Date.now() - startTime;
  logger.info(
    `[PERF] getRecipientsForRelay query took ${queryTime}ms for ${recipients.length} recipients (sender: ${senderUserId}${topicId ? `, topic: ${topicId}` : ''})`
  );

  // Store in cache
  recipientCache.set(cacheKey, recipients);

  return recipients;
}

// ---------------------------------------------------------------------------
// Local apply helpers (no broadcasting). These are used both by the public
// invalidate*() functions and by the recipientCacheBus subscriber when it
// receives an invalidation from another process.
// ---------------------------------------------------------------------------

/**
 * Delete the base entry and every topic-scoped entry (`"<id>:*"`) for the
 * given senders. Returns the number of cache entries removed.
 */
function deleteAllEntriesForSenders(senderUserIds: Set<number>): number {
  const basePrefixes = new Set<string>();
  for (const id of senderUserIds) {
    basePrefixes.add(`${id}`);
  }

  // Collect matching keys first to avoid mutating the cache while iterating.
  const keysToDelete: string[] = [];
  for (const [key] of recipientCache.entries()) {
    const colonIdx = key.indexOf(":");
    const senderPart = colonIdx === -1 ? key : key.slice(0, colonIdx);
    if (basePrefixes.has(senderPart)) {
      keysToDelete.push(key);
    }
  }

  let removed = 0;
  for (const key of keysToDelete) {
    if (recipientCache.delete(key)) removed++;
  }
  return removed;
}

function applyInvalidateSenderLocally(senderUserId: number): void {
  const removed = deleteAllEntriesForSenders(new Set([senderUserId]));
  if (removed > 0) {
    logger.debug(
      `[CACHE] Invalidated ${removed} recipient cache entries for sender ${senderUserId}`
    );
  }
}

function applyInvalidateSendersLocally(senderUserIds: number[]): void {
  const removed = deleteAllEntriesForSenders(new Set(senderUserIds));
  if (removed > 0) {
    logger.debug(
      `[CACHE] Invalidated ${removed} recipient cache entries for ${senderUserIds.length} senders`
    );
  }
}

function applyInvalidateAllLocally(): void {
  const cacheSize = recipientCache.size();
  recipientCache.clear();
  if (cacheSize > 0) {
    logger.debug(
      `[CACHE] Cleared entire recipient cache (${cacheSize} entries)`
    );
  }
}

/**
 * Apply an invalidation message received from the recipientCacheBus. Called
 * by the bus subscriber — callers other than the bus should use the public
 * invalidate*() functions below (which also broadcast).
 */
export function applyRecipientCacheInvalidationMessage(
  msg: RecipientCacheInvalidateMessage
): void {
  switch (msg.type) {
    case "all":
      applyInvalidateAllLocally();
      break;
    case "sender":
      applyInvalidateSenderLocally(msg.senderUserId);
      break;
    case "senders":
      applyInvalidateSendersLocally(msg.senderUserIds);
      break;
  }
}

// ---------------------------------------------------------------------------
// Public invalidation API — applies locally AND broadcasts to other processes
// over Redis pub/sub so workers, the main bot, and the API server all stay
// in sync. Broadcasting is a no-op if the bus is not initialized.
// ---------------------------------------------------------------------------

/**
 * Invalidate the recipient cache for a specific sender
 * Use this for targeted invalidation when a user's state changes
 *
 * @param senderUserId - The user ID whose recipient cache should be invalidated
 */
export function invalidateRecipientCacheForSender(senderUserId: number): void {
  applyInvalidateSenderLocally(senderUserId);
  publishInvalidateRecipientCache({ type: "sender", senderUserId });
}

/**
 * Invalidate recipient cache for users who would receive messages from a specific sender
 * This is used when a user is blocked/banned - we need to invalidate the blocker's view
 *
 * When User A blocks User B:
 * - User B's recipient list should no longer include User A
 * - So we invalidate User B's cache entry (the blocked user)
 *
 * @param blockedUserId - The user ID who was blocked/banned
 */
export function invalidateRecipientCacheForBlockedUser(
  blockedUserId: number
): void {
  // The blocked user's cache needs to be invalidated since their recipient list changed
  invalidateRecipientCacheForSender(blockedUserId);
}

/**
 * Invalidate recipient cache for multiple senders
 *
 * @param senderUserIds - Array of user IDs whose caches should be invalidated
 */
export function invalidateRecipientCacheForSenders(
  senderUserIds: number[]
): void {
  applyInvalidateSendersLocally(senderUserIds);
  publishInvalidateRecipientCache({ type: "senders", senderUserIds });
}

/**
 * Invalidate the entire recipient cache
 * Use this for global state changes (e.g., admin actions affecting many users)
 *
 * IMPORTANT: Prefer selective invalidation methods when possible to avoid
 * unnecessary cache misses and database queries.
 */
export function invalidateRecipientCache(): void {
  applyInvalidateAllLocally();
  publishInvalidateRecipientCache({ type: "all" });
}
