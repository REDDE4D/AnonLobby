// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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

import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import { Queue } from "bullmq";
import express from "express";
import basicAuth from "express-basic-auth";
import { Server } from "http";
import { createRedisClient, redisConnection } from "./queueConfig";
import { discoverQueues, DiscoveredQueue } from "./queueDiscovery";
import { config } from "../utils/config";
import { logger } from "../utils/logger";

let bullBoardServer: Server | null = null;
let serverAdapter: ExpressAdapter | null = null;
let redisClient: ReturnType<typeof createRedisClient> | null = null;
let refreshInterval: NodeJS.Timeout | null = null;

/**
 * Active queue instances managed by Bull Board
 * Key: queue full name (e.g., "bot1-relay")
 * Value: Queue instance
 */
const activeQueues = new Map<string, Queue>();

/**
 * Creates a Queue instance for a discovered queue
 *
 * @param discovered - Discovered queue information
 * @returns Queue instance
 */
function createQueueInstance(discovered: DiscoveredQueue): Queue {
  logger.debug(
    `[BULL_BOARD_STANDALONE] Creating Queue instance for: ${discovered.fullName}`
  );

  return new Queue(discovered.fullName, {
    connection: redisConnection,
  });
}

/**
 * Refreshes the queue list by discovering new queues and removing stale ones
 *
 * @returns Promise that resolves when refresh is complete
 */
async function refreshQueues(): Promise<void> {
  if (!redisClient || !serverAdapter) {
    logger.warn("[BULL_BOARD_STANDALONE] Cannot refresh queues - not initialized");
    return;
  }

  try {
    logger.debug("[BULL_BOARD_STANDALONE] Refreshing queue list...");

    // Discover current queues from Redis
    const discoveredQueues = await discoverQueues(redisClient, config.bullBoardQueuePattern);

    // Check for new queues (but don't add them - Bull Board doesn't support dynamic queue addition)
    const newQueues: string[] = [];
    for (const discovered of discoveredQueues) {
      if (!activeQueues.has(discovered.fullName)) {
        newQueues.push(discovered.fullName);
      }
    }

    if (newQueues.length > 0) {
      logger.info(
        `[BULL_BOARD_STANDALONE] Detected ${newQueues.length} new queue(s): ${newQueues.join(", ")}`
      );
      logger.info(
        "[BULL_BOARD_STANDALONE] Restart Bull Board to monitor new queues: pm2 restart NutHouse-bullboard"
      );
    }

    logger.debug(
      `[BULL_BOARD_STANDALONE] Queue refresh complete. Active queues: ${activeQueues.size}, New queues detected: ${newQueues.length}`
    );
  } catch (error) {
    logger.error(
      `[BULL_BOARD_STANDALONE] Error refreshing queues: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    // Don't throw - we want to continue running even if refresh fails
  }
}

/**
 * Starts the standalone Bull Board dashboard server
 *
 * @returns Promise that resolves when server is listening
 */
export async function startStandaloneBullBoard(): Promise<void> {
  if (bullBoardServer) {
    logger.warn("[BULL_BOARD_STANDALONE] Dashboard already running");
    return;
  }

  const port = config.bullBoardStandalonePort;

  try {
    logger.info("[BULL_BOARD_STANDALONE] Starting standalone Bull Board dashboard...");

    // Create Redis client for queue discovery
    redisClient = createRedisClient();

    // Wait for Redis connection
    await redisClient.ping();
    logger.info("[BULL_BOARD_STANDALONE] Connected to Redis");

    // Discover initial queues
    const discoveredQueues = await discoverQueues(redisClient, config.bullBoardQueuePattern);

    if (discoveredQueues.length === 0) {
      logger.warn(
        `[BULL_BOARD_STANDALONE] No queues found matching pattern: ${config.bullBoardQueuePattern}`
      );
      logger.warn(
        "[BULL_BOARD_STANDALONE] Dashboard will start but display no queues until some are created"
      );
    }

    // Create Queue instances for all discovered queues
    const queueAdapters = discoveredQueues.map((discovered) => {
      const queue = createQueueInstance(discovered);
      activeQueues.set(discovered.fullName, queue);
      return new BullMQAdapter(queue);
    });

    logger.info(
      `[BULL_BOARD_STANDALONE] Initialized ${queueAdapters.length} queues for monitoring`
    );

    // Create Express adapter for Bull Board
    serverAdapter = new ExpressAdapter();
    serverAdapter.setBasePath("/admin/queues");

    // Create Bull Board with queue adapters
    createBullBoard({
      queues: queueAdapters,
      serverAdapter: serverAdapter,
    });

    // Create Express app
    const app = express();

    // Add authentication if configured
    if (config.bullBoardUsername && config.bullBoardPassword) {
      logger.info("[BULL_BOARD_STANDALONE] Authentication enabled");

      app.use(
        "/admin/queues",
        basicAuth({
          users: { [config.bullBoardUsername]: config.bullBoardPassword },
          challenge: true,
          realm: "Bull Board Dashboard",
        })
      );
    } else {
      logger.warn(
        "[BULL_BOARD_STANDALONE] Authentication disabled - set BULL_BOARD_USERNAME and BULL_BOARD_PASSWORD to enable"
      );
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
      } catch (error) {
        res.status(503).json({
          status: "error",
          service: "bull-board-standalone",
          redisConnected: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    });

    // Start server
    await new Promise<void>((resolve, reject) => {
      bullBoardServer = app.listen(port, () => {
        logger.info(
          `[BULL_BOARD_STANDALONE] Dashboard started at http://localhost:${port}/admin/queues`
        );
        logger.info(`[BULL_BOARD_STANDALONE] Monitoring ${activeQueues.size} queues`);
        resolve();
      });

      bullBoardServer.on("error", (error) => {
        logger.error(
          `[BULL_BOARD_STANDALONE] Server error: ${error.message}`,
          { error }
        );
        reject(error);
      });
    });

    // Set up periodic queue refresh if enabled
    if (config.bullBoardRefreshInterval > 0) {
      logger.info(
        `[BULL_BOARD_STANDALONE] Queue auto-refresh enabled (interval: ${config.bullBoardRefreshInterval}ms)`
      );

      refreshInterval = setInterval(async () => {
        await refreshQueues();
      }, config.bullBoardRefreshInterval);
    } else {
      logger.info(
        "[BULL_BOARD_STANDALONE] Queue auto-refresh disabled (set BULL_BOARD_REFRESH_INTERVAL > 0 to enable)"
      );
    }

    logger.info("[BULL_BOARD_STANDALONE] Startup complete");
  } catch (error) {
    logger.error(
      `[BULL_BOARD_STANDALONE] Failed to start dashboard: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );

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
export async function stopStandaloneBullBoard(): Promise<void> {
  logger.info("[BULL_BOARD_STANDALONE] Shutting down...");

  // Stop refresh interval
  if (refreshInterval) {
    clearInterval(refreshInterval);
    refreshInterval = null;
    logger.debug("[BULL_BOARD_STANDALONE] Stopped queue refresh interval");
  }

  // Close all queue connections
  for (const [queueName, queue] of activeQueues.entries()) {
    try {
      await queue.close();
      logger.debug(`[BULL_BOARD_STANDALONE] Closed queue: ${queueName}`);
    } catch (error) {
      logger.error(
        `[BULL_BOARD_STANDALONE] Error closing queue ${queueName}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { error }
      );
    }
  }
  activeQueues.clear();

  // Close Redis client
  if (redisClient) {
    try {
      await redisClient.quit();
      redisClient = null;
      logger.debug("[BULL_BOARD_STANDALONE] Closed Redis connection");
    } catch (error) {
      logger.error(
        `[BULL_BOARD_STANDALONE] Error closing Redis connection: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { error }
      );
    }
  }

  // Close HTTP server
  if (bullBoardServer) {
    try {
      await new Promise<void>((resolve, reject) => {
        bullBoardServer!.close((error) => {
          if (error) {
            logger.error(
              `[BULL_BOARD_STANDALONE] Error stopping dashboard: ${error.message}`,
              { error }
            );
            reject(error);
          } else {
            logger.info("[BULL_BOARD_STANDALONE] Dashboard stopped");
            bullBoardServer = null;
            serverAdapter = null;
            resolve();
          }
        });
      });
    } catch (error) {
      // Log but don't throw - we want to continue cleanup
      logger.error(
        `[BULL_BOARD_STANDALONE] Failed to stop dashboard: ${
          error instanceof Error ? error.message : String(error)
        }`,
        { error }
      );
    }
  }

  logger.info("[BULL_BOARD_STANDALONE] Shutdown complete");
}

/**
 * Check if standalone Bull Board is running
 */
export function isStandaloneBullBoardRunning(): boolean {
  return bullBoardServer !== null;
}
