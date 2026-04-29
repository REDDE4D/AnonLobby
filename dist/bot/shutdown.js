"use strict";
/**
 * Shutdown Handlers
 * Graceful shutdown logic for SIGINT and SIGTERM signals
 */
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
exports.registerShutdownHandlers = registerShutdownHandlers;
const logger_1 = require("../utils/logger");
const auditLog_1 = require("../utils/auditLog");
const db_1 = require("../db");
const api_1 = require("../api");
const bullBoard_1 = require("../queue/bullBoard");
const settingsManager_1 = require("../utils/settingsManager");
const redisLock_1 = require("../utils/redisLock");
const blockedUsersCache_1 = require("../utils/blockedUsersCache");
const messageMappingCache_1 = require("../utils/messageMappingCache");
/**
 * Register graceful shutdown handlers for process signals
 *
 * @param bot - The Telegraf bot instance
 */
function registerShutdownHandlers(bot) {
    // Graceful shutdown on SIGINT (Ctrl+C)
    process.once("SIGINT", async () => {
        logger_1.logger.info("SIGINT received, shutting down gracefully...");
        try {
            (0, db_1.stopPoolMonitoring)();
            settingsManager_1.settingsManager.stopAutoRefresh();
            await (0, api_1.stopDashboardServer)();
            await (0, bullBoard_1.stopBullBoard)();
            await (0, auditLog_1.logBotShutdown)("Manual restart or Ctrl+C");
            bot.stop();
            // Close Redis clients before database pool
            await (0, redisLock_1.closeLockClient)();
            await (0, blockedUsersCache_1.closeBlockedCacheClient)();
            await (0, messageMappingCache_1.closeMappingCacheClient)();
            const { shutdownRecipientCacheBus } = await Promise.resolve().then(() => __importStar(require("./services/user/recipientCacheBus")));
            await shutdownRecipientCacheBus();
            await (0, db_1.closePool)();
            process.exit(0);
        }
        catch (error) {
            logger_1.logger.error("Error during SIGINT shutdown", { error });
            process.exit(1);
        }
    });
    // Graceful shutdown on SIGTERM (system shutdown/deployment)
    process.once("SIGTERM", async () => {
        logger_1.logger.info("SIGTERM received, shutting down gracefully...");
        try {
            (0, db_1.stopPoolMonitoring)();
            settingsManager_1.settingsManager.stopAutoRefresh();
            await (0, api_1.stopDashboardServer)();
            await (0, bullBoard_1.stopBullBoard)();
            await (0, auditLog_1.logBotShutdown)("System shutdown or deployment");
            bot.stop();
            // Close Redis clients before database pool
            await (0, redisLock_1.closeLockClient)();
            await (0, blockedUsersCache_1.closeBlockedCacheClient)();
            await (0, messageMappingCache_1.closeMappingCacheClient)();
            const { shutdownRecipientCacheBus } = await Promise.resolve().then(() => __importStar(require("./services/user/recipientCacheBus")));
            await shutdownRecipientCacheBus();
            await (0, db_1.closePool)();
            process.exit(0);
        }
        catch (error) {
            logger_1.logger.error("Error during SIGTERM shutdown", { error });
            process.exit(1);
        }
    });
}
