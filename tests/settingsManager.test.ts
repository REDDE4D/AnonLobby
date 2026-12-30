// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for settingsManager.getMeta()
 *
 * getMeta() returns metadata stored in an in-memory cache that is populated
 * from the database during initialize(). Since there is no test database,
 * we mock getAllSettings (from settingsService) to return a synthetic row
 * matching what migration 128 seeds for 'queue_enabled'.
 */

// Mock the database layer so settingsService.getAllSettings doesn't hit Postgres
jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn().mockResolvedValue([]),
  queryCount: jest.fn(),
  transaction: jest.fn(),
}));

// Mock roleCache (transitively imported by settingsManager)
jest.mock('../src/bot/services/roleService', () => ({
  roleCache: {
    getByName: jest.fn(),
    getById: jest.fn(),
    isInitialized: jest.fn().mockReturnValue(true),
    invalidate: jest.fn(),
  },
  getUserRole: jest.fn(),
  hasPermission: jest.fn(),
  hasAnyPermission: jest.fn(),
  canModerate: jest.fn(),
}));

// Mock settingsService.getAllSettings to return a controlled set of settings
// that includes 'queue_enabled' with restart=true, matching migration 128 seed.
jest.mock('../src/bot/services/settingsService', () => ({
  getAllSettings: jest.fn().mockResolvedValue([
    {
      key: 'queue_enabled',
      value: true,
      category: 'queue',
      type: 'boolean',
      description: 'Enable BullMQ-based asynchronous relay processing.',
      min_value: null,
      max_value: null,
      updated_at: new Date(),
      updated_by: null,
      requires_restart: true,
      is_secret: false,
      scope: 'bot',
    },
  ]),
  parseSettingValue: jest.fn((setting: any) => setting.value),
}));

import { settingsManager } from '../src/utils/settingsManager';

describe('settingsManager.getMeta', () => {
  beforeAll(async () => {
    await settingsManager.initialize();
  });

  it('returns metadata for restart-required keys', () => {
    const meta = settingsManager.getMeta('queue_enabled');
    expect(meta).toBeDefined();
    expect(meta?.requiresRestart).toBe(true);
    expect(meta?.isSecret).toBe(false);
    expect(meta?.scope).toBe('bot');
    expect(meta?.category).toBe('queue');
  });

  it('returns undefined for unknown keys', () => {
    expect(settingsManager.getMeta('not_a_real_key')).toBeUndefined();
  });
});
