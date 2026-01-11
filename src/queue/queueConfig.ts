/**
 * Queue Configuration Module
 *
 * Establishes Redis connection and BullMQ queue/worker options
 * for the message relay job queue system.
 */

import { QueueOptions, WorkerOptions } from "bullmq";
import Redis from "ioredis";
import { config } from "../utils/config";
import { logger } from "../utils/logger";

/**
 * Redis connection configuration
 */
export const redisConnection = {
  host: config.redisHost,
  port: config.redisPort,
  password: config.redisPassword || undefined,
  db: config.redisDb,
  maxRetriesPerRequest: null, // Required for BullMQ
  enableReadyCheck: false, // Recommended for BullMQ
};

/**
 * Create a new Redis client
 * Used for queue monitoring and Bull Board
 */
export function createRedisClient(): Redis {
  const client = new Redis(redisConnection);

  client.on("connect", () => {
    logger.info("[REDIS] Connected to Redis server");
  });

  client.on("error", (error) => {
    logger.error(`[REDIS] Redis client error: ${error.message}`, { error });
  });

  client.on("close", () => {
    logger.info("[REDIS] Redis connection closed");
  });

  return client;
}

/**
 * Default queue options for BullMQ queues
 */
export const defaultQueueOptions: QueueOptions = {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3, // Retry failed jobs 3 times
    backoff: {
      type: "exponential",
      delay: 2000, // Start with 2s delay, then 4s, 8s
    },
    removeOnComplete: {
      count: 1000, // Keep last 1000 completed jobs
      age: 3600, // Keep completed jobs for 1 hour
    },
    removeOnFail: {
      count: 500, // Keep last 500 failed jobs
      age: 86400, // Keep failed jobs for 24 hours
    },
  },
};

/**
 * Default worker options for BullMQ workers
 *
 * CRITICAL SETTINGS FOR LARGE-SCALE RELAY (1000+ users):
 * - lockDuration: Must be longer than worst-case relay time (15 min for 1000 users)
 * - lockRenewTime: Frequent renewals keep jobs alive during long operations
 * - stalledInterval: Check less frequently to reduce overhead and false stalls
 * - maxStalledCount: Higher to tolerate temporary slowdowns
 */
export const defaultWorkerOptions: WorkerOptions = {
  connection: redisConnection,
  concurrency: config.queueWorkerConcurrency, // Process N jobs in parallel
  limiter: {
    max: config.queueMaxJobsPerSecond, // Max jobs per second
    duration: 1000, // Per 1 second
  },
  lockDuration: config.queueJobTimeout, // Job timeout (configurable, default 15 minutes)
  lockRenewTime: 30000, // Renew lock every 30 seconds (increased from 60s for more frequent keepalives)
  stalledInterval: 300000, // Check for stalled jobs every 5 minutes (increased from 2 min to reduce false positives)
  maxStalledCount: 3, // Retry stalled jobs 3 times (increased from 2 for more tolerance)
};

/**
 * Test Redis connection
 * @returns Promise that resolves to true if connection successful, false otherwise
 */
export async function testRedisConnection(): Promise<boolean> {
  const testClient = new Redis(redisConnection);

  try {
    const pong = await testClient.ping();
    if (pong !== "PONG") {
      throw new Error(`Unexpected PING response: ${pong}`);
    }
    logger.info("[REDIS] Redis connection test successful");
    await testClient.quit();
    return true;
  } catch (error) {
    logger.error(
      `[REDIS] Redis connection test failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
      { error }
    );
    try {
      await testClient.quit();
    } catch {
      // Ignore quit errors
    }
    return false;
  }
}
