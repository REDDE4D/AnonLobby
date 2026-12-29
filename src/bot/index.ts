// Deactivation check — reads .env directly before dotenv loads
import { readFileSync } from 'fs';
import { join } from 'path';
try {
  const envContent = readFileSync(join(__dirname, '../.env'), 'utf-8');
  if (/^BOT_DEACTIVATED=true$/m.test(envContent)) {
    console.error('[Bot] Bot is deactivated. Remove BOT_DEACTIVATED from .env or activate via dashboard to start.');
    process.exit(0);
  }
} catch {
  // .env not found, proceed normally
}

/**
 * Bot Entry Point
 * Main bot initialization and startup orchestration
 */

import { config } from "../utils/config";
import * as dynamicSettings from '../utils/dynamicSettings';
import { settingsManager } from "../utils/settingsManager";
import { logger, setLogLevel } from "../utils/logger";
import {
  setAuditBotInstance,
  auditSystemEvent,
  logBotStartup,
  logCriticalError,
} from "../utils/auditLog";
import {
  startPoolMonitoring,
  testConnection,
} from "../db";
import {
  startDashboardServer,
  setDashboardBot,
} from "../api";
import { startBullBoard } from "../queue/bullBoard";
import { waitForRedis } from "../queue/queueConfig";
import { setDashboardBotInstance } from "./services/dashboardService";

// Module imports
import { createBot, clearAllQueues } from "./setup";
import { registerPaymentHandlers } from "./payments";
import { registerShutdownHandlers } from "./shutdown";
import { setupScheduledJobs, setJobsBotInstance } from "./jobs";
import { setMaintenanceTelegramInstance } from "./services/maintenanceService";
import { runStartupHealthCheck as runHubHealthCheck } from "./services/hubGroupService";

/**
 * Setup process-level error handlers
 * Handles unhandled rejections and uncaught exceptions
 */
function setupProcessErrorHandlers(): void {
  // Handle unhandled promise rejections
  process.on("unhandledRejection", (reason, promise) => {
    logger.error("⚠️ UNHANDLED PROMISE REJECTION", {
      reason: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack : undefined,
      promise: promise.toString(),
    });

    logCriticalError("Unhandled Promise Rejection", {
      reason: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack : undefined,
    }).catch((logErr) => {
      logger.error("Failed to log unhandled rejection to admin channel", { logErr });
    });
  });

  // Handle uncaught exceptions
  process.on("uncaughtException", (error) => {
    logger.error("⚠️ UNCAUGHT EXCEPTION - CRITICAL", {
      error: error.message,
      stack: error.stack,
    });

    logCriticalError("Uncaught Exception - Bot may be unstable", {
      error: error.message,
      stack: error.stack,
    }).catch(() => {
      logger.error("Failed to log uncaught exception, exiting...");
      process.exit(1);
    });

    // Give time for logging, then exit
    setTimeout(() => {
      logger.error("Exiting due to uncaught exception");
      process.exit(1);
    }, 1000);
  });
}

/**
 * Log startup configuration
 */
function logStartupInfo(): void {
  logger.info("=".repeat(60));
  logger.info("Starting AnonLobby Bot...");
  logger.info("=".repeat(60));
  logger.info(`Environment: ${config.nodeEnv}`);
  logger.info(`Lobby name: ${dynamicSettings.getLobbyName()}`);
  const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
  if (adminGroupChatId) {
    logger.info(`Admin Group Chat ID: ${adminGroupChatId}`);
  } else {
    logger.info("Admin Group Chat ID: not configured");
  }
  logger.info(`Initial Media Requirement: ${settingsManager.getInitialMediaRequirement()}`);
  logger.info(`Weekly Media Requirement: ${settingsManager.getWeeklyMediaRequirement()}`);
  logger.info(`Initial Window Minutes: ${settingsManager.getInitialMediaWindowMinutes()}`);

  // Log topic IDs if configured
  const approvalTopicId = dynamicSettings.getApprovalTopicId();
  if (approvalTopicId) {
    logger.info(`📍 Approval Topic ID: ${approvalTopicId}`);
  }
  const auditLogTopicId = dynamicSettings.getAuditLogTopicId();
  if (auditLogTopicId) {
    logger.info(`📍 Audit Log Topic ID: ${auditLogTopicId}`);
  }
  const botLogTopicId = dynamicSettings.getBotLogTopicId();
  if (botLogTopicId) {
    logger.info(`📍 Bot Log Topic ID: ${botLogTopicId}`);
  }
  const flagTopicId = dynamicSettings.getFlagTopicId();
  if (flagTopicId) {
    logger.info(`📍 Flag Topic ID: ${flagTopicId}`);
  }

  logger.info("=".repeat(60));
}

/**
 * Test and validate database connection
 */
async function validateDatabaseConnection(): Promise<void> {
  logger.info("Testing database connection...");
  const dbTest = await testConnection();

  if (!dbTest.connected) {
    logger.error("❌ Database connection test failed!", { error: dbTest.error });
    throw new Error(`Database connection failed: ${dbTest.error}`);
  }

  // Warn if connection limit is low
  if (dbTest.maxConnections && dbTest.maxConnections < 10) {
    logger.warn("⚠️ WARNING: Database connection limit is low", {
      databaseLimit: dbTest.maxConnections,
      poolMax: 10,
      recommendation: `Consider reducing pool max to ${Math.max(1, dbTest.maxConnections - 2)}`,
    });
    await logCriticalError("Low database connection limit detected", {
      databaseLimit: dbTest.maxConnections,
      poolMax: 10,
      currentConnections: dbTest.currentConnections,
    }).catch(() => {});
  }
}

/**
 * Initialize settings manager and apply log level
 */
async function initializeSettings(): Promise<void> {
  logger.info("Initializing settings manager...");
  await settingsManager.initialize();
  settingsManager.startAutoRefresh(5 * 60 * 1000); // Refresh every 5 minutes
  logger.info("✅ Settings manager initialized");

  // Initialize role cache (custom roles system)
  const { roleCache } = await import("./services/roleService");
  await roleCache.initialize();
  roleCache.startAutoRefresh(5 * 60 * 1000); // Refresh every 5 minutes
  logger.info("✅ Role cache initialized");

  // Initialize recipient cache invalidation bus (cross-process invalidation via Redis pub/sub)
  const { initializeRecipientCacheBus } = await import(
    "./services/user/recipientCacheBus"
  );
  const { applyRecipientCacheInvalidationMessage } = await import(
    "./services/user/recipientFilter"
  );
  await initializeRecipientCacheBus(applyRecipientCacheInvalidationMessage);
  logger.info("✅ Recipient cache bus initialized");

  // Initialize federation cache (lobby federation system)
  if (settingsManager.isDashboardConnected()) {
    const { refreshFederationInfo, startFederationRefresh } = await import(
      "./services/federationService"
    );
    await refreshFederationInfo();
    startFederationRefresh(5 * 60 * 1000); // Refresh every 5 minutes
    logger.info("✅ Federation cache initialized");
  }

  // Apply log level from settings
  const logLevel = settingsManager.getLogLevel();
  setLogLevel(logLevel);
  logger.info(`Log level set to: ${logLevel}`);

  // Seed notification topics if topics are already enabled (handles upgrade / restart)
  if (settingsManager.getTopicsEnabled()) {
    try {
      const { seedNotificationTopics } = await import("./services/topicService");
      const seeded = await seedNotificationTopics();
      if (seeded.length > 0) {
        logger.info(
          `✅ Auto-seeded ${seeded.length} notification topics: ${seeded.map((t) => t.name).join(", ")}`
        );
        // Queue sync so the new topics get created in users' private chats
        const { enqueueAdminOpsJob } = await import("../queue");
        await enqueueAdminOpsJob({
          adminUserId: 0,
          adminChatId: 0,
          adminAlias: "System",
          operation: "syncTopics",
          data: { topicIds: seeded.map((t) => t.id) },
          createdAt: Date.now(),
        });
        logger.info(`✅ Queued sync for seeded notification topics`);
      }
    } catch (err) {
      logger.warn("Failed to seed notification topics on startup", {
        error: (err as Error).message,
      });
    }
  }
}

/**
 * Configure bot to skip pending updates from Telegram
 */
async function clearPendingUpdates(bot: ReturnType<typeof createBot>): Promise<void> {
  if (!dynamicSettings.getSkipPendingUpdatesOnRestart()) {
    return;
  }

  logger.info("🗑️  Deleting all pending updates...");
  try {
    const botInfo = await bot.api.getMe();
    logger.info(`Bot username: @${botInfo.username}`);

    await bot.api.deleteWebhook({ drop_pending_updates: true });
    logger.info("✅ Successfully deleted all pending updates from Telegram servers");
  } catch (error) {
    logger.error("Failed to delete pending updates", { error });
    await logCriticalError("Failed to delete pending updates on restart", {
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
  }
}

/**
 * Launch the bot with configured update types
 */
async function launchBot(bot: ReturnType<typeof createBot>): Promise<void> {
  const allowedUpdates = [
    "message",
    "edited_message",
    "callback_query",
    "chat_member",
    "poll",
    "poll_answer",
    "pre_checkout_query",
    "message_reaction",
  ] as const;

  logger.info(`📋 Configuring allowed updates: ${allowedUpdates.join(", ")}`);

  // Force Telegram to refresh allowed_updates configuration
  try {
    logger.info("🔄 Forcing Telegram to refresh allowed updates configuration...");
    await bot.api.raw.getUpdates({
      offset: -1,
      limit: 1,
      allowed_updates: [...allowedUpdates],
    });
    logger.info("✅ Telegram allowed updates refreshed successfully");
  } catch (error) {
    logger.warn("Failed to refresh allowed updates, continuing anyway", { error });
  }

  const skipPending = dynamicSettings.getSkipPendingUpdatesOnRestart();
  bot.start({
    drop_pending_updates: skipPending,
    allowed_updates: [...allowedUpdates],
  });

  logger.info("✅ Bot started successfully!");
  logger.info("💳 Payment updates (pre_checkout_query) are now enabled");
  if (skipPending) {
    logger.info(
      "⏭️  All pending updates from previous session have been deleted (SKIP_PENDING_UPDATES_ON_RESTART=true)"
    );
  }
}

/**
 * Main function to start the bot
 */
async function main(): Promise<void> {
  setupProcessErrorHandlers();
  logStartupInfo();

  try {
    // Initialize core services
    await validateDatabaseConnection();
    await waitForRedis();
    await initializeSettings();

    // Create and configure bot
    const bot = createBot();

    // Register additional handlers
    registerPaymentHandlers(bot);
    registerShutdownHandlers(bot);

    // Set bot instances for various services
    setAuditBotInstance(bot);
    setDashboardBot(bot);
    setJobsBotInstance(bot);
    setMaintenanceTelegramInstance(bot.api);
    setDashboardBotInstance(bot);

    // Hub group health check — non-blocking on failure (just logs/audits)
    try {
      await runHubHealthCheck(bot);
    } catch (err) {
      logger.warn("Hub health check threw", { error: err });
    }

    // Clear queues if configured
    if (dynamicSettings.getClearQueuesOnRestart()) {
      await clearAllQueues();
      logger.info("⚠️ CLEAR_QUEUES_ON_RESTART is enabled - all queues have been cleared");
    }

    // Start monitoring and scheduled jobs
    startPoolMonitoring(5 * 60 * 1000); // Check every 5 minutes
    setupScheduledJobs();

    // Clear pending updates if configured
    await clearPendingUpdates(bot);

    // Launch bot
    await launchBot(bot);

    // Start dashboard/health check server
    startDashboardServer(config.healthCheckPort);

    // Warn if legacy Bull Board is enabled
    if (config.bullBoardEnabled) {
      logger.warn(
        "[DEPRECATED] Per-instance Bull Board is deprecated. " +
          "Use standalone Bull Board (BULL_BOARD_STANDALONE_ENABLED=true) instead. " +
          "Start standalone Bull Board with: npm run start:bullboard or pm2 start ecosystem.config.cjs --only NutHouse-bullboard"
      );
      try {
        await startBullBoard();
      } catch (error) {
        logger.error(
          `Failed to start legacy Bull Board dashboard: ${
            error instanceof Error ? error.message : String(error)
          }`,
          { error }
        );
      }
    }

    logger.info("Press Ctrl+C to stop");

    // Log startup events
    await auditSystemEvent("Bot Started", `${dynamicSettings.getLobbyName()} bot is now online`);
    const { version } = await import("../../package.json");
    await logBotStartup(version);
  } catch (error) {
    logger.error("Failed to start bot", { error });
    process.exit(1);
  }
}

// Start the bot if this is the main module
if (require.main === module) {
  main();
}

export { createBot, main };
