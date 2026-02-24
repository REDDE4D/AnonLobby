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
    `SELECT * FROM lobby_topics ORDER BY display_order ASC, id ASC`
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
 * Get topics visible to a user (excludes admin-only topics if not admin)
 */
export async function getVisibleTopics(isAdmin: boolean): Promise<LobbyTopic[]> {
  const topics = await getAllTopics();
  if (isAdmin) return topics;
  return topics.filter((t) => !t.is_admin_only);
}

/**
 * Create a new lobby topic
 */
export async function createTopic(
  name: string,
  iconColor?: number | null,
  iconCustomEmojiId?: string | null,
  isAdminOnly?: boolean,
  createdBy?: number | null
): Promise<LobbyTopic> {
  // Determine next display_order
  const maxOrder = await queryOne<{ max: number }>(
    `SELECT COALESCE(MAX(display_order), -1) as max FROM lobby_topics`
  );

  const topic = await queryOne<LobbyTopic>(
    `INSERT INTO lobby_topics (name, icon_color, icon_custom_emoji_id, is_admin_only, display_order, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [name, iconColor ?? null, iconCustomEmojiId ?? null, isAdminOnly ?? false, (maxOrder?.max ?? -1) + 1, createdBy ?? null]
  );

  invalidateTopicsCache();
  return topic!;
}

/**
 * Update an existing lobby topic
 */
export async function updateTopic(
  topicId: number,
  updates: Partial<Pick<LobbyTopic, "name" | "icon_color" | "icon_custom_emoji_id" | "is_admin_only" | "display_order">>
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
 * Batch-fetch thread IDs for multiple recipients for a specific topic
 * Returns Map<userId, telegramThreadId>
 */
export async function getThreadIdsForRecipients(
  userIds: number[],
  lobbyTopicId: number
): Promise<Map<number, number>> {
  if (userIds.length === 0) return new Map();

  const rows = await queryMany<{ user_id: number; telegram_thread_id: number }>(
    `SELECT user_id, telegram_thread_id FROM user_topic_threads
     WHERE lobby_topic_id = $1 AND user_id = ANY($2)`,
    [lobbyTopicId, userIds]
  );

  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.user_id, row.telegram_thread_id);
  }
  return map;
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
 */
export async function syncAllTopicsForUser(
  telegram: Api,
  userTelegramId: number,
  userId: number,
  isAdmin: boolean
): Promise<{ created: number; skipped: number; failed: number }> {
  const topics = await getAllTopics();
  const existingMappings = await getThreadMappingsForUser(userId);

  let created = 0;
  let skipped = 0;
  let failed = 0;

  for (const topic of topics) {
    // Skip admin-only topics for non-admin users
    if (topic.is_admin_only && !isAdmin) {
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
