import http from "http";
import { Bot } from "grammy";
import { pool } from "../db";
import { logger } from "./logger";

interface HealthStatus {
  status: "healthy" | "unhealthy";
  timestamp: string;
  uptime: number;
  database: "ok" | "error";
  telegram: "ok" | "error" | "unknown";
  version: string;
}

let server: http.Server | null = null;
let telegramBot: Bot | null = null;

/**
 * Set the bot instance for health checks
 * @param bot - The grammY Bot instance
 */
export function setHealthCheckBot(bot: Bot): void {
  telegramBot = bot;
}

/**
 * Check database connectivity
 * @returns Promise resolving to true if database is healthy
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
 * @returns Promise resolving to true if bot can communicate with Telegram
 */
async function checkTelegram(): Promise<boolean> {
  if (!telegramBot) {
    return false;
  }

  try {
    // Race getMe against a 10s timeout to prevent hanging on slow/unresponsive Telegram API
    const result = await Promise.race([
      telegramBot.api.getMe().then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 10000)),
    ]);
    if (!result) {
      logger.warn("Health check Telegram timeout (10s)");
    }
    return result;
  } catch (error) {
    logger.error(
      "Health check Telegram error:",
      error instanceof Error ? error.message : String(error)
    );
    return false;
  }
}

/**
 * Get current health status
 * @returns Promise resolving to health status object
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
 * Handle HTTP health check requests
 */
async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  // Only respond to /health endpoint
  if (req.url !== "/health") {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
    return;
  }

  // Only accept GET requests
  if (req.method !== "GET") {
    res.writeHead(405, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Method not allowed" }));
    return;
  }

  try {
    const health = await getHealthStatus();
    const statusCode = health.status === "healthy" ? 200 : 503;

    res.writeHead(statusCode, { "Content-Type": "application/json" });
    res.end(JSON.stringify(health, null, 2));
  } catch (error) {
    logger.error("Health check endpoint error:", error);
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "unhealthy",
        error: "Internal server error",
      })
    );
  }
}

/**
 * Start the health check HTTP server
 * @param port - Port to listen on (default: 3000)
 */
export function startHealthCheckServer(port: number = 3000): void {
  if (server) {
    logger.warn("Health check server already running");
    return;
  }

  server = http.createServer(handleRequest);

  server.listen(port, () => {
    logger.info(`Health check server listening on port ${port}`);
    logger.info(`Health check endpoint: http://localhost:${port}/health`);
  });

  server.on("error", (error: Error) => {
    logger.error("Health check server error:", error);
  });
}

/**
 * Stop the health check HTTP server
 */
export async function stopHealthCheckServer(): Promise<void> {
  if (!server) {
    return;
  }

  return new Promise((resolve, reject) => {
    server!.close((err) => {
      if (err) {
        logger.error("Error stopping health check server:", err);
        reject(err);
      } else {
        logger.info("Health check server stopped");
        server = null;
        resolve();
      }
    });
  });
}
