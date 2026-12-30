// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for blockService
 * Tests user blocking functionality
 */

// Mock database module
const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockQueryMany = jest.fn();
const mockQueryCount = jest.fn();

jest.mock('../src/db', () => ({
  query: mockQuery,
  queryOne: mockQueryOne,
  queryMany: mockQueryMany,
  queryCount: mockQueryCount,
}));

import {
  blockUser,
  unblockUser,
  isBlocked,
  getBlockedUsers,
  getUsersWhoBlocked,
  toggleBlock,
} from '../src/bot/services/blockService';
import { Block } from '../src/types/database';

describe('Block Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('blockUser', () => {
    it('should create a new block using INSERT ON CONFLICT', async () => {
      const mockBlock: Block = {
        id: 1,
        blocker_user_id: 1,
        blocked_user_id: 2,
        created_at: new Date(),
      };

      // blockUser uses a single INSERT...ON CONFLICT...RETURNING * via queryOne
      mockQueryOne.mockResolvedValueOnce(mockBlock);

      const result = await blockUser(1, 2);

      expect(result).toEqual(mockBlock);
      expect(mockQueryOne).toHaveBeenCalledTimes(1);
      expect(mockQueryOne).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO blocks'),
        [1, 2]
      );
    });

    it('should return existing block if already blocked (ON CONFLICT path)', async () => {
      const existingBlock: Block = {
        id: 1,
        blocker_user_id: 1,
        blocked_user_id: 2,
        created_at: new Date(),
      };

      // ON CONFLICT DO UPDATE returns the existing row
      mockQueryOne.mockResolvedValueOnce(existingBlock);

      const result = await blockUser(1, 2);

      expect(result).toEqual(existingBlock);
      expect(mockQueryOne).toHaveBeenCalledTimes(1);
    });

    it('should throw error if block creation fails', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      await expect(blockUser(1, 2)).rejects.toThrow(
        /Failed to create block/
      );
    });
  });

  describe('unblockUser', () => {
    it('should return true when block is removed', async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 1 });

      const result = await unblockUser(1, 2);

      expect(result).toBe(true);
      expect(mockQuery).toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM blocks'),
        [1, 2]
      );
    });

    it('should return false when no block exists', async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 0 });

      const result = await unblockUser(1, 2);

      expect(result).toBe(false);
    });

    it('should handle null rowCount gracefully', async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: null });

      const result = await unblockUser(1, 2);

      expect(result).toBe(false);
    });
  });

  describe('isBlocked', () => {
    // isBlocked now uses queryCount (not queryOne)
    it('should return true when user is blocked', async () => {
      mockQueryCount.mockResolvedValueOnce(1);

      const result = await isBlocked(1, 2);

      expect(result).toBe(true);
    });

    it('should return false when user is not blocked', async () => {
      mockQueryCount.mockResolvedValueOnce(0);

      const result = await isBlocked(1, 2);

      expect(result).toBe(false);
    });

    it('should handle zero count gracefully', async () => {
      mockQueryCount.mockResolvedValueOnce(0);

      const result = await isBlocked(1, 2);

      expect(result).toBe(false);
    });

    it('should return true for count greater than 1', async () => {
      mockQueryCount.mockResolvedValueOnce(5);

      const result = await isBlocked(1, 2);

      expect(result).toBe(true);
    });
  });

  describe('getBlockedUsers', () => {
    it('should return array of blocked user IDs', async () => {
      const mockBlocks: Block[] = [
        { id: 1, blocker_user_id: 1, blocked_user_id: 2, created_at: new Date() },
        { id: 2, blocker_user_id: 1, blocked_user_id: 3, created_at: new Date() },
        { id: 3, blocker_user_id: 1, blocked_user_id: 4, created_at: new Date() },
      ];

      mockQueryMany.mockResolvedValueOnce(mockBlocks);

      const result = await getBlockedUsers(1);

      expect(result).toEqual([2, 3, 4]);
    });

    it('should return empty array when no blocks exist', async () => {
      mockQueryMany.mockResolvedValueOnce([]);

      const result = await getBlockedUsers(1);

      expect(result).toEqual([]);
    });
  });

  describe('getUsersWhoBlocked', () => {
    it('should return array of blocker user IDs', async () => {
      const mockBlocks: Block[] = [
        { id: 1, blocker_user_id: 2, blocked_user_id: 1, created_at: new Date() },
        { id: 2, blocker_user_id: 3, blocked_user_id: 1, created_at: new Date() },
        { id: 3, blocker_user_id: 4, blocked_user_id: 1, created_at: new Date() },
      ];

      mockQueryMany.mockResolvedValueOnce(mockBlocks);

      const result = await getUsersWhoBlocked(1);

      expect(result).toEqual([2, 3, 4]);
    });

    it('should return empty array when no users have blocked this user', async () => {
      mockQueryMany.mockResolvedValueOnce([]);

      const result = await getUsersWhoBlocked(1);

      expect(result).toEqual([]);
    });
  });

  describe('toggleBlock', () => {
    // toggleBlock now uses a single atomic CTE queryOne returning { is_blocked: boolean }
    it('should return false (unblocked) when block existed and was deleted', async () => {
      mockQueryOne.mockResolvedValueOnce({ is_blocked: false });

      const result = await toggleBlock(1, 2);

      expect(result).toBe(false);
      expect(mockQueryOne).toHaveBeenCalledTimes(1);
    });

    it('should return true (blocked) when no block existed and one was created', async () => {
      mockQueryOne.mockResolvedValueOnce({ is_blocked: true });

      const result = await toggleBlock(1, 2);

      expect(result).toBe(true);
      expect(mockQueryOne).toHaveBeenCalledTimes(1);
    });

    it('should return false when queryOne returns null', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      const result = await toggleBlock(1, 2);

      expect(result).toBe(false);
    });
  });

  describe('Edge Cases', () => {
    it('should handle blocking the same user twice idempotently', async () => {
      const existingBlock: Block = {
        id: 1,
        blocker_user_id: 1,
        blocked_user_id: 2,
        created_at: new Date(),
      };

      // Both calls hit ON CONFLICT and return the same block
      mockQueryOne.mockResolvedValue(existingBlock);

      const result1 = await blockUser(1, 2);
      const result2 = await blockUser(1, 2);

      expect(result1).toEqual(result2);
    });

    it('should handle unblocking a user who is not blocked', async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 0 });

      const result = await unblockUser(1, 2);

      expect(result).toBe(false);
    });

    it('should not allow blocking self (database constraint should prevent this)', async () => {
      // Note: This test documents expected behavior
      // The actual constraint is enforced at the database level
      mockQueryOne.mockRejectedValueOnce(new Error('Check constraint violation'));

      await expect(blockUser(1, 1)).rejects.toThrow();
    });
  });
});
