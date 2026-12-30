// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

import { queryOne } from '../src/db';
import { isWhitelisted, addWhitelistPair } from '../src/bot/services/dedupeWhitelistService';

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;

describe('dedupeWhitelistService', () => {
  beforeEach(() => mockedQueryOne.mockReset());

  describe('isWhitelisted', () => {
    it('returns true when the canonical pair exists', async () => {
      mockedQueryOne.mockResolvedValueOnce({ id: 1 } as any);
      const result = await isWhitelisted(5, 9);
      expect(result).toBe(true);
      const [, params] = mockedQueryOne.mock.calls[0];
      expect(params).toEqual([5, 9]);
    });

    it('canonicalises the pair so order does not matter', async () => {
      mockedQueryOne.mockResolvedValueOnce(null);
      await isWhitelisted(9, 5);
      const [, params] = mockedQueryOne.mock.calls[0];
      expect(params).toEqual([5, 9]);
    });

    it('returns false when no row exists', async () => {
      mockedQueryOne.mockResolvedValueOnce(null);
      expect(await isWhitelisted(1, 2)).toBe(false);
    });
  });

  describe('addWhitelistPair', () => {
    it('inserts with canonical ordering', async () => {
      mockedQueryOne.mockResolvedValueOnce({ id: 7 } as any);
      await addWhitelistPair(9, 5, 42);
      const [sql, params] = mockedQueryOne.mock.calls[0];
      expect(sql).toMatch(/INSERT INTO dedupe_whitelist/);
      expect(params).toEqual([5, 9, 42]);
    });

    it('throws if file_id_a equals file_id_b', async () => {
      await expect(addWhitelistPair(5, 5, 42)).rejects.toThrow(/same file/i);
    });
  });
});
