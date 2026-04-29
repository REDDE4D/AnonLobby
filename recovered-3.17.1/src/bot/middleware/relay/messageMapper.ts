/**
 * Message Mapper Module
 *
 * Handles message mapping between relayed messages and original messages.
 * Stores mappings in both database (persistent) and cache (fast lookup).
 */

import { query } from "../../../db";
import { logger } from "../../../utils/logger";
import { LRUCache } from "../../../utils/lruCache";
import { RELAY_CONFIG, CACHE_CONFIG } from "./types";
import {
  setMapping as setRedisMapping,
  getMapping as getRedisMapping,
  setMappingBatch as setRedisMappingBatch,
  deleteMappingBatch as deleteRedisMappingBatch,
} from "../../../utils/messageMappingCache";

/**
 * Store for mapping relayed messages back to original messages
 * Key: `${recipientTelegramId}:${relayedMessageId}` -> originalMessageDbId
 * TTL increased to 4h to handle slow replies better
 */
export const messageMapping = new LRUCache<string, number>({
  maxSize: CACHE_CONFIG.DEFAULT_MAX_SIZE,
  ttlMs: 4 * 60 * 60 * 1000, // CHANGED: 4 hours (was 2) to handle slow replies
});

// Start automatic cleanup (runs every hour)
messageMapping.startAutoCleanup();

/**
 * Store relayed message in database for reliable lookup with retry logic
 * This provides persistent storage with retry logic and exponential backoff
 */
async function storeRelayedMessage(
  messageId: number,
  recipientUserId: number,
  telegramMessageId: number,
  retries: number = RELAY_CONFIG.MAX_RETRIES
): Promise<boolean> {
  const maxRetries = retries;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      await query(
        `INSERT INTO relayed_messages (message_id, recipient_user_id, telegram_message_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (recipient_user_id, telegram_message_id) DO NOTHING`,
        [messageId, recipientUserId, telegramMessageId]
      );

      // Success - log on retry attempts
      if (attempt > 0) {
        logger.info("Successfully stored relayed message after retry", {
          messageId,
          recipientUserId,
          telegramMessageId,
          attempt: attempt + 1,
        });
      }

      return true;
    } catch (error) {
      lastError = error;

      // Exponential backoff: 100ms, 200ms, 400ms
      if (attempt < maxRetries - 1) {
        const backoffMs =
          Math.pow(2, attempt) * RELAY_CONFIG.DB_BACKOFF_BASE_MS;
        logger.warn("Failed to store relayed message, retrying", {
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
  logger.error("Failed to store relayed message after all retries", {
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
async function storeRelayedMessageBatch(
  mappings: Array<{
    messageId: number;
    recipientUserId: number;
    telegramMessageId: number;
  }>,
  retries: number = RELAY_CONFIG.MAX_RETRIES
): Promise<boolean> {
  if (mappings.length === 0) {
    return true;
  }

  const CHUNK_SIZE = 50; // Process in chunks of 50 to avoid parameter limits
  const startTime = Date.now();

  // Split into chunks for better performance
  const chunks: typeof mappings[] = [];
  for (let i = 0; i < mappings.length; i += CHUNK_SIZE) {
    chunks.push(mappings.slice(i, i + CHUNK_SIZE));
  }

  logger.debug(
    `[PERF] Splitting ${mappings.length} message mappings into ${chunks.length} chunks`
  );

  // Process each chunk with retry logic
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    const maxRetries = retries;
    let lastError: unknown;
    let success = false;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        // Build VALUES clause for bulk insert: ($1,$2,$3), ($4,$5,$6), ...
        const valuesClauses: string[] = [];
        const params: (number | string)[] = [];

        for (let i = 0; i < chunk.length; i++) {
          const offset = i * 3;
          valuesClauses.push(`($${offset + 1}, $${offset + 2}, $${offset + 3})`);
          params.push(
            chunk[i].messageId,
            chunk[i].recipientUserId,
            chunk[i].telegramMessageId
          );
        }

        await query(
          `INSERT INTO relayed_messages (message_id, recipient_user_id, telegram_message_id)
           VALUES ${valuesClauses.join(", ")}
           ON CONFLICT (recipient_user_id, telegram_message_id) DO NOTHING`,
          params
        );

        success = true;
        break; // Success - exit retry loop
      } catch (error) {
        lastError = error;

        // Exponential backoff: 100ms, 200ms, 400ms
        if (attempt < maxRetries - 1) {
          const backoffMs =
            Math.pow(2, attempt) * RELAY_CONFIG.DB_BACKOFF_BASE_MS;
          logger.warn("Failed to batch store relayed messages chunk, retrying", {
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
      logger.error(
        "Failed to batch store relayed messages chunk after all retries",
        {
          chunkIndex: chunkIndex + 1,
          totalChunks: chunks.length,
          chunkSize: chunk.length,
          maxRetries,
          error: lastError,
        }
      );
      return false;
    }
  }

  const queryTime = Date.now() - startTime;
  logger.info(
    `[PERF] Batch stored ${mappings.length} message mappings in ${queryTime}ms (${chunks.length} chunks)`,
    {
      count: mappings.length,
      chunks: chunks.length,
      queryTime,
    }
  );

  return true;
}

/**
 * Atomically store message mapping in both DB and cache
 * Uses cache-aside pattern to prevent race conditions:
 * 1. Delete from cache first to prevent stale reads during DB write
 * 2. Write to database
 * 3. Only update cache if DB succeeds
 */
export async function storeMessageMapping(
  recipientTelegramId: number,
  relayedMessageId: number,
  originalMessageDbId: number,
  recipientUserId: number
): Promise<boolean> {
  const key = `${recipientTelegramId}:${relayedMessageId}`;

  // Delete from cache first to prevent stale reads during concurrent writes
  messageMapping.delete(key);

  // Store in database with retry logic
  const dbSuccess = await storeRelayedMessage(
    originalMessageDbId,
    recipientUserId,
    relayedMessageId
  );

  if (!dbSuccess) {
    logger.error("Failed to store message mapping in database", {
      recipientTelegramId,
      relayedMessageId,
      originalMessageDbId,
      recipientUserId,
    });
    return false;
  }

  // Set cache only after successful DB write
  messageMapping.set(key, originalMessageDbId);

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
export async function storeMessageMappingBatch(
  mappings: Array<{
    recipientTelegramId: number;
    relayedMessageId: number;
    originalMessageDbId: number;
    recipientUserId: number;
  }>
): Promise<boolean> {
  if (mappings.length === 0) {
    return true;
  }

  // Delete all keys from cache first to prevent stale reads during concurrent writes
  for (const mapping of mappings) {
    const key = `${mapping.recipientTelegramId}:${mapping.relayedMessageId}`;
    messageMapping.delete(key);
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
    logger.error("Failed to batch store message mappings in database", {
      count: mappings.length,
    });
    return false;
  }

  // Update cache only after successful DB write
  for (const mapping of mappings) {
    const key = `${mapping.recipientTelegramId}:${mapping.relayedMessageId}`;
    messageMapping.set(key, mapping.originalMessageDbId);
  }

  logger.debug(`Batch stored ${mappings.length} message mappings`, {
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
export async function addMappingToCache(
  recipientTelegramId: number,
  relayedMessageId: number,
  originalMessageDbId: number
): Promise<void> {
  const key = `${recipientTelegramId}:${relayedMessageId}`;

  // Write to Redis first (shared across all processes - PRIMARY)
  const redisSuccess = await setRedisMapping(
    recipientTelegramId,
    relayedMessageId,
    originalMessageDbId
  );

  // Also write to local LRU as fallback (for this process only)
  messageMapping.set(key, originalMessageDbId);

  logger.debug(`[CACHE] Optimistically added mapping to cache`, {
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
export async function addMappingsToCacheBatch(
  mappings: Array<{
    recipientTelegramId: number;
    relayedMessageId: number;
    originalMessageDbId: number;
  }>
): Promise<void> {
  if (mappings.length === 0) {
    return;
  }

  // Write to Redis in batch (shared across all processes - PRIMARY)
  const redisSuccess = await setRedisMappingBatch(mappings);

  // Also write to local LRU as fallback
  for (const mapping of mappings) {
    const key = `${mapping.recipientTelegramId}:${mapping.relayedMessageId}`;
    messageMapping.set(key, mapping.originalMessageDbId);
  }

  logger.debug(`[CACHE] Batch added ${mappings.length} mappings to cache`, {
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
export async function getOriginalMessageId(
  recipientTelegramId: number,
  relayedMessageId: number,
  recipientUserId?: number
): Promise<number | undefined> {
  const key = `${recipientTelegramId}:${relayedMessageId}`;

  // === START DIAGNOSTIC LOGGING ===
  logger.debug(`[MAPPER] === LOOKUP CALLED ===`, {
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
  const redisResult = await getRedisMapping(recipientTelegramId, relayedMessageId);
  if (redisResult !== null) {
    logger.debug(`[MAPPER] ✓ Found in Redis cache: ${redisResult}`);
    return redisResult;
  }

  // Layer 2: Check local LRU cache (fallback for this process)
  const lruResult = messageMapping.get(key);
  if (lruResult) {
    logger.debug(`[MAPPER] ✓ Found in LRU cache: ${lruResult}`);
    // Populate Redis for cross-process access
    await setRedisMapping(recipientTelegramId, relayedMessageId, lruResult);
    return lruResult;
  }

  logger.debug(`[MAPPER] Cache miss (Redis + LRU), querying database...`);

  // Fallback to database query if not in cache
  if (recipientUserId !== undefined) {
    try {
      // === BEFORE QUERY LOGGING ===
      logger.info(`[MAPPER] → Database query parameters:`, {
        recipientUserId,
        recipientUserIdType: typeof recipientUserId,
        relayedMessageId,
        relayedMessageIdType: typeof relayedMessageId
      });

      const result = await query(
        `SELECT message_id, recipient_user_id, telegram_message_id FROM relayed_messages
         WHERE recipient_user_id = $1 AND telegram_message_id = $2
         LIMIT 1`,
        [recipientUserId, relayedMessageId]
      );

      // === AFTER QUERY LOGGING ===
      logger.info(`[MAPPER] ← Database returned ${result.rows.length} rows`);

      if (result.rows.length > 0) {
        const row = result.rows[0];
        logger.debug(`[MAPPER] ✓ Found mapping in DB:`, {
          message_id: row.message_id,
          recipient_user_id: row.recipient_user_id,
          telegram_message_id: row.telegram_message_id,
          matched_params: {
            recipientUserId_match: row.recipient_user_id === recipientUserId,
            telegram_message_id_match: row.telegram_message_id === relayedMessageId,
          },
        });

        // Cache the result for future lookups (both Redis and LRU)
        await setRedisMapping(recipientTelegramId, relayedMessageId, row.message_id);
        messageMapping.set(key, row.message_id);
        return row.message_id;
      } else {
        // === DIAGNOSTIC: Show what's actually in DB for this user ===
        logger.warn(`[MAPPER] ✗ No mapping found!`);

        const sampleResult = await query(
          `SELECT message_id, recipient_user_id, telegram_message_id, created_at
           FROM relayed_messages
           WHERE recipient_user_id = $1
           ORDER BY created_at DESC LIMIT 5`,
          [recipientUserId]
        );

        // Check Redis connectivity to help diagnose cache misses
        let redisStatus = "unknown";
        try {
          const { getCacheStats } = await import("../../../utils/messageMappingCache");
          const stats = await getCacheStats();
          redisStatus = stats.connected ? `connected (${stats.keyCount} keys)` : "DISCONNECTED";
        } catch {
          redisStatus = "ERROR checking status";
        }

        logger.warn(`[MAPPER] Sample of user's recent mappings (showing what IDs are actually stored):`, {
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
    } catch (error) {
      logger.error("[MAPPER] ✗ Database query failed:", {
        error,
        recipientTelegramId,
        relayedMessageId,
        recipientUserId,
      });
    }
  } else {
    logger.warn(`[MAPPER] ✗ recipientUserId is undefined, cannot query database`);
  }

  return undefined;
}

/**
 * Get the relayed Telegram message ID that a specific recipient received
 * for a given original message
 */
export async function getRelayedMessageId(
  originalMessageDbId: number,
  recipientUserId: number
): Promise<number | null> {
  try {
    const result = await query(
      `SELECT telegram_message_id FROM relayed_messages
       WHERE message_id = $1 AND recipient_user_id = $2
       LIMIT 1`,
      [originalMessageDbId, recipientUserId]
    );

    if (result.rows.length > 0) {
      // Defense-in-depth: ensure telegram_message_id is a number (BIGINT returns string without type parser)
      return Number(result.rows[0].telegram_message_id);
    }

    return null;
  } catch (error) {
    logger.error("Failed to get relayed message ID", {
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
export async function getRelayedMessageIdsBatch(
  originalMessageDbId: number,
  recipientUserIds: number[]
): Promise<Map<number, number>> {
  const resultMap = new Map<number, number>();

  if (recipientUserIds.length === 0) {
    return resultMap;
  }

  try {
    const result = await query(
      `SELECT recipient_user_id, telegram_message_id 
       FROM relayed_messages
       WHERE message_id = $1 AND recipient_user_id = ANY($2)`,
      [originalMessageDbId, recipientUserIds]
    );

    for (const row of result.rows) {
      // Defense-in-depth: ensure telegram_message_id is a number (BIGINT returns string without type parser)
      resultMap.set(row.recipient_user_id, Number(row.telegram_message_id));
    }

    logger.debug(`Batch fetched ${result.rows.length} relayed message IDs`, {
      originalMessageDbId,
      requestedCount: recipientUserIds.length,
      foundCount: result.rows.length,
    });

    return resultMap;
  } catch (error) {
    logger.error("Failed to batch fetch relayed message IDs", {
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
export async function invalidateMessageMappings(
  messageDbIds: number[]
): Promise<void> {
  if (messageDbIds.length === 0) {
    return;
  }

  try {
    // Query all relayed_messages for these message IDs
    const relayed = await query<{
      recipient_telegram_id: number;
      telegram_message_id: number;
    }>(
      `SELECT u.telegram_id as recipient_telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = ANY($1)`,
      [messageDbIds]
    );

    // Clear cache entries from both Redis and LRU
    let clearedCount = 0;

    // Delete from Redis in batch
    const redisMappings = relayed.rows.map((row) => ({
      recipientTelegramId: row.recipient_telegram_id,
      relayedMessageId: row.telegram_message_id,
    }));
    await deleteRedisMappingBatch(redisMappings);

    // Delete from local LRU
    for (const row of relayed.rows) {
      const key = `${row.recipient_telegram_id}:${row.telegram_message_id}`;
      const deleted = messageMapping.delete(key);
      if (deleted) clearedCount++;
    }

    logger.info(
      `Invalidated ${clearedCount} LRU + ${redisMappings.length} Redis cache entries for ${messageDbIds.length} deleted message(s)`,
      { messageDbIds, relayedMappings: relayed.rows.length }
    );
  } catch (error) {
    logger.error("Failed to invalidate message mappings", {
      messageDbIds,
      error,
    });
    // Don't throw - cache invalidation failure shouldn't block deletion
  }
}
