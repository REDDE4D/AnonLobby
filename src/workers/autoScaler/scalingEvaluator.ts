/**
 * Scaling Evaluator
 *
 * Core decision engine for the auto-scaler.
 * Evaluates queue metrics and determines whether to scale up, scale down, or do nothing.
 */

import { QueueMetrics, ScalingDecision } from "../../utils/autoscalerConfig";
import { config } from "../../utils/config";
import { logger } from "../../utils/logger";

/**
 * Evaluate whether scaling is needed based on current metrics
 *
 * @param metrics - Current queue metrics
 * @param currentWorkers - Current number of workers
 * @param idleForSeconds - How long the system has been idle (for scale-down)
 * @returns Scaling decision
 */
export function evaluateScaling(
  metrics: QueueMetrics,
  currentWorkers: number,
  idleForSeconds: number
): ScalingDecision {
  logger.debug("[SCALING_EVALUATOR] Evaluating scaling decision", {
    currentWorkers,
    idleForSeconds,
    metrics: {
      totalWaiting: metrics.totalWaiting,
      totalActive: metrics.totalActive,
      utilization: `${(metrics.currentUtilization * 100).toFixed(1)}%`,
      oldestWaitTime: `${metrics.oldestJobWaitTime.toFixed(1)}s`,
    },
  });

  // CRITICAL: Enforce baseline worker count FIRST
  // If below baseline, scale up immediately (highest priority)
  if (currentWorkers < config.autoscalerBaselineWorkers) {
    const needed = config.autoscalerBaselineWorkers - currentWorkers;
    logger.info(
      `[SCALING_EVALUATOR] Below baseline: current=${currentWorkers}, baseline=${config.autoscalerBaselineWorkers}, scaling up by ${needed}`
    );
    return {
      action: "scale_up",
      by: needed,
      reason: `below_baseline (${currentWorkers}/${config.autoscalerBaselineWorkers} workers)`,
    };
  }

  // Check scale UP conditions (ANY condition triggers)
  if (currentWorkers < config.autoscalerMaxWorkers) {
    // Condition 1: Too many waiting jobs
    if (metrics.totalWaiting >= config.autoscalerScaleUpWaitingJobs) {
      logger.info(
        `[SCALING_EVALUATOR] Scale up triggered: waiting jobs (${metrics.totalWaiting}) >= threshold (${config.autoscalerScaleUpWaitingJobs})`
      );
      return {
        action: "scale_up",
        by: config.autoscalerScaleUpBy,
        reason: `high_queue_depth (${metrics.totalWaiting} waiting jobs)`,
      };
    }

    // Condition 2: Jobs waiting too long
    if (metrics.oldestJobWaitTime >= config.autoscalerScaleUpMaxWaitSeconds) {
      logger.info(
        `[SCALING_EVALUATOR] Scale up triggered: oldest job wait time (${metrics.oldestJobWaitTime.toFixed(1)}s) >= threshold (${config.autoscalerScaleUpMaxWaitSeconds}s)`
      );
      return {
        action: "scale_up",
        by: config.autoscalerScaleUpBy,
        reason: `high_wait_time (${metrics.oldestJobWaitTime.toFixed(1)}s)`,
      };
    }

    // Condition 3: High utilization
    if (metrics.currentUtilization >= config.autoscalerScaleUpUtilization) {
      logger.info(
        `[SCALING_EVALUATOR] Scale up triggered: utilization (${(metrics.currentUtilization * 100).toFixed(1)}%) >= threshold (${(config.autoscalerScaleUpUtilization * 100).toFixed(1)}%)`
      );
      return {
        action: "scale_up",
        by: config.autoscalerScaleUpBy,
        reason: `high_utilization (${(metrics.currentUtilization * 100).toFixed(1)}%)`,
      };
    }
  } else if (currentWorkers >= config.autoscalerMaxWorkers) {
    logger.debug(
      `[SCALING_EVALUATOR] At max workers (${currentWorkers}), scale up not possible`
    );
  }

  // Check scale DOWN conditions (ALL conditions required)
  if (currentWorkers > config.autoscalerMinWorkers) {
    const lowWaiting = metrics.totalWaiting <= config.autoscalerScaleDownWaitingJobs;
    const lowUtilization = metrics.currentUtilization <= config.autoscalerScaleDownUtilization;
    const idleLongEnough = idleForSeconds >= config.autoscalerScaleDownIdleSeconds;

    logger.debug("[SCALING_EVALUATOR] Scale down conditions", {
      lowWaiting: {
        value: lowWaiting,
        current: metrics.totalWaiting,
        threshold: config.autoscalerScaleDownWaitingJobs,
      },
      lowUtilization: {
        value: lowUtilization,
        current: `${(metrics.currentUtilization * 100).toFixed(1)}%`,
        threshold: `${(config.autoscalerScaleDownUtilization * 100).toFixed(1)}%`,
      },
      idleLongEnough: {
        value: idleLongEnough,
        current: idleForSeconds,
        threshold: config.autoscalerScaleDownIdleSeconds,
      },
    });

    if (lowWaiting && lowUtilization && idleLongEnough) {
      logger.info(
        `[SCALING_EVALUATOR] Scale down triggered: low waiting (${metrics.totalWaiting}), ` +
          `low utilization (${(metrics.currentUtilization * 100).toFixed(1)}%), ` +
          `idle ${idleForSeconds}s`
      );
      return {
        action: "scale_down",
        by: config.autoscalerScaleDownBy,
        reason: `low_utilization (idle for ${idleForSeconds}s)`,
      };
    }

    // Log which condition(s) are preventing scale-down
    if (!lowWaiting) {
      logger.debug(
        `[SCALING_EVALUATOR] Scale down blocked: waiting jobs (${metrics.totalWaiting}) > threshold (${config.autoscalerScaleDownWaitingJobs})`
      );
    }
    if (!lowUtilization) {
      logger.debug(
        `[SCALING_EVALUATOR] Scale down blocked: utilization (${(metrics.currentUtilization * 100).toFixed(1)}%) > threshold (${(config.autoscalerScaleDownUtilization * 100).toFixed(1)}%)`
      );
    }
    if (!idleLongEnough) {
      logger.debug(
        `[SCALING_EVALUATOR] Scale down blocked: idle time (${idleForSeconds}s) < threshold (${config.autoscalerScaleDownIdleSeconds}s)`
      );
    }
  } else if (currentWorkers <= config.autoscalerMinWorkers) {
    logger.debug(
      `[SCALING_EVALUATOR] At min workers (${currentWorkers}), scale down not possible`
    );
  }

  // No scaling needed
  logger.debug("[SCALING_EVALUATOR] No scaling action needed");
  return { action: "none" };
}

/**
 * Calculate target worker count after applying scaling decision
 *
 * @param currentWorkers - Current number of workers
 * @param decision - Scaling decision
 * @returns Target worker count
 */
export function calculateTargetWorkers(
  currentWorkers: number,
  decision: ScalingDecision
): number {
  if (decision.action === "scale_up") {
    const target = currentWorkers + (decision.by || 1);
    return Math.min(target, config.autoscalerMaxWorkers);
  } else if (decision.action === "scale_down") {
    const target = currentWorkers - (decision.by || 1);
    return Math.max(target, config.autoscalerMinWorkers);
  }

  return currentWorkers;
}

/**
 * Check if the system is considered "idle" for scale-down purposes
 *
 * @param metrics - Current queue metrics
 * @returns True if system is idle
 */
export function isIdle(metrics: QueueMetrics): boolean {
  return (
    metrics.totalWaiting <= config.autoscalerScaleDownWaitingJobs &&
    metrics.currentUtilization <= config.autoscalerScaleDownUtilization
  );
}
