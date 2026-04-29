"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.createBot = void 0;
exports.main = main;
// Deactivation check — reads .env directly before dotenv loads
const fs_1 = require("fs");
const path_1 = require("path");
try {
    const envContent = (0, fs_1.readFileSync)((0, path_1.join)(__dirname, '../.env'), 'utf-8');
    if (/^BOT_DEACTIVATED=true$/m.test(envContent)) {
        console.error('[Bot] Bot is deactivated. Remove BOT_DEACTIVATED from .env or activate via dashboard to start.');
        process.exit(0);
    }
}
catch {
    // .env not found, proceed normally
}
/**
 * Bot Entry Point
 * Main bot initialization and startup orchestration
 */
const config_1 = require("../utils/config");
const settingsManager_1 = require("../utils/settingsManager");
const logger_1 = require("../utils/logger");
const auditLog_1 = require("../utils/auditLog");
const db_1 = require("../db");
const api_1 = require("../api");
const bullBoard_1 = require("../queue/bullBoard");
const queueConfig_1 = require("../queue/queueConfig");
const dashboardService_1 = require("./services/dashboardService");
// Module imports
const setup_1 = require("./setup");
Object.defineProperty(exports, "createBot", { enumerable: true, get: function () { return setup_1.createBot; } });
const payments_1 = require("./payments");
const shutdown_1 = require("./shutdown");
const jobs_1 = require("./jobs");
const maintenanceService_1 = require("./services/maintenanceService");
/**
 * Setup process-level error handlers
 * Handles unhandled rejections and uncaught exceptions
 */
function setupProcessErrorHandlers() {
    // Handle unhandled promise rejections
    process.on("unhandledRejection", (reason, promise) => {
        logger_1.logger.error("⚠️ UNHANDLED PROMISE REJECTION", {
            reason: reason instanceof Error ? reason.message : String(reason),
            stack: reason instanceof Error ? reason.stack : undefined,
            promise: promise.toString(),
        });
        (0, auditLog_1.logCriticalError)("Unhandled Promise Rejection", {
            reason: reason instanceof Error ? reason.message : String(reason),
            stack: reason instanceof Error ? reason.stack : undefined,
        }).catch((logErr) => {
            logger_1.logger.error("Failed to log unhandled rejection to admin channel", { logErr });
        });
    });
    // Handle uncaught exceptions
    process.on("uncaughtException", (error) => {
        logger_1.logger.error("⚠️ UNCAUGHT EXCEPTION - CRITICAL", {
            error: error.message,
            stack: error.stack,
        });
        (0, auditLog_1.logCriticalError)("Uncaught Exception - Bot may be unstable", {
            error: error.message,
            stack: error.stack,
        }).catch(() => {
            logger_1.logger.error("Failed to log uncaught exception, exiting...");
            process.exit(1);
        });
        // Give time for logging, then exit
        setTimeout(() => {
            logger_1.logger.error("Exiting due to uncaught exception");
            process.exit(1);
        }, 1000);
    });
}
/**
 * Log startup configuration
 */
function logStartupInfo() {
    logger_1.logger.info("=".repeat(60));
    logger_1.logger.info("Starting AnonLobby Bot...");
    logger_1.logger.info("=".repeat(60));
    logger_1.logger.info(`Environment: ${config_1.config.nodeEnv}`);
    logger_1.logger.info(`Lobby name: ${config_1.config.lobbyName}`);
    if (config_1.config.adminGroupChatId) {
        logger_1.logger.info(`Admin Group Chat ID: ${config_1.config.adminGroupChatId}`);
    }
    else {
        logger_1.logger.info("Admin Group Chat ID: not configured");
    }
    logger_1.logger.info(`Initial Media Requirement: ${settingsManager_1.settingsManager.getInitialMediaRequirement()}`);
    logger_1.logger.info(`Weekly Media Requirement: ${settingsManager_1.settingsManager.getWeeklyMediaRequirement()}`);
    logger_1.logger.info(`Initial Window Minutes: ${settingsManager_1.settingsManager.getInitialMediaWindowMinutes()}`);
    // Log topic IDs if configured
    if (config_1.config.approvalTopicId) {
        logger_1.logger.info(`📍 Approval Topic ID: ${config_1.config.approvalTopicId}`);
    }
    if (config_1.config.auditLogTopicId) {
        logger_1.logger.info(`📍 Audit Log Topic ID: ${config_1.config.auditLogTopicId}`);
    }
    if (config_1.config.botLogTopicId) {
        logger_1.logger.info(`📍 Bot Log Topic ID: ${config_1.config.botLogTopicId}`);
    }
    if (config_1.config.flagTopicId) {
        logger_1.logger.info(`📍 Flag Topic ID: ${config_1.config.flagTopicId}`);
    }
    logger_1.logger.info("=".repeat(60));
}
/**
 * Test and validate database connection
 */
async function validateDatabaseConnection() {
    logger_1.logger.info("Testing database connection...");
    const dbTest = await (0, db_1.testConnection)();
    if (!dbTest.connected) {
        logger_1.logger.error("❌ Database connection test failed!", { error: dbTest.error });
        throw new Error(`Database connection failed: ${dbTest.error}`);
    }
    // Warn if connection limit is low
    if (dbTest.maxConnections && dbTest.maxConnections < 10) {
        logger_1.logger.warn("⚠️ WARNING: Database connection limit is low", {
            databaseLimit: dbTest.maxConnections,
            poolMax: 10,
            recommendation: `Consider reducing pool max to ${Math.max(1, dbTest.maxConnections - 2)}`,
        });
        await (0, auditLog_1.logCriticalError)("Low database connection limit detected", {
            databaseLimit: dbTest.maxConnections,
            poolMax: 10,
            currentConnections: dbTest.currentConnections,
        }).catch(() => { });
    }
}
/**
 * Initialize settings manager and apply log level
 */
async function initializeSettings() {
    logger_1.logger.info("Initializing settings manager...");
    await settingsManager_1.settingsManager.initialize();
    settingsManager_1.settingsManager.startAutoRefresh(5 * 60 * 1000); // Refresh every 5 minutes
    logger_1.logger.info("✅ Settings manager initialized");
    // Initialize role cache (custom roles system)
    const { roleCache } = await Promise.resolve().then(() => __importStar(require("./services/roleService")));
    await roleCache.initialize();
    roleCache.startAutoRefresh(5 * 60 * 1000); // Refresh every 5 minutes
    logger_1.logger.info("✅ Role cache initialized");
    // Initialize recipient cache invalidation bus (cross-process invalidation via Redis pub/sub)
    const { initializeRecipientCacheBus } = await Promise.resolve().then(() => __importStar(require("./services/user/recipientCacheBus")));
    const { applyRecipientCacheInvalidationMessage } = await Promise.resolve().then(() => __importStar(require("./services/user/recipientFilter")));
    await initializeRecipientCacheBus(applyRecipientCacheInvalidationMessage);
    logger_1.logger.info("✅ Recipient cache bus initialized");
    // Initialize federation cache (lobby federation system)
    if (settingsManager_1.settingsManager.isDashboardConnected()) {
        const { refreshFederationInfo, startFederationRefresh } = await Promise.resolve().then(() => __importStar(require("./services/federationService")));
        await refreshFederationInfo();
        startFederationRefresh(5 * 60 * 1000); // Refresh every 5 minutes
        logger_1.logger.info("✅ Federation cache initialized");
    }
    // Apply log level from settings
    const logLevel = settingsManager_1.settingsManager.getLogLevel();
    (0, logger_1.setLogLevel)(logLevel);
    logger_1.logger.info(`Log level set to: ${logLevel}`);
    // Seed notification topics if topics are already enabled (handles upgrade / restart)
    if (settingsManager_1.settingsManager.getTopicsEnabled()) {
        try {
            const { seedNotificationTopics } = await Promise.resolve().then(() => __importStar(require("./services/topicService")));
            const seeded = await seedNotificationTopics();
            if (seeded.length > 0) {
                logger_1.logger.info(`✅ Auto-seeded ${seeded.length} notification topics: ${seeded.map((t) => t.name).join(", ")}`);
                // Queue sync so the new topics get created in users' private chats
                const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../queue")));
                await enqueueAdminOpsJob({
                    adminUserId: 0,
                    adminChatId: 0,
                    adminAlias: "System",
                    operation: "syncTopics",
                    data: { topicIds: seeded.map((t) => t.id) },
                    createdAt: Date.now(),
                });
                logger_1.logger.info(`✅ Queued sync for seeded notification topics`);
            }
        }
        catch (err) {
            logger_1.logger.warn("Failed to seed notification topics on startup", {
                error: err.message,
            });
        }
    }
}
/**
 * Configure bot to skip pending updates from Telegram
 */
async function clearPendingUpdates(bot) {
    if (!config_1.config.skipPendingUpdatesOnRestart) {
        return;
    }
    logger_1.logger.info("🗑️  Deleting all pending updates...");
    try {
        const botInfo = await bot.api.getMe();
        logger_1.logger.info(`Bot username: @${botInfo.username}`);
        await bot.api.deleteWebhook({ drop_pending_updates: true });
        logger_1.logger.info("✅ Successfully deleted all pending updates from Telegram servers");
    }
    catch (error) {
        logger_1.logger.error("Failed to delete pending updates", { error });
        await (0, auditLog_1.logCriticalError)("Failed to delete pending updates on restart", {
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
    }
}
/**
 * Launch the bot with configured update types
 */
async function launchBot(bot) {
    const allowedUpdates = [
        "message",
        "edited_message",
        "callback_query",
        "poll",
        "poll_answer",
        "pre_checkout_query",
        "message_reaction",
    ];
    logger_1.logger.info(`📋 Configuring allowed updates: ${allowedUpdates.join(", ")}`);
    // Force Telegram to refresh allowed_updates configuration
    try {
        logger_1.logger.info("🔄 Forcing Telegram to refresh allowed updates configuration...");
        await bot.api.raw.getUpdates({
            offset: -1,
            limit: 1,
            allowed_updates: [...allowedUpdates],
        });
        logger_1.logger.info("✅ Telegram allowed updates refreshed successfully");
    }
    catch (error) {
        logger_1.logger.warn("Failed to refresh allowed updates, continuing anyway", { error });
    }
    bot.start({
        drop_pending_updates: config_1.config.skipPendingUpdatesOnRestart,
        allowed_updates: [...allowedUpdates],
    });
    logger_1.logger.info("✅ Bot started successfully!");
    logger_1.logger.info("💳 Payment updates (pre_checkout_query) are now enabled");
    if (config_1.config.skipPendingUpdatesOnRestart) {
        logger_1.logger.info("⏭️  All pending updates from previous session have been deleted (SKIP_PENDING_UPDATES_ON_RESTART=true)");
    }
}
/**
 * Main function to start the bot
 */
async function main() {
    setupProcessErrorHandlers();
    logStartupInfo();
    try {
        // Initialize core services
        await validateDatabaseConnection();
        await (0, queueConfig_1.waitForRedis)();
        await initializeSettings();
        // Create and configure bot
        const bot = (0, setup_1.createBot)();
        // Register additional handlers
        (0, payments_1.registerPaymentHandlers)(bot);
        (0, shutdown_1.registerShutdownHandlers)(bot);
        // Set bot instances for various services
        (0, auditLog_1.setAuditBotInstance)(bot);
        (0, api_1.setDashboardBot)(bot);
        (0, jobs_1.setJobsBotInstance)(bot);
        (0, maintenanceService_1.setMaintenanceTelegramInstance)(bot.api);
        (0, dashboardService_1.setDashboardBotInstance)(bot);
        // Clear queues if configured
        if (config_1.config.clearQueuesOnRestart) {
            await (0, setup_1.clearAllQueues)();
            logger_1.logger.info("⚠️ CLEAR_QUEUES_ON_RESTART is enabled - all queues have been cleared");
        }
        // Start monitoring and scheduled jobs
        (0, db_1.startPoolMonitoring)(5 * 60 * 1000); // Check every 5 minutes
        (0, jobs_1.setupScheduledJobs)();
        // Clear pending updates if configured
        await clearPendingUpdates(bot);
        // Launch bot
        await launchBot(bot);
        // Start dashboard/health check server
        (0, api_1.startDashboardServer)(config_1.config.healthCheckPort);
        // Warn if legacy Bull Board is enabled
        if (config_1.config.bullBoardEnabled) {
            logger_1.logger.warn("[DEPRECATED] Per-instance Bull Board is deprecated. " +
                "Use standalone Bull Board (BULL_BOARD_STANDALONE_ENABLED=true) instead. " +
                "Start standalone Bull Board with: npm run start:bullboard or pm2 start ecosystem.config.cjs --only NutHouse-bullboard");
            try {
                await (0, bullBoard_1.startBullBoard)();
            }
            catch (error) {
                logger_1.logger.error(`Failed to start legacy Bull Board dashboard: ${error instanceof Error ? error.message : String(error)}`, { error });
            }
        }
        logger_1.logger.info("Press Ctrl+C to stop");
        // Log startup events
        await (0, auditLog_1.auditSystemEvent)("Bot Started", `${config_1.config.lobbyName} bot is now online`);
        const { version } = await Promise.resolve().then(() => __importStar(require("../../package.json")));
        await (0, auditLog_1.logBotStartup)(version);
    }
    catch (error) {
        logger_1.logger.error("Failed to start bot", { error });
        process.exit(1);
    }
}
// Start the bot if this is the main module
if (require.main === module) {
    main();
}
