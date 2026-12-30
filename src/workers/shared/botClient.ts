// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Worker Bot Client
 *
 * Creates a Telegram API client for worker processes to send messages.
 * Workers use ONLY the Telegram API client (not full Telegraf) - they send
 * messages but never receive updates (only the main bot receives updates).
 */

import { Api } from "grammy";
import { config } from "../../utils/config";
import * as dynamicSettings from "../../utils/dynamicSettings";
import { logger } from "../../utils/logger";

/**
 * Singleton Telegram API client for workers
 */
let workerBotClient: Api | null = null;

/**
 * Get or create the worker bot client
 *
 * Workers use this to send messages without polling for updates.
 * The main bot process is the ONLY process that polls for updates.
 *
 * @returns Telegram API client
 */
export function getWorkerBotClient(): Api {
  if (workerBotClient) {
    return workerBotClient;
  }

  logger.info("[WORKER_BOT] Creating Telegram API client for worker");

  // Create Telegram API client (NOT full Telegraf bot)
  // No bot.launch() - workers only send, never receive
  const telegramApiRoot = dynamicSettings.getTelegramApiRoot();
  workerBotClient = new Api(config.botToken, {
    // Use custom API root if configured (self-hosted Bot API)
    ...(telegramApiRoot && {
      apiRoot: telegramApiRoot,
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
