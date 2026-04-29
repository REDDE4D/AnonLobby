#!/usr/bin/env ts-node
"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
const bullBoardStandalone_1 = require("../queue/bullBoardStandalone");
const logger_1 = require("../utils/logger");
const config_1 = require("../utils/config");
/**
 * Main function - starts the standalone Bull Board server
 */
async function main() {
    try {
        logger_1.logger.info("=".repeat(80));
        logger_1.logger.info("STANDALONE BULL BOARD DASHBOARD");
        logger_1.logger.info("=".repeat(80));
        logger_1.logger.info(`Environment: ${config_1.config.nodeEnv}`);
        logger_1.logger.info(`Port: ${config_1.config.bullBoardStandalonePort}`);
        logger_1.logger.info(`Queue Pattern: ${config_1.config.bullBoardQueuePattern}`);
        logger_1.logger.info(`Refresh Interval: ${config_1.config.bullBoardRefreshInterval}ms`);
        logger_1.logger.info(`Authentication: ${config_1.config.bullBoardUsername && config_1.config.bullBoardPassword ? "Enabled" : "Disabled"}`);
        logger_1.logger.info("=".repeat(80));
        await (0, bullBoardStandalone_1.startStandaloneBullBoard)();
        logger_1.logger.info("[LAUNCHER] Standalone Bull Board started successfully");
    }
    catch (error) {
        logger_1.logger.error(`[LAUNCHER] Failed to start standalone Bull Board: ${error instanceof Error ? error.message : String(error)}`, { error });
        process.exit(1);
    }
}
/**
 * Graceful shutdown handler
 */
async function shutdown(signal) {
    logger_1.logger.info(`[LAUNCHER] Received ${signal} - initiating graceful shutdown...`);
    try {
        await (0, bullBoardStandalone_1.stopStandaloneBullBoard)();
        logger_1.logger.info("[LAUNCHER] Graceful shutdown complete");
        process.exit(0);
    }
    catch (error) {
        logger_1.logger.error(`[LAUNCHER] Error during shutdown: ${error instanceof Error ? error.message : String(error)}`, { error });
        process.exit(1);
    }
}
// Register shutdown handlers
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
// Handle uncaught errors
process.on("uncaughtException", (error) => {
    logger_1.logger.error(`[LAUNCHER] Uncaught exception: ${error.message}`, { error });
    shutdown("uncaughtException").catch(() => process.exit(1));
});
process.on("unhandledRejection", (reason) => {
    logger_1.logger.error(`[LAUNCHER] Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`, { reason });
    shutdown("unhandledRejection").catch(() => process.exit(1));
});
// Start the server
main();
