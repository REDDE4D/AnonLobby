/**
 * Unit tests for rankService
 * Tests reputation-to-rank conversion
 */

import { getRankEmoji } from '../src/bot/services/rankService';

describe('Rank Service', () => {
  describe('getRankEmoji', () => {
    it('should return Bronze emoji for reputation 0-49', () => {
      expect(getRankEmoji(0)).toBe('🥉');
      expect(getRankEmoji(25)).toBe('🥉');
      expect(getRankEmoji(49)).toBe('🥉');
    });

    it('should return Silver emoji for reputation 50-199', () => {
      expect(getRankEmoji(50)).toBe('🥈');
      expect(getRankEmoji(100)).toBe('🥈');
      expect(getRankEmoji(199)).toBe('🥈');
    });

    it('should return Gold emoji for reputation 200-499', () => {
      expect(getRankEmoji(200)).toBe('🥇');
      expect(getRankEmoji(350)).toBe('🥇');
      expect(getRankEmoji(499)).toBe('🥇');
    });

    it('should return Platinum emoji for reputation 500-999', () => {
      expect(getRankEmoji(500)).toBe('🏆');
      expect(getRankEmoji(750)).toBe('🏆');
      expect(getRankEmoji(999)).toBe('🏆');
    });

    it('should return Diamond emoji for reputation 1000+', () => {
      expect(getRankEmoji(1000)).toBe('💎');
      expect(getRankEmoji(5000)).toBe('💎');
      expect(getRankEmoji(999999)).toBe('💎');
    });

    it('should handle negative reputation (edge case)', () => {
      // Negative reputation should be treated as 0 (Bronze)
      expect(getRankEmoji(-10)).toBe('🥉');
    });
  });
});
