// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { QueryResult, QueryResultRow } from "pg";
import {
  pool,
  isCircuitBreakerOpen,
  recordConnectionFailure,
  recordConnectionSuccess,
} from "./pool";
import { config } from "../utils/config";
import { logger } from "../utils/logger";
import { logCriticalError } from "../utils/auditLog";

/**
 * Retry configuration for database operations
 * Now configurable via environment variables (see config.ts)
 */
const RETRY_CONFIG = {
  get maxRetries() {
    return config.dbRetryMaxRetries;
  },
  get initialDelayMs() {
    return config.dbRetryInitialDelayMs;
  },
  get maxDelayMs() {
    return config.dbRetryMaxDelayMs;
  },
  get backoffMultiplier() {
    return config.dbRetryBackoffMultiplier;
  },
};

/**
 * Query-Level Circuit Breaker
 * Prevents retry storms at scale (1000+ users × 3 retries = 3000 queries hammering DB)
 * Opens faster than pool-level circuit breaker to protect database
 *
 * TUNED FOR PRODUCTION SCALE (1000+ users):
 * - Higher threshold to tolerate temporary slowdowns during high load
 * - Longer reset time to allow system to fully recover before attempting retry
 */
let queryCircuitBreakerOpen = false;
let queryCircuitBreakerOpenTime = 0;
let queryConsecutiveFailures = 0;
const QUERY_CIRCUIT_BREAKER_THRESHOLD = 15; // Open after 15 consecutive query failures (increased from 5 for more tolerance)
const QUERY_CIRCUIT_BREAKER_RESET_MS = 30000; // Try to reset after 30 seconds (increased from 15s to allow full recovery)

/**
 * Check if query-level circuit breaker is open
 */
function isQueryCircuitBreakerOpen(): boolean {
  if (queryCircuitBreakerOpen) {
    // Check if we should try to reset
    if (Date.now() - queryCircuitBreakerOpenTime > QUERY_CIRCUIT_BREAKER_RESET_MS) {
      logger.info("[DB] Query circuit breaker reset window reached, attempting recovery");
      queryCircuitBreakerOpen = false;
      queryConsecutiveFailures = 0;
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Record a query failure for circuit breaker
 */
function recordQueryFailure(): void {
  queryConsecutiveFailures++;
  if (queryConsecutiveFailures >= QUERY_CIRCUIT_BREAKER_THRESHOLD) {
    queryCircuitBreakerOpen = true;
    queryCircuitBreakerOpenTime = Date.now();
    logger.error("⚠️ QUERY CIRCUIT BREAKER OPENED - Preventing retry storm", {
      consecutiveFailures: queryConsecutiveFailures,
      threshold: QUERY_CIRCUIT_BREAKER_THRESHOLD,
    });

    logCriticalError("Query circuit breaker opened - preventing retry storm", {
      consecutiveFailures: queryConsecutiveFailures,
      threshold: QUERY_CIRCUIT_BREAKER_THRESHOLD,
    }).catch(() => {});
  }
}

/**
 * Record a successful query for circuit breaker
 */
function recordQuerySuccess(): void {
  if (queryConsecutiveFailures > 0) {
    queryConsecutiveFailures = 0;
  }
  if (queryCircuitBreakerOpen) {
    logger.info("⚠️ QUERY CIRCUIT BREAKER CLOSED - Queries recovered");
    queryCircuitBreakerOpen = false;
  }
}

/**
 * Sleep for a specified number of milliseconds
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Determine if an error is retryable
 */
function isRetryableError(error: unknown): boolean {
  // Retry on connection errors, timeouts, and transient errors
  const retryableErrors = [
    "ECONNREFUSED",
    "ETIMEDOUT",
    "ECONNRESET",
    "ENOTFOUND",
    "ENETUNREACH",
    "57P03", // cannot_connect_now
    "08006", // connection_failure
    "08001", // sqlclient_unable_to_establish_sqlconnection
    "08004", // sqlserver_rejected_establishment_of_sqlconnection
  ];

  // Type guard: check if error is an object with code and/or message properties
  const errorCode =
    error && typeof error === "object" && "code" in error
      ? (error as { code?: string }).code
      : undefined;
  const errorMessage =
    error && typeof error === "object" && "message" in error
      ? String((error as { message?: unknown }).message).toLowerCase()
      : "";

  return (
    (errorCode && retryableErrors.includes(errorCode)) ||
    errorMessage.includes("connection") ||
    errorMessage.includes("timeout") ||
    errorMessage.includes("econnrefused")
  );
}

/**
 * Determine if an error should be logged as critical
 * Some errors are expected business logic (like constraint violations)
 * and should not be logged as critical at the query level
 */
function shouldLogAsCritical(error: unknown): boolean {
  const errorCode =
    error && typeof error === "object" && "code" in error
      ? (error as { code?: string }).code
      : undefined;

  // Don't log constraint violations as critical - they're often expected
  // Examples:
  // - 23505: unique_violation (duplicate pending approvals, etc.)
  // - 23503: foreign_key_violation
  // - 23514: check_violation
  // These should be handled at the application level
  if (errorCode === "23505" || errorCode === "23503" || errorCode === "23514") {
    return false;
  }

  return true;
}

/**
 * Execute a query with parameters and automatic retry on transient failures
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  // Query-level circuit breaker check - prevents retry storms at scale
  if (isQueryCircuitBreakerOpen()) {
    const error = new Error(
      "Query circuit breaker open - preventing retry storm, failing fast"
    );
    logger.error("Query rejected by query-level circuit breaker", {
      message: error.message,
    });
    throw error;
  }

  // Pool-level circuit breaker check - fail fast if pool is exhausted
  if (isCircuitBreakerOpen()) {
    const error = new Error(
      "Database circuit breaker open - pool exhausted, failing fast to prevent cascading failures"
    );
    logger.error("Query rejected by pool circuit breaker", {
      message: error.message,
    });
    recordQueryFailure(); // Also count for query-level circuit breaker
    throw error;
  }

  const start = Date.now();
  let lastError: unknown;

  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    try {
      const result = await pool.query<T>(text, params);
      const duration = Date.now() - start;

      // Record successful connection for both circuit breakers
      recordConnectionSuccess();
      recordQuerySuccess();

      if (attempt > 0) {
        logger.info("Query succeeded after retry", {
          attempt,
          duration,
          rows: result.rowCount,
        });
      } else {
        logger.debug("Executed query", {
          duration,
          rows: result.rowCount,
          // text removed to prevent logging sensitive data (PII, passwords, etc.)
        });
      }

      return result;
    } catch (error) {
      lastError = error;

      // Record connection failure for pool circuit breaker
      recordConnectionFailure();

      // Don't retry if this is the last attempt or error is not retryable
      if (attempt === RETRY_CONFIG.maxRetries || !isRetryableError(error)) {
        // Record query failure for query-level circuit breaker
        recordQueryFailure();

        logger.error("Query error (not retrying)", {
          // text and params removed to prevent logging sensitive data
          error,
          attempt,
          isRetryable: isRetryableError(error),
        });

        // Log critical query failures to botlog (but skip expected constraint violations)
        if (shouldLogAsCritical(error)) {
          logCriticalError("Database query failed", {
            // query text removed to prevent logging sensitive data
            error: error instanceof Error ? error.message : String(error),
            attempt,
            isRetryable: isRetryableError(error),
          }).catch(() => {});
        } else {
          // Log constraint violations at debug level instead
          logger.debug("Query constraint violation (expected)", {
            error: error instanceof Error ? error.message : String(error),
            attempt,
          });
        }

        throw error;
      }

      // Calculate exponential backoff delay
      const delayMs = Math.min(
        RETRY_CONFIG.initialDelayMs *
          Math.pow(RETRY_CONFIG.backoffMultiplier, attempt),
        RETRY_CONFIG.maxDelayMs
      );

      logger.warn("Query failed, retrying", {
        // text removed to prevent logging sensitive data
        attempt: attempt + 1,
        maxRetries: RETRY_CONFIG.maxRetries,
        delayMs,
        error: error instanceof Error ? error.message : error,
      });

      await sleep(delayMs);
    }
  }

  // This should never be reached, but TypeScript needs it
  throw lastError;
}

/**
 * Execute a query and return a single row or null
 */
export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<T | null> {
  const result = await query<T>(text, params);
  return result.rows[0] || null;
}

/**
 * Execute a query and return all rows
 */
export async function queryMany<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<T[]> {
  const result = await query<T>(text, params);
  return result.rows;
}

/**
 * Execute a COUNT query and return the count as a number
 * Helper function to eliminate repeated count query pattern across services
 *
 * @param text - SQL query that returns a 'count' column
 * @param params - Query parameters
 * @returns The count as a number (0 if query returns null/undefined)
 *
 * @example
 * const count = await queryCount(
 *   'SELECT COUNT(*) as count FROM users WHERE is_active = $1',
 *   [true]
 * );
 */
export async function queryCount(
  text: string,
  params?: unknown[]
): Promise<number> {
  const result = await queryOne<{ count: string }>(text, params);
  return parseInt(result?.count || "0", 10);
}
