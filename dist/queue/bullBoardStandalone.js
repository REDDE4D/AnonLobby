"use strict";
/**
 * Standalone Bull Board Dashboard Server
 *
 * Independent server that monitors all BullMQ queues across all bot instances.
 * Automatically discovers queues from Redis and refreshes periodically.
 *
 * Features:
 * - Automatic queue discovery via Redis SCAN
 * - Monitors all 4 queue types (RELAY, MEDIA_GROUP_RELAY, ADMIN_OPS, APPROVAL_OPS)
 * - Basic authentication with username/password
 * - Periodic refresh to detect new bot instances
 * - Graceful shutdown handling
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.startStandaloneBullBoard = startStandaloneBullBoard;
exports.stopStandaloneBullBoard = stopStandaloneBullBoard;
exports.isStandaloneBullBoardRunning = isStandaloneBullBoardRunning;
const api_1 = require("@bull-board/api");
const bullMQAdapter_1 = require("@bull-board/api/bullMQAdapter");
const express_1 = require("@bull-board/express");
const bullmq_1 = require("bullmq");
const express_2 = __importDefault(require("express"));
const express_basic_auth_1 = __importDefault(require("express-basic-auth"));
const queueConfig_1 = require("./queueConfig");
const queueDiscovery_1 = require("./queueDiscovery");
const config_1 = require("../utils/config");
const logger_1 = require("../utils/logger");
let bullBoardServer = null;
let serverAdapter = null;
let redisClient = null;
let refreshInterval = null;
/**
 * Active queue instances managed by Bull Board
 * Key: queue full name (e.g., "bot1-relay")
 * Value: Queue instance
 */
const activeQueues = new Map();
/**
 * Creates a Queue instance for a discovered queue
 *
 * @param discovered - Discovered queue information
 * @returns Queue instance
 */
function createQueueInstance(discovered) {
    logger_1.logger.debug(`[BULL_BOARD_STANDALONE] Creating Queue instance for: ${discovered.fullName}`);
    return new bullmq_1.Queue(discovered.fullName, {
        connection: queueConfig_1.redisConnection,
    });
}
/**
 * Refreshes the queue list by discovering new queues and removing stale ones
 *
 * @returns Promise that resolves when refresh is complete
 */
async function refreshQueues() {
    if (!redisClient || !serverAdapter) {
        logger_1.logger.warn("[BULL_BOARD_STANDALONE] Cannot refresh queues - not initialized");
        return;
    }
    try {
        logger_1.logger.debug("[BULL_BOARD_STANDALONE] Refreshing queue list...");
        // Discover current queues from Redis
        const discoveredQueues = await (0, queueDiscovery_1.discoverQueues)(redisClient, config_1.config.bullBoardQueuePattern);
        // Check for new queues (but don't add them - Bull Board doesn't support dynamic queue addition)
        const newQueues = [];
        for (const discovered of discoveredQueues) {
            if (!activeQueues.has(discovered.fullName)) {
                newQueues.push(discovered.fullName);
            }
        }
        if (newQueues.length > 0) {
            logger_1.logger.info(`[BULL_BOARD_STANDALONE] Detected ${newQueues.length} new queue(s): ${newQueues.join(", ")}`);
            logger_1.logger.info("[BULL_BOARD_STANDALONE] Restart Bull Board to monitor new queues: pm2 restart NutHouse-bullboard");
        }
        logger_1.logger.debug(`[BULL_BOARD_STANDALONE] Queue refresh complete. Active queues: ${activeQueues.size}, New queues detected: ${newQueues.length}`);
    }
    catch (error) {
        logger_1.logger.error(`[BULL_BOARD_STANDALONE] Error refreshing queues: ${error instanceof Error ? error.message : String(error)}`, { error });
        // Don't throw - we want to continue running even if refresh fails
    }
}
/**
 * Starts the standalone Bull Board dashboard server
 *
 * @returns Promise that resolves when server is listening
 */
async function startStandaloneBullBoard() {
    if (bullBoardServer) {
        logger_1.logger.warn("[BULL_BOARD_STANDALONE] Dashboard already running");
        return;
    }
    const port = config_1.config.bullBoardStandalonePort;
    try {
        logger_1.logger.info("[BULL_BOARD_STANDALONE] Starting standalone Bull Board dashboard...");
        // Create Redis client for queue discovery
        redisClient = (0, queueConfig_1.createRedisClient)();
        // Wait for Redis connection
        await redisClient.ping();
        logger_1.logger.info("[BULL_BOARD_STANDALONE] Connected to Redis");
        // Discover initial queues
        const discoveredQueues = await (0, queueDiscovery_1.discoverQueues)(redisClient, config_1.config.bullBoardQueuePattern);
        if (discoveredQueues.length === 0) {
            logger_1.logger.warn(`[BULL_BOARD_STANDALONE] No queues found matching pattern: ${config_1.config.bullBoardQueuePattern}`);
            logger_1.logger.warn("[BULL_BOARD_STANDALONE] Dashboard will start but display no queues until some are created");
        }
        // Create Queue instances for all discovered queues
        const queueAdapters = discoveredQueues.map((discovered) => {
            const queue = createQueueInstance(discovered);
            activeQueues.set(discovered.fullName, queue);
            return new bullMQAdapter_1.BullMQAdapter(queue);
        });
        logger_1.logger.info(`[BULL_BOARD_STANDALONE] Initialized ${queueAdapters.length} queues for monitoring`);
        // Create Express adapter for Bull Board
        serverAdapter = new express_1.ExpressAdapter();
        serverAdapter.setBasePath("/admin/queues");
        // Create Bull Board with queue adapters
        (0, api_1.createBullBoard)({
            queues: queueAdapters,
            serverAdapter: serverAdapter,
        });
        // Create Express app
        const app = (0, express_2.default)();
        // Add authentication if configured
        if (config_1.config.bullBoardUsername && config_1.config.bullBoardPassword) {
            logger_1.logger.info("[BULL_BOARD_STANDALONE] Authentication enabled");
            app.use("/admin/queues", (0, express_basic_auth_1.default)({
                users: { [config_1.config.bullBoardUsername]: config_1.config.bullBoardPassword },
                challenge: true,
                realm: "Bull Board Dashboard",
            }));
        }
        else {
            logger_1.logger.warn("[BULL_BOARD_STANDALONE] Authentication disabled - set BULL_BOARD_USERNAME and BULL_BOARD_PASSWORD to enable");
        }
        // Mount Bull Board UI
        app.use("/admin/queues", serverAdapter.getRouter());
        // Health check endpoint
        app.get("/health", async (_req, res) => {
            try {
                await redisClient?.ping();
                res.json({
                    status: "ok",
                    service: "bull-board-standalone",
                    queuesDiscovered: activeQueues.size,
                    redisConnected: true,
                });
            }
            catch (error) {
                res.status(503).json({
                    status: "error",
                    service: "bull-board-standalone",
                    redisConnected: false,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        });
        // Start server
        await new Promise((resolve, reject) => {
            bullBoardServer = app.listen(port, () => {
                logger_1.logger.info(`[BULL_BOARD_STANDALONE] Dashboard started at http://localhost:${port}/admin/queues`);
                logger_1.logger.info(`[BULL_BOARD_STANDALONE] Monitoring ${activeQueues.size} queues`);
                resolve();
            });
            bullBoardServer.on("error", (error) => {
                logger_1.logger.error(`[BULL_BOARD_STANDALONE] Server error: ${error.message}`, { error });
                reject(error);
            });
        });
        // Set up periodic queue refresh if enabled
        if (config_1.config.bullBoardRefreshInterval > 0) {
            logger_1.logger.info(`[BULL_BOARD_STANDALONE] Queue auto-refresh enabled (interval: ${config_1.config.bullBoardRefreshInterval}ms)`);
            refreshInterval = setInterval(async () => {
                await refreshQueues();
            }, config_1.config.bullBoardRefreshInterval);
        }
        else {
            logger_1.logger.info("[BULL_BOARD_STANDALONE] Queue auto-refresh disabled (set BULL_BOARD_REFRESH_INTERVAL > 0 to enable)");
        }
        logger_1.logger.info("[BULL_BOARD_STANDALONE] Startup complete");
    }
    catch (error) {
        logger_1.logger.error(`[BULL_BOARD_STANDALONE] Failed to start dashboard: ${error instanceof Error ? error.message : String(error)}`, { error });
        // Cleanup on error
        await stopStandaloneBullBoard();
        throw error;
    }
}
/**
 * Stops the standalone Bull Board dashboard server
 *
 * @returns Promise that resolves when server is stopped
 */
async function stopStandaloneBullBoard() {
    logger_1.logger.info("[BULL_BOARD_STANDALONE] Shutting down...");
    // Stop refresh interval
    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
        logger_1.logger.debug("[BULL_BOARD_STANDALONE] Stopped queue refresh interval");
    }
    // Close all queue connections
    for (const [queueName, queue] of activeQueues.entries()) {
        try {
            await queue.close();
            logger_1.logger.debug(`[BULL_BOARD_STANDALONE] Closed queue: ${queueName}`);
        }
        catch (error) {
            logger_1.logger.error(`[BULL_BOARD_STANDALONE] Error closing queue ${queueName}: ${error instanceof Error ? error.message : String(error)}`, { error });
        }
    }
    activeQueues.clear();
    // Close Redis client
    if (redisClient) {
        try {
            await redisClient.quit();
            redisClient = null;
            logger_1.logger.debug("[BULL_BOARD_STANDALONE] Closed Redis connection");
        }
        catch (error) {
            logger_1.logger.error(`[BULL_BOARD_STANDALONE] Error closing Redis connection: ${error instanceof Error ? error.message : String(error)}`, { error });
        }
    }
    // Close HTTP server
    if (bullBoardServer) {
        try {
            await new Promise((resolve, reject) => {
                bullBoardServer.close((error) => {
                    if (error) {
                        logger_1.logger.error(`[BULL_BOARD_STANDALONE] Error stopping dashboard: ${error.message}`, { error });
                        reject(error);
                    }
                    else {
                        logger_1.logger.info("[BULL_BOARD_STANDALONE] Dashboard stopped");
                        bullBoardServer = null;
                        serverAdapter = null;
                        resolve();
                    }
                });
            });
        }
        catch (error) {
            // Log but don't throw - we want to continue cleanup
            logger_1.logger.error(`[BULL_BOARD_STANDALONE] Failed to stop dashboard: ${error instanceof Error ? error.message : String(error)}`, { error });
        }
    }
    logger_1.logger.info("[BULL_BOARD_STANDALONE] Shutdown complete");
}
/**
 * Check if standalone Bull Board is running
 */
function isStandaloneBullBoardRunning() {
    return bullBoardServer !== null;
}
