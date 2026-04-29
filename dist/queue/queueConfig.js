"use strict";
/**
 * Queue Configuration Module
 *
 * Establishes Redis connection and BullMQ queue/worker options
 * for the message relay job queue system.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.defaultWorkerOptions = exports.defaultQueueOptions = exports.redisConnection = void 0;
exports.createRedisClient = createRedisClient;
exports.testRedisConnection = testRedisConnection;
exports.waitForRedis = waitForRedis;
const ioredis_1 = __importDefault(require("ioredis"));
const config_1 = require("../utils/config");
const logger_1 = require("../utils/logger");
/**
 * Redis connection configuration
 */
exports.redisConnection = {
    host: config_1.config.redisHost,
    port: config_1.config.redisPort,
    password: config_1.config.redisPassword || undefined,
    db: config_1.config.redisDb,
    maxRetriesPerRequest: null, // Required for BullMQ
    enableReadyCheck: false, // Recommended for BullMQ
};
/**
 * Create a new Redis client
 * Used for queue monitoring and Bull Board
 */
function createRedisClient() {
    const client = new ioredis_1.default(exports.redisConnection);
    client.on("connect", () => {
        logger_1.logger.info("[REDIS] Connected to Redis server");
    });
    client.on("error", (error) => {
        logger_1.logger.error(`[REDIS] Redis client error: ${error.message}`, { error });
    });
    client.on("close", () => {
        logger_1.logger.info("[REDIS] Redis connection closed");
    });
    return client;
}
/**
 * Default queue options for BullMQ queues
 */
exports.defaultQueueOptions = {
    connection: exports.redisConnection,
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
 * - stalledInterval: Check frequency for stalled jobs
 * - maxStalledCount: Set to 0 to DISABLE automatic stalled job retries
 *
 * STALL PREVENTION STRATEGY:
 * - maxStalledCount: 0 prevents BullMQ from automatically retrying "stalled" jobs
 *   This was causing duplicate relays ~20 minutes after original when:
 *   1. Relay takes 15-20+ min for large user bases
 *   2. Lock expires (15 min default)
 *   3. BullMQ marks job as stalled and retries it
 *   4. Message gets relayed again, causing duplicates
 * - Redis-based deduplication in relayJobProcessor handles actual failures
 * - The regular `attempts: 3` retry mechanism handles genuine job failures
 * - Stalled job detection causes false positives on long-running relays
 */
exports.defaultWorkerOptions = {
    connection: exports.redisConnection,
    concurrency: config_1.config.queueWorkerConcurrency, // Process N jobs in parallel (default: 3, reduced from 5)
    limiter: {
        max: config_1.config.queueMaxJobsPerSecond, // Max jobs per second (default: 5, reduced from 10)
        duration: 1000, // Per 1 second
    },
    lockDuration: config_1.config.queueJobTimeout, // Job timeout (configurable, default 15 minutes)
    lockRenewTime: 15000, // Renew lock every 15 seconds (more frequent to prevent stalls during slow processing)
    stalledInterval: 300000, // Check for stalled jobs every 5 minutes (reduced from 10 for faster detection)
    maxStalledCount: 0, // DISABLED: Do NOT retry stalled jobs - prevents duplicate relays after lock expiry
};
/**
 * Test Redis connection
 * @returns Promise that resolves to true if connection successful, false otherwise
 */
async function testRedisConnection() {
    const testClient = new ioredis_1.default(exports.redisConnection);
    try {
        const pong = await testClient.ping();
        if (pong !== "PONG") {
            throw new Error(`Unexpected PING response: ${pong}`);
        }
        logger_1.logger.info("[REDIS] Redis connection test successful");
        await testClient.quit();
        return true;
    }
    catch (error) {
        logger_1.logger.error(`[REDIS] Redis connection test failed: ${error instanceof Error ? error.message : String(error)}`, { error });
        try {
            await testClient.quit();
        }
        catch {
            // Ignore quit errors
        }
        return false;
    }
}
/**
 * Wait for Redis to become available with retries.
 * Used during startup to handle cases where Redis container
 * starts after the bot/workers (e.g., after server reboot).
 *
 * @param maxRetries - Maximum number of connection attempts (default: 30)
 * @param retryIntervalMs - Delay between retries in ms (default: 2000)
 */
async function waitForRedis(maxRetries = 30, retryIntervalMs = 2000) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        const connected = await testRedisConnection();
        if (connected) {
            return;
        }
        if (attempt < maxRetries) {
            logger_1.logger.warn(`[REDIS] Connection attempt ${attempt}/${maxRetries} failed, retrying in ${retryIntervalMs}ms...`);
            await new Promise((resolve) => setTimeout(resolve, retryIntervalMs));
        }
    }
    throw new Error(`[REDIS] Failed to connect after ${maxRetries} attempts. Is Redis running?`);
}
