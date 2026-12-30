// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Service
 *
 * Manages lobby topics and per-user thread ID mappings for
 * native Telegram forum topics in bot private chats (Bot API 9.3/9.4).
 *
 * Each logical lobby topic maps to a unique message_thread_id in each
 * user's private chat with the bot.
 */

import { Api } from "grammy";
import { query, queryOne, queryMany } from "../../db";
import { LobbyTopic, UserTopicThread } from "../../types/database";
import { LRUCache } from "../../utils/lruCache";
import { logger } from "../../utils/logger";

// ──────────────────────────────────────────────
// Cache: per-user thread mappings
// Key: userId, Value: Map<lobbyTopicId, telegramThreadId>
// ──────────────────────────────────────────────

const threadMappingCache = new LRUCache<number, Map<number, number>>({
  maxSize: 2000,
  ttlMs: 5 * 60 * 1000, // 5 minutes
});
threadMappingCache.startAutoCleanup(60 * 1000);

// Cache for all topics (small list, refreshed frequently)
let topicsCache: LobbyTopic[] | null = null;
let topicsCacheTimestamp = 0;
const TOPICS_CACHE_TTL = 60 * 1000; // 1 minute

// ──────────────────────────────────────────────
// Topic CRUD
// ──────────────────────────────────────────────

/**
 * Get all lobby topics ordered by display_order
 */
export async function getAllTopics(): Promise<LobbyTopic[]> {
  const now = Date.now();
  if (topicsCache && now - topicsCacheTimestamp < TOPICS_CACHE_TTL) {
    return topicsCache;
  }

  const topics = await queryMany<LobbyTopic>(
    `SELECT * FROM lobby_topics ORDER BY is_pinned DESC, display_order ASC, id ASC`
  );
  topicsCache = topics;
  topicsCacheTimestamp = now;
  return topics;
}

/**
 * Get a single topic by ID
 */
export async function getTopicById(topicId: number): Promise<LobbyTopic | null> {
  const topics = await getAllTopics();
  return topics.find((t) => t.id === topicId) ?? null;
}

/**
 * Get topics visible to a user (excludes admin-only topics unless user qualifies)
 */
export async function getVisibleTopics(isAdmin: boolean, isWhitelisted: boolean = false): Promise<LobbyTopic[]> {
  const topics = await getAllTopics();
  if (isAdmin) return topics;
  return topics.filter((t) => !t.is_admin_only || (t.allow_whitelisted && isWhitelisted));
}

/**
 * Create a new lobby topic
 */
export async function createTopic(
  name: string,
  iconColor?: number | null,
  iconCustomEmojiId?: string | null,
  isAdminOnly?: boolean,
  createdBy?: number | null,
  allowWhitelisted?: boolean
): Promise<LobbyTopic> {
  // Determine next display_order
  const maxOrder = await queryOne<{ max: number }>(
    `SELECT COALESCE(MAX(display_order), -1) as max FROM lobby_topics`
  );

  const topic = await queryOne<LobbyTopic>(
    `INSERT INTO lobby_topics (name, icon_color, icon_custom_emoji_id, is_admin_only, allow_whitelisted, display_order, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [name, iconColor ?? null, iconCustomEmojiId ?? null, isAdminOnly ?? false, allowWhitelisted ?? false, (maxOrder?.max ?? -1) + 1, createdBy ?? null]
  );

  invalidateTopicsCache();
  return topic!;
}

/**
 * Update an existing lobby topic
 */
export async function updateTopic(
  topicId: number,
  updates: Partial<Pick<LobbyTopic, "name" | "icon_color" | "icon_custom_emoji_id" | "is_admin_only" | "allow_whitelisted" | "display_order">>
): Promise<LobbyTopic | null> {
  const setClauses: string[] = [];
  const values: any[] = [];
  let paramIndex = 1;

  if (updates.name !== undefined) {
    setClauses.push(`name = $${paramIndex++}`);
    values.push(updates.name);
  }
  if (updates.icon_color !== undefined) {
    setClauses.push(`icon_color = $${paramIndex++}`);
    values.push(updates.icon_color);
  }
  if (updates.icon_custom_emoji_id !== undefined) {
    setClauses.push(`icon_custom_emoji_id = $${paramIndex++}`);
    values.push(updates.icon_custom_emoji_id);
  }
  if (updates.is_admin_only !== undefined) {
    setClauses.push(`is_admin_only = $${paramIndex++}`);
    values.push(updates.is_admin_only);
  }
  if (updates.allow_whitelisted !== undefined) {
    setClauses.push(`allow_whitelisted = $${paramIndex++}`);
    values.push(updates.allow_whitelisted);
  }
  if (updates.display_order !== undefined) {
    setClauses.push(`display_order = $${paramIndex++}`);
    values.push(updates.display_order);
  }

  if (setClauses.length === 0) return getTopicById(topicId);

  values.push(topicId);
  const topic = await queryOne<LobbyTopic>(
    `UPDATE lobby_topics SET ${setClauses.join(", ")} WHERE id = $${paramIndex} RETURNING *`,
    values
  );

  invalidateTopicsCache();
  return topic;
}

/**
 * Delete a lobby topic
 */
export async function deleteTopic(topicId: number): Promise<boolean> {
  const result = await query(`DELETE FROM lobby_topics WHERE id = $1`, [topicId]);
  invalidateTopicsCache();
  invalidateAllThreadMappings();
  return (result.rowCount ?? 0) > 0;
}

/**
 * Get the number of users who have a thread mapping for a topic
 */
export async function getTopicUserCount(topicId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM user_topic_threads WHERE lobby_topic_id = $1`,
    [topicId]
  );
  return parseInt(result?.count ?? "0", 10);
}

// ──────────────────────────────────────────────
// Close / Reopen / Pin / Unpin / Reorder
// ──────────────────────────────────────────────

/**
 * Close a topic (prevents relay, optionally propagates to user chats via background job)
 */
export async function closeTopic(topicId: number): Promise<LobbyTopic | null> {
  const topic = await queryOne<LobbyTopic>(
    `UPDATE lobby_topics SET is_closed = TRUE WHERE id = $1 RETURNING *`,
    [topicId]
  );
  invalidateTopicsCache();
  return topic;
}

/**
 * Reopen a closed topic
 */
export async function reopenTopic(topicId: number): Promise<LobbyTopic | null> {
  const topic = await queryOne<LobbyTopic>(
    `UPDATE lobby_topics SET is_closed = FALSE WHERE id = $1 RETURNING *`,
    [topicId]
  );
  invalidateTopicsCache();
  return topic;
}

/**
 * Pin a topic (pinned topics appear at top of list)
 */
export async function pinTopic(topicId: number): Promise<LobbyTopic | null> {
  const topic = await queryOne<LobbyTopic>(
    `UPDATE lobby_topics SET is_pinned = TRUE WHERE id = $1 RETURNING *`,
    [topicId]
  );
  invalidateTopicsCache();
  return topic;
}

/**
 * Unpin a topic
 */
export async function unpinTopic(topicId: number): Promise<LobbyTopic | null> {
  const topic = await queryOne<LobbyTopic>(
    `UPDATE lobby_topics SET is_pinned = FALSE WHERE id = $1 RETURNING *`,
    [topicId]
  );
  invalidateTopicsCache();
  return topic;
}

/**
 * Reorder topics by providing an ordered array of topic IDs.
 * Each topic's display_order is set to its index in the array.
 */
export async function reorderTopics(orderedIds: number[]): Promise<void> {
  if (orderedIds.length === 0) return;

  // Build a single UPDATE with CASE expression for efficiency
  const cases = orderedIds.map((id, i) => `WHEN ${id} THEN ${i}`).join(" ");
  const idList = orderedIds.join(",");

  await query(
    `UPDATE lobby_topics SET display_order = CASE id ${cases} END WHERE id IN (${idList})`
  );

  invalidateTopicsCache();
}

/**
 * Close a forum topic in a user's private chat via Telegram API
 */
export async function closeTopicInUserChat(
  telegram: Api,
  userTelegramId: number,
  threadId: number
): Promise<boolean> {
  try {
    await telegram.closeForumTopic(userTelegramId, threadId);
    return true;
  } catch (error: any) {
    const errorCode = error?.error_code ?? error?.response?.error_code;
    if (errorCode === 403 || errorCode === 400) {
      // User blocked bot or thread not found — expected
      return false;
    }
    logger.debug(`[TOPICS] Could not close topic thread ${threadId} in chat ${userTelegramId}`, { error: error?.message });
    return false;
  }
}

/**
 * Reopen a forum topic in a user's private chat via Telegram API
 */
export async function reopenTopicInUserChat(
  telegram: Api,
  userTelegramId: number,
  threadId: number
): Promise<boolean> {
  try {
    await telegram.reopenForumTopic(userTelegramId, threadId);
    return true;
  } catch (error: any) {
    const errorCode = error?.error_code ?? error?.response?.error_code;
    if (errorCode === 403 || errorCode === 400) {
      return false;
    }
    logger.debug(`[TOPICS] Could not reopen topic thread ${threadId} in chat ${userTelegramId}`, { error: error?.message });
    return false;
  }
}

// ──────────────────────────────────────────────
// User Topic Blocks (mute/unsubscribe)
// ──────────────────────────────────────────────

const topicBlockCache = new LRUCache<number, Set<number>>({
  maxSize: 2000,
  ttlMs: 5 * 60 * 1000, // 5 minutes
});
topicBlockCache.startAutoCleanup(60 * 1000);

/**
 * Block (mute) a topic for a user — they won't receive messages from it
 */
export async function blockTopicForUser(userId: number, topicId: number): Promise<void> {
  await query(
    `INSERT INTO user_topic_blocks (user_id, lobby_topic_id)
     VALUES ($1, $2)
     ON CONFLICT (user_id, lobby_topic_id) DO NOTHING`,
    [userId, topicId]
  );
  topicBlockCache.delete(userId);
  // Invalidate recipient cache since topic block affects recipient filtering
  const { invalidateRecipientCache } = await import("./user/recipientFilter");
  invalidateRecipientCache();
}

/**
 * Unblock (unmute) a topic for a user
 */
export async function unblockTopicForUser(userId: number, topicId: number): Promise<void> {
  await query(
    `DELETE FROM user_topic_blocks WHERE user_id = $1 AND lobby_topic_id = $2`,
    [userId, topicId]
  );
  topicBlockCache.delete(userId);
  // Invalidate recipient cache since topic unblock affects recipient filtering
  const { invalidateRecipientCache } = await import("./user/recipientFilter");
  invalidateRecipientCache();
}

/**
 * Check if a user has blocked a specific topic
 */
export async function isTopicBlockedByUser(userId: number, topicId: number): Promise<boolean> {
  const blocked = await getBlockedTopicIdsForUser(userId);
  return blocked.has(topicId);
}

/**
 * Get all topic IDs blocked by a user (cached)
 */
export async function getBlockedTopicIdsForUser(userId: number): Promise<Set<number>> {
  const cached = topicBlockCache.get(userId);
  if (cached) return cached;

  const rows = await queryMany<{ lobby_topic_id: number }>(
    `SELECT lobby_topic_id FROM user_topic_blocks WHERE user_id = $1`,
    [userId]
  );

  const set = new Set(rows.map((r) => r.lobby_topic_id));
  topicBlockCache.set(userId, set);
  return set;
}

/**
 * Invalidate topic block cache for a user
 */
export function invalidateTopicBlockCacheForUser(userId: number): void {
  topicBlockCache.delete(userId);
}

// ──────────────────────────────────────────────
// Thread Mapping: per-user topic → thread_id
// ──────────────────────────────────────────────

/**
 * Get a user's thread ID for a specific lobby topic
 */
export async function getThreadIdForUser(
  userId: number,
  lobbyTopicId: number
): Promise<number | null> {
  const mappings = await getThreadMappingsForUser(userId);
  return mappings.get(lobbyTopicId) ?? null;
}

/**
 * Check if a user has any topic thread mappings.
 * Used to determine if the user has completed topic sync
 * (i.e., they should not be sending from the General thread).
 */
export async function userHasTopicMappings(userId: number): Promise<boolean> {
  const mappings = await getThreadMappingsForUser(userId);
  return mappings.size > 0;
}

/**
 * Resolve a user's message_thread_id to a lobby topic
 */
export async function getTopicByThreadId(
  userId: number,
  threadId: number
): Promise<LobbyTopic | null> {
  const mappings = await getThreadMappingsForUser(userId);

  // Reverse lookup: find the lobby_topic_id for this thread_id
  for (const [lobbyTopicId, mappedThreadId] of mappings) {
    if (mappedThreadId === threadId) {
      return getTopicById(lobbyTopicId);
    }
  }

  // Cache miss for reverse lookup — try DB directly
  const mapping = await queryOne<UserTopicThread>(
    `SELECT * FROM user_topic_threads WHERE user_id = $1 AND telegram_thread_id = $2`,
    [userId, threadId]
  );
  if (mapping) {
    return getTopicById(mapping.lobby_topic_id);
  }
  return null;
}

/**
 * Get all thread mappings for a user (cached)
 */
export async function getThreadMappingsForUser(
  userId: number
): Promise<Map<number, number>> {
  const cached = threadMappingCache.get(userId);
  if (cached) return cached;

  const rows = await queryMany<UserTopicThread>(
    `SELECT * FROM user_topic_threads WHERE user_id = $1`,
    [userId]
  );

  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.lobby_topic_id, row.telegram_thread_id);
  }

  threadMappingCache.set(userId, map);
  return map;
}

/**
 * Store a thread mapping for a user
 */
export async function storeThreadMapping(
  userId: number,
  lobbyTopicId: number,
  telegramThreadId: number
): Promise<void> {
  await query(
    `INSERT INTO user_topic_threads (user_id, lobby_topic_id, telegram_thread_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, lobby_topic_id) DO UPDATE SET telegram_thread_id = EXCLUDED.telegram_thread_id`,
    [userId, lobbyTopicId, telegramThreadId]
  );
  threadMappingCache.delete(userId);
}

/**
 * Delete a single thread mapping for a user (e.g. when the thread was deleted from their chat)
 */
export async function deleteThreadMapping(
  userId: number,
  lobbyTopicId: number
): Promise<void> {
  await query(
    `DELETE FROM user_topic_threads WHERE user_id = $1 AND lobby_topic_id = $2`,
    [userId, lobbyTopicId]
  );
  threadMappingCache.delete(userId);
}

/**
 * Delete all thread mappings for a user (used by /resynctopics command)
 */
export async function deleteAllThreadMappingsForUser(
  userId: number
): Promise<number> {
  const result = await query(
    `DELETE FROM user_topic_threads WHERE user_id = $1`,
    [userId]
  );
  threadMappingCache.delete(userId);
  return result.rowCount ?? 0;
}

/**
 * Batch-fetch thread IDs for multiple recipients for a specific topic.
 * Reads from the per-user threadMappingCache when available and bulk-fetches
 * the full mapping set for uncached users in a single query, warming the cache
 * so subsequent relays (for this or any other topic) skip the DB entirely.
 * Returns Map<userId, telegramThreadId>
 */
export async function getThreadIdsForRecipients(
  userIds: number[],
  lobbyTopicId: number
): Promise<Map<number, number>> {
  if (userIds.length === 0) return new Map();

  const result = new Map<number, number>();
  const uncachedUserIds: number[] = [];

  for (const userId of userIds) {
    const cached = threadMappingCache.get(userId);
    if (cached) {
      const threadId = cached.get(lobbyTopicId);
      if (threadId !== undefined) result.set(userId, threadId);
    } else {
      uncachedUserIds.push(userId);
    }
  }

  if (uncachedUserIds.length > 0) {
    const rows = await queryMany<UserTopicThread>(
      `SELECT user_id, lobby_topic_id, telegram_thread_id FROM user_topic_threads
       WHERE user_id = ANY($1)`,
      [uncachedUserIds]
    );

    const byUser = new Map<number, Map<number, number>>();
    for (const row of rows) {
      let userMap = byUser.get(row.user_id);
      if (!userMap) {
        userMap = new Map();
        byUser.set(row.user_id, userMap);
      }
      userMap.set(row.lobby_topic_id, row.telegram_thread_id);
    }

    for (const userId of uncachedUserIds) {
      const userMap = byUser.get(userId) ?? new Map<number, number>();
      threadMappingCache.set(userId, userMap);
      const threadId = userMap.get(lobbyTopicId);
      if (threadId !== undefined) result.set(userId, threadId);
    }
  }

  return result;
}

// ──────────────────────────────────────────────
// Lazy Sync: ensure thread mappings exist
// ──────────────────────────────────────────────

/**
 * Ensure a recipient has a thread mapping for a topic.
 * If the mapping doesn't exist, creates the topic in their chat (lazy sync).
 *
 * @returns The thread ID if available (existing or newly created), or null if creation failed
 */
export async function ensureThreadIdForRecipient(
  telegram: Api,
  userTelegramId: number,
  userId: number,
  lobbyTopicId: number
): Promise<number | null> {
  const existing = await getThreadIdForUser(userId, lobbyTopicId);
  if (existing) return existing;

  const topic = await getTopicById(lobbyTopicId);
  if (!topic) {
    logger.warn(`[TOPICS] ensureThreadIdForRecipient: topic ${lobbyTopicId} not found`);
    return null;
  }

  const threadId = await createTopicInUserChat(telegram, userTelegramId, userId, topic);
  if (threadId) {
    logger.info(
      `[TOPICS] Lazy-created topic "${topic.name}" for user ${userId}, thread_id=${threadId}`
    );
  }
  return threadId;
}

/**
 * Ensure thread mappings exist for a batch of recipients for a specific topic.
 * For recipients missing the mapping, creates the topic in their chat (lazy sync).
 *
 * @param telegram - API instance
 * @param recipients - Array of {id, telegram_id} user objects
 * @param lobbyTopicId - The topic to ensure
 * @param delayMs - Delay between API calls (rate limiting)
 * @returns Updated Map<userId, telegramThreadId>
 */
export async function ensureThreadIdsForRecipients(
  telegram: Api,
  recipients: Array<{ id: number; telegram_id: number }>,
  lobbyTopicId: number,
  delayMs: number = 50
): Promise<Map<number, number>> {
  const existing = await getThreadIdsForRecipients(
    recipients.map((r) => r.id),
    lobbyTopicId
  );

  const missing = recipients.filter((r) => !existing.has(r.id));
  if (missing.length === 0) return existing;

  const topic = await getTopicById(lobbyTopicId);
  if (!topic) {
    logger.warn(`[TOPICS] ensureThreadIdsForRecipients: topic ${lobbyTopicId} not found`);
    return existing;
  }

  let created = 0;
  let failed = 0;

  for (const recipient of missing) {
    const threadId = await createTopicInUserChat(
      telegram,
      recipient.telegram_id,
      recipient.id,
      topic
    );
    if (threadId !== null) {
      existing.set(recipient.id, threadId);
      created++;
    } else {
      failed++;
    }

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  if (created > 0 || failed > 0) {
    logger.info(
      `[TOPICS] Lazy sync for topic "${topic.name}": created=${created}, failed=${failed}, already_existed=${recipients.length - missing.length}`
    );
  }

  return existing;
}

// ──────────────────────────────────────────────
// Topic Sync: create topics in user chats
// ──────────────────────────────────────────────

/**
 * Create a single lobby topic in a user's private chat
 * Calls Telegram's createForumTopic API and stores the mapping
 *
 * @returns The telegram_thread_id, or null if creation failed
 */
export async function createTopicInUserChat(
  telegram: Api,
  userTelegramId: number,
  userId: number,
  topic: LobbyTopic
): Promise<number | null> {
  try {
    const options: Record<string, unknown> = {};
    if (topic.icon_color != null) options.icon_color = topic.icon_color;
    if (topic.icon_custom_emoji_id) options.icon_custom_emoji_id = topic.icon_custom_emoji_id;

    const result = await telegram.createForumTopic(userTelegramId, topic.name, options);
    const threadId = result.message_thread_id;

    await storeThreadMapping(userId, topic.id, threadId);

    logger.info(`[TOPICS] Created topic "${topic.name}" in chat ${userTelegramId}, thread_id=${threadId}`);
    return threadId;
  } catch (error: any) {
    const errorCode = error?.error_code ?? error?.response?.error_code;
    const description = error?.description ?? error?.response?.description ?? "";

    // 403 = user blocked bot / deactivated — expected, log at debug
    if (errorCode === 403) {
      logger.debug(`[TOPICS] Cannot create topic in chat ${userTelegramId}: ${description}`);
      return null;
    }

    // 400 = bad request — check for fatal vs per-user errors
    if (errorCode === 400) {
      // "not a supergroup forum" means the Bot API server doesn't support private chat topics.
      // This requires Bot API 9.4+ (Feb 2026). If using a self-hosted Bot API server,
      // rebuild from latest https://github.com/tdlib/telegram-bot-api
      if (description.includes("not a supergroup forum") || description.includes("PEER_NOT_SETUP")) {
        throw new Error(
          `Bot API server does not support forum topics in private chats (requires Bot API 9.4+): ${description}. ` +
          `If using a self-hosted Bot API, update to the latest version.`
        );
      }
      // Other 400s are per-user issues (chat not found, etc.)
      logger.warn(`[TOPICS] Bad Request creating topic "${topic.name}" in chat ${userTelegramId}: ${description}`);
      return null;
    }

    logger.error(`[TOPICS] Failed to create topic "${topic.name}" in chat ${userTelegramId}`, { error });
    return null;
  }
}

/**
 * Sync all eligible topics for a user
 * Creates topics that don't exist yet in their chat
 *
 * @param isAdmin Whether the user has admin/mod permissions (for admin-only topics)
 * @param isWhitelisted Whether the user is whitelisted (for allow_whitelisted topics)
 */
export async function syncAllTopicsForUser(
  telegram: Api,
  userTelegramId: number,
  userId: number,
  isAdmin: boolean,
  isWhitelisted: boolean = false
): Promise<{ created: number; skipped: number; failed: number }> {
  const topics = await getAllTopics();
  const existingMappings = await getThreadMappingsForUser(userId);

  let created = 0;
  let skipped = 0;
  let failed = 0;

  for (const topic of topics) {
    // Skip admin-only topics unless user qualifies (mod+ or whitelisted when allowed)
    if (topic.is_admin_only && !isAdmin && !(topic.allow_whitelisted && isWhitelisted)) {
      skipped++;
      continue;
    }

    // Skip if already has mapping
    if (existingMappings.has(topic.id)) {
      skipped++;
      continue;
    }

    const threadId = await createTopicInUserChat(telegram, userTelegramId, userId, topic);
    if (threadId !== null) {
      created++;
    } else {
      failed++;
    }

    // Small delay to avoid rate limits
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  logger.info(`[TOPICS] Synced topics for user ${userId}: created=${created}, skipped=${skipped}, failed=${failed}`);
  return { created, skipped, failed };
}

/**
 * Delete a topic from a user's private chat
 */
export async function deleteTopicFromUserChat(
  telegram: Api,
  userTelegramId: number,
  userId: number,
  lobbyTopicId: number
): Promise<boolean> {
  const threadId = await getThreadIdForUser(userId, lobbyTopicId);
  if (!threadId) return false;

  try {
    await telegram.deleteForumTopic(userTelegramId, threadId);
  } catch (error: any) {
    // Ignore errors — topic may already be deleted, or user blocked bot
    logger.debug(`[TOPICS] Could not delete topic thread ${threadId} from chat ${userTelegramId}`, { error: error?.message });
  }

  // Remove mapping regardless of API success
  await query(
    `DELETE FROM user_topic_threads WHERE user_id = $1 AND lobby_topic_id = $2`,
    [userId, lobbyTopicId]
  );
  threadMappingCache.delete(userId);
  return true;
}

// ──────────────────────────────────────────────
// Notification Topics
// ──────────────────────────────────────────────

/** Standard notification topic definitions */
const NOTIFICATION_TOPICS: Array<{ name: string; notificationType: string }> = [
  { name: "Flags", notificationType: "flag" },
  { name: "Approvals", notificationType: "approval" },
  { name: "Audit Log", notificationType: "audit" },
  { name: "Bot Log", notificationType: "botlog" },
];

/**
 * Get a lobby topic by its notification_type
 */
export async function getTopicByNotificationType(
  notificationType: string
): Promise<LobbyTopic | null> {
  const topics = await getAllTopics();
  return topics.find((t) => t.notification_type === notificationType) ?? null;
}

/**
 * Seed standard notification topics if they don't already exist.
 * Called on bot startup when topics_enabled is true, and when
 * topics_enabled is toggled ON.
 * Returns the list of newly created/updated topics.
 */
export async function seedNotificationTopics(): Promise<LobbyTopic[]> {
  const existing = await getAllTopics();
  const created: LobbyTopic[] = [];

  logger.debug(
    `[TOPICS] seedNotificationTopics: ${existing.length} existing topics, ` +
      `notification types present: [${existing.filter((t) => t.notification_type).map((t) => t.notification_type).join(", ")}]`
  );

  for (const def of NOTIFICATION_TOPICS) {
    // Check if a topic with this notification_type already exists
    const alreadyExists = existing.find(
      (t) => t.notification_type === def.notificationType
    );
    if (alreadyExists) {
      logger.debug(
        `[TOPICS] Notification topic "${def.name}" (type=${def.notificationType}) already exists as id=${alreadyExists.id}`
      );
      continue;
    }

    try {
      const maxOrder = await queryOne<{ max: number }>(
        `SELECT COALESCE(MAX(display_order), -1) as max FROM lobby_topics`
      );

      const topic = await queryOne<LobbyTopic>(
        `INSERT INTO lobby_topics (name, is_admin_only, display_order, notification_type)
         VALUES ($1, TRUE, $2, $3)
         ON CONFLICT (name) DO UPDATE SET notification_type = EXCLUDED.notification_type
         RETURNING *`,
        [def.name, (maxOrder?.max ?? -1) + 1, def.notificationType]
      );

      if (topic) {
        created.push(topic);
        logger.info(
          `[TOPICS] Seeded notification topic "${topic.name}" (id=${topic.id}, type=${topic.notification_type})`
        );
      } else {
        logger.warn(
          `[TOPICS] INSERT for notification topic "${def.name}" returned null`
        );
      }
    } catch (err) {
      logger.error(
        `[TOPICS] Failed to seed notification topic "${def.name}" (type=${def.notificationType})`,
        { error: (err as Error).message }
      );
    }
  }

  if (created.length > 0) {
    invalidateTopicsCache();
  }

  return created;
}

// ──────────────────────────────────────────────
// Cache Invalidation
// ──────────────────────────────────────────────

export function invalidateTopicsCache(): void {
  topicsCache = null;
  topicsCacheTimestamp = 0;
}

export function invalidateThreadMappingsForUser(userId: number): void {
  threadMappingCache.delete(userId);
}

export function invalidateAllThreadMappings(): void {
  threadMappingCache.clear();
}

/**
 * Convenience: sync topics for a user if topics are enabled.
 * Safe to call from any context (unban, unarchive, role change, etc.)
 * Logs errors but never throws.
 */
export async function syncTopicsIfEnabled(
  telegram: Api,
  userTelegramId: number,
  userId: number,
  roleId: number | null,
  isWhitelisted: boolean = false
): Promise<void> {
  try {
    const { settingsManager } = await import("../../utils/settingsManager");
    if (!settingsManager.getTopicsEnabled()) return;

    const { roleCache } = await import("./roleService");
    const userRole = roleId ? roleCache.getById(roleId) : null;
    const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
    await syncAllTopicsForUser(telegram, userTelegramId, userId, isStaff, isWhitelisted);
    logger.info(`[TOPICS] Synced topics for user ${userId}`);
  } catch (error) {
    logger.error("[TOPICS] Failed to sync topics for user", {
      userId,
      error: error instanceof Error ? error.message : error,
    });
  }
}
