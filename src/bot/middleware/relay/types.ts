// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Shared types and interfaces for the relay module
 */

import * as dynamicSettings from "../../../utils/dynamicSettings";

/**
 * Album tracker for tracking media groups per user
 */
export interface AlbumTracker {
  count: number;
  mediaGroups: Set<string>;
  lastActivity: number;
}

/**
 * Configuration constants for relay system
 */
export const RELAY_CONFIG = {
  /** Reset album count after 5 minutes of inactivity */
  ALBUM_COUNTER_RESET_MS: 5 * 60 * 1000,

  /** Duplicate detection window in minutes */
  DUPLICATE_CHECK_WINDOW_MINUTES: 30,

  /** Max retries for database and relay operations (increased for rate limit handling) */
  MAX_RETRIES: 5,

  /** Base backoff for DB operations in ms */
  DB_BACKOFF_BASE_MS: 100,

  /** Base backoff for relay operations in ms (standard errors only, 429 uses retry_after) */
  RELAY_BACKOFF_BASE_MS: 300,

  /** Media confirmation delay in ms */
  MEDIA_CONFIRMATION_DELAY_MS: 3000,

  /** Media confirmation auto-delete delay in ms */
  MEDIA_CONFIRMATION_DELETE_MS: 5000,

  /** Media group collection timeout in ms - wait for all messages to arrive */
  MEDIA_GROUP_COLLECTION_TIMEOUT_MS: 1500,
} as const;

/**
 * Cache configuration
 * Configurable for different deployment sizes via environment variables.
 *
 * NOTE: DEFAULT_MAX_SIZE and SMALL_MAX_SIZE are read at module-load time (eager read).
 * These settings have requires_restart: true in the DB schema, so reading them at
 * module-load time is intentional and equivalent to the old config.cacheDefaultMaxSize
 * behavior. The dynamicSettings getters fall back to env vars before settingsManager
 * initializes, giving the same value as before.
 */
export const CACHE_CONFIG = {
  /** Default max size for LRU caches - configurable via CACHE_DEFAULT_MAX_SIZE */
  DEFAULT_MAX_SIZE: dynamicSettings.getCacheDefaultMaxSize(),

  /** Small cache max size - configurable via CACHE_SMALL_MAX_SIZE */
  SMALL_MAX_SIZE: dynamicSettings.getCacheSmallMaxSize(),

  /** Default TTL for caches (24 hours) */
  DEFAULT_TTL_MS: 24 * 60 * 60 * 1000,

  /** Short TTL for upload batchers (10 minutes) */
  SHORT_TTL_MS: 10 * 60 * 1000,
} as const;
