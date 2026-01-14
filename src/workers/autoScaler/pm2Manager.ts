/**
 * PM2 Manager
 *
 * Wraps the PM2 programmatic API for managing worker processes.
 * Provides methods for connecting, querying worker count, and scaling workers.
 */

import pm2 from "pm2";
import { logger } from "../../utils/logger";

const WORKER_PROCESS_NAME = "NutHouse-worker";

/**
 * PM2 Manager class for worker scaling operations
 */
export class PM2Manager {
  private isConnected: boolean = false;

  /**
   * Connect to the PM2 daemon
   */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      pm2.connect((err: any) => {
        if (err) {
          logger.error("[PM2_MANAGER] Failed to connect to PM2", { error: err });
          return reject(err);
        }

        this.isConnected = true;
        logger.info("[PM2_MANAGER] Connected to PM2 daemon");
        resolve();
      });
    });
  }

  /**
   * Disconnect from the PM2 daemon
   */
  async disconnect(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.isConnected) {
        resolve();
        return;
      }

      pm2.disconnect();
      this.isConnected = false;
      logger.info("[PM2_MANAGER] Disconnected from PM2 daemon");
      resolve();
    });
  }

  /**
   * Get the current number of running worker instances
   *
   * @returns Number of worker processes running
   */
  async getCurrentWorkerCount(): Promise<number> {
    if (!this.isConnected) {
      throw new Error("PM2Manager is not connected. Call connect() first.");
    }

    return new Promise((resolve, reject) => {
      pm2.list((err: any, processList: any[]) => {
        if (err) {
          logger.error("[PM2_MANAGER] Failed to list processes", { error: err });
          return reject(err);
        }

        // Count worker processes that are online
        const workers = processList.filter(
          (proc: any) => proc.name === WORKER_PROCESS_NAME && proc.pm2_env?.status === "online"
        );

        logger.debug(`[PM2_MANAGER] Found ${workers.length} online workers`, {
          totalProcesses: processList.length,
          workers: workers.map((w: any) => ({
            name: w.name,
            pm_id: w.pm_id,
            status: w.pm2_env?.status,
          })),
        });

        resolve(workers.length);
      });
    });
  }

  /**
   * Scale workers to a target count
   *
   * @param targetCount - Desired number of workers
   */
  async scaleWorkers(targetCount: number): Promise<void> {
    if (!this.isConnected) {
      throw new Error("PM2Manager is not connected. Call connect() first.");
    }

    if (targetCount < 1) {
      throw new Error(`Invalid target worker count: ${targetCount}. Must be >= 1.`);
    }

    return new Promise((resolve, reject) => {
      logger.info(`[PM2_MANAGER] Scaling workers to ${targetCount}`, {
        processName: WORKER_PROCESS_NAME,
        targetCount,
      });

      // PM2's scale method isn't in type definitions, so we cast to any
      (pm2 as any).scale(WORKER_PROCESS_NAME, targetCount, (err: any) => {
        if (err) {
          logger.error(`[PM2_MANAGER] Failed to scale workers to ${targetCount}`, {
            error: err,
            processName: WORKER_PROCESS_NAME,
          });
          return reject(err);
        }

        logger.info(`[PM2_MANAGER] Successfully scaled workers to ${targetCount}`, {
          processName: WORKER_PROCESS_NAME,
        });
        resolve();
      });
    });
  }

  /**
   * Scale up workers by adding a specific number
   *
   * @param addCount - Number of workers to add
   * @returns New total worker count
   */
  async scaleUp(addCount: number): Promise<number> {
    const current = await this.getCurrentWorkerCount();
    const target = current + addCount;

    logger.info(`[PM2_MANAGER] Scaling up: ${current} + ${addCount} = ${target}`);

    await this.scaleWorkers(target);
    return target;
  }

  /**
   * Scale down workers by removing a specific number
   *
   * @param removeCount - Number of workers to remove
   * @returns New total worker count
   */
  async scaleDown(removeCount: number): Promise<number> {
    const current = await this.getCurrentWorkerCount();
    const target = Math.max(1, current - removeCount); // Never go below 1

    logger.info(`[PM2_MANAGER] Scaling down: ${current} - ${removeCount} = ${target}`);

    await this.scaleWorkers(target);
    return target;
  }

  /**
   * Get detailed information about worker processes
   *
   * @returns Array of worker process information
   */
  async getWorkerInfo(): Promise<
    Array<{
      name: string;
      pm_id: number;
      status: string;
      memory: number;
      cpu: number;
      uptime: number;
    }>
  > {
    if (!this.isConnected) {
      throw new Error("PM2Manager is not connected. Call connect() first.");
    }

    return new Promise((resolve, reject) => {
      pm2.list((err: any, processList: any[]) => {
        if (err) {
          logger.error("[PM2_MANAGER] Failed to list processes", { error: err });
          return reject(err);
        }

        const workers = processList
          .filter((proc: any) => proc.name === WORKER_PROCESS_NAME)
          .map((proc: any) => ({
            name: proc.name || "",
            pm_id: proc.pm_id || 0,
            status: proc.pm2_env?.status || "unknown",
            memory: proc.monit?.memory || 0,
            cpu: proc.monit?.cpu || 0,
            uptime: proc.pm2_env?.pm_uptime || 0,
          }));

        resolve(workers);
      });
    });
  }
}

/**
 * Singleton PM2 manager instance
 */
export const pm2Manager = new PM2Manager();
