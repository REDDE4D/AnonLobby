/**
 * Auto-Scaler Configuration Types
 *
 * Defines the configuration interface for the auto-scaling system.
 * These settings control how workers are dynamically scaled based on queue load.
 */

export interface AutoScalerConfig {
  /** Enable/disable auto-scaling */
  enabled: boolean;

  /** How often to check queue metrics (milliseconds) */
  monitorIntervalMs: number;

  /** Worker limits */
  minWorkers: number;
  maxWorkers: number;
  baselineWorkers: number;

  /** Scale UP thresholds (trigger when ANY condition met) */
  scaleUpThresholds: {
    /** Total waiting jobs across all queues */
    totalWaitingJobs: number;
    /** Max wait time for oldest job in any queue (seconds) */
    maxWaitTimeSeconds: number;
    /** Active jobs utilization threshold (0.0-1.0) */
    activeUtilizationThreshold: number;
  };

  /** Scale DOWN thresholds (trigger when ALL conditions met) */
  scaleDownThresholds: {
    /** Total waiting jobs across all queues */
    totalWaitingJobs: number;
    /** Active jobs utilization threshold (0.0-1.0) */
    activeUtilizationThreshold: number;
    /** Idle period before scaling down (seconds) */
    idlePeriodSeconds: number;
  };

  /** Scaling behavior */
  scaleUpBy: number;
  scaleDownBy: number;

  /** Cooldown periods to prevent oscillation (seconds) */
  scaleUpCooldownSeconds: number;
  scaleDownCooldownSeconds: number;
}

/**
 * Scaling decision returned by the evaluator
 */
export interface ScalingDecision {
  action: "scale_up" | "scale_down" | "none";
  by?: number;
  reason?: string;
}

/**
 * Queue metrics aggregated from BullMQ
 */
export interface QueueMetrics {
  totalWaiting: number;
  totalActive: number;
  oldestJobWaitTime: number; // seconds
  currentUtilization: number; // 0.0-1.0
  capacity: number; // Maximum active jobs possible
}

/**
 * Scaling operation history for oscillation detection
 */
export interface ScalingOperation {
  timestamp: number;
  action: "scale_up" | "scale_down";
  workerCount: number;
  reason: string;
}
