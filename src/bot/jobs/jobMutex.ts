// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Job Mutex Manager
 * Prevents concurrent execution of cron jobs and detects stuck jobs.
 */

import { logger } from "../../utils/logger";

interface JobState {
  running: boolean;
  startTime: number;
}

/** Maximum duration for cron jobs before considering them stuck (2 hours) */
const MAX_JOB_DURATION_MS = 2 * 60 * 60 * 1000;

class JobMutex {
  private jobs = new Map<string, JobState>();

  /**
   * Try to acquire the mutex for a job. Returns false if already running.
   */
  tryAcquire(jobName: string): boolean {
    const state = this.jobs.get(jobName);
    if (state?.running) {
      logger.warn(`⚠️ ${jobName} job already running, skipping this execution to prevent conflicts`);
      return false;
    }
    this.jobs.set(jobName, { running: true, startTime: Date.now() });
    return true;
  }

  /**
   * Release the mutex for a job.
   */
  release(jobName: string): void {
    this.jobs.set(jobName, { running: false, startTime: 0 });
  }

  /**
   * Get the start time of a running job (for duration logging).
   */
  getStartTime(jobName: string): number {
    return this.jobs.get(jobName)?.startTime ?? 0;
  }

  /**
   * Check for and reset stuck jobs.
   * A job is considered stuck if it's been running longer than MAX_JOB_DURATION_MS.
   */
  checkStuckJobs(): void {
    const now = Date.now();

    for (const [name, state] of this.jobs) {
      if (state.running && state.startTime > 0) {
        if (now - state.startTime > MAX_JOB_DURATION_MS) {
          logger.error(`⚠️ STUCK JOB DETECTED: ${name} job is stuck`, {
            duration: Math.round((now - state.startTime) / 1000 / 60) + " minutes",
            action: "Force resetting flag to allow next run",
          });
          this.release(name);
        }
      }
    }
  }
}

/** Singleton job mutex instance shared across all job modules */
export const jobMutex = new JobMutex();
