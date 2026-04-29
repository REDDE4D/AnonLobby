"use strict";
/**
 * Message Mapping Redis Cache
 *
 * Provides a shared Redis cache for message mappings between relayed messages
 * and original messages. This enables cross-process cache sharing between
 * worker processes (which relay messages) and the main bot process (which
 * handles deletions, reactions, and other lookup operations).
 *
 * Uses a write-behind pattern:
 * 1. Write to Redis immediately (fast, shared across all processes)
 * 2. Asynchronously persist to PostgreSQL via BullMQ job queue
 *
 * Cache entries auto-expire after configurable TTL (default: 4 hours).
 * PostgreSQL remains the authoritative source for older messages.
 *
 * Uses a singleton Redis client to prevent connection leaks under high load.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.closeMappingCacheClient = closeMappingCacheClient;
exports.setMapping = setMapping;
exports.getMapping = getMapping;
exports.setMappingBatch = setMappingBatch;
exports.deleteMapping = deleteMapping;
exports.deleteMappingBatch = deleteMappingBatch;
exports.getCacheStats = getCacheStats;
const ioredis_1 = __importDefault(require("ioredis"));
const queueConfig_1 = require("../queue/queueConfig");
const logger_1 = require("./logger");
const config_1 = require("./config");
// Redis key prefix for message mappings (namespaced per bot via QUEUE_PREFIX)
const MAPPING_KEY_PREFIX = config_1.config.queuePrefix
    ? `${config_1.config.queuePrefix}:msg:mapping:`
    : "msg:mapping:";
// Default TTL: 4 hours (configurable via MAPPING_CACHE_TTL_HOURS env var)
// Balances cache hit rate for deletions/reactions vs Redis memory usage
const CACHE_TTL_SECONDS = (config_1.config.mappingCacheTtlHours ?? 4) * 60 * 60;
/**
 * Singleton Redis client for message mapping cache operations
 * Reuses the same connection instead of creating/destroying per call
 */
let cacheClient = null;
let isShuttingDown = false;
/**
 * Get or create the singleton Redis client for cache operations
 */
function getCacheClient() {
    if (cacheClient && cacheClient.status === "ready") {
        return cacheClient;
    }
    if (isShuttingDown) {
        throw new Error("Message mapping cache client is shutting down");
    }
    cacheClient = new ioredis_1.default(queueConfig_1.redisConnection);
    cacheClient.on("connect", () => {
        logger_1.logger.debug("[MAPPING_CACHE] Cache client connected");
    });
    cacheClient.on("error", (error) => {
        logger_1.logger.error(`[MAPPING_CACHE] Cache client error: ${error.message}`, {
            error,
        });
    });
    cacheClient.on("close", () => {
        logger_1.logger.debug("[MAPPING_CACHE] Cache client connection closed");
        if (!isShuttingDown) {
            cacheClient = null; // Allow reconnection on next use
        }
    });
    return cacheClient;
}
/**
 * Gracefully close the cache client (call on process shutdown)
 */
async function closeMappingCacheClient() {
    isShuttingDown = true;
    if (cacheClient) {
        try {
            await cacheClient.quit();
            logger_1.logger.info("[MAPPING_CACHE] Cache client closed gracefully");
        }
        catch (error) {
            logger_1.logger.error("[MAPPING_CACHE] Error closing cache client", { error });
        }
        cacheClient = null;
    }
}
/**
 * Build Redis key for a message mapping
 */
function buildKey(recipientTelegramId, relayedMessageId) {
    return `${MAPPING_KEY_PREFIX}${recipientTelegramId}:${relayedMessageId}`;
}
/**
 * Store a single message mapping in Redis
 *
 * @param recipientTelegramId - Telegram ID of the recipient
 * @param relayedMessageId - Telegram message ID of the relayed message
 * @param originalMessageDbId - Database ID of the original message
 * @returns true if successful, false on error
 */
async function setMapping(recipientTelegramId, relayedMessageId, originalMessageDbId) {
    try {
        const redis = getCacheClient();
        const key = buildKey(recipientTelegramId, relayedMessageId);
        await redis.setex(key, CACHE_TTL_SECONDS, originalMessageDbId.toString());
        logger_1.logger.debug(`[MAPPING_CACHE] Set mapping`, {
            key,
            originalMessageDbId,
            ttlSeconds: CACHE_TTL_SECONDS,
        });
        return true;
    }
    catch (error) {
        // Non-critical: if Redis fails, we fall back to DB write
        logger_1.logger.warn(`[MAPPING_CACHE] Failed to set mapping for ${recipientTelegramId}:${relayedMessageId}`, { error });
        return false;
    }
}
/**
 * Get a message mapping from Redis
 *
 * @param recipientTelegramId - Telegram ID of the recipient
 * @param relayedMessageId - Telegram message ID of the relayed message
 * @returns Original message database ID, or null if not found
 */
async function getMapping(recipientTelegramId, relayedMessageId) {
    try {
        const redis = getCacheClient();
        const key = buildKey(recipientTelegramId, relayedMessageId);
        const value = await redis.get(key);
        if (value === null) {
            logger_1.logger.debug(`[MAPPING_CACHE] Cache miss for ${key}`);
            return null;
        }
        const originalMessageDbId = parseInt(value, 10);
        logger_1.logger.debug(`[MAPPING_CACHE] Cache hit for ${key}: ${originalMessageDbId}`);
        return originalMessageDbId;
    }
    catch (error) {
        // Fail-open: if Redis fails, proceed to DB lookup
        logger_1.logger.warn(`[MAPPING_CACHE] Failed to get mapping for ${recipientTelegramId}:${relayedMessageId}`, { error });
        return null;
    }
}
/**
 * Store multiple message mappings in Redis using pipeline
 * Much more efficient than individual setMapping calls
 *
 * @param mappings - Array of mappings to store
 * @returns true if all successful, false if any failed
 */
async function setMappingBatch(mappings) {
    if (mappings.length === 0) {
        return true;
    }
    try {
        const redis = getCacheClient();
        const pipeline = redis.pipeline();
        for (const mapping of mappings) {
            const key = buildKey(mapping.recipientTelegramId, mapping.relayedMessageId);
            pipeline.setex(key, CACHE_TTL_SECONDS, mapping.originalMessageDbId.toString());
        }
        const results = await pipeline.exec();
        // Check for any errors in the pipeline results
        if (results) {
            const errors = results.filter(([err]) => err !== null);
            if (errors.length > 0) {
                logger_1.logger.warn(`[MAPPING_CACHE] ${errors.length}/${mappings.length} batch set operations failed`, { errorCount: errors.length, totalCount: mappings.length });
                return false;
            }
        }
        logger_1.logger.debug(`[MAPPING_CACHE] Batch set ${mappings.length} mappings with ${CACHE_TTL_SECONDS}s TTL`);
        return true;
    }
    catch (error) {
        logger_1.logger.warn(`[MAPPING_CACHE] Failed to batch set mappings`, {
            error,
            count: mappings.length,
        });
        return false;
    }
}
/**
 * Delete a message mapping from Redis
 *
 * @param recipientTelegramId - Telegram ID of the recipient
 * @param relayedMessageId - Telegram message ID of the relayed message
 */
async function deleteMapping(recipientTelegramId, relayedMessageId) {
    try {
        const redis = getCacheClient();
        const key = buildKey(recipientTelegramId, relayedMessageId);
        await redis.del(key);
        logger_1.logger.debug(`[MAPPING_CACHE] Deleted mapping ${key}`);
    }
    catch (error) {
        // Non-critical: TTL will handle cleanup
        logger_1.logger.warn(`[MAPPING_CACHE] Failed to delete mapping for ${recipientTelegramId}:${relayedMessageId}`, { error });
    }
}
/**
 * Delete multiple message mappings from Redis using pipeline
 *
 * @param mappings - Array of mappings to delete
 */
async function deleteMappingBatch(mappings) {
    if (mappings.length === 0) {
        return;
    }
    try {
        const redis = getCacheClient();
        const pipeline = redis.pipeline();
        for (const mapping of mappings) {
            const key = buildKey(mapping.recipientTelegramId, mapping.relayedMessageId);
            pipeline.del(key);
        }
        await pipeline.exec();
        logger_1.logger.debug(`[MAPPING_CACHE] Batch deleted ${mappings.length} mappings`);
    }
    catch (error) {
        // Non-critical: TTL will handle cleanup
        logger_1.logger.warn(`[MAPPING_CACHE] Failed to batch delete mappings`, {
            error,
            count: mappings.length,
        });
    }
}
/**
 * Get cache statistics (for monitoring)
 * Returns approximate count of cached mappings
 */
async function getCacheStats() {
    try {
        const redis = getCacheClient();
        const connected = redis.status === "ready";
        // Use SCAN to count keys with our prefix (more efficient than KEYS)
        let keyCount = 0;
        let cursor = "0";
        do {
            const [nextCursor, keys] = await redis.scan(cursor, "MATCH", `${MAPPING_KEY_PREFIX}*`, "COUNT", 1000);
            cursor = nextCursor;
            keyCount += keys.length;
        } while (cursor !== "0");
        return { keyCount, connected };
    }
    catch (error) {
        logger_1.logger.warn(`[MAPPING_CACHE] Failed to get cache stats`, { error });
        return { keyCount: 0, connected: false };
    }
}
