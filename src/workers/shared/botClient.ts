/**
 * Worker Bot Client
 *
 * Creates a Telegram API client for worker processes to send messages.
 * Workers use ONLY the Telegram API client (not full Telegraf) - they send
 * messages but never receive updates (only the main bot receives updates).
 */

import { Telegram } from "telegraf";
import { config } from "../../utils/config";
import { logger } from "../../utils/logger";

/**
 * Singleton Telegram API client for workers
 */
let workerBotClient: Telegram | null = null;

/**
 * Get or create the worker bot client
 *
 * Workers use this to send messages without polling for updates.
 * The main bot process is the ONLY process that polls for updates.
 *
 * @returns Telegram API client
 */
export function getWorkerBotClient(): Telegram {
  if (workerBotClient) {
    return workerBotClient;
  }

  logger.info("[WORKER_BOT] Creating Telegram API client for worker");

  // Create Telegram API client (NOT full Telegraf bot)
  // No bot.launch() - workers only send, never receive
  workerBotClient = new Telegram(config.botToken, {
    // Use custom API root if configured (self-hosted Bot API)
    ...(config.telegramApiRoot && {
      apiRoot: config.telegramApiRoot,
    }),
  });

  logger.info("[WORKER_BOT] Telegram API client created successfully");

  return workerBotClient;
}

/**
 * Close the worker bot client
 * Call during graceful shutdown
 */
export async function closeWorkerBotClient(): Promise<void> {
  if (!workerBotClient) {
    return;
  }

  logger.info("[WORKER_BOT] Closing Telegram API client");
  // Telegram client doesn't have explicit close method
  // Just null it out to release resources
  workerBotClient = null;
}
