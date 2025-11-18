import { Pool, QueryResult, QueryResultRow } from "pg";
import { config } from "../utils/config";
import { logger } from "../utils/logger";
import { logCriticalError } from "../utils/auditLog";
import { withTimeout, TimeoutError } from "../utils/time";

/**
 * PostgreSQL connection pool
 *
 * Configuration optimized for PgBouncer:
 * - max: 25 connections (PgBouncer default_pool_size = 30, leaving 5 for overhead)
 * - idleTimeoutMillis: 10000 (10 seconds - PgBouncer handles pooling)
 * - connectionTimeoutMillis: 5000 (5 seconds - PgBouncer is fast)
 * - Queue management: Alerts when waiting clients exceed threshold
 *
 * PgBouncer settings:
 * - default_pool_size: 30 (physical connections per db+user)
 * - max_client_conn: 500 (total logical clients)
 * - max_db_connections: 80 (total to Postgres)
 * - max_user_connections: 60
 *
 * Using 25 connections leaves headroom for PgBouncer's own management
 */
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 25, // Optimized for PgBouncer (default_pool_size: 20-30)
  idleTimeoutMillis: 10000, // 10s - PgBouncer handles actual connection pooling
  connectionTimeoutMillis: 5000, // 5s - PgBouncer is fast at providing connections
  // Additional safeguards for connection management
  allowExitOnIdle: false, // Keep pool alive - PgBouncer manages actual DB connections
  maxUses: 7500, // Recycle connections after 7500 queries to prevent leaks
  // ❌ no statement_timeout here when going through PgBouncer
});

// Pool monitoring constants
const MAX_QUEUE_SIZE = 80; // Maximum waiting clients before alerting (PgBouncer can handle burst traffic)
const POOL_WARNING_THRESHOLD = 0.75; // Alert when 75% utilized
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

// Track last alert time to prevent spam
let lastCriticalAlertTime = 0;
let lastWarningAlertTime = 0;
const ALERT_COOLDOWN_MS = 60000; // Only alert once per minute

pool.on("acquire", () => {
  const stats = {
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
    waitingClients: pool.waitingCount,
  };

  logger.debug("Client acquired from pool", stats);

  const now = Date.now();

  // Check pool utilization
  const utilization = pool.totalCount / 25; // max is 25 (PgBouncer optimized)

  if (utilization >= POOL_CRITICAL_THRESHOLD) {
    // Only log critical alerts once per minute to avoid spam
    if (now - lastCriticalAlertTime > ALERT_COOLDOWN_MS) {
      logger.error("⚠️ CRITICAL: Database pool near exhaustion", {
        ...stats,
        utilization: `${(utilization * 100).toFixed(1)}%`,
        message:
          "Pool usage is critically high. Consider scaling or optimizing queries.",
      });
      lastCriticalAlertTime = now;
    }
  } else if (utilization >= POOL_WARNING_THRESHOLD) {
    // Only log warnings once per minute to avoid spam
    if (now - lastWarningAlertTime > ALERT_COOLDOWN_MS) {
      logger.warn("⚠️ WARNING: High database pool utilization", {
        ...stats,
        utilization: `${(utilization * 100).toFixed(1)}%`,
      });
      lastWarningAlertTime = now;
    }
  }

  // Check waiting clients queue
  if (pool.waitingCount >= MAX_QUEUE_SIZE) {
    // Only send critical error to audit log once per minute
    if (now - lastCriticalAlertTime > ALERT_COOLDOWN_MS) {
      logger.error("⚠️ CRITICAL: Database pool queue is full", {
        ...stats,
        maxQueueSize: MAX_QUEUE_SIZE,
        message:
          "Too many clients waiting for connections. Service degradation likely.",
      });

      logCriticalError("Database pool queue exhaustion", {
        ...stats,
        maxQueueSize: MAX_QUEUE_SIZE,
      }).catch(() => {});

      lastCriticalAlertTime = now;
    }
  } else if (pool.waitingCount >= MAX_QUEUE_SIZE * 0.5) {
    // Only log warnings once per minute to avoid spam
    if (now - lastWarningAlertTime > ALERT_COOLDOWN_MS) {
      logger.warn("⚠️ WARNING: Database pool queue is filling up", {
        ...stats,
        queueUtilization: `${(
          (pool.waitingCount / MAX_QUEUE_SIZE) *
          100
        ).toFixed(1)}%`,
      });
      lastWarningAlertTime = now;
    }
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
  const maxConnections = 25; // Updated to match pool max (PgBouncer optimized)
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
      utilization >= POOL_CRITICAL_THRESHOLD ||
      pool.waitingCount >= MAX_QUEUE_SIZE
        ? "critical"
        : utilization >= POOL_WARNING_THRESHOLD ||
          pool.waitingCount >= MAX_QUEUE_SIZE * 0.5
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
        logCriticalError("Database pool in critical state", stats).catch(
          () => {}
        );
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
        logger.debug("Executed query", {
          text,
          duration,
          rows: result.rowCount,
        });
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
        RETRY_CONFIG.initialDelayMs *
          Math.pow(RETRY_CONFIG.backoffMultiplier, attempt),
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

/**
 * Test database connection and get server info
 * Useful for diagnosing connection issues
 */
export async function testConnection(): Promise<{
  connected: boolean;
  maxConnections?: number;
  currentConnections?: number;
  error?: string;
}> {
  try {
    const client = await pool.connect();
    try {
      // Get database connection limits
      const result = await client.query(`
        SELECT 
          name,
          setting,
          unit
        FROM pg_settings 
        WHERE name IN ('max_connections', 'superuser_reserved_connections')
      `);

      const settings = result.rows.reduce((acc: any, row: any) => {
        acc[row.name] = parseInt(row.setting, 10);
        return acc;
      }, {});

      const maxConnections = settings.max_connections || 0;
      const reserved = settings.superuser_reserved_connections || 3;
      const availableConnections = maxConnections - reserved;

      // Get current connections
      const connResult = await client.query(`
        SELECT count(*) as count 
        FROM pg_stat_activity 
        WHERE datname = current_database()
      `);

      const currentConnections = parseInt(connResult.rows[0]?.count || "0", 10);

      logger.info("Database connection test successful", {
        maxConnections,
        availableConnections,
        currentConnections,
        poolMax: 10,
        recommendation:
          availableConnections < 10
            ? `WARNING: Database only supports ${availableConnections} connections. Reduce pool max to ${Math.max(
                1,
                availableConnections - 2
              )}`
            : "Pool configuration looks good",
      });

      return {
        connected: true,
        maxConnections: availableConnections,
        currentConnections,
      };
    } finally {
      client.release();
    }
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    logger.error("Database connection test failed", {
      error: errorMsg,
      stack: error instanceof Error ? error.stack : undefined,
    });
    return {
      connected: false,
      error: errorMsg,
    };
  }
}
