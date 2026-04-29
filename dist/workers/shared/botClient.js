"use strict";
/**
 * Worker Bot Client
 *
 * Creates a Telegram API client for worker processes to send messages.
 * Workers use ONLY the Telegram API client (not full Telegraf) - they send
 * messages but never receive updates (only the main bot receives updates).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.getWorkerBotClient = getWorkerBotClient;
exports.closeWorkerBotClient = closeWorkerBotClient;
const grammy_1 = require("grammy");
const config_1 = require("../../utils/config");
const logger_1 = require("../../utils/logger");
/**
 * Singleton Telegram API client for workers
 */
let workerBotClient = null;
/**
 * Get or create the worker bot client
 *
 * Workers use this to send messages without polling for updates.
 * The main bot process is the ONLY process that polls for updates.
 *
 * @returns Telegram API client
 */
function getWorkerBotClient() {
    if (workerBotClient) {
        return workerBotClient;
    }
    logger_1.logger.info("[WORKER_BOT] Creating Telegram API client for worker");
    // Create Telegram API client (NOT full Telegraf bot)
    // No bot.launch() - workers only send, never receive
    workerBotClient = new grammy_1.Api(config_1.config.botToken, {
        // Use custom API root if configured (self-hosted Bot API)
        ...(config_1.config.telegramApiRoot && {
            apiRoot: config_1.config.telegramApiRoot,
        }),
    });
    logger_1.logger.info("[WORKER_BOT] Telegram API client created successfully");
    return workerBotClient;
}
/**
 * Close the worker bot client
 * Call during graceful shutdown
 */
async function closeWorkerBotClient() {
    if (!workerBotClient) {
        return;
    }
    logger_1.logger.info("[WORKER_BOT] Closing Telegram API client");
    // Telegram client doesn't have explicit close method
    // Just null it out to release resources
    workerBotClient = null;
}
