"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.transaction = transaction;
const pool_1 = require("./pool");
const config_1 = require("../utils/config");
const logger_1 = require("../utils/logger");
const auditLog_1 = require("../utils/auditLog");
const time_1 = require("../utils/time");
/**
 * Begin a transaction with timeout protection
 * @param callback Transaction callback function
 * @param timeoutMs Timeout in milliseconds (default from config, typically 30000ms = 30 seconds)
 */
async function transaction(callback, timeoutMs = config_1.config.dbTransactionTimeoutMs) {
    const client = await pool_1.pool.connect();
    try {
        await client.query("BEGIN");
        // Wrap the callback with timeout protection to prevent indefinite hangs
        const result = await (0, time_1.withTimeout)(callback(client), timeoutMs, `Transaction timed out after ${timeoutMs}ms`);
        await client.query("COMMIT");
        return result;
    }
    catch (error) {
        await client.query("ROLLBACK");
        // Log timeout errors as critical since they indicate potential deadlocks
        if (error instanceof time_1.TimeoutError) {
            logger_1.logger.error("Transaction timeout detected", {
                timeoutMs,
                poolStats: (0, pool_1.getPoolStats)(),
            });
            (0, auditLog_1.logCriticalError)("Database transaction timeout", {
                timeoutMs,
                error: error.message,
                poolStats: (0, pool_1.getPoolStats)(),
            }).catch(() => { });
        }
        throw error;
    }
    finally {
        client.release();
    }
}
