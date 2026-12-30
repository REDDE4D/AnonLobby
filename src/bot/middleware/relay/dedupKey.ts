// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Deduplication Key Generation
 *
 * Generates message-level deduplication keys: messageId + user_id.
 *
 * The dedup key is used for:
 * 1. BullMQ job ID (prevents duplicate jobs in queue while processing)
 * 2. Redis lock key (prevents duplicate processing by concurrent workers)
 *
 * Each user send creates a unique DB message row, so each send has a
 * unique jobId. The Redis lock around relayJobProcessor still protects
 * against parallel processing of the same dbMessageId.
 *
 * Why not file_unique_id?
 *   File-level dedup combined with BullMQ's removeOnComplete retention
 *   silently swallows re-sends of the same file within the retention window
 *   (1h for completed, 24h for failed): queue.add() returns the existing
 *   job and no relay happens. Message-level dedup makes every send unique.
 */

import { logger } from '../../../utils/logger';

/**
 * Generate deduplication key for relay jobs.
 *
 * @param userId - User ID
 * @param messageId - Database message ID (unique per send)
 * @returns Deduplication key
 */
export function generateDedupKey(
  userId: number,
  messageId: number,
  messageType: string,
  _fileUniqueId?: string
): string {
  // NOTE: Using __ instead of : because BullMQ doesn't allow colons in job IDs
  const key = `${messageId}__${userId}`;
  logger.debug(`[DEDUP] Generated key: ${key} (type: ${messageType})`);
  return key;
}

/**
 * Format deduplication key as Redis lock key
 *
 * Adds "relay:lock:" prefix for namespacing in Redis. When originBotId is set
 * (federated incoming jobs), prefixes with "f:<originBotId>:" so federated
 * locks don't collide with local sender locks that share the same dedupKey.
 *
 * @param dedupKey - Deduplication key
 * @param originBotId - Origin bot ID for federated jobs (null/undefined for local)
 * @returns Redis lock key
 */
export function formatLockKey(dedupKey: string, originBotId?: string | null): string {
  const prefix = originBotId ? `f:${originBotId}:` : "";
  return `relay:lock:${prefix}${dedupKey}`;
}

/**
 * Format deduplication key as BullMQ job ID
 *
 * Adds "relay-" prefix to match existing job ID convention.
 * Unlike the old implementation, this does NOT include timestamp or nonce,
 * making job IDs idempotent (same message = same job ID).
 *
 * @param dedupKey - Deduplication key
 * @returns Job ID for BullMQ
 */
export function formatJobId(dedupKey: string): string {
  return `relay-${dedupKey}`;
}

/**
 * Parse job ID back to deduplication key
 *
 * Utility function for debugging and monitoring.
 *
 * @param jobId - BullMQ job ID
 * @returns Deduplication key or null if invalid format
 */
export function parseJobId(jobId: string): string | null {
  if (jobId.startsWith('relay-')) {
    return jobId.substring(6); // Remove "relay-" prefix
  }
  return null;
}
