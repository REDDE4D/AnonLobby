"use strict";
/**
 * Dashboard API Server
 * Express-based API server that serves both the health check endpoint
 * and the dashboard API routes.
 *
 * Also provides WebSocket (Socket.IO) support for real-time dashboard updates.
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setDashboardBot = setDashboardBot;
exports.setHealthCheckBot = setDashboardBot;
exports.getDashboardBot = getDashboardBot;
exports.startDashboardServer = startDashboardServer;
exports.startHealthCheckServer = startDashboardServer;
exports.stopDashboardServer = stopDashboardServer;
exports.stopHealthCheckServer = stopDashboardServer;
const express_1 = __importDefault(require("express"));
const http_1 = require("http");
const cors_1 = __importDefault(require("cors"));
const cookie_parser_1 = __importDefault(require("cookie-parser"));
const path_1 = __importDefault(require("path"));
const db_1 = require("../db");
const logger_1 = require("../utils/logger");
const config_1 = require("../utils/config");
const events_1 = require("../events");
// Import API routes
const authRoutes_1 = __importDefault(require("./routes/authRoutes"));
const users_1 = __importDefault(require("./routes/users"));
const statsRoutes_1 = __importDefault(require("./routes/statsRoutes"));
const settingsRoutes_1 = __importDefault(require("./routes/settingsRoutes"));
const moderation_1 = __importDefault(require("./routes/moderation"));
const systemRoutes_1 = __importDefault(require("./routes/systemRoutes"));
const registrationRoutes_1 = __importDefault(require("./routes/registrationRoutes"));
const dashboardStatsRoutes_1 = __importDefault(require("./routes/dashboardStatsRoutes"));
const analyticsRoutes_1 = __importDefault(require("./routes/analyticsRoutes"));
const rulesRoutes_1 = __importDefault(require("./routes/rulesRoutes"));
const roleRoutes_1 = __importDefault(require("./routes/roleRoutes"));
const voucherRoutes_1 = __importDefault(require("./routes/voucherRoutes"));
const purchaseRoutes_1 = __importDefault(require("./routes/purchaseRoutes"));
const topicRoutes_1 = __importDefault(require("./routes/topicRoutes"));
const federationRoutes_1 = __importDefault(require("./routes/federationRoutes"));
let app = null;
let httpServer = null;
let telegramBot = null;
/**
 * Set the bot instance for health checks and API operations
 */
function setDashboardBot(bot) {
    telegramBot = bot;
}
/**
 * Get the bot instance for API operations
 */
function getDashboardBot() {
    return telegramBot;
}
/**
 * Check database connectivity
 */
async function checkDatabase() {
    try {
        const result = await db_1.pool.query("SELECT 1 as health");
        return result.rows.length > 0 && result.rows[0].health === 1;
    }
    catch (error) {
        logger_1.logger.error("Health check database error:", error);
        return false;
    }
}
/**
 * Check Telegram bot connectivity
 */
async function checkTelegram() {
    if (!telegramBot) {
        return false;
    }
    try {
        await telegramBot.api.getMe();
        return true;
    }
    catch (error) {
        logger_1.logger.error("Health check Telegram error:", error);
        return false;
    }
}
/**
 * Get current health status
 */
async function getHealthStatus() {
    const [dbHealthy, telegramHealthy] = await Promise.all([
        checkDatabase(),
        checkTelegram(),
    ]);
    const isHealthy = dbHealthy && telegramHealthy;
    return {
        status: isHealthy ? "healthy" : "unhealthy",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        database: dbHealthy ? "ok" : "error",
        telegram: telegramBot ? (telegramHealthy ? "ok" : "error") : "unknown",
        version: process.env.npm_package_version || "unknown",
    };
}
/**
 * Create and configure the Express application
 */
function createApp() {
    const expressApp = (0, express_1.default)();
    // CORS configuration
    // - Dev: allow local dashboards.
    // - Prod: explicit allowlist from ALLOWED_ORIGINS, or false (same-origin only) if unset.
    const corsOrigin = config_1.config.nodeEnv === "development"
        ? ["http://localhost:5173", "http://localhost:3000"]
        : config_1.config.allowedOrigins.length > 0
            ? config_1.config.allowedOrigins
            : false;
    expressApp.use((0, cors_1.default)({
        origin: corsOrigin,
        credentials: true,
    }));
    // Body parsers
    expressApp.use(express_1.default.json());
    expressApp.use(express_1.default.urlencoded({ extended: true }));
    // Cookie parser with secret for signed cookies
    expressApp.use((0, cookie_parser_1.default)(config_1.config.dashboardJwtSecret || "default-secret"));
    // Health check endpoint (backward compatible)
    expressApp.get("/health", async (_req, res) => {
        try {
            const health = await getHealthStatus();
            const statusCode = health.status === "healthy" ? 200 : 503;
            res.status(statusCode).json(health);
        }
        catch (error) {
            logger_1.logger.error("Health check endpoint error:", error);
            res.status(500).json({
                status: "unhealthy",
                error: "Internal server error",
            });
        }
    });
    // API routes
    expressApp.use("/api/auth", authRoutes_1.default);
    expressApp.use("/api/users", users_1.default);
    expressApp.use("/api/stats", statsRoutes_1.default);
    expressApp.use("/api/settings", settingsRoutes_1.default);
    expressApp.use("/api/moderation", moderation_1.default);
    expressApp.use("/api/system", systemRoutes_1.default);
    expressApp.use("/api/register", registrationRoutes_1.default);
    expressApp.use("/api/dashboard", dashboardStatsRoutes_1.default);
    expressApp.use("/api/analytics", analyticsRoutes_1.default);
    expressApp.use("/api/rules", rulesRoutes_1.default);
    expressApp.use("/api/roles", roleRoutes_1.default);
    expressApp.use("/api/vouchers", voucherRoutes_1.default);
    expressApp.use("/api/purchases", purchaseRoutes_1.default);
    expressApp.use("/api/topics", topicRoutes_1.default);
    expressApp.use("/api/federation", federationRoutes_1.default);
    // Serve static dashboard files in production
    if (config_1.config.nodeEnv === "production" && config_1.config.dashboardEnabled) {
        // Path from dist/api/index.js to dist/dashboard/
        const dashboardPath = path_1.default.join(__dirname, "../dashboard");
        logger_1.logger.info(`Serving dashboard from: ${dashboardPath}`);
        expressApp.use(express_1.default.static(dashboardPath));
        // SPA fallback - serve index.html for non-API routes
        expressApp.get("*", (req, res, next) => {
            // Skip API routes
            if (req.path.startsWith("/api") || req.path === "/health") {
                return next();
            }
            res.sendFile(path_1.default.join(dashboardPath, "index.html"));
        });
    }
    // Error handling middleware
    expressApp.use((err, _req, res, _next) => {
        logger_1.logger.error("API error:", err);
        res.status(500).json({
            error: "Internal server error",
            message: config_1.config.nodeEnv === "development" ? err.message : undefined,
        });
    });
    return expressApp;
}
/**
 * Start the dashboard/health check server
 * @param port - Port to listen on (default: 3000)
 */
async function startDashboardServer(port = 3000) {
    if (httpServer) {
        logger_1.logger.warn("Dashboard server already running");
        return;
    }
    app = createApp();
    // Create HTTP server wrapping Express app (needed for Socket.IO)
    httpServer = (0, http_1.createServer)(app);
    // Initialize recipient cache invalidation bus (cross-process invalidation via Redis pub/sub).
    // The API server shares the in-process recipientCache module with the bot, and many API
    // routes call invalidateRecipientCache() when moderation actions happen — we want those
    // calls to reach the bot + relay worker processes too.
    try {
        const { initializeRecipientCacheBus } = await Promise.resolve().then(() => __importStar(require("../bot/services/user/recipientCacheBus")));
        const { applyRecipientCacheInvalidationMessage } = await Promise.resolve().then(() => __importStar(require("../bot/services/user/recipientFilter")));
        await initializeRecipientCacheBus(applyRecipientCacheInvalidationMessage);
        logger_1.logger.info("Recipient cache bus initialized");
    }
    catch (error) {
        logger_1.logger.error("Failed to initialize recipient cache bus:", {
            error: error instanceof Error ? error.message : error,
        });
    }
    // Initialize WebSocket support if enabled
    if (config_1.config.dashboardEnabled && config_1.config.websocketEnabled) {
        try {
            // Initialize event bus (Redis pub/sub)
            await (0, events_1.initializeEventBus)();
            // Initialize Socket.IO server
            (0, events_1.initializeSocketServer)(httpServer);
            logger_1.logger.info("WebSocket support enabled for real-time dashboard updates");
        }
        catch (error) {
            logger_1.logger.error("Failed to initialize WebSocket support:", {
                error: error instanceof Error ? error.message : error,
            });
            // Continue without WebSocket support
        }
    }
    httpServer.listen(port, () => {
        logger_1.logger.info(`Dashboard server listening on port ${port}`);
        logger_1.logger.info(`Health check endpoint: http://localhost:${port}/health`);
        if (config_1.config.dashboardEnabled) {
            logger_1.logger.info(`Dashboard API available at: http://localhost:${port}/api`);
            if (config_1.config.websocketEnabled) {
                logger_1.logger.info(`WebSocket endpoint: ws://localhost:${port}`);
            }
        }
    });
    httpServer.on("error", (error) => {
        logger_1.logger.error("Dashboard server error:", error);
    });
}
/**
 * Stop the dashboard server
 */
async function stopDashboardServer() {
    if (!httpServer) {
        return;
    }
    // Shutdown WebSocket components if they were initialized
    try {
        await (0, events_1.shutdownSocketServer)();
        await (0, events_1.shutdownEventBus)();
    }
    catch (error) {
        logger_1.logger.error("Error shutting down WebSocket components:", {
            error: error instanceof Error ? error.message : error,
        });
    }
    // Shutdown recipient cache invalidation bus
    try {
        const { shutdownRecipientCacheBus } = await Promise.resolve().then(() => __importStar(require("../bot/services/user/recipientCacheBus")));
        await shutdownRecipientCacheBus();
    }
    catch (error) {
        logger_1.logger.error("Error shutting down recipient cache bus:", {
            error: error instanceof Error ? error.message : error,
        });
    }
    return new Promise((resolve, reject) => {
        httpServer.close((err) => {
            if (err) {
                logger_1.logger.error("Error stopping dashboard server:", err);
                reject(err);
            }
            else {
                logger_1.logger.info("Dashboard server stopped");
                httpServer = null;
                app = null;
                resolve();
            }
        });
    });
}
