/**
 * Unit tests for rankService
 * Tests reputation-to-rank conversion
 */

import { getRankEmoji, getRankInfo, getAllRanks, calculateMediaReputation } from '../src/bot/services/rankService';

describe('Rank Service', () => {
  describe('getRankEmoji', () => {
    it('should return Newcomer emoji for reputation 0-9', () => {
      expect(getRankEmoji(0)).toBe('🔰');
      expect(getRankEmoji(5)).toBe('🔰');
      expect(getRankEmoji(9)).toBe('🔰');
    });

    it('should return Beginner emoji for reputation 10-24', () => {
      expect(getRankEmoji(10)).toBe('📗');
      expect(getRankEmoji(15)).toBe('📗');
      expect(getRankEmoji(24)).toBe('📗');
    });

    it('should return Novice emoji for reputation 25-49', () => {
      expect(getRankEmoji(25)).toBe('📘');
      expect(getRankEmoji(30)).toBe('📘');
      expect(getRankEmoji(49)).toBe('📘');
    });

    it('should return Bronze emoji for reputation 50-149', () => {
      expect(getRankEmoji(50)).toBe('🥉');
      expect(getRankEmoji(100)).toBe('🥉');
      expect(getRankEmoji(149)).toBe('🥉');
    });

    it('should return Silver emoji for reputation 150-399', () => {
      expect(getRankEmoji(150)).toBe('🥈');
      expect(getRankEmoji(200)).toBe('🥈');
      expect(getRankEmoji(399)).toBe('🥈');
    });

    it('should return Gold emoji for reputation 400-799', () => {
      expect(getRankEmoji(400)).toBe('🥇');
      expect(getRankEmoji(500)).toBe('🥇');
      expect(getRankEmoji(799)).toBe('🥇');
    });

    it('should return Platinum emoji for reputation 800-1249', () => {
      expect(getRankEmoji(800)).toBe('🏆');
      expect(getRankEmoji(1000)).toBe('🏆');
      expect(getRankEmoji(1249)).toBe('🏆');
    });

    it('should return Diamond emoji for reputation 1250-1999', () => {
      expect(getRankEmoji(1250)).toBe('💎');
      expect(getRankEmoji(1500)).toBe('💎');
      expect(getRankEmoji(1999)).toBe('💎');
    });

    it('should return Master emoji for reputation 2000-2999', () => {
      expect(getRankEmoji(2000)).toBe('👑');
      expect(getRankEmoji(2500)).toBe('👑');
      expect(getRankEmoji(2999)).toBe('👑');
    });

    it('should return Legend emoji for reputation 3000-4999', () => {
      expect(getRankEmoji(3000)).toBe('⭐');
      expect(getRankEmoji(4000)).toBe('⭐');
      expect(getRankEmoji(4999)).toBe('⭐');
    });

    it('should return Mythic emoji for reputation 5000-7499', () => {
      expect(getRankEmoji(5000)).toBe('🌟');
      expect(getRankEmoji(6000)).toBe('🌟');
      expect(getRankEmoji(7499)).toBe('🌟');
    });

    it('should return Divine emoji for reputation 7500+', () => {
      expect(getRankEmoji(7500)).toBe('💫');
      expect(getRankEmoji(10000)).toBe('💫');
      expect(getRankEmoji(999999)).toBe('💫');
    });

    it('should handle negative reputation (edge case)', () => {
      // Negative reputation should default to Newcomer
      expect(getRankEmoji(-10)).toBe('🥉');
    });
  });

  describe('getRankInfo', () => {
    it('should return full rank info including name and boundaries', () => {
      const rank = getRankInfo(100);
      expect(rank).toEqual({
        emoji: '🥉',
        name: 'Bronze II',
        minReputation: 100,
        maxReputation: 149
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
