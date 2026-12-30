// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Queue Names Constants
 *
 * Centralized definition of all queue names used in the system.
 * Using constants ensures consistency and prevents typos.
 *
 * Queue names are prefixed with QUEUE_PREFIX from config to ensure
 * complete isolation between multiple bot instances sharing the same Redis server.
 */

import { config } from "../utils/config";

/**
 * Helper function to create a prefixed queue name
 * @param baseName - The base queue name (e.g., "relay")
 * @returns Prefixed queue name (e.g., "bot1-relay" if QUEUE_PREFIX="bot1")
 */
function prefixedQueueName(baseName: string): string {
  return config.queuePrefix ? `${config.queuePrefix}-${baseName}` : baseName;
}

/**
 * Queue names with optional prefix for multi-instance deployments
 *
 * Examples with QUEUE_PREFIX="bot1":
 *   RELAY -> "bot1-relay"
 *   ADMIN_OPS -> "bot1-admin-ops"
 *
 * Without QUEUE_PREFIX (default):
 *   RELAY -> "relay"
 *   ADMIN_OPS -> "admin-ops"
 */
export const QueueNames = {
  /**
   * Queue for single message relay jobs
   * Processes individual text messages and single media items
   */
  RELAY: prefixedQueueName("relay"),

  /**
   * Queue for media group relay jobs
   * Processes albums (multiple photos/videos sent together)
   */
  MEDIA_GROUP_RELAY: prefixedQueueName("media-group-relay"),

  /**
   * Queue for admin operations
   * Processes long-running admin tasks like checking blocked users
   */
  ADMIN_OPS: prefixedQueueName("admin-ops"),

  /**
   * Queue for approval operations
   * Processes approval notifications with Telegram info fetching
   */
  APPROVAL_OPS: prefixedQueueName("approval-ops"),

  /**
   * Queue for rating update operations
   * Processes rating keyboard updates across all relayed message copies
   */
  RATING_UPDATE: prefixedQueueName("rating-update"),

  /**
   * Queue for backup invite operations
   * Sends one-time backup group invites to users reaching configured reputation threshold
   */
  BACKUP_INVITE: prefixedQueueName("backup-invite"),

  /**
   * Queue for message mapping persistence
   * Handles write-behind persistence of message mappings from Redis to PostgreSQL
   * Uses low concurrency (1) to allow natural batching of writes
   */
  MESSAGE_MAPPING_PERSIST: prefixedQueueName("message-mapping-persist"),

  /**
   * Queue for archive delivery jobs
   * Downloads files, bundles into ZIP, and sends to user
   * Uses low concurrency (1) since ZIP creation is I/O heavy
   */
  ARCHIVE_DELIVERY: prefixedQueueName("archive-delivery"),

  /**
   * Queue for federation fanout jobs (synced-relay mode)
   * One job per (peer, message) — sends bot-to-bot via Bot API 10.0
   * Uses bounded retries with exponential backoff and a TTL.
   */
  FEDERATION_FANOUT: prefixedQueueName("federation-fanout"),

  /**
   * Queue for perceptual-hash compute jobs (cross-user dedupe phase 2).
   * One job per newly-relayed image. Worker downloads via Bot API,
   * computes pHash, writes to `files.phash`.
   */
  PERCEPTUAL_HASH: prefixedQueueName("perceptual-hash"),
} as const;

/**
 * Type-safe queue name type
 */
export type QueueName = (typeof QueueNames)[keyof typeof QueueNames];
