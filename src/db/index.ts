import { Pool, QueryResult, QueryResultRow } from "pg";
import { config } from "../utils/config";
import { logger } from "../utils/logger";
import { logCriticalError } from "../utils/auditLog";
import { withTimeout, TimeoutError } from "../utils/time";

/**
 * PostgreSQL connection pool
 *
 * Configuration optimized for both SELF-HOSTED and DIRECT setups:
 * - Self-hosted with PgBouncer: max connections = 40 (matches default_pool_size)
 * - Direct PostgreSQL: max connections = 20 (safe for default max_connections=100)
 * - Configurable via DB_POOL_MAX_CONNECTIONS environment variable
 *
 * For self-hosted setup with PgBouncer:
 * - Hardware: 32GB RAM, AMD Ryzen 7 5825U (8 cores/16 threads)
 * - PostgreSQL: max_connections = 400, shared_buffers = 8GB
 * - PgBouncer on same machine (localhost:6432)
 *   - default_pool_size = 40 (server connections per db+user)
 *   - max_client_conn = 5000
 *   - max_db_connections = 200
 *   - pool_mode = transaction
 */
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: config.dbPoolMaxConnections, // Configurable, auto-detects PgBouncer
  idleTimeoutMillis: 10000, // 10s - close idle connections faster to prevent accumulation
  connectionTimeoutMillis: 10000, // 10s - fast for local, reasonable for remote
  // Additional safeguards for connection management
  allowExitOnIdle: true, // Allow pool to close idle connections to prevent leaks
  maxUses: 7500, // Recycle connections after 7.5k queries to prevent long-lived connections
  // ❌ no statement_timeout here when going through PgBouncer
});

// Log pool configuration at startup
const isPgBouncer =
  config.databaseUrl.includes(":6432") ||
  config.databaseUrl.includes("pgbouncer") ||
  config.databaseUrl.includes("bouncer");
logger.info(
  `[DB] Connection pool configured: max=${config.dbPoolMaxConnections} connections` +
    (isPgBouncer ? " (PgBouncer detected)" : " (Direct PostgreSQL)")
);

// Pool monitoring constants (self-hosted optimization)
const MAX_QUEUE_SIZE = 200; // Self-hosted can handle higher queue
const POOL_WARNING_THRESHOLD = 0.8; // Alert when 80% utilized
const POOL_CRITICAL_THRESHOLD = 0.95; // Critical alert when 95% utilized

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
  const utilization = pool.totalCount / config.dbPoolMaxConnections;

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
  connectionCount = Math.max(0, connectionCount - 1); // Decrement on removal
  logger.debug("Client removed from pool", {
    totalConnections: pool.totalCount,
    idleConnections: pool.idleCount,
    waitingClients: pool.waitingCount,
    lifetimeConnections: connectionCount,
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
  const maxConnections = 40; // Match PgBouncer default_pool_size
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

      // Check for connection accumulation
      const maxConnections = 40; // Match pool max config
      if (
        pool.idleCount === pool.totalCount &&
        pool.totalCount >= maxConnections * 0.8
      ) {
        logger.warn("All connections are idle and pool is near max capacity", {
          idleConnections: pool.idleCount,
          maxConnections,
          recommendation:
            "Connections should be released automatically due to idleTimeoutMillis",
        });
        drainIdleConnections().catch((error) => {
          logger.error("Error draining idle connections", { error });
        });
      }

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
 * Force drain idle connections from the pool
 * Useful when detecting connection accumulation
 */
export async function drainIdleConnections(): Promise<void> {
  logger.info("Draining idle connections", {
    currentTotal: pool.totalCount,
    currentIdle: pool.idleCount,
    lifetimeConnections: connectionCount,
  });

  // The pool will automatically remove idle connections
  // based on idleTimeoutMillis, but we can trigger cleanup
  // by briefly setting a lower idle timeout

  // Note: pg Pool doesn't expose a direct "drain idle" method,
  // but connections will be removed naturally based on idleTimeoutMillis
  // This function serves as a monitoring checkpoint

  if (pool.idleCount > pool.totalCount * 0.5) {
    logger.warn("High number of idle connections detected", {
      idleConnections: pool.idleCount,
      totalConnections: pool.totalCount,
      idlePercentage:
        ((pool.idleCount / pool.totalCount) * 100).toFixed(1) + "%",
    });
  }
}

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
 * @param timeoutMs Timeout in milliseconds (default from config, typically 30000ms = 30 seconds)
 */
export async function transaction<T>(
  callback: (client: any) => Promise<T>,
  timeoutMs: number = config.dbTransactionTimeoutMs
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

/**
 * Save a topic message ID for later cleanup
 */
export async function saveTopicMessage(
  messageId: number,
  chatId: number,
  topicId: number,
  topicType: "bot_log" | "approval" | "audit" | "flag"
): Promise<void> {
  try {
    await query(
      `INSERT INTO topic_messages (message_id, chat_id, topic_id, topic_type)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (message_id, chat_id, topic_id) DO NOTHING`,
      [messageId, chatId, topicId, topicType]
    );
  } catch (error) {
    logger.error("Failed to save topic message", {
      error,
      messageId,
      chatId,
      topicId,
      topicType,
    });
  }
}

/**
 * Get all topic message IDs that are less than 48 hours old
 * (Only these can be deleted by the bot)
 */
export async function getTopicMessages(
  chatId: number,
  topicId: number
): Promise<number[]> {
  try {
    const result = await queryMany<{ message_id: number }>(
      `SELECT message_id 
       FROM topic_messages 
       WHERE chat_id = $1 
         AND topic_id = $2 
         AND created_at > NOW() - INTERVAL '48 hours'
       ORDER BY message_id DESC`,
      [chatId, topicId]
    );
    return result.map((row) => row.message_id);
  } catch (error) {
    logger.error("Failed to get topic messages", {
      error,
      chatId,
      topicId,
    });
    return [];
  }
}

/**
 * Delete topic message records after they've been deleted from Telegram
 */
export async function deleteTopicMessages(
  chatId: number,
  topicId: number,
  messageIds: number[]
): Promise<void> {
  if (messageIds.length === 0) return;

  try {
    await query(
      `DELETE FROM topic_messages 
       WHERE chat_id = $1 
         AND topic_id = $2 
         AND message_id = ANY($3)`,
      [chatId, topicId, messageIds]
    );
  } catch (error) {
    logger.error("Failed to delete topic message records", {
      error,
      chatId,
      topicId,
      count: messageIds.length,
    });
  }
}

/**
 * Clean up old topic messages from the database (older than 48 hours)
 * These can't be deleted anyway, so no point keeping them
 */
export async function cleanupOldTopicMessages(): Promise<number> {
  try {
    const result = await query(
      `DELETE FROM topic_messages 
       WHERE created_at < NOW() - INTERVAL '48 hours'`
    );
    if (result.rowCount && result.rowCount > 0) {
      logger.info("Cleaned up old topic message records", {
        deletedCount: result.rowCount,
      });
    }
    return result.rowCount || 0;
  } catch (error) {
    logger.error("Failed to cleanup old topic messages", { error });
    return 0;
  }
}
