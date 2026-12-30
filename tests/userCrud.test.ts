// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for user CRUD operations
 * Tests user creation, retrieval, and updates
 */

// Mock database and config modules
const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockQueryMany = jest.fn();

jest.mock('../src/db', () => ({
  query: mockQuery,
  queryOne: mockQueryOne,
  queryMany: mockQueryMany,
  transaction: jest.fn(),
}));

jest.mock('../src/utils/config', () => ({
  config: {
    initialMediaWindowMinutes: 30,
    initialAdminTelegramId: '999999999',
  },
}));

// Mock settingsManager used by createUser
jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    initialize: jest.fn(),
    getInitialMediaWindowMinutes: jest.fn().mockReturnValue(30),
    get: jest.fn(),
  },
}));

// Mock roleCache used by createUser for role_id dual-write
jest.mock('../src/bot/services/roleService', () => ({
  roleCache: {
    getByName: jest.fn().mockReturnValue({ id: 1, name: 'user' }),
    getById: jest.fn(),
    hasPermission: jest.fn(),
    hasAnyPermission: jest.fn(),
    canModerate: jest.fn(),
    invalidate: jest.fn(),
    isInitialized: jest.fn().mockReturnValue(true),
  },
  getUserRole: jest.fn(),
  hasPermission: jest.fn(),
  hasAnyPermission: jest.fn(),
  canModerate: jest.fn(),
}));

// Mock userArchiveService so createUser's archive-lookup path returns null
// (no archived user to restore) and other archive functions are no-ops
jest.mock('../src/bot/services/userArchiveService', () => ({
  findArchivedUser: jest.fn().mockResolvedValue(null),
  markArchiveAsRestored: jest.fn().mockResolvedValue(undefined),
  isRestorableReason: jest.fn().mockReturnValue(false),
  isReapprovableReason: jest.fn().mockReturnValue(false),
  unarchiveUser: jest.fn().mockResolvedValue(null),
  archiveUser: jest.fn().mockResolvedValue(undefined),
}));

// Mock recipientFilter to avoid cache-invalidation side effects
jest.mock('../src/bot/services/user/recipientFilter', () => ({
  invalidateRecipientCache: jest.fn(),
}));

import {
  getUserByTelegramId,
  getUserById,
  getUserByAlias,
  createUser,
} from '../src/bot/services/user/userCrud';
import { createMockUser } from './helpers/dbMocks';

describe('User CRUD Operations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('getUserByTelegramId', () => {
    it('should return user when found', async () => {
      const mockUser = createMockUser({ telegram_id: 123456789 });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await getUserByTelegramId(123456789);

      expect(result).toEqual(mockUser);
      expect(mockQueryOne).toHaveBeenCalledWith(
        expect.stringContaining('SELECT * FROM users WHERE telegram_id = $1'),
        [123456789]
      );
    });

    it('should return null when user not found', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      const result = await getUserByTelegramId(999999);

      expect(result).toBeNull();
    });

    it('should handle database errors', async () => {
      mockQueryOne.mockRejectedValueOnce(new Error('Database error'));

      await expect(getUserByTelegramId(123456789)).rejects.toThrow('Database error');
    });
  });

  describe('getUserById', () => {
    it('should return user when found by ID', async () => {
      const mockUser = createMockUser({ id: 1 });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await getUserById(1);

      expect(result).toEqual(mockUser);
      expect(mockQueryOne).toHaveBeenCalledWith(
        expect.stringContaining('SELECT * FROM users WHERE id = $1'),
        [1]
      );
    });

    it('should return null when user not found', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      const result = await getUserById(999);

      expect(result).toBeNull();
    });

    it('should handle different user IDs', async () => {
      for (const id of [1, 100, 999]) {
        mockQueryOne.mockResolvedValueOnce(createMockUser({ id }));
        const result = await getUserById(id);
        expect(result?.id).toBe(id);
      }
    });
  });

  describe('getUserByAlias', () => {
    it('should return user when found by alias', async () => {
      const mockUser = createMockUser({ alias: 'TestUser' });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await getUserByAlias('TestUser');

      expect(result).toEqual(mockUser);
      expect(mockQueryOne).toHaveBeenCalledWith(
        expect.stringContaining('SELECT * FROM users WHERE LOWER(alias)'),
        ['TestUser']
      );
    });

    it('should return null for non-existent alias', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      const result = await getUserByAlias('NonExistent');

      expect(result).toBeNull();
    });

    it('should be case-sensitive', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      await getUserByAlias('testuser');

      expect(mockQueryOne).toHaveBeenCalledWith(
        expect.any(String),
        ['testuser']
      );
    });

    it('should handle special characters in alias', async () => {
      const specialAlias = 'Test_User-123';
      mockQueryOne.mockResolvedValueOnce(createMockUser({ alias: specialAlias }));

      const result = await getUserByAlias(specialAlias);

      expect(result?.alias).toBe(specialAlias);
    });
  });

  describe('createUser', () => {
    it('should create user with basic info', async () => {
      const mockUser = createMockUser({
        telegram_id: 123456789,
        first_name: 'John',
        last_name: 'Doe',
      });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await createUser(123456789, 'John', 'Doe');

      expect(result).toEqual(mockUser);
      expect(mockQueryOne).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO users'),
        expect.any(Array)
      );
    });

    it('should handle optional parameters', async () => {
      const mockUser = createMockUser({ telegram_id: 123456789 });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await createUser(123456789);

      expect(result).toEqual(mockUser);
    });

    it('should set admin role for initial admin', async () => {
      const mockAdminUser = createMockUser({
        telegram_id: 999999999,
        role: 'admin',
      });
      mockQueryOne.mockResolvedValueOnce(mockAdminUser);

      const result = await createUser(999999999);

      expect(result.role).toBe('admin');
    });

    it('should set user role for non-admin', async () => {
      const mockUser = createMockUser({
        telegram_id: 123456789,
        role: 'user',
      });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await createUser(123456789);

      expect(result.role).toBe('user');
    });

    it('should throw error if creation fails', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      await expect(createUser(123456789)).rejects.toThrow(/Failed to create user/);
    });

    it('should include all optional profile fields', async () => {
      const mockUser = createMockUser({
        telegram_id: 123456789,
        first_name: 'John',
        last_name: 'Doe',
        username: 'johndoe',
        language_code: 'en',
      });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await createUser(123456789, 'John', 'Doe', 'johndoe', 'en');

      expect(result.first_name).toBe('John');
      expect(result.last_name).toBe('Doe');
      expect(result.username).toBe('johndoe');
      expect(result.language_code).toBe('en');
    });
  });

  describe('Edge Cases', () => {
    it('should handle very large telegram IDs', async () => {
      const largeId = 9999999999;
      const mockUser = createMockUser({ telegram_id: largeId });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await getUserByTelegramId(largeId);

      expect(result?.telegram_id).toBe(largeId);
    });

    it('should handle empty strings in optional fields', async () => {
      const mockUser = createMockUser({
        first_name: '',
        last_name: '',
        username: '',
      });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await createUser(123456789, '', '', '');

      expect(result).toBeDefined();
    });

    it('should handle null values gracefully', async () => {
      const mockUser = createMockUser({
        first_name: null,
        last_name: null,
        username: null,
      });
      mockQueryOne.mockResolvedValueOnce(mockUser);

      const result = await createUser(123456789, undefined, undefined, undefined);

      expect(result).toBeDefined();
    });
  });

  describe('Concurrent Access', () => {
    it('should handle multiple simultaneous getUserByAlias calls', async () => {
      const aliases = ['User1', 'User2', 'User3'];
      const mockUsers = aliases.map((alias) => createMockUser({ alias }));

      mockQueryOne
        .mockResolvedValueOnce(mockUsers[0])
        .mockResolvedValueOnce(mockUsers[1])
        .mockResolvedValueOnce(mockUsers[2]);

      const results = await Promise.all(
        aliases.map((alias) => getUserByAlias(alias))
      );

      expect(results).toHaveLength(3);
      expect(mockQueryOne).toHaveBeenCalledTimes(3);
    });
  });
});
