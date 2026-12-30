// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Message Mapping Persist Job Processor
 *
 * Handles write-behind persistence of message mappings from Redis to PostgreSQL.
 * When messages are relayed, mappings are first written to Redis for immediate
 * cross-process availability. This worker then persists them to PostgreSQL for
 * long-term storage.
 *
 * Uses low concurrency (1) to allow natural batching of writes and reduce
 * database load.
 */

import { Job } from "bullmq";
import { MessageMappingPersistJobData } from "../../queue/jobSchemas";
import { logger, logError } from "../../utils/logger";
import { query } from "../../db";

// Chunk size for batch inserts (same as messageMapper.ts)
const CHUNK_SIZE = 50;

// Retry configuration
const MAX_RETRIES = 3;
const DB_BACKOFF_BASE_MS = 100;

/**
 * Batch store relayed messages in database
 * Split into chunks of 50 to avoid PostgreSQL parameter limits
 */
async function storeRelayedMessageBatch(
  mappings: Array<{
    messageId: number;
    recipientUserId: number;
    telegramMessageId: number;
  }>
): Promise<boolean> {
  if (mappings.length === 0) {
    return true;
  }

  const startTime = Date.now();

  // Split into chunks
  const chunks: typeof mappings[] = [];
  for (let i = 0; i < mappings.length; i += CHUNK_SIZE) {
    chunks.push(mappings.slice(i, i + CHUNK_SIZE));
  }

  logger.debug(
    `[MAPPING_PERSIST] Splitting ${mappings.length} mappings into ${chunks.length} chunks`
  );

  // Process each chunk with retry logic
  for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
    const chunk = chunks[chunkIndex];
    let lastError: unknown;
    let success = false;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        // Build VALUES clause for bulk insert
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
        break;
      } catch (error) {
        lastError = error;

        // Exponential backoff
        if (attempt < MAX_RETRIES - 1) {
          const backoffMs = Math.pow(2, attempt) * DB_BACKOFF_BASE_MS;
          logger.warn("[MAPPING_PERSIST] Chunk insert failed, retrying", {
            chunkIndex: chunkIndex + 1,
            totalChunks: chunks.length,
            attempt: attempt + 1,
            backoffMs,
            error,
          });
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
        }
      }
    }

    if (!success) {
      logger.error(
        "[MAPPING_PERSIST] Chunk insert failed after all retries",
        {
          chunkIndex: chunkIndex + 1,
          totalChunks: chunks.length,
          error: lastError,
        }
      );
      return false;
    }
  }

  const queryTime = Date.now() - startTime;
  logger.info(
    `[MAPPING_PERSIST] Persisted ${mappings.length} mappings in ${queryTime}ms (${chunks.length} chunks)`
  );

  return true;
}

/**
 * Process a message mapping persistence job
 *
 * @param job - BullMQ job containing MessageMappingPersistJobData
 */
export async function processMessageMappingPersistJob(
  job: Job<MessageMappingPersistJobData>
): Promise<void> {
  const data = job.data;

  if (data.mappings.length === 0) {
    logger.debug(`[MAPPING_PERSIST] Skipping empty job ${job.id}`);
    return;
  }

  logger.debug(
    `[MAPPING_PERSIST] Processing job ${job.id} with ${data.mappings.length} mappings`
  );

  try {
    // Update progress
    await job.updateProgress({
      stage: "starting_persist",
      mappingCount: data.mappings.length,
      progress: 10,
    });

    // Persist mappings to PostgreSQL
    const success = await storeRelayedMessageBatch(data.mappings);

    if (!success) {
      throw new Error(
        `Failed to persist ${data.mappings.length} mappings to database`
      );
    }

    // Final progress update
    await job.updateProgress({
      stage: "completed",
      progress: 100,
    });

    logger.debug(
      `[MAPPING_PERSIST] Successfully completed job ${job.id}`
    );
  } catch (error) {
    logError(error as Error, {
      jobId: job.id,
      mappingCount: data.mappings.length,
    });

    logger.error("[MAPPING_PERSIST] Failed to persist mappings", {
      error: error instanceof Error ? error.message : String(error),
      jobId: job.id,
      mappingCount: data.mappings.length,
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  }
}
