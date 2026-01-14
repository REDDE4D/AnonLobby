/**
 * Auto-Scaler Entry Point
 *
 * Standalone Node.js process that monitors queue metrics and dynamically scales
 * worker processes using PM2's programmatic API. This allows the bot to automatically
 * respond to traffic bursts by spawning additional workers and scale down during
 * idle periods to conserve resources.
 *
 * Start with: npm run start:autoscaler (production) or npm run dev:autoscaler (development)
 */

import { pm2Manager } from "./autoScaler/pm2Manager";
import { SafetyManager } from "./autoScaler/safetyManager";
import { collectQueueMetrics, formatMetrics } from "./autoScaler/metricsCollector";
import {
  evaluateScaling,
  calculateTargetWorkers,
  isIdle,
} from "./autoScaler/scalingEvaluator";
import { config } from "../utils/config";
import { logger } from "../utils/logger";
import { closePool } from "../db/pool";
import { settingsManager } from "../utils/settingsManager";

/**
 * Auto-Scaler class
 */
class AutoScaler {
  private safetyManager: SafetyManager;
  private monitorInterval: NodeJS.Timeout | null = null;
  private isShuttingDown: boolean = false;

  constructor() {
    this.safetyManager = new SafetyManager();
  }

  /**
   * Start the auto-scaler
   */
  async start(): Promise<void> {
    logger.info("[AUTOSCALER] Starting auto-scaler...");

    // Check if auto-scaling is enabled
    if (!config.autoscalerEnabled) {
      logger.warn(
        "[AUTOSCALER] Auto-scaling is disabled. Set AUTOSCALER_ENABLED=true to enable."
      );
      process.exit(0);
    }

    try {
      // Initialize settings manager
      logger.info("[AUTOSCALER] Initializing settings manager...");
      await settingsManager.initialize();

      // Apply log level from settings
      const logLevel = settingsManager.getLogLevel();
      logger.level = logLevel;
      logger.info(`[AUTOSCALER] Log level set to: ${logLevel}`);

      // Connect to PM2
      logger.info("[AUTOSCALER] Connecting to PM2...");
      await pm2Manager.connect();

      // Log initial configuration
      logger.info("[AUTOSCALER] Configuration", {
        monitorIntervalMs: config.autoscalerMonitorIntervalMs,
        minWorkers: config.autoscalerMinWorkers,
        maxWorkers: config.autoscalerMaxWorkers,
        baselineWorkers: config.autoscalerBaselineWorkers,
        scaleUpThresholds: {
          waitingJobs: config.autoscalerScaleUpWaitingJobs,
          maxWaitSeconds: config.autoscalerScaleUpMaxWaitSeconds,
          utilization: `${(config.autoscalerScaleUpUtilization * 100).toFixed(1)}%`,
        },
        scaleDownThresholds: {
          waitingJobs: config.autoscalerScaleDownWaitingJobs,
          utilization: `${(config.autoscalerScaleDownUtilization * 100).toFixed(1)}%`,
          idleSeconds: config.autoscalerScaleDownIdleSeconds,
        },
        scalingBehavior: {
          scaleUpBy: config.autoscalerScaleUpBy,
          scaleDownBy: config.autoscalerScaleDownBy,
          scaleUpCooldownSeconds: config.autoscalerScaleUpCooldownSeconds,
          scaleDownCooldownSeconds: config.autoscalerScaleDownCooldownSeconds,
        },
      });

      // Get initial worker count
      const initialWorkers = await pm2Manager.getCurrentWorkerCount();
      logger.info(`[AUTOSCALER] Initial worker count: ${initialWorkers}`);

      // Check if we need to adjust to max workers
      if (initialWorkers > config.autoscalerMaxWorkers) {
        logger.warn(
          `[AUTOSCALER] Current worker count (${initialWorkers}) exceeds max (${config.autoscalerMaxWorkers}). Scaling down...`
        );
        await pm2Manager.scaleWorkers(config.autoscalerMaxWorkers);
      }

      // Start monitoring loop
      logger.info(
        `[AUTOSCALER] Starting monitoring loop (interval: ${config.autoscalerMonitorIntervalMs}ms)`
      );
      this.monitorInterval = setInterval(() => {
        this.monitorAndScale().catch((error) => {
          logger.error("[AUTOSCALER] Error in monitoring loop", { error });
        });
      }, config.autoscalerMonitorIntervalMs);

      // Run first check immediately
      await this.monitorAndScale();

      logger.info("[AUTOSCALER] Auto-scaler started successfully");
    } catch (error) {
      logger.error("[AUTOSCALER] Failed to start auto-scaler", { error });
      await this.shutdown("STARTUP_ERROR");
      process.exit(1);
    }
  }

  /**
   * Monitor queue metrics and scale workers if needed
   */
  private async monitorAndScale(): Promise<void> {
    if (this.isShuttingDown) {
      return;
    }

    try {
      // Check if paused
      if (this.safetyManager.isPausedNow()) {
        logger.debug("[AUTOSCALER] Auto-scaler is paused, skipping check");
        return;
      }

      // Get current worker count
      const currentWorkers = await pm2Manager.getCurrentWorkerCount();

      // Collect queue metrics
      const metrics = await collectQueueMetrics(currentWorkers);

      // Track idle state
      const idleNow = isIdle(metrics);
      const idleForSeconds = this.safetyManager.trackIdleState(idleNow);

      // Log metrics at debug level
      logger.debug(`[AUTOSCALER] Current metrics: ${formatMetrics(metrics)}`, {
        workers: currentWorkers,
        idleForSeconds,
      });

      // Evaluate scaling decision
      const decision = evaluateScaling(metrics, currentWorkers, idleForSeconds);

      // Check if scaling is allowed
      const safetyCheck = this.safetyManager.canScale(decision, currentWorkers);

      if (decision.action !== "none") {
        if (safetyCheck.allowed) {
          // Execute scaling
          const targetWorkers = calculateTargetWorkers(currentWorkers, decision);

          logger.info(
            `[AUTOSCALER] Executing scaling: ${decision.action} from ${currentWorkers} to ${targetWorkers} workers`,
            {
              reason: decision.reason,
              metrics: formatMetrics(metrics),
            }
          );

          await pm2Manager.scaleWorkers(targetWorkers);

          // Record successful scaling
          this.safetyManager.recordScaling(decision, targetWorkers);

          // Notify admin (fire-and-forget)
          this.notifyAdmin(
            `🔄 Auto-scaler ${decision.action === "scale_up" ? "scaled UP" : "scaled DOWN"}: ` +
              `${currentWorkers} → ${targetWorkers} workers\n` +
              `Reason: ${decision.reason}`
          ).catch((error) => {
            logger.error("[AUTOSCALER] Failed to notify admin", { error });
          });
        } else {
          logger.warn(`[AUTOSCALER] Scaling blocked: ${safetyCheck.reason}`, {
            decision: decision.action,
            reason: decision.reason,
          });
        }
      }
    } catch (error) {
      logger.error("[AUTOSCALER] Error in monitor and scale cycle", {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });

      // Record error and check if we should pause
      const shouldPause = this.safetyManager.recordError(
        error instanceof Error ? error : new Error(String(error))
      );

      if (shouldPause) {
        // Notify admin about pause
        this.notifyAdmin(
          "⚠️ Auto-scaler has been paused due to repeated errors. Check logs for details."
        ).catch((notifyError) => {
          logger.error("[AUTOSCALER] Failed to notify admin about pause", {
            error: notifyError,
          });
        });
      }
    }
  }

  /**
   * Send notification to admin group
   *
   * @param message - Message to send
   */
  private async notifyAdmin(message: string): Promise<void> {
    try {
      // Lazy load to avoid circular dependencies
      const { sendAuditLog } = await import("../utils/auditLog");
      await sendAuditLog(message);
    } catch (error) {
      // Don't let notification errors crash the auto-scaler
      logger.error("[AUTOSCALER] Failed to send admin notification", {
        error,
        message,
      });
    }
  }

  /**
   * Gracefully shutdown the auto-scaler
   *
   * @param signal - Signal that triggered shutdown
   */
  async shutdown(signal: string): Promise<void> {
    if (this.isShuttingDown) {
      logger.warn(`[AUTOSCALER] Already shutting down, ignoring ${signal}`);
      return;
    }

    this.isShuttingDown = true;
    logger.info(`[AUTOSCALER] Received ${signal}, starting graceful shutdown...`);

    try {
      // Stop monitoring loop
      if (this.monitorInterval) {
        clearInterval(this.monitorInterval);
        this.monitorInterval = null;
        logger.info("[AUTOSCALER] Monitoring loop stopped");
      }

      // Stop settings auto-refresh
      logger.info("[AUTOSCALER] Stopping settings auto-refresh...");
      if (typeof (settingsManager as any).stop === "function") {
        await (settingsManager as any).stop();
      }

      // Disconnect from PM2
      logger.info("[AUTOSCALER] Disconnecting from PM2...");
      await pm2Manager.disconnect();

      // Close database pool
      logger.info("[AUTOSCALER] Closing database pool...");
      await closePool();

      logger.info("[AUTOSCALER] Graceful shutdown complete");
      process.exit(0);
    } catch (error) {
      logger.error("[AUTOSCALER] Error during shutdown", { error });
      process.exit(1);
    }
  }
}

/**
 * Handle uncaught errors
 */
process.on("unhandledRejection", (reason, promise) => {
  logger.error("[AUTOSCALER] Unhandled Rejection", {
    reason,
    promise,
  });
});

process.on("uncaughtException", (error) => {
  logger.error(`[AUTOSCALER] Uncaught Exception: ${error.message}`, {
    error,
    stack: error.stack,
  });
  // Exit on uncaught exception (let process manager restart)
  process.exit(1);
});

/**
 * Handle shutdown signals
 */
const autoScaler = new AutoScaler();

process.on("SIGINT", () => autoScaler.shutdown("SIGINT"));
process.on("SIGTERM", () => autoScaler.shutdown("SIGTERM"));

/**
 * Start the auto-scaler
 */
autoScaler.start().catch((error) => {
  logger.error(`[AUTOSCALER] Fatal error starting auto-scaler: ${error.message}`, {
    error,
  });
  process.exit(1);
});
