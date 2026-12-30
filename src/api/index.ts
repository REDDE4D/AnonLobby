// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard API Server
 * Express-based API server that serves both the health check endpoint
 * and the dashboard API routes.
 *
 * Also provides WebSocket (Socket.IO) support for real-time dashboard updates.
 */

import express, { Express, Request, Response, NextFunction } from "express";
import { createServer, Server as HttpServer } from "http";
import cors from "cors";
import cookieParser from "cookie-parser";
import path from "path";
import { Bot } from "grammy";
import { pool } from "../db";
import { logger } from "../utils/logger";
import { config } from "../utils/config";
import * as dynamicSettings from "../utils/dynamicSettings";
import {
  initializeEventBus,
  shutdownEventBus,
  initializeSocketServer,
  shutdownSocketServer,
} from "../events";

// Import API routes
import authRoutes from "./routes/authRoutes";
import userRoutes from "./routes/users";
import statsRoutes from "./routes/statsRoutes";
import settingsRoutes from "./routes/settingsRoutes";
import moderationRoutes from "./routes/moderation";
import systemRoutes from "./routes/systemRoutes";
import registrationRoutes from "./routes/registrationRoutes";
import dashboardStatsRoutes from "./routes/dashboardStatsRoutes";
import analyticsRoutes from "./routes/analyticsRoutes";
import rulesRoutes from "./routes/rulesRoutes";
import roleRoutes from "./routes/roleRoutes";
import voucherRoutes from "./routes/voucherRoutes";
import purchaseRoutes from "./routes/purchaseRoutes";
import topicRoutes from "./routes/topicRoutes";
import federationRoutes from "./routes/federationRoutes";
import appealsRoutes from "./routes/appealsRoutes";

interface HealthStatus {
  status: "healthy" | "unhealthy";
  timestamp: string;
  uptime: number;
  database: "ok" | "error";
  telegram: "ok" | "error" | "unknown";
  version: string;
}

let app: Express | null = null;
let httpServer: HttpServer | null = null;
let telegramBot: Bot | null = null;

/**
 * Set the bot instance for health checks and API operations
 */
export function setDashboardBot(bot: Bot): void {
  telegramBot = bot;
}

/**
 * Get the bot instance for API operations
 */
export function getDashboardBot(): Bot | null {
  return telegramBot;
}

/**
 * Check database connectivity
 */
async function checkDatabase(): Promise<boolean> {
  try {
    const result = await pool.query("SELECT 1 as health");
    return result.rows.length > 0 && result.rows[0].health === 1;
  } catch (error) {
    logger.error("Health check database error:", error);
    return false;
  }
}

/**
 * Check Telegram bot connectivity
 */
async function checkTelegram(): Promise<boolean> {
  if (!telegramBot) {
    return false;
  }

  try {
    await telegramBot.api.getMe();
    return true;
  } catch (error) {
    logger.error("Health check Telegram error:", error);
    return false;
  }
}

/**
 * Get current health status
 */
async function getHealthStatus(): Promise<HealthStatus> {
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
function createApp(): Express {
  const expressApp = express();

  // CORS configuration
  // - Dev: allow local dashboards.
  // - Prod: explicit allowlist from ALLOWED_ORIGINS, or false (same-origin only) if unset.
  const corsOrigin =
    config.nodeEnv === "development"
      ? ["http://localhost:5173", "http://localhost:3000"]
      : config.allowedOrigins.length > 0
      ? config.allowedOrigins
      : false;
  expressApp.use(
    cors({
      origin: corsOrigin,
      credentials: true,
    })
  );

  // Body parsers
  expressApp.use(express.json());
  expressApp.use(express.urlencoded({ extended: true }));

  // Cookie parser with secret for signed cookies
  expressApp.use(cookieParser(config.dashboardJwtSecret || "default-secret"));

  // Health check endpoint (backward compatible)
  expressApp.get("/health", async (_req: Request, res: Response) => {
    try {
      const health = await getHealthStatus();
      const statusCode = health.status === "healthy" ? 200 : 503;
      res.status(statusCode).json(health);
    } catch (error) {
      logger.error("Health check endpoint error:", error);
      res.status(500).json({
        status: "unhealthy",
        error: "Internal server error",
      });
    }
  });

  // API routes
  expressApp.use("/api/auth", authRoutes);
  expressApp.use("/api/users", userRoutes);
  expressApp.use("/api/stats", statsRoutes);
  expressApp.use("/api/settings", settingsRoutes);
  expressApp.use("/api/moderation", moderationRoutes);
  expressApp.use("/api/system", systemRoutes);
  expressApp.use("/api/register", registrationRoutes);
  expressApp.use("/api/dashboard", dashboardStatsRoutes);
  expressApp.use("/api/analytics", analyticsRoutes);
  expressApp.use("/api/rules", rulesRoutes);
  expressApp.use("/api/roles", roleRoutes);
  expressApp.use("/api/vouchers", voucherRoutes);
  expressApp.use("/api/purchases", purchaseRoutes);
  expressApp.use("/api/topics", topicRoutes);
  expressApp.use("/api/federation", federationRoutes);
  expressApp.use("/api/appeals", appealsRoutes);

  // Serve static dashboard files in production
  if (config.nodeEnv === "production" && dynamicSettings.getDashboardEnabled()) {
    // Path from dist/api/index.js to dist/dashboard/
    const dashboardPath = path.join(__dirname, "../dashboard");

    logger.info(`Serving dashboard from: ${dashboardPath}`);
    expressApp.use(express.static(dashboardPath));

    // SPA fallback - serve index.html for non-API routes
    expressApp.get(/^\//, (req: Request, res: Response, next: NextFunction) => {
      // Skip API routes
      if (req.path.startsWith("/api") || req.path === "/health") {
        return next();
      }
      res.sendFile(path.join(dashboardPath, "index.html"));
    });
  }

  // Error handling middleware
  expressApp.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    logger.error("API error:", err);
    res.status(500).json({
      error: "Internal server error",
      message: config.nodeEnv === "development" ? err.message : undefined,
    });
  });

  return expressApp;
}

/**
 * Start the dashboard/health check server
 * @param port - Port to listen on (default: 3000)
 */
export async function startDashboardServer(port: number = 3000): Promise<void> {
  if (httpServer) {
    logger.warn("Dashboard server already running");
    return;
  }

  app = createApp();

  // Create HTTP server wrapping Express app (needed for Socket.IO)
  httpServer = createServer(app);

  // Initialize recipient cache invalidation bus (cross-process invalidation via Redis pub/sub).
  // The API server shares the in-process recipientCache module with the bot, and many API
  // routes call invalidateRecipientCache() when moderation actions happen — we want those
  // calls to reach the bot + relay worker processes too.
  try {
    const { initializeRecipientCacheBus } = await import(
      "../bot/services/user/recipientCacheBus"
    );
    const { applyRecipientCacheInvalidationMessage } = await import(
      "../bot/services/user/recipientFilter"
    );
    await initializeRecipientCacheBus(applyRecipientCacheInvalidationMessage);
    logger.info("Recipient cache bus initialized");
  } catch (error) {
    logger.error("Failed to initialize recipient cache bus:", {
      error: error instanceof Error ? error.message : error,
    });
  }

  // Initialize WebSocket support if enabled
  if (dynamicSettings.getDashboardEnabled() && config.websocketEnabled) {
    try {
      // Initialize event bus (Redis pub/sub)
      await initializeEventBus();

      // Initialize Socket.IO server
      initializeSocketServer(httpServer);

      logger.info("WebSocket support enabled for real-time dashboard updates");
    } catch (error) {
      logger.error("Failed to initialize WebSocket support:", {
        error: error instanceof Error ? error.message : error,
      });
      // Continue without WebSocket support
    }
  }

  httpServer.listen(port, () => {
    logger.info(`Dashboard server listening on port ${port}`);
    logger.info(`Health check endpoint: http://localhost:${port}/health`);
    if (dynamicSettings.getDashboardEnabled()) {
      logger.info(`Dashboard API available at: http://localhost:${port}/api`);
      if (config.websocketEnabled) {
        logger.info(`WebSocket endpoint: ws://localhost:${port}`);
      }
    }
  });

  httpServer.on("error", (error: Error) => {
    logger.error("Dashboard server error:", error);
  });
}

/**
 * Stop the dashboard server
 */
export async function stopDashboardServer(): Promise<void> {
  if (!httpServer) {
    return;
  }

  // Shutdown WebSocket components if they were initialized
  try {
    await shutdownSocketServer();
    await shutdownEventBus();
  } catch (error) {
    logger.error("Error shutting down WebSocket components:", {
      error: error instanceof Error ? error.message : error,
    });
  }

  // Shutdown recipient cache invalidation bus
  try {
    const { shutdownRecipientCacheBus } = await import(
      "../bot/services/user/recipientCacheBus"
    );
    await shutdownRecipientCacheBus();
  } catch (error) {
    logger.error("Error shutting down recipient cache bus:", {
      error: error instanceof Error ? error.message : error,
    });
  }

  return new Promise((resolve, reject) => {
    httpServer!.close((err) => {
      if (err) {
        logger.error("Error stopping dashboard server:", err);
        reject(err);
      } else {
        logger.info("Dashboard server stopped");
        httpServer = null;
        app = null;
        resolve();
      }
    });
  });
}

// Re-export for backward compatibility with existing health check imports
export {
  startDashboardServer as startHealthCheckServer,
  stopDashboardServer as stopHealthCheckServer,
  setDashboardBot as setHealthCheckBot,
};
