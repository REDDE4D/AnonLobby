import { QueryResult, QueryResultRow } from "pg";
import { pool } from "./pool";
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
 * Execute a query with parameters and automatic retry on transient failures
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const start = Date.now();
  let lastError: unknown;

  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    try {
      const result = await pool.query<T>(text, params);
      const duration = Date.now() - start;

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

      // Don't retry if this is the last attempt or error is not retryable
      if (attempt === RETRY_CONFIG.maxRetries || !isRetryableError(error)) {
        logger.error("Query error (not retrying)", {
          // text and params removed to prevent logging sensitive data
          error,
          attempt,
          isRetryable: isRetryableError(error),
        });

        // Log critical query failures to botlog
        logCriticalError("Database query failed", {
          // query text removed to prevent logging sensitive data
          error: error instanceof Error ? error.message : String(error),
          attempt,
          isRetryable: isRetryableError(error),
        }).catch(() => {});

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
