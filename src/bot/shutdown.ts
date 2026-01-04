/**
 * Shutdown Handlers
 * Graceful shutdown logic for SIGINT and SIGTERM signals
 */

import { Telegraf } from "telegraf";
import { BotContext } from "./middleware/auth";
import { logger } from "../utils/logger";
import { logBotShutdown } from "../utils/auditLog";
import { closePool, stopPoolMonitoring } from "../db";
import { stopHealthCheckServer } from "../utils/healthCheck";
import { stopBullBoard } from "../queue/bullBoard";
import { settingsManager } from "../utils/settingsManager";

/**
 * Register graceful shutdown handlers for process signals
 *
 * @param bot - The Telegraf bot instance
 */
export function registerShutdownHandlers(bot: Telegraf<BotContext>): void {
  // Graceful shutdown on SIGINT (Ctrl+C)
  process.once("SIGINT", async () => {
    logger.info("SIGINT received, shutting down gracefully...");
    try {
      stopPoolMonitoring();
      settingsManager.stopAutoRefresh();
      await stopHealthCheckServer();
      await stopBullBoard();
      await logBotShutdown("Manual restart or Ctrl+C");
      bot.stop("SIGINT");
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
      await stopHealthCheckServer();
      await stopBullBoard();
      await logBotShutdown("System shutdown or deployment");
      bot.stop("SIGTERM");
      await closePool();
      process.exit(0);
    } catch (error) {
      logger.error("Error during SIGTERM shutdown", { error });
      process.exit(1);
    }
  });
}
