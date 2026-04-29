"use strict";
/**
 * LRU (Least Recently Used) Cache with TTL (Time-To-Live) support
 * Prevents memory leaks by automatically evicting old entries
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimerCache = exports.LRUCache = void 0;
const logger_1 = require("./logger");
/**
 * LRU Cache with automatic TTL-based expiration
 * Entries are automatically removed when:
 * 1. Cache exceeds maxSize (LRU eviction)
 * 2. Entry age exceeds TTL (automatic cleanup)
 */
class LRUCache {
    cache;
    maxSize;
    ttlMs;
    cleanupInterval = null;
    lastEmergencyCleanup = 0;
    EMERGENCY_CLEANUP_COOLDOWN = 5 * 60 * 1000; // 5 minutes
    constructor(options) {
        this.cache = new Map();
        this.maxSize = options.maxSize;
        this.ttlMs = options.ttlMs;
    }
    /**
     * Get value from cache if it exists and hasn't expired
     */
    get(key) {
        const entry = this.cache.get(key);
        if (!entry)
            return undefined;
        // Check if entry has expired
        if (Date.now() - entry.timestamp > this.ttlMs) {
            this.cache.delete(key);
            return undefined;
        }
        // Move to end (mark as recently used)
        this.cache.delete(key);
        this.cache.set(key, entry);
        return entry.value;
    }
    /**
     * Set value in cache
     */
    set(key, value) {
        // Remove if exists (to update position)
        this.cache.delete(key);
        // Add new entry
        this.cache.set(key, {
            value,
            timestamp: Date.now(),
        });
        // Evict oldest if over size
        if (this.cache.size > this.maxSize) {
            const firstKey = this.cache.keys().next().value;
            if (firstKey !== undefined) {
                this.cache.delete(firstKey);
            }
        }
    }
    /**
     * Check if key exists and hasn't expired
     */
    has(key) {
        return this.get(key) !== undefined;
    }
    /**
     * Delete specific key
     */
    delete(key) {
        return this.cache.delete(key);
    }
    /**
     * Get current size
     */
    size() {
        return this.cache.size;
    }
    /**
     * Clear all entries
     */
    clear() {
        this.cache.clear();
    }
    /**
     * Remove expired entries with error handling
     * Returns number of entries removed
     */
    cleanup() {
        try {
            const now = Date.now();
            let removed = 0;
            for (const [key, entry] of this.cache.entries()) {
                try {
                    if (now - entry.timestamp > this.ttlMs) {
                        this.cache.delete(key);
                        removed++;
                    }
                }
                catch (error) {
                    logger_1.logger.error(`[LRUCache] Error cleaning up entry`, { error });
                    // Continue with next entry
                }
            }
            return removed;
        }
        catch (error) {
            logger_1.logger.error("[LRUCache] Error during cleanup", { error });
            return 0;
        }
    }
    /**
     * Manually trigger cleanup and force removal of entries
     * @param forcePercent Optional percentage of TTL to use as threshold (0-1)
     *                     e.g., 0.5 will remove entries older than 50% of TTL
     * @returns Number of entries removed
     */
    manualCleanup(forcePercent = 1.0) {
        try {
            const now = Date.now();
            const threshold = this.ttlMs * forcePercent;
            let removed = 0;
            for (const [key, entry] of this.cache.entries()) {
                try {
                    if (now - entry.timestamp > threshold) {
                        this.cache.delete(key);
                        removed++;
                    }
                }
                catch (error) {
                    logger_1.logger.error(`[LRUCache] Error during manual cleanup of entry`, {
                        error,
                    });
                }
            }
            logger_1.logger.info(`[LRUCache] Manual cleanup removed ${removed} entries (threshold: ${forcePercent * 100}% of TTL). Size: ${this.cache.size}/${this.maxSize}`);
            return removed;
        }
        catch (error) {
            logger_1.logger.error("[LRUCache] Error during manual cleanup", { error });
            return 0;
        }
    }
    /**
     * Start automatic cleanup interval with error handling and monitoring
     * @param intervalMs How often to run cleanup (default: 1 hour)
     */
    startAutoCleanup(intervalMs = 60 * 60 * 1000) {
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval);
        }
        this.cleanupInterval = setInterval(() => {
            try {
                const sizeBefore = this.cache.size;
                const removed = this.cleanup();
                const sizeAfter = this.cache.size;
                // Log cleanup results
                if (removed > 0) {
                    logger_1.logger.info(`[LRUCache] Cleaned up ${removed} expired entries (size: ${sizeBefore} → ${sizeAfter})`);
                }
                // Monitor cache size and alert if approaching limit
                const utilizationPercent = (sizeAfter / this.maxSize) * 100;
                if (utilizationPercent > 90) {
                    logger_1.logger.warn(`[LRUCache] WARNING: Cache utilization is ${utilizationPercent.toFixed(1)}% (${sizeAfter}/${this.maxSize}). Consider increasing maxSize or reducing TTL.`);
                }
                else if (utilizationPercent > 80) {
                    logger_1.logger.debug(`[LRUCache] Cache utilization: ${utilizationPercent.toFixed(1)}% (${sizeAfter}/${this.maxSize})`);
                }
                // Emergency cleanup if cache is completely full
                if (sizeAfter >= this.maxSize) {
                    const now = Date.now();
                    // Check cooldown to prevent rapid emergency cleanups
                    if (now - this.lastEmergencyCleanup < this.EMERGENCY_CLEANUP_COOLDOWN) {
                        logger_1.logger.warn(`[LRUCache] Cache full but emergency cleanup on cooldown. Consider increasing maxSize.`, {
                            currentSize: sizeAfter,
                            maxSize: this.maxSize,
                            cooldownRemaining: Math.round((this.EMERGENCY_CLEANUP_COOLDOWN -
                                (now - this.lastEmergencyCleanup)) /
                                1000),
                        });
                        return;
                    }
                    logger_1.logger.error(`[LRUCache] CRITICAL: Cache is at maximum capacity (${sizeAfter}/${this.maxSize}). Forcing aggressive cleanup...`);
                    // Record emergency cleanup timestamp
                    this.lastEmergencyCleanup = now;
                    // Try progressive cleanup strategies
                    let emergencyRemoved = 0;
                    // Strategy 1: Remove entries older than 50% of TTL
                    const emergencyThreshold = this.ttlMs * 0.5;
                    for (const [key, entry] of this.cache.entries()) {
                        if (now - entry.timestamp > emergencyThreshold) {
                            this.cache.delete(key);
                            emergencyRemoved++;
                        }
                    }
                    // Strategy 2: If that didn't help, remove oldest 20% using LRU
                    if (emergencyRemoved === 0 && this.cache.size >= this.maxSize) {
                        const entriesToRemove = Math.ceil(this.maxSize * 0.2);
                        const iterator = this.cache.keys();
                        for (let i = 0; i < entriesToRemove; i++) {
                            const key = iterator.next().value;
                            if (key !== undefined) {
                                this.cache.delete(key);
                                emergencyRemoved++;
                            }
                        }
                        logger_1.logger.warn(`[LRUCache] TTL-based cleanup failed, used LRU eviction instead`);
                    }
                    logger_1.logger.warn(`[LRUCache] Emergency cleanup removed ${emergencyRemoved} entries. New size: ${this.cache.size}/${this.maxSize}`);
                }
            }
            catch (error) {
                logger_1.logger.error("[LRUCache] Error during automatic cleanup", { error });
                // Continue running cleanup even if one iteration fails
            }
        }, intervalMs);
    }
    /**
     * Stop automatic cleanup
     */
    stopAutoCleanup() {
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval);
            this.cleanupInterval = null;
        }
    }
    /**
     * Get all entries (useful for debugging)
     * Returns a generator to avoid creating intermediate Map (memory optimization)
     */
    *entries() {
        const now = Date.now();
        for (const [key, entry] of this.cache.entries()) {
            // Only yield non-expired entries
            if (now - entry.timestamp <= this.ttlMs) {
                yield [key, entry.value];
            }
        }
    }
    /**
     * Get cache statistics
     */
    getStats() {
        const now = Date.now();
        let oldest = null;
        let newest = null;
        for (const entry of this.cache.values()) {
            const age = now - entry.timestamp;
            if (oldest === null || age > oldest) {
                oldest = age;
            }
            if (newest === null || age < newest) {
                newest = age;
            }
        }
        return {
            size: this.cache.size,
            maxSize: this.maxSize,
            ttlMs: this.ttlMs,
            oldestEntry: oldest,
            newestEntry: newest,
        };
    }
}
exports.LRUCache = LRUCache;
/**
 * Specialized cache for timers that automatically clears them
 */
class TimerCache extends LRUCache {
    /**
     * Override delete to clear timer
     */
    delete(key) {
        const timer = this.get(key);
        if (timer) {
            clearTimeout(timer);
        }
        return super.delete(key);
    }
    /**
     * Override clear to clear all timers
     */
    clear() {
        for (const entry of this.cache.values()) {
            clearTimeout(entry.value);
        }
        super.clear();
    }
    /**
     * Override cleanup to clear expired timers with error handling
     */
    cleanup() {
        try {
            const now = Date.now();
            let removed = 0;
            for (const [key, entry] of this.cache.entries()) {
                try {
                    if (now - entry.timestamp > this.ttlMs) {
                        clearTimeout(entry.value);
                        this.cache.delete(key);
                        removed++;
                    }
                }
                catch (error) {
                    logger_1.logger.error(`[TimerCache] Error cleaning up timer entry`, { error });
                    // Continue with next entry
                }
            }
            return removed;
        }
        catch (error) {
            logger_1.logger.error("[TimerCache] Error during cleanup", { error });
            return 0;
        }
    }
}
exports.TimerCache = TimerCache;
