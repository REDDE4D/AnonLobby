"use strict";
/**
 * Topic Service
 *
 * Manages lobby topics and per-user thread ID mappings for
 * native Telegram forum topics in bot private chats (Bot API 9.3/9.4).
 *
 * Each logical lobby topic maps to a unique message_thread_id in each
 * user's private chat with the bot.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAllTopics = getAllTopics;
exports.getTopicById = getTopicById;
exports.getVisibleTopics = getVisibleTopics;
exports.createTopic = createTopic;
exports.updateTopic = updateTopic;
exports.deleteTopic = deleteTopic;
exports.getTopicUserCount = getTopicUserCount;
exports.closeTopic = closeTopic;
exports.reopenTopic = reopenTopic;
exports.pinTopic = pinTopic;
exports.unpinTopic = unpinTopic;
exports.reorderTopics = reorderTopics;
exports.closeTopicInUserChat = closeTopicInUserChat;
exports.reopenTopicInUserChat = reopenTopicInUserChat;
exports.blockTopicForUser = blockTopicForUser;
exports.unblockTopicForUser = unblockTopicForUser;
exports.isTopicBlockedByUser = isTopicBlockedByUser;
exports.getBlockedTopicIdsForUser = getBlockedTopicIdsForUser;
exports.invalidateTopicBlockCacheForUser = invalidateTopicBlockCacheForUser;
exports.getThreadIdForUser = getThreadIdForUser;
exports.userHasTopicMappings = userHasTopicMappings;
exports.getTopicByThreadId = getTopicByThreadId;
exports.getThreadMappingsForUser = getThreadMappingsForUser;
exports.storeThreadMapping = storeThreadMapping;
exports.deleteThreadMapping = deleteThreadMapping;
exports.deleteAllThreadMappingsForUser = deleteAllThreadMappingsForUser;
exports.getThreadIdsForRecipients = getThreadIdsForRecipients;
exports.ensureThreadIdForRecipient = ensureThreadIdForRecipient;
exports.ensureThreadIdsForRecipients = ensureThreadIdsForRecipients;
exports.createTopicInUserChat = createTopicInUserChat;
exports.syncAllTopicsForUser = syncAllTopicsForUser;
exports.deleteTopicFromUserChat = deleteTopicFromUserChat;
exports.getTopicByNotificationType = getTopicByNotificationType;
exports.seedNotificationTopics = seedNotificationTopics;
exports.invalidateTopicsCache = invalidateTopicsCache;
exports.invalidateThreadMappingsForUser = invalidateThreadMappingsForUser;
exports.invalidateAllThreadMappings = invalidateAllThreadMappings;
exports.syncTopicsIfEnabled = syncTopicsIfEnabled;
const db_1 = require("../../db");
const lruCache_1 = require("../../utils/lruCache");
const logger_1 = require("../../utils/logger");
// ──────────────────────────────────────────────
// Cache: per-user thread mappings
// Key: userId, Value: Map<lobbyTopicId, telegramThreadId>
// ──────────────────────────────────────────────
const threadMappingCache = new lruCache_1.LRUCache({
    maxSize: 2000,
    ttlMs: 5 * 60 * 1000, // 5 minutes
});
threadMappingCache.startAutoCleanup(60 * 1000);
// Cache for all topics (small list, refreshed frequently)
let topicsCache = null;
let topicsCacheTimestamp = 0;
const TOPICS_CACHE_TTL = 60 * 1000; // 1 minute
// ──────────────────────────────────────────────
// Topic CRUD
// ──────────────────────────────────────────────
/**
 * Get all lobby topics ordered by display_order
 */
async function getAllTopics() {
    const now = Date.now();
    if (topicsCache && now - topicsCacheTimestamp < TOPICS_CACHE_TTL) {
        return topicsCache;
    }
    const topics = await (0, db_1.queryMany)(`SELECT * FROM lobby_topics ORDER BY is_pinned DESC, display_order ASC, id ASC`);
    topicsCache = topics;
    topicsCacheTimestamp = now;
    return topics;
}
/**
 * Get a single topic by ID
 */
async function getTopicById(topicId) {
    const topics = await getAllTopics();
    return topics.find((t) => t.id === topicId) ?? null;
}
/**
 * Get topics visible to a user (excludes admin-only topics unless user qualifies)
 */
async function getVisibleTopics(isAdmin, isWhitelisted = false) {
    const topics = await getAllTopics();
    if (isAdmin)
        return topics;
    return topics.filter((t) => !t.is_admin_only || (t.allow_whitelisted && isWhitelisted));
}
/**
 * Create a new lobby topic
 */
async function createTopic(name, iconColor, iconCustomEmojiId, isAdminOnly, createdBy, allowWhitelisted) {
    // Determine next display_order
    const maxOrder = await (0, db_1.queryOne)(`SELECT COALESCE(MAX(display_order), -1) as max FROM lobby_topics`);
    const topic = await (0, db_1.queryOne)(`INSERT INTO lobby_topics (name, icon_color, icon_custom_emoji_id, is_admin_only, allow_whitelisted, display_order, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`, [name, iconColor ?? null, iconCustomEmojiId ?? null, isAdminOnly ?? false, allowWhitelisted ?? false, (maxOrder?.max ?? -1) + 1, createdBy ?? null]);
    invalidateTopicsCache();
    return topic;
}
/**
 * Update an existing lobby topic
 */
async function updateTopic(topicId, updates) {
    const setClauses = [];
    const values = [];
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
    if (setClauses.length === 0)
        return getTopicById(topicId);
    values.push(topicId);
    const topic = await (0, db_1.queryOne)(`UPDATE lobby_topics SET ${setClauses.join(", ")} WHERE id = $${paramIndex} RETURNING *`, values);
    invalidateTopicsCache();
    return topic;
}
/**
 * Delete a lobby topic
 */
async function deleteTopic(topicId) {
    const result = await (0, db_1.query)(`DELETE FROM lobby_topics WHERE id = $1`, [topicId]);
    invalidateTopicsCache();
    invalidateAllThreadMappings();
    return (result.rowCount ?? 0) > 0;
}
/**
 * Get the number of users who have a thread mapping for a topic
 */
async function getTopicUserCount(topicId) {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM user_topic_threads WHERE lobby_topic_id = $1`, [topicId]);
    return parseInt(result?.count ?? "0", 10);
}
// ──────────────────────────────────────────────
// Close / Reopen / Pin / Unpin / Reorder
// ──────────────────────────────────────────────
/**
 * Close a topic (prevents relay, optionally propagates to user chats via background job)
 */
async function closeTopic(topicId) {
    const topic = await (0, db_1.queryOne)(`UPDATE lobby_topics SET is_closed = TRUE WHERE id = $1 RETURNING *`, [topicId]);
    invalidateTopicsCache();
    return topic;
}
/**
 * Reopen a closed topic
 */
async function reopenTopic(topicId) {
    const topic = await (0, db_1.queryOne)(`UPDATE lobby_topics SET is_closed = FALSE WHERE id = $1 RETURNING *`, [topicId]);
    invalidateTopicsCache();
    return topic;
}
/**
 * Pin a topic (pinned topics appear at top of list)
 */
async function pinTopic(topicId) {
    const topic = await (0, db_1.queryOne)(`UPDATE lobby_topics SET is_pinned = TRUE WHERE id = $1 RETURNING *`, [topicId]);
    invalidateTopicsCache();
    return topic;
}
/**
 * Unpin a topic
 */
async function unpinTopic(topicId) {
    const topic = await (0, db_1.queryOne)(`UPDATE lobby_topics SET is_pinned = FALSE WHERE id = $1 RETURNING *`, [topicId]);
    invalidateTopicsCache();
    return topic;
}
/**
 * Reorder topics by providing an ordered array of topic IDs.
 * Each topic's display_order is set to its index in the array.
 */
async function reorderTopics(orderedIds) {
    if (orderedIds.length === 0)
        return;
    // Build a single UPDATE with CASE expression for efficiency
    const cases = orderedIds.map((id, i) => `WHEN ${id} THEN ${i}`).join(" ");
    const idList = orderedIds.join(",");
    await (0, db_1.query)(`UPDATE lobby_topics SET display_order = CASE id ${cases} END WHERE id IN (${idList})`);
    invalidateTopicsCache();
}
/**
 * Close a forum topic in a user's private chat via Telegram API
 */
async function closeTopicInUserChat(telegram, userTelegramId, threadId) {
    try {
        await telegram.closeForumTopic(userTelegramId, threadId);
        return true;
    }
    catch (error) {
        const errorCode = error?.error_code ?? error?.response?.error_code;
        if (errorCode === 403 || errorCode === 400) {
            // User blocked bot or thread not found — expected
            return false;
        }
        logger_1.logger.debug(`[TOPICS] Could not close topic thread ${threadId} in chat ${userTelegramId}`, { error: error?.message });
        return false;
    }
}
/**
 * Reopen a forum topic in a user's private chat via Telegram API
 */
async function reopenTopicInUserChat(telegram, userTelegramId, threadId) {
    try {
        await telegram.reopenForumTopic(userTelegramId, threadId);
        return true;
    }
    catch (error) {
        const errorCode = error?.error_code ?? error?.response?.error_code;
        if (errorCode === 403 || errorCode === 400) {
            return false;
        }
        logger_1.logger.debug(`[TOPICS] Could not reopen topic thread ${threadId} in chat ${userTelegramId}`, { error: error?.message });
        return false;
    }
}
// ──────────────────────────────────────────────
// User Topic Blocks (mute/unsubscribe)
// ──────────────────────────────────────────────
const topicBlockCache = new lruCache_1.LRUCache({
    maxSize: 2000,
    ttlMs: 5 * 60 * 1000, // 5 minutes
});
topicBlockCache.startAutoCleanup(60 * 1000);
/**
 * Block (mute) a topic for a user — they won't receive messages from it
 */
async function blockTopicForUser(userId, topicId) {
    await (0, db_1.query)(`INSERT INTO user_topic_blocks (user_id, lobby_topic_id)
     VALUES ($1, $2)
     ON CONFLICT (user_id, lobby_topic_id) DO NOTHING`, [userId, topicId]);
    topicBlockCache.delete(userId);
    // Invalidate recipient cache since topic block affects recipient filtering
    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("./user/recipientFilter")));
    invalidateRecipientCache();
}
/**
 * Unblock (unmute) a topic for a user
 */
async function unblockTopicForUser(userId, topicId) {
    await (0, db_1.query)(`DELETE FROM user_topic_blocks WHERE user_id = $1 AND lobby_topic_id = $2`, [userId, topicId]);
    topicBlockCache.delete(userId);
    // Invalidate recipient cache since topic unblock affects recipient filtering
    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("./user/recipientFilter")));
    invalidateRecipientCache();
}
/**
 * Check if a user has blocked a specific topic
 */
async function isTopicBlockedByUser(userId, topicId) {
    const blocked = await getBlockedTopicIdsForUser(userId);
    return blocked.has(topicId);
}
/**
 * Get all topic IDs blocked by a user (cached)
 */
async function getBlockedTopicIdsForUser(userId) {
    const cached = topicBlockCache.get(userId);
    if (cached)
        return cached;
    const rows = await (0, db_1.queryMany)(`SELECT lobby_topic_id FROM user_topic_blocks WHERE user_id = $1`, [userId]);
    const set = new Set(rows.map((r) => r.lobby_topic_id));
    topicBlockCache.set(userId, set);
    return set;
}
/**
 * Invalidate topic block cache for a user
 */
function invalidateTopicBlockCacheForUser(userId) {
    topicBlockCache.delete(userId);
}
// ──────────────────────────────────────────────
// Thread Mapping: per-user topic → thread_id
// ──────────────────────────────────────────────
/**
 * Get a user's thread ID for a specific lobby topic
 */
async function getThreadIdForUser(userId, lobbyTopicId) {
    const mappings = await getThreadMappingsForUser(userId);
    return mappings.get(lobbyTopicId) ?? null;
}
/**
 * Check if a user has any topic thread mappings.
 * Used to determine if the user has completed topic sync
 * (i.e., they should not be sending from the General thread).
 */
async function userHasTopicMappings(userId) {
    const mappings = await getThreadMappingsForUser(userId);
    return mappings.size > 0;
}
/**
 * Resolve a user's message_thread_id to a lobby topic
 */
async function getTopicByThreadId(userId, threadId) {
    const mappings = await getThreadMappingsForUser(userId);
    // Reverse lookup: find the lobby_topic_id for this thread_id
    for (const [lobbyTopicId, mappedThreadId] of mappings) {
        if (mappedThreadId === threadId) {
            return getTopicById(lobbyTopicId);
        }
    }
    // Cache miss for reverse lookup — try DB directly
    const mapping = await (0, db_1.queryOne)(`SELECT * FROM user_topic_threads WHERE user_id = $1 AND telegram_thread_id = $2`, [userId, threadId]);
    if (mapping) {
        return getTopicById(mapping.lobby_topic_id);
    }
    return null;
}
/**
 * Get all thread mappings for a user (cached)
 */
async function getThreadMappingsForUser(userId) {
    const cached = threadMappingCache.get(userId);
    if (cached)
        return cached;
    const rows = await (0, db_1.queryMany)(`SELECT * FROM user_topic_threads WHERE user_id = $1`, [userId]);
    const map = new Map();
    for (const row of rows) {
        map.set(row.lobby_topic_id, row.telegram_thread_id);
    }
    threadMappingCache.set(userId, map);
    return map;
}
/**
 * Store a thread mapping for a user
 */
async function storeThreadMapping(userId, lobbyTopicId, telegramThreadId) {
    await (0, db_1.query)(`INSERT INTO user_topic_threads (user_id, lobby_topic_id, telegram_thread_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, lobby_topic_id) DO UPDATE SET telegram_thread_id = EXCLUDED.telegram_thread_id`, [userId, lobbyTopicId, telegramThreadId]);
    threadMappingCache.delete(userId);
}
/**
 * Delete a single thread mapping for a user (e.g. when the thread was deleted from their chat)
 */
async function deleteThreadMapping(userId, lobbyTopicId) {
    await (0, db_1.query)(`DELETE FROM user_topic_threads WHERE user_id = $1 AND lobby_topic_id = $2`, [userId, lobbyTopicId]);
    threadMappingCache.delete(userId);
}
/**
 * Delete all thread mappings for a user (used by /resynctopics command)
 */
async function deleteAllThreadMappingsForUser(userId) {
    const result = await (0, db_1.query)(`DELETE FROM user_topic_threads WHERE user_id = $1`, [userId]);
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
async function getThreadIdsForRecipients(userIds, lobbyTopicId) {
    if (userIds.length === 0)
        return new Map();
    const result = new Map();
    const uncachedUserIds = [];
    for (const userId of userIds) {
        const cached = threadMappingCache.get(userId);
        if (cached) {
            const threadId = cached.get(lobbyTopicId);
            if (threadId !== undefined)
                result.set(userId, threadId);
        }
        else {
            uncachedUserIds.push(userId);
        }
    }
    if (uncachedUserIds.length > 0) {
        const rows = await (0, db_1.queryMany)(`SELECT user_id, lobby_topic_id, telegram_thread_id FROM user_topic_threads
       WHERE user_id = ANY($1)`, [uncachedUserIds]);
        const byUser = new Map();
        for (const row of rows) {
            let userMap = byUser.get(row.user_id);
            if (!userMap) {
                userMap = new Map();
                byUser.set(row.user_id, userMap);
            }
            userMap.set(row.lobby_topic_id, row.telegram_thread_id);
        }
        for (const userId of uncachedUserIds) {
            const userMap = byUser.get(userId) ?? new Map();
            threadMappingCache.set(userId, userMap);
            const threadId = userMap.get(lobbyTopicId);
            if (threadId !== undefined)
                result.set(userId, threadId);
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
async function ensureThreadIdForRecipient(telegram, userTelegramId, userId, lobbyTopicId) {
    const existing = await getThreadIdForUser(userId, lobbyTopicId);
    if (existing)
        return existing;
    const topic = await getTopicById(lobbyTopicId);
    if (!topic) {
        logger_1.logger.warn(`[TOPICS] ensureThreadIdForRecipient: topic ${lobbyTopicId} not found`);
        return null;
    }
    const threadId = await createTopicInUserChat(telegram, userTelegramId, userId, topic);
    if (threadId) {
        logger_1.logger.info(`[TOPICS] Lazy-created topic "${topic.name}" for user ${userId}, thread_id=${threadId}`);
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
async function ensureThreadIdsForRecipients(telegram, recipients, lobbyTopicId, delayMs = 50) {
    const existing = await getThreadIdsForRecipients(recipients.map((r) => r.id), lobbyTopicId);
    const missing = recipients.filter((r) => !existing.has(r.id));
    if (missing.length === 0)
        return existing;
    const topic = await getTopicById(lobbyTopicId);
    if (!topic) {
        logger_1.logger.warn(`[TOPICS] ensureThreadIdsForRecipients: topic ${lobbyTopicId} not found`);
        return existing;
    }
    let created = 0;
    let failed = 0;
    for (const recipient of missing) {
        const threadId = await createTopicInUserChat(telegram, recipient.telegram_id, recipient.id, topic);
        if (threadId !== null) {
            existing.set(recipient.id, threadId);
            created++;
        }
        else {
            failed++;
        }
        if (delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
    }
    if (created > 0 || failed > 0) {
        logger_1.logger.info(`[TOPICS] Lazy sync for topic "${topic.name}": created=${created}, failed=${failed}, already_existed=${recipients.length - missing.length}`);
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
async function createTopicInUserChat(telegram, userTelegramId, userId, topic) {
    try {
        const options = {};
        if (topic.icon_color != null)
            options.icon_color = topic.icon_color;
        if (topic.icon_custom_emoji_id)
            options.icon_custom_emoji_id = topic.icon_custom_emoji_id;
        const result = await telegram.createForumTopic(userTelegramId, topic.name, options);
        const threadId = result.message_thread_id;
        await storeThreadMapping(userId, topic.id, threadId);
        logger_1.logger.info(`[TOPICS] Created topic "${topic.name}" in chat ${userTelegramId}, thread_id=${threadId}`);
        return threadId;
    }
    catch (error) {
        const errorCode = error?.error_code ?? error?.response?.error_code;
        const description = error?.description ?? error?.response?.description ?? "";
        // 403 = user blocked bot / deactivated — expected, log at debug
        if (errorCode === 403) {
            logger_1.logger.debug(`[TOPICS] Cannot create topic in chat ${userTelegramId}: ${description}`);
            return null;
        }
        // 400 = bad request — check for fatal vs per-user errors
        if (errorCode === 400) {
            // "not a supergroup forum" means the Bot API server doesn't support private chat topics.
            // This requires Bot API 9.4+ (Feb 2026). If using a self-hosted Bot API server,
            // rebuild from latest https://github.com/tdlib/telegram-bot-api
            if (description.includes("not a supergroup forum") || description.includes("PEER_NOT_SETUP")) {
                throw new Error(`Bot API server does not support forum topics in private chats (requires Bot API 9.4+): ${description}. ` +
                    `If using a self-hosted Bot API, update to the latest version.`);
            }
            // Other 400s are per-user issues (chat not found, etc.)
            logger_1.logger.warn(`[TOPICS] Bad Request creating topic "${topic.name}" in chat ${userTelegramId}: ${description}`);
            return null;
        }
        logger_1.logger.error(`[TOPICS] Failed to create topic "${topic.name}" in chat ${userTelegramId}`, { error });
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
async function syncAllTopicsForUser(telegram, userTelegramId, userId, isAdmin, isWhitelisted = false) {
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
        }
        else {
            failed++;
        }
        // Small delay to avoid rate limits
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    logger_1.logger.info(`[TOPICS] Synced topics for user ${userId}: created=${created}, skipped=${skipped}, failed=${failed}`);
    return { created, skipped, failed };
}
/**
 * Delete a topic from a user's private chat
 */
async function deleteTopicFromUserChat(telegram, userTelegramId, userId, lobbyTopicId) {
    const threadId = await getThreadIdForUser(userId, lobbyTopicId);
    if (!threadId)
        return false;
    try {
        await telegram.deleteForumTopic(userTelegramId, threadId);
    }
    catch (error) {
        // Ignore errors — topic may already be deleted, or user blocked bot
        logger_1.logger.debug(`[TOPICS] Could not delete topic thread ${threadId} from chat ${userTelegramId}`, { error: error?.message });
    }
    // Remove mapping regardless of API success
    await (0, db_1.query)(`DELETE FROM user_topic_threads WHERE user_id = $1 AND lobby_topic_id = $2`, [userId, lobbyTopicId]);
    threadMappingCache.delete(userId);
    return true;
}
// ──────────────────────────────────────────────
// Notification Topics
// ──────────────────────────────────────────────
/** Standard notification topic definitions */
const NOTIFICATION_TOPICS = [
    { name: "Flags", notificationType: "flag" },
    { name: "Approvals", notificationType: "approval" },
    { name: "Audit Log", notificationType: "audit" },
    { name: "Bot Log", notificationType: "botlog" },
];
/**
 * Get a lobby topic by its notification_type
 */
async function getTopicByNotificationType(notificationType) {
    const topics = await getAllTopics();
    return topics.find((t) => t.notification_type === notificationType) ?? null;
}
/**
 * Seed standard notification topics if they don't already exist.
 * Called on bot startup when topics_enabled is true, and when
 * topics_enabled is toggled ON.
 * Returns the list of newly created/updated topics.
 */
async function seedNotificationTopics() {
    const existing = await getAllTopics();
    const created = [];
    logger_1.logger.debug(`[TOPICS] seedNotificationTopics: ${existing.length} existing topics, ` +
        `notification types present: [${existing.filter((t) => t.notification_type).map((t) => t.notification_type).join(", ")}]`);
    for (const def of NOTIFICATION_TOPICS) {
        // Check if a topic with this notification_type already exists
        const alreadyExists = existing.find((t) => t.notification_type === def.notificationType);
        if (alreadyExists) {
            logger_1.logger.debug(`[TOPICS] Notification topic "${def.name}" (type=${def.notificationType}) already exists as id=${alreadyExists.id}`);
            continue;
        }
        try {
            const maxOrder = await (0, db_1.queryOne)(`SELECT COALESCE(MAX(display_order), -1) as max FROM lobby_topics`);
            const topic = await (0, db_1.queryOne)(`INSERT INTO lobby_topics (name, is_admin_only, display_order, notification_type)
         VALUES ($1, TRUE, $2, $3)
         ON CONFLICT (name) DO UPDATE SET notification_type = EXCLUDED.notification_type
         RETURNING *`, [def.name, (maxOrder?.max ?? -1) + 1, def.notificationType]);
            if (topic) {
                created.push(topic);
                logger_1.logger.info(`[TOPICS] Seeded notification topic "${topic.name}" (id=${topic.id}, type=${topic.notification_type})`);
            }
            else {
                logger_1.logger.warn(`[TOPICS] INSERT for notification topic "${def.name}" returned null`);
            }
        }
        catch (err) {
            logger_1.logger.error(`[TOPICS] Failed to seed notification topic "${def.name}" (type=${def.notificationType})`, { error: err.message });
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
function invalidateTopicsCache() {
    topicsCache = null;
    topicsCacheTimestamp = 0;
}
function invalidateThreadMappingsForUser(userId) {
    threadMappingCache.delete(userId);
}
function invalidateAllThreadMappings() {
    threadMappingCache.clear();
}
/**
 * Convenience: sync topics for a user if topics are enabled.
 * Safe to call from any context (unban, unarchive, role change, etc.)
 * Logs errors but never throws.
 */
async function syncTopicsIfEnabled(telegram, userTelegramId, userId, roleId, isWhitelisted = false) {
    try {
        const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../utils/settingsManager")));
        if (!settingsManager.getTopicsEnabled())
            return;
        const { roleCache } = await Promise.resolve().then(() => __importStar(require("./roleService")));
        const userRole = roleId ? roleCache.getById(roleId) : null;
        const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
        await syncAllTopicsForUser(telegram, userTelegramId, userId, isStaff, isWhitelisted);
        logger_1.logger.info(`[TOPICS] Synced topics for user ${userId}`);
    }
    catch (error) {
        logger_1.logger.error("[TOPICS] Failed to sync topics for user", {
            userId,
            error: error instanceof Error ? error.message : error,
        });
    }
}
