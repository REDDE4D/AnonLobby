"use strict";
/**
 * Blocked Users Redis Cache
 *
 * Provides a shared cache of users who have blocked the bot, preventing
 * race conditions where multiple concurrent relay jobs try to send to
 * the same blocked user.
 *
 * When a worker detects a "blocked bot" error, it immediately adds the
 * user to this cache. Other concurrent jobs check this cache before
 * sending, allowing them to skip blocked users without hitting Telegram API.
 *
 * Cache entries auto-expire after 1 hour (users are deleted from DB anyway,
 * so cache is just for concurrent job coordination).
 *
 * Uses a singleton Redis client to prevent connection leaks under high load.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.closeBlockedCacheClient = closeBlockedCacheClient;
exports.markUserAsBlocked = markUserAsBlocked;
exports.isUserBlocked = isUserBlocked;
exports.getBlockedUsersFromList = getBlockedUsersFromList;
exports.removeFromBlockedCache = removeFromBlockedCache;
exports.cleanupExpiredBlockedUsers = cleanupExpiredBlockedUsers;
const ioredis_1 = __importDefault(require("ioredis"));
const queueConfig_1 = require("../queue/queueConfig");
const logger_1 = require("./logger");
const config_1 = require("./config");
// Namespace per bot so multiple bots sharing the same Redis DB don't interfere
const BLOCKED_USERS_KEY = config_1.config.queuePrefix
    ? `${config_1.config.queuePrefix}:relay:blocked_users`
    : 'relay:blocked_users';
const CACHE_TTL_SECONDS = 3600; // 1 hour
/**
 * Singleton Redis client for blocked users cache operations
 * Reuses the same connection instead of creating/destroying per call
 */
let cacheClient = null;
let isShuttingDown = false;
/**
 * Get or create the singleton Redis client for cache operations
 */
function getCacheClient() {
    if (cacheClient && cacheClient.status === 'ready') {
        return cacheClient;
    }
    if (isShuttingDown) {
        throw new Error('Blocked users cache client is shutting down');
    }
    cacheClient = new ioredis_1.default(queueConfig_1.redisConnection);
    cacheClient.on('connect', () => {
        logger_1.logger.debug('[BLOCKED_CACHE] Cache client connected');
    });
    cacheClient.on('error', (error) => {
        logger_1.logger.error(`[BLOCKED_CACHE] Cache client error: ${error.message}`, { error });
    });
    cacheClient.on('close', () => {
        logger_1.logger.debug('[BLOCKED_CACHE] Cache client connection closed');
        if (!isShuttingDown) {
            cacheClient = null; // Allow reconnection on next use
        }
    });
    return cacheClient;
}
/**
 * Gracefully close the cache client (call on process shutdown)
 */
async function closeBlockedCacheClient() {
    isShuttingDown = true;
    if (cacheClient) {
        try {
            await cacheClient.quit();
            logger_1.logger.info('[BLOCKED_CACHE] Cache client closed gracefully');
        }
        catch (error) {
            logger_1.logger.error('[BLOCKED_CACHE] Error closing cache client', { error });
        }
        cacheClient = null;
    }
}
/**
 * Mark a user as having blocked the bot
 *
 * Called immediately when a relay attempt fails with "bot was blocked by the user"
 * error. This prevents other concurrent relay jobs from trying to send to this user.
 *
 * @param telegramId - Telegram ID of the user who blocked the bot
 */
async function markUserAsBlocked(telegramId) {
    try {
        const redis = getCacheClient();
        // Use a set with per-member TTL via sorted set
        // Score = expiry timestamp
        const expiryTime = Date.now() + CACHE_TTL_SECONDS * 1000;
        await redis.zadd(BLOCKED_USERS_KEY, expiryTime, telegramId.toString());
        logger_1.logger.debug(`[BLOCKED_CACHE] Marked user ${telegramId} as blocked (expires in ${CACHE_TTL_SECONDS}s)`);
    }
    catch (error) {
        // Non-critical: if Redis fails, we just won't skip the user in other jobs
        // They'll get individual 403 errors which is fine
        logger_1.logger.warn(`[BLOCKED_CACHE] Failed to mark user ${telegramId} as blocked`, {
            error,
        });
    }
}
/**
 * Check if a user is marked as having blocked the bot
 *
 * Called before sending a message to a recipient. If true, the relay
 * should skip this user without attempting to send.
 *
 * @param telegramId - Telegram ID of the recipient to check
 * @returns true if user is marked as blocked (should skip), false otherwise
 */
async function isUserBlocked(telegramId) {
    try {
        const redis = getCacheClient();
        // Check if user exists in set with non-expired score
        const score = await redis.zscore(BLOCKED_USERS_KEY, telegramId.toString());
        if (score === null) {
            return false;
        }
        // Check if entry has expired
        const expiryTime = parseFloat(score);
        if (Date.now() > expiryTime) {
            // Entry expired, remove it
            await redis.zrem(BLOCKED_USERS_KEY, telegramId.toString());
            return false;
        }
        return true;
    }
    catch (error) {
        // Fail-open: if Redis fails, proceed with send attempt
        // Better to get a 403 error than block legitimate messages
        logger_1.logger.warn(`[BLOCKED_CACHE] Failed to check blocked status for ${telegramId}`, {
            error,
        });
        return false;
    }
}
/**
 * Check multiple users for blocked status in batch
 *
 * More efficient than checking one by one for large recipient lists.
 *
 * @param telegramIds - Array of Telegram IDs to check
 * @returns Set of Telegram IDs that are blocked (should be skipped)
 */
async function getBlockedUsersFromList(telegramIds) {
    if (telegramIds.length === 0) {
        return new Set();
    }
    const blockedSet = new Set();
    try {
        const redis = getCacheClient();
        const now = Date.now();
        // Check scores for all users in one pipeline
        const pipeline = redis.pipeline();
        for (const telegramId of telegramIds) {
            pipeline.zscore(BLOCKED_USERS_KEY, telegramId.toString());
        }
        const results = await pipeline.exec();
        if (results) {
            const expiredMembers = [];
            for (let i = 0; i < results.length; i++) {
                const [error, score] = results[i];
                if (!error && score !== null) {
                    const expiryTime = parseFloat(score);
                    if (now <= expiryTime) {
                        blockedSet.add(telegramIds[i]);
                    }
                    else {
                        // Mark for cleanup
                        expiredMembers.push(telegramIds[i].toString());
                    }
                }
            }
            // Clean up expired entries
            if (expiredMembers.length > 0) {
                await redis.zrem(BLOCKED_USERS_KEY, ...expiredMembers);
            }
        }
        if (blockedSet.size > 0) {
            logger_1.logger.debug(`[BLOCKED_CACHE] Found ${blockedSet.size} blocked users in recipient list of ${telegramIds.length}`);
        }
        return blockedSet;
    }
    catch (error) {
        logger_1.logger.warn(`[BLOCKED_CACHE] Failed to check blocked users batch`, { error });
        return new Set(); // Fail-open
    }
}
/**
 * Remove a user from the blocked cache
 *
 * Called after a user has been successfully removed from the database.
 * This is mainly for cleanup - the TTL handles expiry automatically.
 *
 * @param telegramId - Telegram ID of the user to remove from cache
 */
async function removeFromBlockedCache(telegramId) {
    try {
        const redis = getCacheClient();
        await redis.zrem(BLOCKED_USERS_KEY, telegramId.toString());
        logger_1.logger.debug(`[BLOCKED_CACHE] Removed user ${telegramId} from blocked cache`);
    }
    catch (error) {
        // Non-critical: TTL will handle cleanup
        logger_1.logger.warn(`[BLOCKED_CACHE] Failed to remove user ${telegramId} from cache`, { error });
    }
}
/**
 * Clean up expired entries from the blocked users cache
 *
 * Called periodically to remove stale entries. Uses ZREMRANGEBYSCORE
 * to efficiently remove all entries with expired timestamps.
 */
async function cleanupExpiredBlockedUsers() {
    try {
        const redis = getCacheClient();
        const now = Date.now();
        const removed = await redis.zremrangebyscore(BLOCKED_USERS_KEY, '-inf', now);
        if (removed > 0) {
            logger_1.logger.info(`[BLOCKED_CACHE] Cleaned up ${removed} expired blocked user entries`);
        }
        return removed;
    }
    catch (error) {
        logger_1.logger.warn(`[BLOCKED_CACHE] Failed to cleanup expired entries`, { error });
        return 0;
    }
}
