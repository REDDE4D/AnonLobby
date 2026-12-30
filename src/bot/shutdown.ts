// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Shutdown Handlers
 * Graceful shutdown logic for SIGINT and SIGTERM signals
 */

import { Bot } from "grammy";
import { BotContext } from "./middleware/auth";
import { logger } from "../utils/logger";
import { logBotShutdown } from "../utils/auditLog";
import { closePool, stopPoolMonitoring } from "../db";
import { stopDashboardServer } from "../api";
import { stopBullBoard } from "../queue/bullBoard";
import { settingsManager } from "../utils/settingsManager";
import { closeLockClient } from "../utils/redisLock";
import { closeBlockedCacheClient } from "../utils/blockedUsersCache";
import { closeMappingCacheClient } from "../utils/messageMappingCache";
import { closeGlobalTelegramRateLimit } from "./services/rateLimit/globalTelegramRateLimit";

/**
 * Register graceful shutdown handlers for process signals
 *
 * @param bot - The Telegraf bot instance
 */
export function registerShutdownHandlers(bot: Bot<BotContext>): void {
  // Graceful shutdown on SIGINT (Ctrl+C)
  process.once("SIGINT", async () => {
    logger.info("SIGINT received, shutting down gracefully...");
    try {
      stopPoolMonitoring();
      settingsManager.stopAutoRefresh();
      await stopDashboardServer();
      await stopBullBoard();
      await logBotShutdown("Manual restart or Ctrl+C");
      // Await stop so in-flight update handlers (relay middleware) finish
      // before we tear down Redis clients and the DB pool below.
      await bot.stop();
      // Close Redis clients before database pool
      await closeLockClient();
      await closeBlockedCacheClient();
      await closeMappingCacheClient();
      await closeGlobalTelegramRateLimit();
      const { shutdownRecipientCacheBus } = await import(
        "./services/user/recipientCacheBus"
      );
      await shutdownRecipientCacheBus();
      await closePool();
      process.exit(0);
    } catch (error) {
      logger.error("Error during SIGINT shutdown", { error });
      process.exit(1);
    }
  });

  // Graceful shutdown on SIGTERM (system shutdown/deployment)
  process.once("SIGTERM", async () => {
    logger.info("SIGTERM received, shutting down gracefully...");
    try {
      stopPoolMonitoring();
      settingsManager.stopAutoRefresh();
      await stopDashboardServer();
      await stopBullBoard();
      await logBotShutdown("System shutdown or deployment");
      // Await stop so in-flight update handlers (relay middleware) finish
      // before we tear down Redis clients and the DB pool below.
      await bot.stop();
      // Close Redis clients before database pool
      await closeLockClient();
      await closeBlockedCacheClient();
      await closeMappingCacheClient();
      await closeGlobalTelegramRateLimit();
      const { shutdownRecipientCacheBus } = await import(
        "./services/user/recipientCacheBus"
      );
      await shutdownRecipientCacheBus();
      await closePool();
      process.exit(0);
    } catch (error) {
      logger.error("Error during SIGTERM shutdown", { error });
      process.exit(1);
    }
  });
}
