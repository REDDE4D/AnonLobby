"use strict";
/**
 * Bull Board Dashboard Setup
 *
 * Provides a web UI for monitoring and managing BullMQ job queues.
 * Access at http://localhost:BULL_BOARD_PORT/admin/queues
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.startBullBoard = startBullBoard;
exports.stopBullBoard = stopBullBoard;
exports.isBullBoardRunning = isBullBoardRunning;
const api_1 = require("@bull-board/api");
const bullMQAdapter_1 = require("@bull-board/api/bullMQAdapter");
const express_1 = require("@bull-board/express");
const express_2 = __importDefault(require("express"));
const index_1 = require("./index");
const config_1 = require("../utils/config");
const logger_1 = require("../utils/logger");
let bullBoardServer = null;
let serverAdapter = null;
/**
 * Start Bull Board dashboard server
 *
 * Creates an Express server with Bull Board UI for monitoring queues
 *
 * @param port - Port to listen on (default from config)
 * @returns Promise that resolves when server is listening
 */
async function startBullBoard(port) {
    if (bullBoardServer) {
        logger_1.logger.warn("[BULL_BOARD] Dashboard already running");
        return;
    }
    const boardPort = port || config_1.config.bullBoardPort;
    try {
        // Create Express adapter for Bull Board
        serverAdapter = new express_1.ExpressAdapter();
        serverAdapter.setBasePath("/admin/queues");
        // Create Bull Board with queue adapters
        (0, api_1.createBullBoard)({
            queues: [
                new bullMQAdapter_1.BullMQAdapter(index_1.relayQueue),
                new bullMQAdapter_1.BullMQAdapter(index_1.mediaGroupRelayQueue),
            ],
            serverAdapter: serverAdapter,
        });
        // Create Express app
        const app = (0, express_2.default)();
        // Mount Bull Board UI
        app.use("/admin/queues", serverAdapter.getRouter());
        // Health check endpoint
        app.get("/health", (_req, res) => {
            res.json({ status: "ok", service: "bull-board" });
        });
        // Start server
        await new Promise((resolve, reject) => {
            bullBoardServer = app.listen(boardPort, () => {
                logger_1.logger.info(`[BULL_BOARD] Dashboard started at http://localhost:${boardPort}/admin/queues`);
                resolve();
            });
            bullBoardServer.on("error", (error) => {
                logger_1.logger.error(`[BULL_BOARD] Server error: ${error.message}`, { error });
                reject(error);
            });
        });
    }
    catch (error) {
        logger_1.logger.error(`[BULL_BOARD] Failed to start dashboard: ${error instanceof Error ? error.message : String(error)}`, { error });
        throw error;
    }
}
/**
 * Stop Bull Board dashboard server
 *
 * @returns Promise that resolves when server is stopped
 */
async function stopBullBoard() {
    if (!bullBoardServer) {
        logger_1.logger.info("[BULL_BOARD] Dashboard not running");
        return;
    }
    try {
        await new Promise((resolve, reject) => {
            bullBoardServer.close((error) => {
                if (error) {
                    logger_1.logger.error(`[BULL_BOARD] Error stopping dashboard: ${error.message}`, { error });
                    reject(error);
                }
                else {
                    logger_1.logger.info("[BULL_BOARD] Dashboard stopped");
                    bullBoardServer = null;
                    serverAdapter = null;
                    resolve();
                }
            });
        });
    }
    catch (error) {
        logger_1.logger.error(`[BULL_BOARD] Failed to stop dashboard: ${error instanceof Error ? error.message : String(error)}`, { error });
        throw error;
    }
}
/**
 * Check if Bull Board is running
 */
function isBullBoardRunning() {
    return bullBoardServer !== null;
}
