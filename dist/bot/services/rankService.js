"use strict";
/**
 * Rank Service - Complete Reputation & Ranking System
 *
 * Manages 12-tier rank system with progressive perk unlocks across 4 categories:
 * - Quota Benefits: Reduced weekly media requirements
 * - Cosmetic Perks: Badges, colors, text effects
 * - Social Features: Block limits, pinning, followers
 * - Practical Benefits: Cooldowns, discounts
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.RANKS = void 0;
exports.getRankEmoji = getRankEmoji;
exports.getRankInfo = getRankInfo;
exports.getRankPerks = getRankPerks;
exports.getAllRanks = getAllRanks;
exports.calculateMediaReputation = calculateMediaReputation;
exports.getNextRankInfo = getNextRankInfo;
exports.getQuotaForRank = getQuotaForRank;
exports.getArchiveDiscountForRank = getArchiveDiscountForRank;
exports.getAliasCooldownHours = getAliasCooldownHours;
exports.invalidateRankCache = invalidateRankCache;
exports.clearRankCaches = clearRankCaches;
const logger_1 = require("../../utils/logger");
const settingsManager_1 = require("../../utils/settingsManager");
class SimpleCache {
    cache = new Map();
    maxSize;
    ttlMs;
    constructor(maxSize, ttlMs) {
        this.maxSize = maxSize;
        this.ttlMs = ttlMs;
    }
    get(key) {
        const entry = this.cache.get(key);
        if (!entry)
            return undefined;
        if (Date.now() > entry.expiresAt) {
            this.cache.delete(key);
            return undefined;
        }
        return entry.value;
    }
    set(key, value) {
        // Simple LRU: if at capacity, delete oldest entry
        if (this.cache.size >= this.maxSize) {
            const firstKey = this.cache.keys().next().value;
            if (firstKey !== undefined) {
                this.cache.delete(firstKey);
            }
        }
        this.cache.set(key, {
            value,
            expiresAt: Date.now() + this.ttlMs
        });
    }
    invalidate(key) {
        this.cache.delete(key);
    }
    clear() {
        this.cache.clear();
    }
}
// Cache instances (10k users, 1 hour TTL)
const rankCache = new SimpleCache(10000, 3600000);
const perkCache = new SimpleCache(10000, 3600000);
// ============================================================================
// RANK TIER DEFINITIONS (12 Tiers)
// ============================================================================
exports.RANKS = [
    { tier: 1, emoji: "🔰", name: "Newcomer", minReputation: 0, maxReputation: 24 },
    { tier: 2, emoji: "📗", name: "Regular", minReputation: 25, maxReputation: 99 },
    { tier: 3, emoji: "🥉", name: "Bronze", minReputation: 100, maxReputation: 249 },
    { tier: 4, emoji: "🥈", name: "Silver", minReputation: 250, maxReputation: 499 },
    { tier: 5, emoji: "🥇", name: "Gold", minReputation: 500, maxReputation: 799 },
    { tier: 6, emoji: "🏆", name: "Platinum", minReputation: 800, maxReputation: 1199 },
    { tier: 7, emoji: "💎", name: "Diamond", minReputation: 1200, maxReputation: 1799 },
    { tier: 8, emoji: "👑", name: "Master", minReputation: 1800, maxReputation: 2599 },
    { tier: 9, emoji: "⭐", name: "Legend", minReputation: 2600, maxReputation: 3599 },
    { tier: 10, emoji: "🌟", name: "Mythic", minReputation: 3600, maxReputation: 4999 },
    { tier: 11, emoji: "💫", name: "Divine", minReputation: 5000, maxReputation: 6999 },
    { tier: 12, emoji: "♾️", name: "Immortal", minReputation: 7000, maxReputation: Infinity },
];
// ============================================================================
// PERK CONFIGURATION (Tier → Perks Mapping)
// ============================================================================
const RANK_PERKS = {
    1: {
        weeklyMediaMultiplier: 1.00, // 100% of global quota
        initialWindowMinutes: 30,
        badge: null,
        nameEffect: 'none',
        maxBlocks: 10,
        maxPinsPerWeek: 0,
        hasFollowerSystem: false,
        hasPriorityMessages: false,
        hasCustomReactions: false,
        customReactionSlots: 0,
        hasProfileCustomization: false,
        aliasCooldownHours: 168, // 7 days
        archiveDiscountPercent: 0,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    2: {
        weeklyMediaMultiplier: 0.92, // 92% of global quota
        initialWindowMinutes: 35,
        badge: '🌱',
        nameEffect: 'none',
        maxBlocks: 15,
        maxPinsPerWeek: 0,
        hasFollowerSystem: false,
        hasPriorityMessages: false,
        hasCustomReactions: false,
        customReactionSlots: 0,
        hasProfileCustomization: false,
        aliasCooldownHours: 168,
        archiveDiscountPercent: 5,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    3: {
        weeklyMediaMultiplier: 0.84, // 84% of global quota
        initialWindowMinutes: 40,
        badge: '🎖️',
        nameEffect: 'none',
        maxBlocks: 25,
        maxPinsPerWeek: 0,
        hasFollowerSystem: false,
        hasPriorityMessages: false,
        hasCustomReactions: false,
        customReactionSlots: 0,
        hasProfileCustomization: false,
        aliasCooldownHours: 144, // 6 days
        archiveDiscountPercent: 10,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    4: {
        weeklyMediaMultiplier: 0.76, // 76% of global quota
        initialWindowMinutes: 45,
        badge: '✨',
        nameEffect: 'italic',
        maxBlocks: 35,
        maxPinsPerWeek: 1,
        hasFollowerSystem: false,
        hasPriorityMessages: false,
        hasCustomReactions: false,
        customReactionSlots: 0,
        hasProfileCustomization: false,
        aliasCooldownHours: 120, // 5 days
        archiveDiscountPercent: 15,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    5: {
        weeklyMediaMultiplier: 0.68, // 68% of global quota
        initialWindowMinutes: 50,
        badge: '🔥',
        nameEffect: 'bold',
        maxBlocks: 50,
        maxPinsPerWeek: 2,
        hasFollowerSystem: false,
        hasPriorityMessages: false,
        hasCustomReactions: false,
        customReactionSlots: 0,
        hasProfileCustomization: false,
        aliasCooldownHours: 96, // 4 days
        archiveDiscountPercent: 20,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    6: {
        weeklyMediaMultiplier: 0.60, // 60% of global quota
        initialWindowMinutes: 60,
        badge: '⚡',
        nameEffect: 'bold',
        maxBlocks: 75,
        maxPinsPerWeek: 3,
        hasFollowerSystem: true,
        hasPriorityMessages: false,
        hasCustomReactions: false,
        customReactionSlots: 0,
        hasProfileCustomization: false,
        aliasCooldownHours: 72, // 3 days
        archiveDiscountPercent: 25,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    7: {
        weeklyMediaMultiplier: 0.52, // 52% of global quota
        initialWindowMinutes: 70,
        badge: '💠',
        nameEffect: 'bold_italic',
        maxBlocks: 100,
        maxPinsPerWeek: 3,
        hasFollowerSystem: true,
        hasPriorityMessages: false,
        hasCustomReactions: true,
        customReactionSlots: 1,
        hasProfileCustomization: true,
        aliasCooldownHours: 48, // 2 days
        archiveDiscountPercent: 30,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    8: {
        weeklyMediaMultiplier: 0.44, // 44% of global quota
        initialWindowMinutes: 80,
        badge: '👑',
        nameEffect: 'bold_italic_underline',
        maxBlocks: 150,
        maxPinsPerWeek: 4,
        hasFollowerSystem: true,
        hasPriorityMessages: false,
        hasCustomReactions: true,
        customReactionSlots: 3,
        hasProfileCustomization: true,
        aliasCooldownHours: 24, // 1 day
        archiveDiscountPercent: 35,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    9: {
        weeklyMediaMultiplier: 0.36, // 36% of global quota
        initialWindowMinutes: 90,
        badge: '🌠',
        nameEffect: 'bold_italic_underline',
        maxBlocks: 200,
        maxPinsPerWeek: 5,
        hasFollowerSystem: true,
        hasPriorityMessages: true,
        hasCustomReactions: true,
        customReactionSlots: 5,
        hasProfileCustomization: true,
        aliasCooldownHours: 12, // 12 hours
        archiveDiscountPercent: 40,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    10: {
        weeklyMediaMultiplier: 0.28, // 28% of global quota
        initialWindowMinutes: 100,
        badge: '🔮',
        nameEffect: 'bold_italic_underline',
        maxBlocks: 300,
        maxPinsPerWeek: 7,
        hasFollowerSystem: true,
        hasPriorityMessages: true,
        hasCustomReactions: true,
        customReactionSlots: 10,
        hasProfileCustomization: true,
        aliasCooldownHours: 6, // 6 hours
        archiveDiscountPercent: 45,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    11: {
        weeklyMediaMultiplier: 0.20, // 20% of global quota
        initialWindowMinutes: 120,
        badge: '🌌',
        nameEffect: 'bold_italic_underline',
        maxBlocks: 500,
        maxPinsPerWeek: 10,
        hasFollowerSystem: true,
        hasPriorityMessages: true,
        hasCustomReactions: true,
        customReactionSlots: 15,
        hasProfileCustomization: true,
        aliasCooldownHours: 1, // 1 hour
        archiveDiscountPercent: 50,
        quotaExempt: false,
        muteImmune: false,
        unlimitedBlocks: false,
        unlimitedPins: false,
    },
    12: {
        weeklyMediaMultiplier: 0.00, // EXEMPT from quota
        initialWindowMinutes: 999999, // Effectively unlimited
        badge: '🌟',
        nameEffect: 'bold_italic_underline',
        maxBlocks: 999999, // Effectively unlimited
        maxPinsPerWeek: 999999, // Effectively unlimited
        hasFollowerSystem: true,
        hasPriorityMessages: true,
        hasCustomReactions: true,
        customReactionSlots: 999999,
        hasProfileCustomization: true,
        aliasCooldownHours: 0, // Instant alias changes
        archiveDiscountPercent: 60,
        quotaExempt: true,
        muteImmune: true,
        unlimitedBlocks: true,
        unlimitedPins: true,
    },
};
// ============================================================================
// PUBLIC API FUNCTIONS
// ============================================================================
/**
 * Get rank emoji for a given reputation score
 * Includes validation and fallback to Newcomer rank
 */
function getRankEmoji(reputation) {
    // Validate input to prevent missing rank emoji
    if (reputation === null || reputation === undefined || isNaN(reputation)) {
        logger_1.logger.warn("[RANK] Invalid reputation value", { reputation });
        return "🔰"; // Default Newcomer rank for invalid values
    }
    const rankInfo = getRankInfo(reputation);
    return rankInfo.emoji;
}
/**
 * Get full rank info for a given reputation score
 * Uses caching for performance
 */
function getRankInfo(reputation) {
    // Check cache first
    const cached = rankCache.get(reputation);
    if (cached) {
        return cached;
    }
    // Calculate rank
    const rank = exports.RANKS.find((r) => reputation >= r.minReputation && reputation <= r.maxReputation);
    const result = rank || exports.RANKS[0]; // Fallback to Newcomer
    // Cache result
    rankCache.set(reputation, result);
    return result;
}
/**
 * Get all rank perks for a given reputation score
 * Uses caching for performance
 */
function getRankPerks(reputation) {
    // Check cache first
    const cached = perkCache.get(reputation);
    if (cached) {
        return cached;
    }
    const rankInfo = getRankInfo(reputation);
    const perks = RANK_PERKS[rankInfo.tier] || RANK_PERKS[1]; // Fallback to Newcomer perks
    // Cache result
    perkCache.set(reputation, perks);
    return perks;
}
/**
 * Get all available ranks
 */
function getAllRanks() {
    return exports.RANKS;
}
/**
 * Calculate reputation points for media items
 * Each media item grants 1 reputation point
 */
function calculateMediaReputation(mediaCount) {
    return mediaCount;
}
/**
 * Get next rank info for showing progression
 * Returns null if already at max rank (Immortal)
 */
function getNextRankInfo(reputation) {
    const currentRank = getRankInfo(reputation);
    // If at max rank, return null
    if (currentRank.tier >= exports.RANKS.length) {
        return null;
    }
    const nextRank = exports.RANKS[currentRank.tier]; // Next tier (0-indexed array, so tier = index + 1)
    if (!nextRank) {
        return null;
    }
    const repNeeded = nextRank.minReputation - reputation;
    return {
        rank: nextRank,
        repNeeded: Math.max(0, repNeeded),
    };
}
// Immortal rank minimum reputation threshold
const IMMORTAL_MIN_REP = 7000;
/**
 * Helper: Get weekly quota requirement for a given reputation
 *
 * SIMPLIFIED QUOTA SYSTEM:
 * - Immortal rank (7000+ rep) is exempt (returns 0)
 * - All other ranks must meet the full global weekly requirement
 *
 * Note: weeklyMediaMultiplier is kept in rank perks for potential future use,
 * but is no longer used in quota enforcement.
 */
function getQuotaForRank(reputation) {
    // Immortal rank (7000+ rep) is exempt from quotas
    if (reputation >= IMMORTAL_MIN_REP) {
        return 0;
    }
    // All other ranks must meet the full global requirement
    return settingsManager_1.settingsManager.getWeeklyMediaRequirement();
}
/**
 * Helper: Get archive discount for a given reputation
 * Used by payment service
 */
function getArchiveDiscountForRank(reputation) {
    const perks = getRankPerks(reputation);
    return perks.archiveDiscountPercent;
}
/**
 * Helper: Get alias cooldown in hours for a given reputation
 * Used by alias management
 */
function getAliasCooldownHours(reputation) {
    const perks = getRankPerks(reputation);
    return perks.aliasCooldownHours;
}
/**
 * Invalidate cache for a specific user (called when reputation changes)
 */
function invalidateRankCache(reputation) {
    rankCache.invalidate(reputation);
    perkCache.invalidate(reputation);
}
/**
 * Clear all caches (useful for testing or admin commands)
 */
function clearRankCaches() {
    rankCache.clear();
    perkCache.clear();
}
