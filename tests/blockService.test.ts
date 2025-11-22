/**
 * Unit tests for blockService
 * Tests user blocking functionality
 */

// Mock database module
const mockQuery = jest.fn();
const mockQueryOne = jest.fn();
const mockQueryMany = jest.fn();

jest.mock('../src/db', () => ({
  query: mockQuery,
  queryOne: mockQueryOne,
  queryMany: mockQueryMany,
}));

import {
  blockUser,
  unblockUser,
  isBlocked,
  getBlockedUsers,
  getUsersWhoBlocked,
  toggleBlock,
  Block,
} from '../src/bot/services/blockService';

describe('Block Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('blockUser', () => {
    it('should create a new block if not already blocked', async () => {
      const mockBlock: Block = {
        id: 1,
        blocker_user_id: 1,
        blocked_user_id: 2,
        created_at: new Date(),
      };

      mockQueryOne
        .mockResolvedValueOnce(null) // First check: not already blocked
        .mockResolvedValueOnce(mockBlock); // Create block

      const result = await blockUser(1, 2);

      expect(result).toEqual(mockBlock);
      expect(mockQueryOne).toHaveBeenCalledTimes(2);
    });

    it('should return existing block if already blocked', async () => {
      const existingBlock: Block = {
        id: 1,
        blocker_user_id: 1,
        blocked_user_id: 2,
        created_at: new Date(),
      };

      mockQueryOne.mockResolvedValueOnce(existingBlock);

      const result = await blockUser(1, 2);

      expect(result).toEqual(existingBlock);
      expect(mockQueryOne).toHaveBeenCalledTimes(1);
    });

    it('should throw error if block creation fails', async () => {
      mockQueryOne
        .mockResolvedValueOnce(null) // Not already blocked
        .mockResolvedValueOnce(null); // Block creation failed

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
    it('should return true when user is blocked', async () => {
      mockQueryOne.mockResolvedValueOnce({ count: '1' });

      const result = await isBlocked(1, 2);

      expect(result).toBe(true);
    });

    it('should return false when user is not blocked', async () => {
      mockQueryOne.mockResolvedValueOnce({ count: '0' });

      const result = await isBlocked(1, 2);

      expect(result).toBe(false);
    });

    it('should handle null result gracefully', async () => {
      mockQueryOne.mockResolvedValueOnce(null);

      const result = await isBlocked(1, 2);

      expect(result).toBe(false);
    });

    it('should parse string count correctly', async () => {
      mockQueryOne.mockResolvedValueOnce({ count: '5' });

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
    it('should unblock user if already blocked', async () => {
      mockQueryOne.mockResolvedValueOnce({ count: '1' }); // isBlocked returns true
      mockQuery.mockResolvedValueOnce({ rowCount: 1 }); // unblockUser succeeds

      const result = await toggleBlock(1, 2);

      expect(result).toBe(false); // false means now unblocked
      expect(mockQuery).toHaveBeenCalled();
    });

    it('should block user if not already blocked', async () => {
      mockQueryOne
        .mockResolvedValueOnce({ count: '0' }) // isBlocked returns false
        .mockResolvedValueOnce(null) // blockUser: not already blocked
        .mockResolvedValueOnce({ // blockUser: create block
          id: 1,
          blocker_user_id: 1,
          blocked_user_id: 2,
          created_at: new Date(),
        });

      const result = await toggleBlock(1, 2);

      expect(result).toBe(true); // true means now blocked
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
      mockQueryOne
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('Check constraint violation'));

      await expect(blockUser(1, 1)).rejects.toThrow();
    });
  });
});
