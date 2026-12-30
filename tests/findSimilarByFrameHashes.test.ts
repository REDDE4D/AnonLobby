// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

import { queryMany } from '../src/db';
import { findSimilarByFrameHashes } from '../src/bot/services/mediaService';

const mockedQueryMany = queryMany as jest.MockedFunction<typeof queryMany>;

describe('findSimilarByFrameHashes', () => {
  beforeEach(() => mockedQueryMany.mockReset());

  it('returns null when no candidates exist', async () => {
    mockedQueryMany.mockResolvedValueOnce([]);
    const result = await findSimilarByFrameHashes(
      [Buffer.alloc(8, 0x00)],
      30,
      8,
      999
    );
    expect(result).toBeNull();
  });

  it('hits when ANY new frame is within threshold of ANY stored frame', async () => {
    const newFrames = [
      Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
      Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
    ];
    const candidateFrames = [
      Buffer.from([0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa]), // far from both
      Buffer.from([0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]), // 1 bit diff from newFrames[1]
    ];
    mockedQueryMany.mockResolvedValueOnce([
      { id: 100, frame_hashes: candidateFrames, first_seen_at: new Date() },
    ] as any);
    const result = await findSimilarByFrameHashes(newFrames, 30, 8, 999);
    expect(result?.id).toBe(100);
  });

  it('misses when all pairs are above threshold', async () => {
    const newFrames = [Buffer.from([0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])];
    const candidateFrames = [Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])]; // 64 bit diff
    mockedQueryMany.mockResolvedValueOnce([
      { id: 200, frame_hashes: candidateFrames, first_seen_at: new Date() },
    ] as any);
    const result = await findSimilarByFrameHashes(newFrames, 30, 8, 999);
    expect(result).toBeNull();
  });

  it('excludes the candidate with id == excludeFileId', async () => {
    const same = [Buffer.alloc(8, 0x00)];
    mockedQueryMany.mockResolvedValueOnce([
      { id: 555, frame_hashes: same, first_seen_at: new Date() },
    ] as any);
    const result = await findSimilarByFrameHashes(same, 30, 8, 555);
    expect(result).toBeNull();
  });

  it('windowDays=0 yields unbounded scope with LIMIT 10000', async () => {
    mockedQueryMany.mockResolvedValueOnce([]);
    await findSimilarByFrameHashes([Buffer.alloc(8)], 0, 8, 999);
    const [sql, params] = mockedQueryMany.mock.calls[0];
    expect(sql).toMatch(/LIMIT\s+10000/);
    expect(sql).not.toMatch(/first_seen_at\s*>=/);
    expect(params).toEqual([]);
  });

  it('skips candidates with empty or null frame_hashes', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { id: 1, frame_hashes: null, first_seen_at: new Date() },
      { id: 2, frame_hashes: [], first_seen_at: new Date() },
    ] as any);
    const result = await findSimilarByFrameHashes(
      [Buffer.alloc(8, 0x00)],
      30,
      8,
      999
    );
    expect(result).toBeNull();
  });
});
