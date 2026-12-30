// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

import { queryMany } from '../src/db';
import {
  findSimilarByPerceptualHash,
} from '../src/bot/services/mediaService';

const mockedQueryMany = queryMany as jest.MockedFunction<typeof queryMany>;

describe('findSimilarByPerceptualHash', () => {
  beforeEach(() => mockedQueryMany.mockReset());

  it('returns null when no candidates exist', async () => {
    mockedQueryMany.mockResolvedValueOnce([]);
    const result = await findSimilarByPerceptualHash(
      Buffer.alloc(8, 0x00),
      30,
      6,
      999 /* excludeFileId */
    );
    expect(result).toBeNull();
  });

  it('returns the first row within the threshold', async () => {
    const targetHash = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const closeHash = Buffer.from([0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]); // 1 bit diff
    const farHash  = Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]); // 64 bit diff
    mockedQueryMany.mockResolvedValueOnce([
      { id: 100, phash: farHash, first_seen_at: new Date() },
      { id: 101, phash: closeHash, first_seen_at: new Date() },
    ] as any);
    const result = await findSimilarByPerceptualHash(targetHash, 30, 6, 999);
    expect(result?.id).toBe(101);
  });

  it('skips candidates above the threshold', async () => {
    const targetHash = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    const farHash = Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    mockedQueryMany.mockResolvedValueOnce([
      { id: 200, phash: farHash, first_seen_at: new Date() },
    ] as any);
    const result = await findSimilarByPerceptualHash(targetHash, 30, 6, 999);
    expect(result).toBeNull();
  });

  it('excludes the candidate row with id == excludeFileId', async () => {
    const targetHash = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    mockedQueryMany.mockResolvedValueOnce([
      { id: 555, phash: targetHash, first_seen_at: new Date() },
    ] as any);
    const result = await findSimilarByPerceptualHash(targetHash, 30, 6, 555);
    expect(result).toBeNull();
  });

  it('passes windowDays=0 as "unlimited" (no cutoff in SQL params)', async () => {
    mockedQueryMany.mockResolvedValueOnce([]);
    await findSimilarByPerceptualHash(Buffer.alloc(8), 0, 6, 999);
    const [sql, params] = mockedQueryMany.mock.calls[0];
    expect(sql).not.toMatch(/first_seen_at\s*>=/);
    expect(params).toEqual([]);
  });
});
