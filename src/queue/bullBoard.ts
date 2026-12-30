// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bull Board Dashboard Setup
 *
 * Provides a web UI for monitoring and managing BullMQ job queues.
 * Access at http://localhost:BULL_BOARD_PORT/admin/queues
 */

import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import express from "express";
import { Server } from "http";
import { relayQueue, mediaGroupRelayQueue } from "./index";
import { config } from "../utils/config";
import { logger } from "../utils/logger";

let bullBoardServer: Server | null = null;
let serverAdapter: ExpressAdapter | null = null;

/**
 * Start Bull Board dashboard server
 *
 * Creates an Express server with Bull Board UI for monitoring queues
 *
 * @param port - Port to listen on (default from config)
 * @returns Promise that resolves when server is listening
 */
export async function startBullBoard(port?: number): Promise<void> {
  if (bullBoardServer) {
    logger.warn("[BULL_BOARD] Dashboard already running");
    return;
  }

  const boardPort = port || config.bullBoardPort;

  try {
    // Create Express adapter for Bull Board
    serverAdapter = new ExpressAdapter();
    serverAdapter.setBasePath("/admin/queues");

    // Create Bull Board with queue adapters
    createBullBoard({
      queues: [
        new BullMQAdapter(relayQueue),
        new BullMQAdapter(mediaGroupRelayQueue),
      ],
      serverAdapter: serverAdapter,
    });

    // Create Express app
    const app = express();

    // Mount Bull Board UI
    app.use("/admin/queues", serverAdapter.getRouter());

    // Health check endpoint
    app.get("/health", (_req, res) => {
      res.json({ status: "ok", service: "bull-board" });
    });

    // Start server
    await new Promise<void>((resolve, reject) => {
      bullBoardServer = app.listen(boardPort, () => {
        logger.info(
          `[BULL_BOARD] Dashboard started at http://localhost:${boardPort}/admin/queues`
        );
        resolve();
      });

      bullBoardServer.on("error", (error) => {
        logger.error(`[BULL_BOARD] Server error: ${error.message}`, { error });
        reject(error);
      });
    });
  } catch (error) {
    logger.error(
      `[BULL_BOARD] Failed to start dashboard: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    throw error;
  }
}

/**
 * Stop Bull Board dashboard server
 *
 * @returns Promise that resolves when server is stopped
 */
export async function stopBullBoard(): Promise<void> {
  if (!bullBoardServer) {
    logger.info("[BULL_BOARD] Dashboard not running");
    return;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      bullBoardServer!.close((error) => {
        if (error) {
          logger.error(
            `[BULL_BOARD] Error stopping dashboard: ${error.message}`,
            { error }
          );
          reject(error);
        } else {
          logger.info("[BULL_BOARD] Dashboard stopped");
          bullBoardServer = null;
          serverAdapter = null;
          resolve();
        }
      });
    });
  } catch (error) {
    logger.error(
      `[BULL_BOARD] Failed to stop dashboard: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    throw error;
  }
}

/**
 * Check if Bull Board is running
 */
export function isBullBoardRunning(): boolean {
  return bullBoardServer !== null;
}
