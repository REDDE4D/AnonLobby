/**
 * Safety Manager
 *
 * Manages safety constraints for the auto-scaler including:
 * - Cooldown periods to prevent rapid oscillation
 * - Oscillation detection (ping-pong patterns)
 * - Error tracking and recovery
 * - Pause/resume state management
 */

import { ScalingDecision, ScalingOperation } from "../../utils/autoscalerConfig";
import { config } from "../../utils/config";
import { logger } from "../../utils/logger";

/**
 * Safety Manager class for constraining scaling operations
 */
export class SafetyManager {
  // Cooldown tracking
  private lastScaleUpTime: number = 0;
  private lastScaleDownTime: number = 0;
  private lastIdleStateChange: number = Date.now();
  private wasIdleLastCheck: boolean = false;

  // Oscillation detection
  private scalingHistory: ScalingOperation[] = [];
  private readonly oscillationWindowMs: number = 10 * 60 * 1000; // 10 minutes
  private readonly maxScalingOpsInWindow: number = 10;

  // Error tracking
  private consecutiveErrors: number = 0;
  private readonly maxConsecutiveErrors: number = 5;

  // Pause state
  private isPaused: boolean = false;
  private pauseUntil: number = 0;

  /**
   * Check if a scaling operation can proceed
   *
   * @param decision - Scaling decision to validate
   * @param currentWorkers - Current number of workers
   * @returns Object with allowed flag and optional reason for blocking
   */
  canScale(
    decision: ScalingDecision,
    currentWorkers: number
  ): { allowed: boolean; reason?: string } {
    // Check if paused
    if (this.isPaused) {
      if (Date.now() < this.pauseUntil) {
        const remainingSeconds = Math.ceil((this.pauseUntil - Date.now()) / 1000);
        return {
          allowed: false,
          reason: `Auto-scaler is paused for ${remainingSeconds} more seconds`,
        };
      } else {
        // Pause expired, resume
        this.resume();
      }
    }

    // No action needed
    if (decision.action === "none") {
      return { allowed: true };
    }

    // Check bounds
    if (decision.action === "scale_up" && currentWorkers >= config.autoscalerMaxWorkers) {
      return {
        allowed: false,
        reason: `Already at max workers (${config.autoscalerMaxWorkers})`,
      };
    }

    if (decision.action === "scale_down" && currentWorkers <= config.autoscalerMinWorkers) {
      return {
        allowed: false,
        reason: `Already at min workers (${config.autoscalerMinWorkers})`,
      };
    }

    // Check cooldown periods
    const now = Date.now();

    if (decision.action === "scale_up") {
      const timeSinceLastScaleUp = now - this.lastScaleUpTime;
      const cooldownMs = config.autoscalerScaleUpCooldownSeconds * 1000;

      if (timeSinceLastScaleUp < cooldownMs) {
        const remainingSeconds = Math.ceil((cooldownMs - timeSinceLastScaleUp) / 1000);
        return {
          allowed: false,
          reason: `Scale-up cooldown active (${remainingSeconds}s remaining)`,
        };
      }
    }

    if (decision.action === "scale_down") {
      const timeSinceLastScaleDown = now - this.lastScaleDownTime;
      const cooldownMs = config.autoscalerScaleDownCooldownSeconds * 1000;

      if (timeSinceLastScaleDown < cooldownMs) {
        const remainingSeconds = Math.ceil((cooldownMs - timeSinceLastScaleDown) / 1000);
        return {
          allowed: false,
          reason: `Scale-down cooldown active (${remainingSeconds}s remaining)`,
        };
      }
    }

    // Check for oscillation
    if (this.isOscillating()) {
      logger.error("[SAFETY_MANAGER] Oscillation detected! Auto-pausing for 30 minutes");
      this.pause(30 * 60 * 1000); // 30 minutes
      return {
        allowed: false,
        reason: "Oscillation detected - auto-pausing for 30 minutes",
      };
    }

    return { allowed: true };
  }

  /**
   * Record a successful scaling operation
   *
   * @param decision - Scaling decision that was executed
   * @param newWorkerCount - New worker count after scaling
   */
  recordScaling(decision: ScalingDecision, newWorkerCount: number): void {
    const now = Date.now();

    // Only record actual scaling actions (not "none")
    if (decision.action === "none") {
      return;
    }

    // Update cooldown timers
    if (decision.action === "scale_up") {
      this.lastScaleUpTime = now;
    } else if (decision.action === "scale_down") {
      this.lastScaleDownTime = now;
    }

    // Add to history
    this.scalingHistory.push({
      timestamp: now,
      action: decision.action,
      workerCount: newWorkerCount,
      reason: decision.reason || "unknown",
    });

    // Clean up old history (keep only last 10 minutes)
    this.scalingHistory = this.scalingHistory.filter(
      (op) => now - op.timestamp < this.oscillationWindowMs
    );

    // Reset error counter on success
    this.consecutiveErrors = 0;

    logger.info("[SAFETY_MANAGER] Recorded scaling operation", {
      action: decision.action,
      workerCount: newWorkerCount,
      reason: decision.reason,
      historySize: this.scalingHistory.length,
    });
  }

  /**
   * Record a scaling error
   *
   * @param error - Error that occurred
   * @returns Whether auto-scaler should pause due to errors
   */
  recordError(error: Error): boolean {
    this.consecutiveErrors++;

    logger.error("[SAFETY_MANAGER] Scaling error recorded", {
      error: error.message,
      consecutiveErrors: this.consecutiveErrors,
      maxErrors: this.maxConsecutiveErrors,
    });

    if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
      logger.error(
        `[SAFETY_MANAGER] Max consecutive errors (${this.maxConsecutiveErrors}) reached! Auto-pausing for 1 hour`
      );
      this.pause(60 * 60 * 1000); // 1 hour
      return true;
    }

    return false;
  }

  /**
   * Track idle state changes to calculate idle duration
   *
   * @param isIdleNow - Whether the system is currently idle
   * @returns How long the system has been idle in seconds
   */
  trackIdleState(isIdleNow: boolean): number {
    const now = Date.now();

    // State changed
    if (isIdleNow !== this.wasIdleLastCheck) {
      this.lastIdleStateChange = now;
      this.wasIdleLastCheck = isIdleNow;
    }

    // Calculate idle duration
    if (isIdleNow) {
      const idleForMs = now - this.lastIdleStateChange;
      return Math.floor(idleForMs / 1000); // Convert to seconds
    }

    return 0; // Not idle
  }

  /**
   * Detect oscillation patterns in scaling history
   *
   * @returns True if oscillation detected
   */
  private isOscillating(): boolean {
    const now = Date.now();

    // Get recent operations (last 10 minutes)
    const recentOps = this.scalingHistory.filter(
      (op) => now - op.timestamp < this.oscillationWindowMs
    );

    // Check if we're scaling too frequently
    if (recentOps.length >= this.maxScalingOpsInWindow) {
      logger.warn(
        `[SAFETY_MANAGER] Too many scaling operations: ${recentOps.length} in ${this.oscillationWindowMs / 1000}s`,
        {
          operations: recentOps.map((op) => ({
            action: op.action,
            workers: op.workerCount,
            reason: op.reason,
            ago: Math.floor((now - op.timestamp) / 1000) + "s",
          })),
        }
      );
      return true;
    }

    // Check for ping-pong pattern (up-down-up-down)
    if (recentOps.length >= 4) {
      const last4 = recentOps.slice(-4);
      const isPingPong =
        last4[0].action !== last4[1].action &&
        last4[1].action !== last4[2].action &&
        last4[2].action !== last4[3].action;

      if (isPingPong) {
        logger.warn("[SAFETY_MANAGER] Ping-pong pattern detected in scaling operations", {
          pattern: last4.map((op) => ({
            action: op.action,
            workers: op.workerCount,
            reason: op.reason,
          })),
        });
        return true;
      }
    }

    return false;
  }

  /**
   * Pause the auto-scaler for a specified duration
   *
   * @param durationMs - Pause duration in milliseconds
   */
  pause(durationMs: number): void {
    this.isPaused = true;
    this.pauseUntil = Date.now() + durationMs;

    logger.warn(`[SAFETY_MANAGER] Auto-scaler paused for ${durationMs / 1000}s`, {
      pauseUntil: new Date(this.pauseUntil).toISOString(),
    });
  }

  /**
   * Resume the auto-scaler
   */
  resume(): void {
    this.isPaused = false;
    this.pauseUntil = 0;
    this.consecutiveErrors = 0;

    logger.info("[SAFETY_MANAGER] Auto-scaler resumed");
  }

  /**
   * Check if the auto-scaler is currently paused
   *
   * @returns True if paused
   */
  isPausedNow(): boolean {
    if (this.isPaused && Date.now() >= this.pauseUntil) {
      this.resume();
      return false;
    }
    return this.isPaused;
  }

  /**
   * Get scaling history for debugging
   *
   * @returns Recent scaling operations
   */
  getScalingHistory(): ScalingOperation[] {
    return [...this.scalingHistory];
  }

  /**
   * Get safety manager status
   *
   * @returns Status information
   */
  getStatus(): {
    isPaused: boolean;
    consecutiveErrors: number;
    recentOperations: number;
    timeSinceLastScaleUp: number;
    timeSinceLastScaleDown: number;
  } {
    const now = Date.now();
    return {
      isPaused: this.isPaused,
      consecutiveErrors: this.consecutiveErrors,
      recentOperations: this.scalingHistory.length,
      timeSinceLastScaleUp: Math.floor((now - this.lastScaleUpTime) / 1000),
      timeSinceLastScaleDown: Math.floor((now - this.lastScaleDownTime) / 1000),
    };
  }
}
