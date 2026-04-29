"use strict";
/**
 * Redis Distributed Locking Utilities
 *
 * Provides atomic distributed locking across multiple worker processes using Redis SETNX.
 * This solves the race condition problem where database INSERT...ON CONFLICT is too slow (~10-50ms),
 * allowing multiple workers to start processing the same message before the lock commits.
 *
 * Redis SETNX operation: ~0.1-1ms latency (10-100x faster than database)
 *
 * Features:
 * - Atomic lock acquisition with TTL (auto-expires if worker crashes)
 * - Safe lock release (only owner can release)
 * - Fail-safe behavior (errors block relay rather than risk duplicates)
 * - Singleton Redis client to prevent connection leaks under high load
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.closeLockClient = closeLockClient;
exports.acquireRedisLock = acquireRedisLock;
exports.releaseRedisLock = releaseRedisLock;
exports.isLocked = isLocked;
exports.getLockInfo = getLockInfo;
const ioredis_1 = __importDefault(require("ioredis"));
const queueConfig_1 = require("../queue/queueConfig");
const logger_1 = require("./logger");
/**
 * Singleton Redis client for lock operations
 * Reuses the same connection instead of creating/destroying per call
 */
let lockClient = null;
let isShuttingDown = false;
/**
 * Get or create the singleton Redis client for lock operations
 */
function getLockClient() {
    if (lockClient && lockClient.status === 'ready') {
        return lockClient;
    }
    if (isShuttingDown) {
        throw new Error('Redis lock client is shutting down');
    }
    lockClient = new ioredis_1.default(queueConfig_1.redisConnection);
    lockClient.on('connect', () => {
        logger_1.logger.debug('[REDIS_LOCK] Lock client connected');
    });
    lockClient.on('error', (error) => {
        logger_1.logger.error(`[REDIS_LOCK] Lock client error: ${error.message}`, { error });
    });
    lockClient.on('close', () => {
        logger_1.logger.debug('[REDIS_LOCK] Lock client connection closed');
        if (!isShuttingDown) {
            lockClient = null; // Allow reconnection on next use
        }
    });
    return lockClient;
}
/**
 * Gracefully close the lock client (call on process shutdown)
 */
async function closeLockClient() {
    isShuttingDown = true;
    if (lockClient) {
        try {
            await lockClient.quit();
            logger_1.logger.info('[REDIS_LOCK] Lock client closed gracefully');
        }
        catch (error) {
            logger_1.logger.error('[REDIS_LOCK] Error closing lock client', { error });
        }
        lockClient = null;
    }
}
/**
 * Acquire a distributed lock using Redis SETNX
 *
 * Uses SET with NX (Not eXists) and EX (EXpiry) options for atomic lock acquisition.
 * The lock automatically expires after TTL seconds, preventing deadlocks if worker crashes.
 *
 * @param key - Lock key (e.g., "relay:lock:FILE_ID:USER_ID")
 * @param ttlSeconds - Lock TTL in seconds (default: 900 = 15 minutes)
 * @param workerId - Identifier for the worker acquiring lock (usually job ID)
 * @returns true if lock acquired, false if already locked
 */
async function acquireRedisLock(key, ttlSeconds = 900, workerId) {
    try {
        const redis = getLockClient();
        // SETNX with expiry - atomic operation
        // SET key value EX ttl NX
        // EX = Set expiry in seconds
        // NX = Only set if key doesn't exist
        const result = await redis.set(key, workerId, 'EX', ttlSeconds, 'NX');
        // Result is "OK" if lock acquired, null if already exists
        const acquired = result === 'OK';
        if (acquired) {
            logger_1.logger.debug(`[REDIS_LOCK] Acquired: ${key} (worker: ${workerId}, ttl: ${ttlSeconds}s)`);
        }
        else {
            const existingWorker = await redis.get(key);
            logger_1.logger.debug(`[REDIS_LOCK] Already locked: ${key} (by worker: ${existingWorker})`);
        }
        return acquired;
    }
    catch (error) {
        logger_1.logger.error(`[REDIS_LOCK] Error acquiring lock: ${key}`, { error });
        // Fail-safe: On Redis error, return false (don't allow relay)
        // Better to block one message than risk duplicate to all users
        return false;
    }
}
/**
 * Release a distributed lock
 *
 * Uses Lua script for atomic check-and-delete to ensure we only release
 * locks owned by this worker. This prevents releasing another worker's lock.
 *
 * @param key - Lock key
 * @param workerId - Worker that holds the lock
 */
async function releaseRedisLock(key, workerId) {
    try {
        const redis = getLockClient();
        // Lua script for atomic check-and-delete
        // Only delete if value matches workerId
        const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
        const result = await redis.eval(script, 1, key, workerId);
        if (result === 1) {
            logger_1.logger.debug(`[REDIS_LOCK] Released: ${key} (worker: ${workerId})`);
        }
        else {
            logger_1.logger.warn(`[REDIS_LOCK] Lock not held by this worker: ${key} (worker: ${workerId})`);
        }
    }
    catch (error) {
        logger_1.logger.error(`[REDIS_LOCK] Error releasing lock: ${key}`, { error });
        // Non-critical error: lock will auto-expire via TTL
    }
}
/**
 * Check if a lock exists (without acquiring)
 *
 * Used for pre-flight checks before enqueueing jobs.
 *
 * @param key - Lock key
 * @returns true if locked, false if available
 */
async function isLocked(key) {
    try {
        const redis = getLockClient();
        const value = await redis.get(key);
        return value !== null;
    }
    catch (error) {
        logger_1.logger.error(`[REDIS_LOCK] Error checking lock: ${key}`, { error });
        // Fail-safe: On error, assume locked (prevents duplicate enqueueing)
        return true;
    }
}
/**
 * Get lock info (for debugging)
 *
 * Returns the worker ID that holds the lock and remaining TTL.
 *
 * @param key - Lock key
 * @returns Lock info or null if not locked
 */
async function getLockInfo(key) {
    try {
        const redis = getLockClient();
        const workerId = await redis.get(key);
        if (!workerId) {
            return null;
        }
        const ttl = await redis.ttl(key);
        return { workerId, ttl };
    }
    catch (error) {
        logger_1.logger.error(`[REDIS_LOCK] Error getting lock info: ${key}`, { error });
        return null;
    }
}
