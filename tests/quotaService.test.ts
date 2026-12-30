// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for quotaService
 * Tests quota tracking, validation, and enforcement logic
 */

// Mock database module before imports
jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

// Mock the config module with all required properties
jest.mock('../src/utils/config', () => ({
  config: {
    botToken: 'test_token',
    databaseUrl: 'postgresql://test:test@localhost:5432/test',
    adminGroupChatId: -100123456789,
    lobbyName: 'Test Lobby',
    weeklyMediaRequirement: 25,
    initialMediaRequirement: 5,
    initialMediaWindowMinutes: 30,
    skipPendingUpdatesOnRestart: false,
    clearQueuesOnRestart: false,
    maintenanceMode: false,
    dbRetryMaxRetries: 3,
    dbRetryInitialDelayMs: 1000,
    dbRetryMaxDelayMs: 10000,
    dbRetryBackoffMultiplier: 2,
  },
}));

import {
  hasMetInitialQuota,
  isInitialWindowExpired,
  needsWeeklyReset,
  hasMetWeeklyQuota,
  getQuotaProgress,
} from '../src/bot/services/quotaService';
import { createMockUser } from './helpers/dbMocks';

// Mock the time utilities
jest.mock('../src/utils/time', () => ({
  isExpired: jest.fn((date: Date) => date < new Date()),
  hasWeekPassed: jest.fn((date: Date) => {
    const weekAgo = new Date();
    weekAgo.setDate(weekAgo.getDate() - 7);
    return date < weekAgo;
  }),
  addDays: jest.fn((date: Date, days: number) => {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
  }),
}));

describe('Quota Service', () => {
  describe('hasMetInitialQuota', () => {
    it('should return true when user meets initial requirement', () => {
      const user = createMockUser({ initial_media_count: 5 });
      expect(hasMetInitialQuota(user)).toBe(true);
    });

    it('should return true when user exceeds initial requirement', () => {
      const user = createMockUser({ initial_media_count: 10 });
      expect(hasMetInitialQuota(user)).toBe(true);
    });

    it('should return false when user has not met initial requirement', () => {
      const user = createMockUser({ initial_media_count: 4 });
      expect(hasMetInitialQuota(user)).toBe(false);
    });

    it('should return false when user has zero media count', () => {
      const user = createMockUser({ initial_media_count: 0 });
      expect(hasMetInitialQuota(user)).toBe(false);
    });
  });

  describe('isInitialWindowExpired', () => {
    it('should return false when initial_window_expires_at is null', () => {
      const user = createMockUser({ initial_window_expires_at: null });
      expect(isInitialWindowExpired(user)).toBe(false);
    });

    it('should return true when window has expired', () => {
      const pastDate = new Date();
      pastDate.setHours(pastDate.getHours() - 1);
      const user = createMockUser({ initial_window_expires_at: pastDate });
      expect(isInitialWindowExpired(user)).toBe(true);
    });

    it('should return false when window has not expired', () => {
      const futureDate = new Date();
      futureDate.setHours(futureDate.getHours() + 1);
      const user = createMockUser({ initial_window_expires_at: futureDate });
      expect(isInitialWindowExpired(user)).toBe(false);
    });
  });

  describe('needsWeeklyReset', () => {
    it('should return true when weekly_period_start is null', () => {
      const user = createMockUser({ weekly_period_start: null });
      expect(needsWeeklyReset(user)).toBe(true);
    });

    it('should return true when week has passed', () => {
      const weekAgo = new Date();
      weekAgo.setDate(weekAgo.getDate() - 8);
      const user = createMockUser({ weekly_period_start: weekAgo });
      expect(needsWeeklyReset(user)).toBe(true);
    });

    it('should return false when week has not passed', () => {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const user = createMockUser({ weekly_period_start: yesterday });
      expect(needsWeeklyReset(user)).toBe(false);
    });
  });

  describe('hasMetWeeklyQuota', () => {
    it('should return true when user meets weekly requirement', () => {
      const user = createMockUser({ weekly_media_count: 25 });
      expect(hasMetWeeklyQuota(user)).toBe(true);
    });

    it('should return true when user exceeds weekly requirement', () => {
      const user = createMockUser({ weekly_media_count: 50 });
      expect(hasMetWeeklyQuota(user)).toBe(true);
    });

    it('should return false when user has not met weekly requirement', () => {
      const user = createMockUser({ weekly_media_count: 24 });
      expect(hasMetWeeklyQuota(user)).toBe(false);
    });

    it('should return false when user has zero weekly count', () => {
      const user = createMockUser({ weekly_media_count: 0 });
      expect(hasMetWeeklyQuota(user)).toBe(false);
    });
  });

  describe('getQuotaProgress', () => {
    it('should show only weekly progress when initial quota is met', () => {
      const user = createMockUser({
        initial_media_count: 5,
        weekly_media_count: 10,
        initial_window_expires_at: null,
      });
      expect(getQuotaProgress(user)).toBe('Weekly: 10/25');
    });

    it('should show only weekly progress when no initial window', () => {
      const user = createMockUser({
        initial_media_count: 3,
        weekly_media_count: 10,
        initial_window_expires_at: null,
      });
      expect(getQuotaProgress(user)).toBe('Weekly: 10/25');
    });

    it('should show both initial and weekly progress during initial window', () => {
      const futureDate = new Date();
      futureDate.setHours(futureDate.getHours() + 1);
      const user = createMockUser({
        initial_media_count: 3,
        weekly_media_count: 10,
        initial_window_expires_at: futureDate,
      });
      expect(getQuotaProgress(user)).toBe('Initial: 3/5, Weekly: 10/25');
    });

    it('should format progress correctly with zero counts', () => {
      const user = createMockUser({
        initial_media_count: 0,
        weekly_media_count: 0,
        initial_window_expires_at: null,
      });
      expect(getQuotaProgress(user)).toBe('Weekly: 0/25');
    });

    it('should format progress correctly when exceeding quotas', () => {
      const user = createMockUser({
        initial_media_count: 100,
        weekly_media_count: 100,
        initial_window_expires_at: null,
      });
      expect(getQuotaProgress(user)).toBe('Weekly: 100/25');
    });
  });

  describe('Edge Cases', () => {
    it('should handle negative media counts gracefully', () => {
      const user = createMockUser({
        initial_media_count: -1,
        weekly_media_count: -1,
      });
      expect(hasMetInitialQuota(user)).toBe(false);
      expect(hasMetWeeklyQuota(user)).toBe(false);
    });

    it('should handle very large media counts', () => {
      const user = createMockUser({
        initial_media_count: 999999,
        weekly_media_count: 999999,
      });
      expect(hasMetInitialQuota(user)).toBe(true);
      expect(hasMetWeeklyQuota(user)).toBe(true);
    });

    it('should handle exact boundary values for initial quota', () => {
      const userAtBoundary = createMockUser({ initial_media_count: 5 });
      const userBelowBoundary = createMockUser({ initial_media_count: 4 });
      expect(hasMetInitialQuota(userAtBoundary)).toBe(true);
      expect(hasMetInitialQuota(userBelowBoundary)).toBe(false);
    });

    it('should handle exact boundary values for weekly quota', () => {
      const userAtBoundary = createMockUser({ weekly_media_count: 25 });
      const userBelowBoundary = createMockUser({ weekly_media_count: 24 });
      expect(hasMetWeeklyQuota(userAtBoundary)).toBe(true);
      expect(hasMetWeeklyQuota(userBelowBoundary)).toBe(false);
    });
  });

  describe('Whitelisted Users', () => {
    it('should show quota-exempt progress for whitelisted users', () => {
      const user = createMockUser({
        is_whitelisted: true,
        weekly_media_count: 0,
        initial_media_count: 0,
      });
      // Whitelisted users are quota-exempt (weeklyQuota === 0), so progress shows exempt status
      expect(getQuotaProgress(user)).toBe('Weekly: 0 (quota exempt)');
    });
  });

  describe('Banned Users', () => {
    it('should still calculate quota progress for banned users', () => {
      const user = createMockUser({
        is_banned: true,
        weekly_media_count: 10,
      });
      // Quota functions don't check banned status - that's done elsewhere
      expect(getQuotaProgress(user)).toBe('Weekly: 10/25');
    });
  });
});
