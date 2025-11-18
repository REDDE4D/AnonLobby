import { Pool, QueryResult, QueryResultRow } from "pg";
import { config } from "../utils/config";
import { logger } from "../utils/logger";
import { logCriticalError } from "../utils/auditLog";
import { withTimeout, TimeoutError } from "../utils/time";

/**
 * PostgreSQL connection pool
 *
 * Configuration optimized for production:
 * - max: 100 connections (increased from 20 to handle high traffic)
 * - idleTimeoutMillis: 30000 (30 seconds before idle connections are closed)
 * - connectionTimeoutMillis: 10000 (10 seconds timeout, increased from 2s for reliability)
 * - Queue management: Alerts when waiting clients exceed threshold
 */
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 100,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

// Pool monitoring constants
const MAX_QUEUE_SIZE = 50; // Maximum waiting clients before alerting
const POOL_WARNING_THRESHOLD = 0.8; // Alert when 80% utilized
const POOL_CRITICAL_THRESHOLD = 0.9; // Critical alert when 90% utilized

// Connection pool monitoring
let connectionCount = 0;
let errorCount = 0;

pool.on("connect", () => {
  connectionCount++;
  logger.debug("New database connection established", {
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
    waitingClients: pool.waitingCount,
  });
});

pool.on("acquire", () => {
  const stats = {
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
    waitingClients: pool.waitingCount,
  };

  logger.debug("Client acquired from pool", stats);

  // Check pool utilization
  const utilization = pool.totalCount / 100; // max is 100

  if (utilization >= POOL_CRITICAL_THRESHOLD) {
    logger.error("⚠️ CRITICAL: Database pool near exhaustion", {
      ...stats,
      utilization: `${(utilization * 100).toFixed(1)}%`,
      message: "Pool usage is critically high. Consider scaling or optimizing queries.",
    });
  } else if (utilization >= POOL_WARNING_THRESHOLD) {
    logger.warn("⚠️ WARNING: High database pool utilization", {
      ...stats,
      utilization: `${(utilization * 100).toFixed(1)}%`,
    });
  }

  // Check waiting clients queue
  if (pool.waitingCount >= MAX_QUEUE_SIZE) {
    logger.error("⚠️ CRITICAL: Database pool queue is full", {
      ...stats,
      maxQueueSize: MAX_QUEUE_SIZE,
      message: "Too many clients waiting for connections. Service degradation likely.",
    });

    logCriticalError("Database pool queue exhaustion", {
      ...stats,
      maxQueueSize: MAX_QUEUE_SIZE,
    }).catch(() => {});
  } else if (pool.waitingCount >= MAX_QUEUE_SIZE * 0.5) {
    logger.warn("⚠️ WARNING: Database pool queue is filling up", {
      ...stats,
      queueUtilization: `${((pool.waitingCount / MAX_QUEUE_SIZE) * 100).toFixed(1)}%`,
    });
  }
});

pool.on("remove", () => {
  logger.debug("Client removed from pool", {
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
  });
});

pool.on("error", (err) => {
  errorCount++;
  logger.error("Unexpected database error", {
    error: err.message,
    errorCount,
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
  });

  // Send critical database errors to botlog
  logCriticalError("Database connection error", {
    error: err.message,
    errorCount,
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
  }).catch(() => {});

  // Alert if error rate is high
  if (errorCount > 10) {
    logger.error("⚠️ HIGH DATABASE ERROR RATE DETECTED", {
      errorCount,
      message: "Database may be experiencing issues",
    });

    // Send high error rate alert to botlog
    logCriticalError("HIGH DATABASE ERROR RATE DETECTED", {
      errorCount,
      message: "Database may be experiencing issues",
      totalConnections: pool.totalCount,
    }).catch(() => {});
  }
});

/**
 * Get connection pool statistics with utilization metrics
 */
export function getPoolStats() {
  const maxConnections = 100;
  const utilization = pool.totalCount / maxConnections;
  const queueUtilization = pool.waitingCount / MAX_QUEUE_SIZE;

  return {
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
    waitingClients: pool.waitingCount,
    maxConnections,
    utilization: `${(utilization * 100).toFixed(1)}%`,
    queueUtilization: `${(queueUtilization * 100).toFixed(1)}%`,
    connectionCount,
    errorCount,
    status:
      utilization >= POOL_CRITICAL_THRESHOLD || pool.waitingCount >= MAX_QUEUE_SIZE
        ? "critical"
        : utilization >= POOL_WARNING_THRESHOLD || pool.waitingCount >= MAX_QUEUE_SIZE * 0.5
        ? "warning"
        : "healthy",
  };
}

/**
 * Log pool statistics (useful for monitoring)
 */
export function logPoolStats() {
  const stats = getPoolStats();

  if (stats.status === "critical") {
    logger.error("Database pool statistics", stats);
  } else if (stats.status === "warning") {
    logger.warn("Database pool statistics", stats);
  } else {
    logger.info("Database pool statistics", stats);
  }

  return stats;
}

/**
 * Start periodic pool monitoring
 * @param intervalMs How often to check pool health (default: 5 minutes)
 */
let poolMonitoringInterval: NodeJS.Timeout | null = null;

export function startPoolMonitoring(intervalMs: number = 5 * 60 * 1000): void {
  if (poolMonitoringInterval) {
    clearInterval(poolMonitoringInterval);
  }

  logger.info("Starting database pool monitoring", { intervalMs });

  poolMonitoringInterval = setInterval(() => {
    try {
      const stats = logPoolStats();

      // Send critical alerts to admin log
      if (stats.status === "critical") {
        logCriticalError("Database pool in critical state", stats).catch(() => {});
      }
    } catch (error) {
      logger.error("Error during pool monitoring", { error });
    }
  }, intervalMs);
}

/**
 * Stop periodic pool monitoring
 */
export function stopPoolMonitoring(): void {
  if (poolMonitoringInterval) {
    clearInterval(poolMonitoringInterval);
    poolMonitoringInterval = null;
    logger.info("Stopped database pool monitoring");
  }
}

/**
 * Retry configuration for database operations
 */
const RETRY_CONFIG = {
  maxRetries: 3,
  initialDelayMs: 100,
  maxDelayMs: 5000,
  backoffMultiplier: 2,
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
function isRetryableError(error: any): boolean {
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

  const errorCode = error?.code;
  const errorMessage = error?.message?.toLowerCase() || "";

  return (
    retryableErrors.includes(errorCode) ||
    errorMessage.includes("connection") ||
    errorMessage.includes("timeout") ||
    errorMessage.includes("econnrefused")
  );
}

/**
 * Execute a query with parameters and automatic retry on transient failures
 */
export async function query<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<QueryResult<T>> {
  const start = Date.now();
  let lastError: any;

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
        logger.debug("Executed query", { text, duration, rows: result.rowCount });
      }

      return result;
    } catch (error) {
      lastError = error;

      // Don't retry if this is the last attempt or error is not retryable
      if (attempt === RETRY_CONFIG.maxRetries || !isRetryableError(error)) {
        logger.error("Query error (not retrying)", {
          text,
          params,
          error,
          attempt,
          isRetryable: isRetryableError(error),
        });

        // Log critical query failures to botlog
        logCriticalError("Database query failed", {
          query: text.substring(0, 200), // Truncate long queries
          error: error instanceof Error ? error.message : String(error),
          attempt,
          isRetryable: isRetryableError(error),
        }).catch(() => {});

        throw error;
      }

      // Calculate exponential backoff delay
      const delayMs = Math.min(
        RETRY_CONFIG.initialDelayMs * Math.pow(RETRY_CONFIG.backoffMultiplier, attempt),
        RETRY_CONFIG.maxDelayMs
      );

      logger.warn("Query failed, retrying", {
        text,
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
export async function queryOne<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<T | null> {
  const result = await query<T>(text, params);
  return result.rows[0] || null;
}

/**
 * Execute a query and return all rows
 */
export async function queryMany<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<T[]> {
  const result = await query<T>(text, params);
  return result.rows;
}

/**
 * Begin a transaction with timeout protection
 * @param callback Transaction callback function
 * @param timeoutMs Timeout in milliseconds (default: 30000ms = 30 seconds)
 */
export async function transaction<T>(
  callback: (client: any) => Promise<T>,
  timeoutMs: number = 30000
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Wrap the callback with timeout protection to prevent indefinite hangs
    const result = await withTimeout(
      callback(client),
      timeoutMs,
      `Transaction timed out after ${timeoutMs}ms`
    );

    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");

    // Log timeout errors as critical since they indicate potential deadlocks
    if (error instanceof TimeoutError) {
      logger.error("Transaction timeout detected", {
        timeoutMs,
        poolStats: getPoolStats(),
      });

      logCriticalError("Database transaction timeout", {
        timeoutMs,
        error: error.message,
        poolStats: getPoolStats(),
      }).catch(() => {});
    }

    throw error;
  } finally {
    client.release();
  }
}

/**
 * Close the database pool
 */
export async function closePool(): Promise<void> {
  await pool.end();
  logger.info("Database pool closed");
}
