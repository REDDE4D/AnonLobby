"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pool = void 0;
exports.isCircuitBreakerOpen = isCircuitBreakerOpen;
exports.recordConnectionFailure = recordConnectionFailure;
exports.recordConnectionSuccess = recordConnectionSuccess;
exports.getPoolStats = getPoolStats;
exports.logPoolStats = logPoolStats;
exports.startPoolMonitoring = startPoolMonitoring;
exports.stopPoolMonitoring = stopPoolMonitoring;
exports.drainIdleConnections = drainIdleConnections;
exports.closePool = closePool;
exports.testConnection = testConnection;
const pg_1 = require("pg");
const config_1 = require("../utils/config");
const logger_1 = require("../utils/logger");
const auditLog_1 = require("../utils/auditLog");
// PostgreSQL BIGINT (OID 20) is returned as string by default by node-postgres.
// All BIGINT values in this project (Telegram IDs, message IDs) are within
// Number.MAX_SAFE_INTEGER, so parsing as number is safe and required for
// correct reply_parameters.message_id handling in the Telegram API.
pg_1.types.setTypeParser(20, (val) => parseInt(val, 10));
/**
 * PostgreSQL connection pool
 *
 * Configuration optimized for both SELF-HOSTED and DIRECT setups:
 * - Self-hosted with PgBouncer: max connections = 50 (increased for better burst handling)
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
exports.pool = new pg_1.Pool({
    connectionString: config_1.config.databaseUrl,
    max: config_1.config.dbPoolMaxConnections, // Configurable, auto-detects PgBouncer
    idleTimeoutMillis: 30000, // 30s - balanced between reuse and cleanup (increased from 10s for better performance)
    connectionTimeoutMillis: 30000, // 30s - increased to handle network latency with remote DB server
    // Additional safeguards for connection management
    allowExitOnIdle: true, // Allow pool to close idle connections to prevent leaks
    maxUses: 10000, // Recycle connections after 10k queries (increased from 7.5k for better reuse)
    // ❌ no statement_timeout here when going through PgBouncer
});
// Log pool configuration at startup
const isPgBouncer = config_1.config.databaseUrl.includes(":6432") ||
    config_1.config.databaseUrl.includes("pgbouncer") ||
    config_1.config.databaseUrl.includes("bouncer");
logger_1.logger.info(`[DB] Connection pool configured: max=${config_1.config.dbPoolMaxConnections} connections` +
    (isPgBouncer ? " (PgBouncer detected)" : " (Direct PostgreSQL)"));
// Pool monitoring constants (self-hosted optimization)
const MAX_QUEUE_SIZE = 200; // Self-hosted can handle higher queue
const POOL_WARNING_THRESHOLD = 0.8; // Alert when 80% utilized
const POOL_CRITICAL_THRESHOLD = 0.95; // Critical alert when 95% utilized
/**
 * Circuit Breaker Pattern for Database Connection Pool
 * Prevents cascading failures by failing fast when pool is exhausted
 * Opens after CIRCUIT_BREAKER_THRESHOLD consecutive failures
 * Attempts to recover after CIRCUIT_BREAKER_RESET_MS milliseconds
 *
 * TUNED FOR PRODUCTION SCALE (1000+ users):
 * - Higher threshold to tolerate burst traffic without tripping
 * - Longer reset time to ensure system stability before recovery
 */
let circuitBreakerOpen = false;
let circuitBreakerOpenTime = 0;
let circuitBreakerRecovering = false; // Prevents concurrent recovery attempts
const CIRCUIT_BREAKER_THRESHOLD = 20; // Open after 20 consecutive failures (increased from 10 for production scale)
const CIRCUIT_BREAKER_RESET_MS = 60000; // Try to reset after 60 seconds (increased from 30s for safer recovery)
let consecutiveFailures = 0;
/**
 * Check if circuit breaker is open (pool exhausted, fail fast)
 * @returns true if circuit breaker is open (reject new queries)
 */
function isCircuitBreakerOpen() {
    if (circuitBreakerOpen) {
        // Check if we should try to reset (only one request at a time)
        if (Date.now() - circuitBreakerOpenTime > CIRCUIT_BREAKER_RESET_MS) {
            // Use recovery flag to prevent concurrent reset attempts
            if (!circuitBreakerRecovering) {
                circuitBreakerRecovering = true;
                logger_1.logger.info("[DB] Circuit breaker reset window reached, attempting recovery");
                circuitBreakerOpen = false;
                consecutiveFailures = 0;
                // Recovery flag will be cleared on next success/failure
                return false;
            }
            // Another request is already attempting recovery, reject this one
            return true;
        }
        return true;
    }
    return false;
}
/**
 * Record a database connection failure
 * Opens circuit breaker if threshold exceeded
 */
function recordConnectionFailure() {
    consecutiveFailures++;
    // If recovering and failure occurs, recovery failed - re-open circuit breaker
    if (circuitBreakerRecovering) {
        logger_1.logger.warn("[DB] Circuit breaker recovery failed, re-opening");
        circuitBreakerOpen = true;
        circuitBreakerOpenTime = Date.now();
        circuitBreakerRecovering = false;
        return;
    }
    if (consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD) {
        circuitBreakerOpen = true;
        circuitBreakerOpenTime = Date.now();
        logger_1.logger.error("⚠️ CIRCUIT BREAKER OPENED - Database connection failures exceeded threshold", {
            consecutiveFailures,
            threshold: CIRCUIT_BREAKER_THRESHOLD,
            poolStats: {
                total: exports.pool.totalCount,
                idle: exports.pool.idleCount,
                waiting: exports.pool.waitingCount,
            },
        });
        (0, auditLog_1.logCriticalError)("Database circuit breaker opened", {
            consecutiveFailures,
            threshold: CIRCUIT_BREAKER_THRESHOLD,
            poolTotal: exports.pool.totalCount,
            poolIdle: exports.pool.idleCount,
            poolWaiting: exports.pool.waitingCount,
        }).catch(() => { });
    }
}
/**
 * Record a successful database connection
 * Resets failure counter and closes circuit breaker if open
 */
function recordConnectionSuccess() {
    if (consecutiveFailures > 0) {
        logger_1.logger.info("[DB] Connection successful, resetting failure counter", {
            previousFailures: consecutiveFailures,
        });
        consecutiveFailures = 0;
    }
    if (circuitBreakerOpen) {
        logger_1.logger.info("⚠️ CIRCUIT BREAKER CLOSED - Connection recovered");
        circuitBreakerOpen = false;
    }
    // Clear recovery flag on success
    if (circuitBreakerRecovering) {
        logger_1.logger.info("[DB] Circuit breaker recovery successful");
        circuitBreakerRecovering = false;
    }
}
// Connection pool monitoring
let connectionCount = 0;
let errorCount = 0;
exports.pool.on("connect", () => {
    connectionCount++;
    logger_1.logger.debug("New database connection established", {
        totalConnections: exports.pool.totalCount,
        idleConnections: exports.pool.idleCount,
        waitingClients: exports.pool.waitingCount,
    });
});
// Track last alert time to prevent spam
let lastCriticalAlertTime = 0;
let lastWarningAlertTime = 0;
const ALERT_COOLDOWN_MS = 60000; // Only alert once per minute
exports.pool.on("acquire", () => {
    const stats = {
        totalConnections: exports.pool.totalCount,
        idleConnections: exports.pool.idleCount,
        waitingClients: exports.pool.waitingCount,
    };
    logger_1.logger.debug("Client acquired from pool", stats);
    const now = Date.now();
    // Check pool utilization
    const utilization = exports.pool.totalCount / config_1.config.dbPoolMaxConnections;
    if (utilization >= POOL_CRITICAL_THRESHOLD) {
        // Only log critical alerts once per minute to avoid spam
        if (now - lastCriticalAlertTime > ALERT_COOLDOWN_MS) {
            logger_1.logger.error("⚠️ CRITICAL: Database pool near exhaustion", {
                ...stats,
                utilization: `${(utilization * 100).toFixed(1)}%`,
                message: "Pool usage is critically high. Consider scaling or optimizing queries.",
            });
            lastCriticalAlertTime = now;
        }
    }
    else if (utilization >= POOL_WARNING_THRESHOLD) {
        // Only log warnings once per minute to avoid spam
        if (now - lastWarningAlertTime > ALERT_COOLDOWN_MS) {
            logger_1.logger.warn("⚠️ WARNING: High database pool utilization", {
                ...stats,
                utilization: `${(utilization * 100).toFixed(1)}%`,
            });
            lastWarningAlertTime = now;
        }
    }
    // Check waiting clients queue
    if (exports.pool.waitingCount >= MAX_QUEUE_SIZE) {
        // Only send critical error to audit log once per minute
        if (now - lastCriticalAlertTime > ALERT_COOLDOWN_MS) {
            logger_1.logger.error("⚠️ CRITICAL: Database pool queue is full", {
                ...stats,
                maxQueueSize: MAX_QUEUE_SIZE,
                message: "Too many clients waiting for connections. Service degradation likely.",
            });
            (0, auditLog_1.logCriticalError)("Database pool queue exhaustion", {
                ...stats,
                maxQueueSize: MAX_QUEUE_SIZE,
            }).catch(() => { });
            lastCriticalAlertTime = now;
        }
    }
    else if (exports.pool.waitingCount >= MAX_QUEUE_SIZE * 0.5) {
        // Only log warnings once per minute to avoid spam
        if (now - lastWarningAlertTime > ALERT_COOLDOWN_MS) {
            logger_1.logger.warn("⚠️ WARNING: Database pool queue is filling up", {
                ...stats,
                queueUtilization: `${((exports.pool.waitingCount / MAX_QUEUE_SIZE) *
                    100).toFixed(1)}%`,
            });
            lastWarningAlertTime = now;
        }
    }
});
exports.pool.on("remove", () => {
    connectionCount = Math.max(0, connectionCount - 1); // Decrement on removal
    logger_1.logger.debug("Client removed from pool", {
        totalConnections: exports.pool.totalCount,
        idleConnections: exports.pool.idleCount,
        waitingClients: exports.pool.waitingCount,
        lifetimeConnections: connectionCount,
    });
});
exports.pool.on("error", (err) => {
    errorCount++;
    logger_1.logger.error("Unexpected database error", {
        error: err.message,
        errorCount,
        totalConnections: exports.pool.totalCount,
        idleConnections: exports.pool.idleCount,
    });
    // Send critical database errors to botlog
    (0, auditLog_1.logCriticalError)("Database connection error", {
        error: err.message,
        errorCount,
        totalConnections: exports.pool.totalCount,
        idleConnections: exports.pool.idleCount,
    }).catch(() => { });
    // Alert if error rate is high
    if (errorCount > 10) {
        logger_1.logger.error("⚠️ HIGH DATABASE ERROR RATE DETECTED", {
            errorCount,
            message: "Database may be experiencing issues",
        });
        // Send high error rate alert to botlog
        (0, auditLog_1.logCriticalError)("HIGH DATABASE ERROR RATE DETECTED", {
            errorCount,
            message: "Database may be experiencing issues",
            totalConnections: exports.pool.totalCount,
        }).catch(() => { });
    }
});
/**
 * Get connection pool statistics with utilization metrics
 */
function getPoolStats() {
    const maxConnections = config_1.config.dbPoolMaxConnections;
    const utilization = exports.pool.totalCount / maxConnections;
    const queueUtilization = exports.pool.waitingCount / MAX_QUEUE_SIZE;
    return {
        totalConnections: exports.pool.totalCount,
        idleConnections: exports.pool.idleCount,
        waitingClients: exports.pool.waitingCount,
        maxConnections,
        utilization: `${(utilization * 100).toFixed(1)}%`,
        queueUtilization: `${(queueUtilization * 100).toFixed(1)}%`,
        connectionCount,
        errorCount,
        status: utilization >= POOL_CRITICAL_THRESHOLD ||
            exports.pool.waitingCount >= MAX_QUEUE_SIZE
            ? "critical"
            : utilization >= POOL_WARNING_THRESHOLD ||
                exports.pool.waitingCount >= MAX_QUEUE_SIZE * 0.5
                ? "warning"
                : "healthy",
    };
}
/**
 * Log pool statistics (useful for monitoring)
 */
function logPoolStats() {
    const stats = getPoolStats();
    if (stats.status === "critical") {
        logger_1.logger.error("Database pool statistics", stats);
    }
    else if (stats.status === "warning") {
        logger_1.logger.warn("Database pool statistics", stats);
    }
    else {
        logger_1.logger.info("Database pool statistics", stats);
    }
    return stats;
}
/**
 * Start periodic pool monitoring
 * @param intervalMs How often to check pool health (default: 5 minutes)
 */
let poolMonitoringInterval = null;
function startPoolMonitoring(intervalMs = 5 * 60 * 1000) {
    if (poolMonitoringInterval) {
        clearInterval(poolMonitoringInterval);
    }
    logger_1.logger.info("Starting database pool monitoring", { intervalMs });
    poolMonitoringInterval = setInterval(() => {
        try {
            const stats = logPoolStats();
            // Check for connection accumulation
            const maxConnections = config_1.config.dbPoolMaxConnections;
            if (exports.pool.idleCount === exports.pool.totalCount &&
                exports.pool.totalCount >= maxConnections * 0.8) {
                logger_1.logger.warn("All connections are idle and pool is near max capacity", {
                    idleConnections: exports.pool.idleCount,
                    maxConnections,
                    recommendation: "Connections should be released automatically due to idleTimeoutMillis",
                });
                drainIdleConnections().catch((error) => {
                    logger_1.logger.error("Error draining idle connections", { error });
                });
            }
            // Send critical alerts to admin log
            if (stats.status === "critical") {
                (0, auditLog_1.logCriticalError)("Database pool in critical state", stats).catch(() => { });
            }
        }
        catch (error) {
            logger_1.logger.error("Error during pool monitoring", { error });
        }
    }, intervalMs);
}
/**
 * Stop periodic pool monitoring
 */
function stopPoolMonitoring() {
    if (poolMonitoringInterval) {
        clearInterval(poolMonitoringInterval);
        poolMonitoringInterval = null;
        logger_1.logger.info("Stopped database pool monitoring");
    }
}
/**
 * Force drain idle connections from the pool
 * Useful when detecting connection accumulation
 */
async function drainIdleConnections() {
    logger_1.logger.info("Draining idle connections", {
        currentTotal: exports.pool.totalCount,
        currentIdle: exports.pool.idleCount,
        lifetimeConnections: connectionCount,
    });
    // The pool will automatically remove idle connections
    // based on idleTimeoutMillis, but we can trigger cleanup
    // by briefly setting a lower idle timeout
    // Note: pg Pool doesn't expose a direct "drain idle" method,
    // but connections will be removed naturally based on idleTimeoutMillis
    // This function serves as a monitoring checkpoint
    if (exports.pool.idleCount > exports.pool.totalCount * 0.5) {
        logger_1.logger.warn("High number of idle connections detected", {
            idleConnections: exports.pool.idleCount,
            totalConnections: exports.pool.totalCount,
            idlePercentage: ((exports.pool.idleCount / exports.pool.totalCount) * 100).toFixed(1) + "%",
        });
    }
}
/**
 * Close the database pool
 */
async function closePool() {
    await exports.pool.end();
    logger_1.logger.info("Database pool closed");
}
/**
 * Test database connection and get server info
 * Useful for diagnosing connection issues
 */
async function testConnection() {
    try {
        const client = await exports.pool.connect();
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
            const settings = result.rows.reduce((acc, row) => {
                const key = row.name;
                acc[key] = parseInt(row.setting, 10);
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
            logger_1.logger.info("Database connection test successful", {
                maxConnections,
                availableConnections,
                currentConnections,
                poolMax: 10,
                recommendation: availableConnections < 10
                    ? `WARNING: Database only supports ${availableConnections} connections. Reduce pool max to ${Math.max(1, availableConnections - 2)}`
                    : "Pool configuration looks good",
            });
            return {
                connected: true,
                maxConnections: availableConnections,
                currentConnections,
            };
        }
        finally {
            client.release();
        }
    }
    catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        logger_1.logger.error("Database connection test failed", {
            error: errorMsg,
            stack: error instanceof Error ? error.stack : undefined,
        });
        return {
            connected: false,
            error: errorMsg,
        };
    }
}
