#!/usr/bin/env ts-node
// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Standalone Bull Board Dashboard Launcher
 *
 * Entry point for starting the standalone Bull Board dashboard server.
 * This script is designed to be run as a separate process (e.g., via PM2)
 * to monitor all BullMQ queues across all bot instances.
 *
 * Usage:
 *   Development: npm run dev:bullboard
 *   Production:  pm2 start ecosystem.config.cjs --only NutHouse-bullboard
 */

import { startStandaloneBullBoard, stopStandaloneBullBoard } from "../queue/bullBoardStandalone";
import { logger } from "../utils/logger";
import { config } from "../utils/config";

/**
 * Main function - starts the standalone Bull Board server
 */
async function main(): Promise<void> {
  try {
    logger.info("=".repeat(80));
    logger.info("STANDALONE BULL BOARD DASHBOARD");
    logger.info("=".repeat(80));
    logger.info(`Environment: ${config.nodeEnv}`);
    logger.info(`Port: ${config.bullBoardStandalonePort}`);
    logger.info(`Queue Pattern: ${config.bullBoardQueuePattern}`);
    logger.info(`Refresh Interval: ${config.bullBoardRefreshInterval}ms`);
    logger.info(
      `Authentication: ${config.bullBoardUsername && config.bullBoardPassword ? "Enabled" : "Disabled"}`
    );
    logger.info("=".repeat(80));

    await startStandaloneBullBoard();

    logger.info("[LAUNCHER] Standalone Bull Board started successfully");
  } catch (error) {
    logger.error(
      `[LAUNCHER] Failed to start standalone Bull Board: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    process.exit(1);
  }
}

/**
 * Graceful shutdown handler
 */
async function shutdown(signal: string): Promise<void> {
  logger.info(`[LAUNCHER] Received ${signal} - initiating graceful shutdown...`);

  try {
    await stopStandaloneBullBoard();
    logger.info("[LAUNCHER] Graceful shutdown complete");
    process.exit(0);
  } catch (error) {
    logger.error(
      `[LAUNCHER] Error during shutdown: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    process.exit(1);
  }
}

// Register shutdown handlers
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

// Handle uncaught errors
process.on("uncaughtException", (error) => {
  logger.error(`[LAUNCHER] Uncaught exception: ${error.message}`, { error });
  shutdown("uncaughtException").catch(() => process.exit(1));
});

process.on("unhandledRejection", (reason) => {
  logger.error(
    `[LAUNCHER] Unhandled rejection: ${
      reason instanceof Error ? reason.message : String(reason)
    }`,
    { reason }
  );
  shutdown("unhandledRejection").catch(() => process.exit(1));
});

// Start the server
main();
