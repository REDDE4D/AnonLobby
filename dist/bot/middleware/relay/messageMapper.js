"use strict";
/**
 * Message Mapper Module
 *
 * Handles message mapping between relayed messages and original messages.
 * Stores mappings in both database (persistent) and cache (fast lookup).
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
exports.messageMapping = void 0;
exports.storeMessageMapping = storeMessageMapping;
exports.storeMessageMappingBatch = storeMessageMappingBatch;
exports.addMappingToCache = addMappingToCache;
exports.addMappingsToCacheBatch = addMappingsToCacheBatch;
exports.getOriginalMessageId = getOriginalMessageId;
exports.getRelayedMessageId = getRelayedMessageId;
exports.getRelayedMessageIdsBatch = getRelayedMessageIdsBatch;
exports.invalidateMessageMappings = invalidateMessageMappings;
const db_1 = require("../../../db");
const logger_1 = require("../../../utils/logger");
const lruCache_1 = require("../../../utils/lruCache");
const types_1 = require("./types");
const messageMappingCache_1 = require("../../../utils/messageMappingCache");
/**
 * Store for mapping relayed messages back to original messages
 * Key: `${recipientTelegramId}:${relayedMessageId}` -> originalMessageDbId
 * TTL increased to 4h to handle slow replies better
 */
exports.messageMapping = new lruCache_1.LRUCache({
    maxSize: types_1.CACHE_CONFIG.DEFAULT_MAX_SIZE,
    ttlMs: 4 * 60 * 60 * 1000, // CHANGED: 4 hours (was 2) to handle slow replies
});
// Start automatic cleanup (runs every hour)
exports.messageMapping.startAutoCleanup();
/**
 * Store relayed message in database for reliable lookup with retry logic
 * This provides persistent storage with retry logic and exponential backoff
 */
async function storeRelayedMessage(messageId, recipientUserId, telegramMessageId, retries = types_1.RELAY_CONFIG.MAX_RETRIES) {
    const maxRetries = retries;
    let lastError;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            await (0, db_1.query)(`INSERT INTO relayed_messages (message_id, recipient_user_id, telegram_message_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (recipient_user_id, telegram_message_id) DO NOTHING`, [messageId, recipientUserId, telegramMessageId]);
            // Success - log on retry attempts
            if (attempt > 0) {
                logger_1.logger.info("Successfully stored relayed message after retry", {
                    messageId,
                    recipientUserId,
                    telegramMessageId,
                    attempt: attempt + 1,
                });
            }
            return true;
        }
        catch (error) {
            lastError = error;
            // Exponential backoff: 100ms, 200ms, 400ms
            if (attempt < maxRetries - 1) {
                const backoffMs = Math.pow(2, attempt) * types_1.RELAY_CONFIG.DB_BACKOFF_BASE_MS;
                logger_1.logger.warn("Failed to store relayed message, retrying", {
                    messageId,
                    recipientUserId,
                    telegramMessageId,
                    attempt: attempt + 1,
                    maxRetries,
                    backoffMs,
                    error,
                });
                await new Promise((resolve) => setTimeout(resolve, backoffMs));
            }
        }
    }
    // All retries failed
    logger_1.logger.error("Failed to store relayed message after all retries", {
        messageId,
        recipientUserId,
        telegramMessageId,
        maxRetries,
        error: lastError,
    });
    return false;
}
/**
 * Bulk store relayed messages in database for multiple recipients
 * This provides significant performance improvement over individual INSERTs
 * Uses retry logic with exponential backoff
 *
 * Performance optimization: Splits large batches into chunks of 50 to avoid
 * PostgreSQL parameter limits and improve query performance
 */
async function storeRelayedMessageBatch(mappings, retries = types_1.RELAY_CONFIG.MAX_RETRIES) {
    if (mappings.length === 0) {
        return true;
    }
    const CHUNK_SIZE = 50; // Process in chunks of 50 to avoid parameter limits
    const startTime = Date.now();
    // Split into chunks for better performance
    const chunks = [];
    for (let i = 0; i < mappings.length; i += CHUNK_SIZE) {
        chunks.push(mappings.slice(i, i + CHUNK_SIZE));
    }
    logger_1.logger.debug(`[PERF] Splitting ${mappings.length} message mappings into ${chunks.length} chunks`);
    // Process each chunk with retry logic
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
        const chunk = chunks[chunkIndex];
        const maxRetries = retries;
        let lastError;
        let success = false;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
            try {
                // Build VALUES clause for bulk insert: ($1,$2,$3), ($4,$5,$6), ...
                const valuesClauses = [];
                const params = [];
                for (let i = 0; i < chunk.length; i++) {
                    const offset = i * 3;
                    valuesClauses.push(`($${offset + 1}, $${offset + 2}, $${offset + 3})`);
                    params.push(chunk[i].messageId, chunk[i].recipientUserId, chunk[i].telegramMessageId);
                }
                await (0, db_1.query)(`INSERT INTO relayed_messages (message_id, recipient_user_id, telegram_message_id)
           VALUES ${valuesClauses.join(", ")}
           ON CONFLICT (recipient_user_id, telegram_message_id) DO NOTHING`, params);
                success = true;
                break; // Success - exit retry loop
            }
            catch (error) {
                lastError = error;
                // Exponential backoff: 100ms, 200ms, 400ms
                if (attempt < maxRetries - 1) {
                    const backoffMs = Math.pow(2, attempt) * types_1.RELAY_CONFIG.DB_BACKOFF_BASE_MS;
                    logger_1.logger.warn("Failed to batch store relayed messages chunk, retrying", {
                        chunkIndex: chunkIndex + 1,
                        totalChunks: chunks.length,
                        chunkSize: chunk.length,
                        attempt: attempt + 1,
                        maxRetries,
                        backoffMs,
                        error,
                    });
                    await new Promise((resolve) => setTimeout(resolve, backoffMs));
                }
            }
        }
        // If chunk failed after all retries, fail entire batch
        if (!success) {
            logger_1.logger.error("Failed to batch store relayed messages chunk after all retries", {
                chunkIndex: chunkIndex + 1,
                totalChunks: chunks.length,
                chunkSize: chunk.length,
                maxRetries,
                error: lastError,
            });
            return false;
        }
    }
    const queryTime = Date.now() - startTime;
    logger_1.logger.info(`[PERF] Batch stored ${mappings.length} message mappings in ${queryTime}ms (${chunks.length} chunks)`, {
        count: mappings.length,
        chunks: chunks.length,
        queryTime,
    });
    return true;
}
/**
 * Atomically store message mapping in both DB and cache
 * Uses cache-aside pattern to prevent race conditions:
 * 1. Delete from cache first to prevent stale reads during DB write
 * 2. Write to database
 * 3. Only update cache if DB succeeds
 */
async function storeMessageMapping(recipientTelegramId, relayedMessageId, originalMessageDbId, recipientUserId) {
    const key = `${recipientTelegramId}:${relayedMessageId}`;
    // Delete from cache first to prevent stale reads during concurrent writes
    exports.messageMapping.delete(key);
    // Store in database with retry logic
    const dbSuccess = await storeRelayedMessage(originalMessageDbId, recipientUserId, relayedMessageId);
    if (!dbSuccess) {
        logger_1.logger.error("Failed to store message mapping in database", {
            recipientTelegramId,
            relayedMessageId,
            originalMessageDbId,
            recipientUserId,
        });
        return false;
    }
    // Set cache only after successful DB write
    exports.messageMapping.set(key, originalMessageDbId);
    return true;
}
/**
 * Bulk store message mappings for multiple recipients
 * This is 50x faster than individual storeMessageMapping calls
 * Uses cache-aside pattern to prevent race conditions:
 * 1. Delete all keys from cache first
 * 2. Write batch to database
 * 3. Only update cache if DB succeeds
 */
async function storeMessageMappingBatch(mappings) {
    if (mappings.length === 0) {
        return true;
    }
    // Delete all keys from cache first to prevent stale reads during concurrent writes
    for (const mapping of mappings) {
        const key = `${mapping.recipientTelegramId}:${mapping.relayedMessageId}`;
        exports.messageMapping.delete(key);
    }
    // Prepare batch for database
    const dbMappings = mappings.map((m) => ({
        messageId: m.originalMessageDbId,
        recipientUserId: m.recipientUserId,
        telegramMessageId: m.relayedMessageId,
    }));
    // Store in database with retry logic
    const dbSuccess = await storeRelayedMessageBatch(dbMappings);
    if (!dbSuccess) {
        logger_1.logger.error("Failed to batch store message mappings in database", {
            count: mappings.length,
        });
        return false;
    }
    // Update cache only after successful DB write
    for (const mapping of mappings) {
        const key = `${mapping.recipientTelegramId}:${mapping.relayedMessageId}`;
        exports.messageMapping.set(key, mapping.originalMessageDbId);
    }
    logger_1.logger.debug(`Batch stored ${mappings.length} message mappings`, {
        count: mappings.length,
    });
    return true;
}
/**
 * Add a message mapping to cache only (optimistic cache population)
 * This allows instant lookups while database batch write is in progress
 *
 * Use this for instant mod action availability: populate cache immediately
 * after relay succeeds, before the database batch write completes.
 *
 * Now writes to Redis (shared across all processes) as the primary cache,
 * with LRU as a fallback for the local process.
 *
 * @param recipientTelegramId - Recipient's Telegram user ID
 * @param relayedMessageId - Telegram message ID of the relayed message
 * @param originalMessageDbId - Database ID of the original message
 */
async function addMappingToCache(recipientTelegramId, relayedMessageId, originalMessageDbId) {
    const key = `${recipientTelegramId}:${relayedMessageId}`;
    // Write to Redis first (shared across all processes - PRIMARY)
    const redisSuccess = await (0, messageMappingCache_1.setMapping)(recipientTelegramId, relayedMessageId, originalMessageDbId);
    // Also write to local LRU as fallback (for this process only)
    exports.messageMapping.set(key, originalMessageDbId);
    logger_1.logger.debug(`[CACHE] Optimistically added mapping to cache`, {
        key,
        originalMessageDbId,
        recipientTelegramId,
        relayedMessageId,
        redisSuccess,
    });
}
/**
 * Add multiple message mappings to cache in batch (optimistic cache population)
 * Uses Redis pipeline for efficient batch writes.
 *
 * @param mappings - Array of mappings to add to cache
 */
async function addMappingsToCacheBatch(mappings) {
    if (mappings.length === 0) {
        return;
    }
    // Write to Redis in batch (shared across all processes - PRIMARY)
    const redisSuccess = await (0, messageMappingCache_1.setMappingBatch)(mappings);
    // Also write to local LRU as fallback
    for (const mapping of mappings) {
        const key = `${mapping.recipientTelegramId}:${mapping.relayedMessageId}`;
        exports.messageMapping.set(key, mapping.originalMessageDbId);
    }
    logger_1.logger.debug(`[CACHE] Batch added ${mappings.length} mappings to cache`, {
        count: mappings.length,
        redisSuccess,
    });
}
/**
 * Get original message ID from a relayed message
 * Checks in order:
 * 1. Redis cache (shared across all processes - fastest for recent messages)
 * 2. Local LRU cache (fallback for this process)
 * 3. PostgreSQL database (authoritative source for older messages)
 */
async function getOriginalMessageId(recipientTelegramId, relayedMessageId, recipientUserId) {
    const key = `${recipientTelegramId}:${relayedMessageId}`;
    // === START DIAGNOSTIC LOGGING ===
    logger_1.logger.debug(`[MAPPER] === LOOKUP CALLED ===`, {
        recipientTelegramId,
        recipientTelegramIdType: typeof recipientTelegramId,
        relayedMessageId,
        relayedMessageIdType: typeof relayedMessageId,
        recipientUserId,
        recipientUserIdType: typeof recipientUserId,
        cacheKey: key,
    });
    // === END DIAGNOSTIC LOGGING ===
    // Layer 1: Check Redis cache first (shared across all processes)
    const redisResult = await (0, messageMappingCache_1.getMapping)(recipientTelegramId, relayedMessageId);
    if (redisResult !== null) {
        logger_1.logger.debug(`[MAPPER] ✓ Found in Redis cache: ${redisResult}`);
        return redisResult;
    }
    // Layer 2: Check local LRU cache (fallback for this process)
    const lruResult = exports.messageMapping.get(key);
    if (lruResult) {
        logger_1.logger.debug(`[MAPPER] ✓ Found in LRU cache: ${lruResult}`);
        // Populate Redis for cross-process access
        await (0, messageMappingCache_1.setMapping)(recipientTelegramId, relayedMessageId, lruResult);
        return lruResult;
    }
    logger_1.logger.debug(`[MAPPER] Cache miss (Redis + LRU), querying database...`);
    // Fallback to database query if not in cache
    if (recipientUserId !== undefined) {
        try {
            // === BEFORE QUERY LOGGING ===
            logger_1.logger.info(`[MAPPER] → Database query parameters:`, {
                recipientUserId,
                recipientUserIdType: typeof recipientUserId,
                relayedMessageId,
                relayedMessageIdType: typeof relayedMessageId
            });
            const result = await (0, db_1.query)(`SELECT message_id, recipient_user_id, telegram_message_id FROM relayed_messages
         WHERE recipient_user_id = $1 AND telegram_message_id = $2
         LIMIT 1`, [recipientUserId, relayedMessageId]);
            // === AFTER QUERY LOGGING ===
            logger_1.logger.info(`[MAPPER] ← Database returned ${result.rows.length} rows`);
            if (result.rows.length > 0) {
                const row = result.rows[0];
                logger_1.logger.debug(`[MAPPER] ✓ Found mapping in DB:`, {
                    message_id: row.message_id,
                    recipient_user_id: row.recipient_user_id,
                    telegram_message_id: row.telegram_message_id,
                    matched_params: {
                        recipientUserId_match: row.recipient_user_id === recipientUserId,
                        telegram_message_id_match: row.telegram_message_id === relayedMessageId,
                    },
                });
                // Cache the result for future lookups (both Redis and LRU)
                await (0, messageMappingCache_1.setMapping)(recipientTelegramId, relayedMessageId, row.message_id);
                exports.messageMapping.set(key, row.message_id);
                return row.message_id;
            }
            else {
                // === DIAGNOSTIC: Show what's actually in DB for this user ===
                logger_1.logger.warn(`[MAPPER] ✗ No mapping found!`);
                const sampleResult = await (0, db_1.query)(`SELECT message_id, recipient_user_id, telegram_message_id, created_at
           FROM relayed_messages
           WHERE recipient_user_id = $1
           ORDER BY created_at DESC LIMIT 5`, [recipientUserId]);
                // Check Redis connectivity to help diagnose cache misses
                let redisStatus = "unknown";
                try {
                    const { getCacheStats } = await Promise.resolve().then(() => __importStar(require("../../../utils/messageMappingCache")));
                    const stats = await getCacheStats();
                    redisStatus = stats.connected ? `connected (${stats.keyCount} keys)` : "DISCONNECTED";
                }
                catch {
                    redisStatus = "ERROR checking status";
                }
                logger_1.logger.warn(`[MAPPER] Sample of user's recent mappings (showing what IDs are actually stored):`, {
                    searchedFor: {
                        recipientUserId,
                        relayedMessageId,
                        recipientTelegramId,
                    },
                    redisStatus,
                    userRecentMappings: sampleResult.rows.map(r => ({
                        telegram_message_id: r.telegram_message_id,
                        telegram_message_id_type: typeof r.telegram_message_id,
                        message_id: r.message_id,
                        created_at: r.created_at,
                        matches_searched: r.telegram_message_id === relayedMessageId,
                        matches_loose: String(r.telegram_message_id) === String(relayedMessageId),
                    }))
                });
            }
        }
        catch (error) {
            logger_1.logger.error("[MAPPER] ✗ Database query failed:", {
                error,
                recipientTelegramId,
                relayedMessageId,
                recipientUserId,
            });
        }
    }
    else {
        logger_1.logger.warn(`[MAPPER] ✗ recipientUserId is undefined, cannot query database`);
    }
    return undefined;
}
/**
 * Get the relayed Telegram message ID that a specific recipient received
 * for a given original message
 */
async function getRelayedMessageId(originalMessageDbId, recipientUserId) {
    try {
        const result = await (0, db_1.query)(`SELECT telegram_message_id FROM relayed_messages
       WHERE message_id = $1 AND recipient_user_id = $2
       LIMIT 1`, [originalMessageDbId, recipientUserId]);
        if (result.rows.length > 0) {
            // Defense-in-depth: ensure telegram_message_id is a number (BIGINT returns string without type parser)
            return Number(result.rows[0].telegram_message_id);
        }
        return null;
    }
    catch (error) {
        logger_1.logger.error("Failed to get relayed message ID", {
            originalMessageDbId,
            recipientUserId,
            error,
        });
        return null;
    }
}
/**
 * Batch fetch relayed message IDs for multiple recipients
 * This eliminates N+1 query pattern by fetching all in one query
 * Returns a Map of recipientUserId -> telegramMessageId
 */
async function getRelayedMessageIdsBatch(originalMessageDbId, recipientUserIds) {
    const resultMap = new Map();
    if (recipientUserIds.length === 0) {
        return resultMap;
    }
    try {
        const result = await (0, db_1.query)(`SELECT recipient_user_id, telegram_message_id 
       FROM relayed_messages
       WHERE message_id = $1 AND recipient_user_id = ANY($2)`, [originalMessageDbId, recipientUserIds]);
        for (const row of result.rows) {
            // Defense-in-depth: ensure telegram_message_id is a number (BIGINT returns string without type parser)
            resultMap.set(row.recipient_user_id, Number(row.telegram_message_id));
        }
        logger_1.logger.debug(`Batch fetched ${result.rows.length} relayed message IDs`, {
            originalMessageDbId,
            requestedCount: recipientUserIds.length,
            foundCount: result.rows.length,
        });
        return resultMap;
    }
    catch (error) {
        logger_1.logger.error("Failed to batch fetch relayed message IDs", {
            originalMessageDbId,
            recipientCount: recipientUserIds.length,
            error,
        });
        return resultMap;
    }
}
/**
 * Invalidate message mappings for deleted messages
 * Clears cache entries from both Redis and LRU for all relayed copies
 *
 * @param messageDbIds - Array of message database IDs that were deleted
 */
async function invalidateMessageMappings(messageDbIds) {
    if (messageDbIds.length === 0) {
        return;
    }
    try {
        // Query all relayed_messages for these message IDs
        const relayed = await (0, db_1.query)(`SELECT u.telegram_id as recipient_telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = ANY($1)`, [messageDbIds]);
        // Clear cache entries from both Redis and LRU
        let clearedCount = 0;
        // Delete from Redis in batch
        const redisMappings = relayed.rows.map((row) => ({
            recipientTelegramId: row.recipient_telegram_id,
            relayedMessageId: row.telegram_message_id,
        }));
        await (0, messageMappingCache_1.deleteMappingBatch)(redisMappings);
        // Delete from local LRU
        for (const row of relayed.rows) {
            const key = `${row.recipient_telegram_id}:${row.telegram_message_id}`;
            const deleted = exports.messageMapping.delete(key);
            if (deleted)
                clearedCount++;
        }
        logger_1.logger.info(`Invalidated ${clearedCount} LRU + ${redisMappings.length} Redis cache entries for ${messageDbIds.length} deleted message(s)`, { messageDbIds, relayedMappings: relayed.rows.length });
    }
    catch (error) {
        logger_1.logger.error("Failed to invalidate message mappings", {
            messageDbIds,
            error,
        });
        // Don't throw - cache invalidation failure shouldn't block deletion
    }
}
