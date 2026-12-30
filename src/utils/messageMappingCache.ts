// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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

import Redis from "ioredis";
import { redisConnection } from "../queue/queueConfig";
import { logger } from "./logger";
import { config } from "./config";

// Redis key prefix for message mappings (namespaced per bot via QUEUE_PREFIX)
const MAPPING_KEY_PREFIX = config.queuePrefix
  ? `${config.queuePrefix}:msg:mapping:`
  : "msg:mapping:";

// Default TTL: 4 hours (configurable via MAPPING_CACHE_TTL_HOURS env var)
// Balances cache hit rate for deletions/reactions vs Redis memory usage
const CACHE_TTL_SECONDS =
  (config.mappingCacheTtlHours ?? 4) * 60 * 60;

/**
 * Singleton Redis client for message mapping cache operations
 * Reuses the same connection instead of creating/destroying per call
 */
let cacheClient: Redis | null = null;
let isShuttingDown = false;

/**
 * Get or create the singleton Redis client for cache operations
 */
function getCacheClient(): Redis {
  if (cacheClient && cacheClient.status === "ready") {
    return cacheClient;
  }

  if (isShuttingDown) {
    throw new Error("Message mapping cache client is shutting down");
  }

  cacheClient = new Redis(redisConnection);

  cacheClient.on("connect", () => {
    logger.debug("[MAPPING_CACHE] Cache client connected");
  });

  cacheClient.on("error", (error) => {
    logger.error(`[MAPPING_CACHE] Cache client error: ${error.message}`, {
      error,
    });
  });

  cacheClient.on("close", () => {
    logger.debug("[MAPPING_CACHE] Cache client connection closed");
    if (!isShuttingDown) {
      cacheClient = null; // Allow reconnection on next use
    }
  });

  return cacheClient;
}

/**
 * Gracefully close the cache client (call on process shutdown)
 */
export async function closeMappingCacheClient(): Promise<void> {
  isShuttingDown = true;
  if (cacheClient) {
    try {
      await cacheClient.quit();
      logger.info("[MAPPING_CACHE] Cache client closed gracefully");
    } catch (error) {
      logger.error("[MAPPING_CACHE] Error closing cache client", { error });
    }
    cacheClient = null;
  }
}

/**
 * Build Redis key for a message mapping
 */
function buildKey(recipientTelegramId: number, relayedMessageId: number): string {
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
export async function setMapping(
  recipientTelegramId: number,
  relayedMessageId: number,
  originalMessageDbId: number
): Promise<boolean> {
  try {
    const redis = getCacheClient();
    const key = buildKey(recipientTelegramId, relayedMessageId);

    await redis.setex(key, CACHE_TTL_SECONDS, originalMessageDbId.toString());

    logger.debug(`[MAPPING_CACHE] Set mapping`, {
      key,
      originalMessageDbId,
      ttlSeconds: CACHE_TTL_SECONDS,
    });

    return true;
  } catch (error) {
    // Non-critical: if Redis fails, we fall back to DB write
    logger.warn(
      `[MAPPING_CACHE] Failed to set mapping for ${recipientTelegramId}:${relayedMessageId}`,
      { error }
    );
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
export async function getMapping(
  recipientTelegramId: number,
  relayedMessageId: number
): Promise<number | null> {
  try {
    const redis = getCacheClient();
    const key = buildKey(recipientTelegramId, relayedMessageId);

    const value = await redis.get(key);

    if (value === null) {
      logger.debug(`[MAPPING_CACHE] Cache miss for ${key}`);
      return null;
    }

    const originalMessageDbId = parseInt(value, 10);
    logger.debug(`[MAPPING_CACHE] Cache hit for ${key}: ${originalMessageDbId}`);
    return originalMessageDbId;
  } catch (error) {
    // Fail-open: if Redis fails, proceed to DB lookup
    logger.warn(
      `[MAPPING_CACHE] Failed to get mapping for ${recipientTelegramId}:${relayedMessageId}`,
      { error }
    );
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
export async function setMappingBatch(
  mappings: Array<{
    recipientTelegramId: number;
    relayedMessageId: number;
    originalMessageDbId: number;
  }>
): Promise<boolean> {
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
        logger.warn(
          `[MAPPING_CACHE] ${errors.length}/${mappings.length} batch set operations failed`,
          { errorCount: errors.length, totalCount: mappings.length }
        );
        return false;
      }
    }

    logger.debug(
      `[MAPPING_CACHE] Batch set ${mappings.length} mappings with ${CACHE_TTL_SECONDS}s TTL`
    );

    return true;
  } catch (error) {
    logger.warn(`[MAPPING_CACHE] Failed to batch set mappings`, {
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
export async function deleteMapping(
  recipientTelegramId: number,
  relayedMessageId: number
): Promise<void> {
  try {
    const redis = getCacheClient();
    const key = buildKey(recipientTelegramId, relayedMessageId);

    await redis.del(key);

    logger.debug(`[MAPPING_CACHE] Deleted mapping ${key}`);
  } catch (error) {
    // Non-critical: TTL will handle cleanup
    logger.warn(
      `[MAPPING_CACHE] Failed to delete mapping for ${recipientTelegramId}:${relayedMessageId}`,
      { error }
    );
  }
}

/**
 * Delete multiple message mappings from Redis using pipeline
 *
 * @param mappings - Array of mappings to delete
 */
export async function deleteMappingBatch(
  mappings: Array<{
    recipientTelegramId: number;
    relayedMessageId: number;
  }>
): Promise<void> {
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

    logger.debug(`[MAPPING_CACHE] Batch deleted ${mappings.length} mappings`);
  } catch (error) {
    // Non-critical: TTL will handle cleanup
    logger.warn(`[MAPPING_CACHE] Failed to batch delete mappings`, {
      error,
      count: mappings.length,
    });
  }
}

/**
 * Get cache statistics (for monitoring)
 * Returns approximate count of cached mappings
 */
export async function getCacheStats(): Promise<{
  keyCount: number;
  connected: boolean;
}> {
  try {
    const redis = getCacheClient();
    const connected = redis.status === "ready";

    // Use SCAN to count keys with our prefix (more efficient than KEYS)
    let keyCount = 0;
    let cursor = "0";

    do {
      const [nextCursor, keys] = await redis.scan(
        cursor,
        "MATCH",
        `${MAPPING_KEY_PREFIX}*`,
        "COUNT",
        1000
      );
      cursor = nextCursor;
      keyCount += keys.length;
    } while (cursor !== "0");

    return { keyCount, connected };
  } catch (error) {
    logger.warn(`[MAPPING_CACHE] Failed to get cache stats`, { error });
    return { keyCount: 0, connected: false };
  }
}
