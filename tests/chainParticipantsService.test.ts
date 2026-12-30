// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for chainParticipantsService.
 * Mirrors the mocking pattern used in tests/mediaService.test.ts.
 */

jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

import { queryOne, queryMany } from '../src/db';
import {
  getChainRootForMessage,
  getChainParticipants,
  __resetChainCachesForTests,
  __stopChainCachesForTests,
} from '../src/bot/services/chainParticipantsService';

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;
const mockedQueryMany = queryMany as jest.MockedFunction<typeof queryMany>;

beforeEach(() => {
  jest.clearAllMocks();
  __resetChainCachesForTests();
});

afterAll(() => {
  __stopChainCachesForTests();
});

describe('getChainRootForMessage', () => {
  it('returns parent.chain_root_id when present', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: 10 } as any);
    const root = await getChainRootForMessage(50);
    expect(root).toBe(10);
    expect(mockedQueryOne).toHaveBeenCalledTimes(1);
  });

  it('falls back to parent.id when parent has no chain_root_id', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: null } as any);
    const root = await getChainRootForMessage(50);
    expect(root).toBe(50);
  });

  it('returns null when parent message does not exist', async () => {
    mockedQueryOne.mockResolvedValueOnce(null as any);
    const root = await getChainRootForMessage(999);
    expect(root).toBeNull();
  });

  it('caches results — second call does not hit the database', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: 10 } as any);
    await getChainRootForMessage(50);
    await getChainRootForMessage(50);
    expect(mockedQueryOne).toHaveBeenCalledTimes(1);
  });
});

describe('getChainParticipants', () => {
  it('returns up to 6 most-recent distinct senders, excluding the current user', async () => {
    // Mock returns 5 distinct senders, current sender (id=42) is excluded by caller.
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 7 },
      { sender_user_id: 8 },
      { sender_user_id: 9 },
      { sender_user_id: 42 },  // current sender — must be filtered
      { sender_user_id: 11 },
    ] as any);
    const ids = await getChainParticipants(100, 42);
    expect(ids).toEqual(new Set([7, 8, 9, 11]));
  });

  it('returns an empty set when chain has only the current sender', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 42 },
    ] as any);
    const ids = await getChainParticipants(100, 42);
    expect(ids.size).toBe(0);
  });

  it('caches results — second call does not hit the database', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 7 },
    ] as any);
    await getChainParticipants(100, 42);
    await getChainParticipants(100, 42);
    expect(mockedQueryMany).toHaveBeenCalledTimes(1);
  });

  it('applies excludeUserId filter against cached values', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 7 },
      { sender_user_id: 8 },
    ] as any);
    // First call excludes 7
    const a = await getChainParticipants(100, 7);
    expect(a).toEqual(new Set([8]));
    // Second call (cached) excludes 8 — should still return 7
    const b = await getChainParticipants(100, 8);
    expect(b).toEqual(new Set([7]));
    expect(mockedQueryMany).toHaveBeenCalledTimes(1);
  });

  it('issues the correct SQL with chain_root_id filter and LIMIT 6', async () => {
    mockedQueryMany.mockResolvedValueOnce([] as any);
    await getChainParticipants(100, 42);
    const sql = (mockedQueryMany.mock.calls[0][0] as string).replace(/\s+/g, ' ');
    expect(sql).toContain('chain_root_id = $1 OR id = $1');
    expect(sql).toContain('LIMIT 6');
    expect(mockedQueryMany.mock.calls[0][1]).toEqual([100]);
  });
});
