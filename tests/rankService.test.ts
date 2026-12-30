// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for rankService
 * Tests reputation-to-rank conversion
 *
 * Current 12-tier rank table (as of the 12-tier refactor):
 *   Tier 1  🔰 Newcomer  0-24
 *   Tier 2  📗 Regular   25-99
 *   Tier 3  🥉 Bronze    100-249
 *   Tier 4  🥈 Silver    250-499
 *   Tier 5  🥇 Gold      500-799
 *   Tier 6  🏆 Platinum  800-1199
 *   Tier 7  💎 Diamond   1200-1799
 *   Tier 8  👑 Master    1800-2599
 *   Tier 9  ⭐ Legend    2600-3599
 *   Tier 10 🌟 Mythic    3600-4999
 *   Tier 11 💫 Divine    5000-6999
 *   Tier 12 ♾️ Immortal  7000+
 */

// Mock settingsManager - required by rankService
jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    initialize: jest.fn(),
    get: jest.fn(),
    getWeeklyMediaRequirement: jest.fn().mockReturnValue(25),
    getInitialMediaRequirement: jest.fn().mockReturnValue(5),
    getInitialMediaWindowMinutes: jest.fn().mockReturnValue(30),
  },
}));

import { getRankEmoji, getRankInfo, getAllRanks, calculateMediaReputation } from '../src/bot/services/rankService';

describe('Rank Service', () => {
  describe('getRankEmoji', () => {
    it('should return Newcomer emoji for reputation 0-24', () => {
      expect(getRankEmoji(0)).toBe('🔰');
      expect(getRankEmoji(5)).toBe('🔰');
      expect(getRankEmoji(24)).toBe('🔰');
    });

    it('should return Regular emoji for reputation 25-99', () => {
      expect(getRankEmoji(25)).toBe('📗');
      expect(getRankEmoji(50)).toBe('📗');
      expect(getRankEmoji(99)).toBe('📗');
    });

    it('should return Bronze emoji for reputation 100-249', () => {
      expect(getRankEmoji(100)).toBe('🥉');
      expect(getRankEmoji(150)).toBe('🥉');
      expect(getRankEmoji(249)).toBe('🥉');
    });

    it('should return Silver emoji for reputation 250-499', () => {
      expect(getRankEmoji(250)).toBe('🥈');
      expect(getRankEmoji(350)).toBe('🥈');
      expect(getRankEmoji(499)).toBe('🥈');
    });

    it('should return Gold emoji for reputation 500-799', () => {
      expect(getRankEmoji(500)).toBe('🥇');
      expect(getRankEmoji(600)).toBe('🥇');
      expect(getRankEmoji(799)).toBe('🥇');
    });

    it('should return Platinum emoji for reputation 800-1199', () => {
      expect(getRankEmoji(800)).toBe('🏆');
      expect(getRankEmoji(1000)).toBe('🏆');
      expect(getRankEmoji(1199)).toBe('🏆');
    });

    it('should return Diamond emoji for reputation 1200-1799', () => {
      expect(getRankEmoji(1200)).toBe('💎');
      expect(getRankEmoji(1500)).toBe('💎');
      expect(getRankEmoji(1799)).toBe('💎');
    });

    it('should return Master emoji for reputation 1800-2599', () => {
      expect(getRankEmoji(1800)).toBe('👑');
      expect(getRankEmoji(2000)).toBe('👑');
      expect(getRankEmoji(2599)).toBe('👑');
    });

    it('should return Legend emoji for reputation 2600-3599', () => {
      expect(getRankEmoji(2600)).toBe('⭐');
      expect(getRankEmoji(3000)).toBe('⭐');
      expect(getRankEmoji(3599)).toBe('⭐');
    });

    it('should return Mythic emoji for reputation 3600-4999', () => {
      expect(getRankEmoji(3600)).toBe('🌟');
      expect(getRankEmoji(4000)).toBe('🌟');
      expect(getRankEmoji(4999)).toBe('🌟');
    });

    it('should return Divine emoji for reputation 5000-6999', () => {
      expect(getRankEmoji(5000)).toBe('💫');
      expect(getRankEmoji(6000)).toBe('💫');
      expect(getRankEmoji(6999)).toBe('💫');
    });

    it('should return Immortal emoji for reputation 7000+', () => {
      expect(getRankEmoji(7000)).toBe('♾️');
      expect(getRankEmoji(10000)).toBe('♾️');
      expect(getRankEmoji(999999)).toBe('♾️');
    });

    it('should handle negative reputation (edge case, defaults to Newcomer)', () => {
      // Negative reputation falls through to the first rank
      expect(getRankEmoji(-10)).toBe('🔰');
    });
  });

  describe('getRankInfo', () => {
    it('should return full rank info including name, boundaries, and tier', () => {
      const rank = getRankInfo(100);
      expect(rank).toEqual({
        tier: 3,
        emoji: '🥉',
        name: 'Bronze',
        minReputation: 100,
        maxReputation: 249,
      });
    });

    it('should return first rank for out-of-bounds values', () => {
      const rank = getRankInfo(-100);
      expect(rank.emoji).toBe('🔰');
      expect(rank.name).toBe('Newcomer');
    });
  });

  describe('getAllRanks', () => {
    it('should return array of all available ranks', () => {
      const ranks = getAllRanks();
      expect(Array.isArray(ranks)).toBe(true);
      expect(ranks.length).toBeGreaterThan(0);
      expect(ranks[0]).toHaveProperty('emoji');
      expect(ranks[0]).toHaveProperty('name');
      expect(ranks[0]).toHaveProperty('minReputation');
      expect(ranks[0]).toHaveProperty('maxReputation');
    });

    it('should return 12 tiers', () => {
      const ranks = getAllRanks();
      expect(ranks.length).toBe(12);
    });
  });

  describe('calculateMediaReputation', () => {
    it('should return same number as media count (1:1 ratio)', () => {
      expect(calculateMediaReputation(0)).toBe(0);
      expect(calculateMediaReputation(10)).toBe(10);
      expect(calculateMediaReputation(500)).toBe(500);
      expect(calculateMediaReputation(1000)).toBe(1000);
    });
  });
});
