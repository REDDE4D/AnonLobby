// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Rank Service - Complete Reputation & Ranking System
 *
 * Manages 12-tier rank system with progressive perk unlocks across 4 categories:
 * - Quota Benefits: Reduced weekly media requirements
 * - Cosmetic Perks: Badges, colors, text effects
 * - Social Features: Block limits, pinning, followers
 * - Practical Benefits: Cooldowns, discounts
 */

import { logger } from "../../utils/logger";
import { settingsManager } from "../../utils/settingsManager";

// Simple in-memory cache for rank calculations (no external dependencies)
interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class SimpleCache<K, V> {
  private cache: Map<K, CacheEntry<V>> = new Map();
  private maxSize: number;
  private ttlMs: number;

  constructor(maxSize: number, ttlMs: number) {
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
  }

  get(key: K): V | undefined {
    const entry = this.cache.get(key);
    if (!entry) return undefined;

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return undefined;
    }

    return entry.value;
  }

  set(key: K, value: V): void {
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

  invalidate(key: K): void {
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }
}

// Cache instances (10k users, 1 hour TTL)
const rankCache = new SimpleCache<number, RankInfo>(10000, 3600000);
const perkCache = new SimpleCache<number, RankPerks>(10000, 3600000);

// ============================================================================
// TYPE DEFINITIONS
// ============================================================================

export interface RankInfo {
  tier: number;
  emoji: string;
  name: string;
  minReputation: number;
  maxReputation: number;
}

export interface RankPerks {
  // Quota Benefits
  weeklyMediaMultiplier: number; // Multiplier applied to global weekly quota (0.0 = exempt, 1.0 = full quota)
  initialWindowMinutes: number;

  // Cosmetic (Telegram only supports basic HTML formatting)
  badge: string | null;
  nameEffect: 'none' | 'bold' | 'italic' | 'bold_italic' | 'underline' | 'bold_underline' | 'bold_italic_underline';

  // Social
  maxBlocks: number;
  maxPinsPerWeek: number;
  hasFollowerSystem: boolean;
  hasPriorityMessages: boolean;
  hasCustomReactions: boolean;
  customReactionSlots: number;
  hasProfileCustomization: boolean;

  // Practical
  aliasCooldownHours: number;
  archiveDiscountPercent: number;

  // Special
  quotaExempt: boolean;
  muteImmune: boolean;
  unlimitedBlocks: boolean;
  unlimitedPins: boolean;
}

// ============================================================================
// RANK TIER DEFINITIONS (12 Tiers)
// ============================================================================

export const RANKS: RankInfo[] = [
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

const RANK_PERKS: Record<number, RankPerks> = {
  1: { // Newcomer (0-24 rep)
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

  2: { // Regular (25-99 rep)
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

  3: { // Bronze (100-249 rep)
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

  4: { // Silver (250-499 rep)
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

  5: { // Gold (500-799 rep)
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

  6: { // Platinum (800-1199 rep)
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

  7: { // Diamond (1200-1799 rep)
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

  8: { // Master (1800-2599 rep)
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

  9: { // Legend (2600-3599 rep) - Text effects maxed out, use emoji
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

  10: { // Mythic (3600-4999 rep)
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

  11: { // Divine (5000-6999 rep)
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

  12: { // Immortal (7000+ rep)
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
export function getRankEmoji(reputation: number): string {
  // Validate input to prevent missing rank emoji
  if (reputation === null || reputation === undefined || isNaN(reputation)) {
    logger.warn("[RANK] Invalid reputation value", { reputation });
    return "🔰"; // Default Newcomer rank for invalid values
  }

  const rankInfo = getRankInfo(reputation);
  return rankInfo.emoji;
}

/**
 * Get full rank info for a given reputation score
 * Uses caching for performance
 */
export function getRankInfo(reputation: number): RankInfo {
  // Check cache first
  const cached = rankCache.get(reputation);
  if (cached) {
    return cached;
  }

  // Calculate rank
  const rank = RANKS.find(
    (r) => reputation >= r.minReputation && reputation <= r.maxReputation
  );

  const result = rank || RANKS[0]; // Fallback to Newcomer

  // Cache result
  rankCache.set(reputation, result);

  return result;
}

/**
 * Get all rank perks for a given reputation score
 * Uses caching for performance
 */
export function getRankPerks(reputation: number): RankPerks {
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
export function getAllRanks(): RankInfo[] {
  return RANKS;
}

/**
 * Calculate reputation points for media items
 * Each media item grants 1 reputation point
 */
export function calculateMediaReputation(mediaCount: number): number {
  return mediaCount;
}

/**
 * Get next rank info for showing progression
 * Returns null if already at max rank (Immortal)
 */
export function getNextRankInfo(reputation: number): { rank: RankInfo; repNeeded: number } | null {
  const currentRank = getRankInfo(reputation);

  // If at max rank, return null
  if (currentRank.tier >= RANKS.length) {
    return null;
  }

  const nextRank = RANKS[currentRank.tier]; // Next tier (0-indexed array, so tier = index + 1)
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
export function getQuotaForRank(reputation: number): number {
  // Immortal rank (7000+ rep) is exempt from quotas
  if (reputation >= IMMORTAL_MIN_REP) {
    return 0;
  }

  // All other ranks must meet the full global requirement
  return settingsManager.getWeeklyMediaRequirement();
}

/**
 * Helper: Get archive discount for a given reputation
 * Used by payment service
 */
export function getArchiveDiscountForRank(reputation: number): number {
  const perks = getRankPerks(reputation);
  return perks.archiveDiscountPercent;
}

/**
 * Helper: Get alias cooldown in hours for a given reputation
 * Used by alias management
 */
export function getAliasCooldownHours(reputation: number): number {
  const perks = getRankPerks(reputation);
  return perks.aliasCooldownHours;
}

/**
 * Invalidate cache for a specific user (called when reputation changes)
 */
export function invalidateRankCache(reputation: number): void {
  rankCache.invalidate(reputation);
  perkCache.invalidate(reputation);
}

/**
 * Clear all caches (useful for testing or admin commands)
 */
export function clearRankCaches(): void {
  rankCache.clear();
  perkCache.clear();
}
