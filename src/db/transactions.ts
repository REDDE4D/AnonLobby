// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { PoolClient } from "pg";
import { pool, getPoolStats } from "./pool";
import { config } from "../utils/config";
import { logger } from "../utils/logger";
import { logCriticalError } from "../utils/auditLog";
import { withTimeout, TimeoutError } from "../utils/time";

/**
 * Begin a transaction with timeout protection
 * @param callback Transaction callback function
 * @param timeoutMs Timeout in milliseconds (default from config, typically 30000ms = 30 seconds)
 */
export async function transaction<T>(
  callback: (client: PoolClient) => Promise<T>,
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
