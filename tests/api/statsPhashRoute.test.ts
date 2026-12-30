// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../../src/db', () => ({
  queryMany: jest.fn(),
  queryOne: jest.fn(),
}));

import { queryMany } from '../../src/db';

const mockedQueryMany = queryMany as jest.MockedFunction<typeof queryMany>;

describe('GET /api/stats/phash', () => {
  beforeEach(() => mockedQueryMany.mockReset());

  it('returns counts grouped by phash_status', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { status: 'computed', count: '100' },
      { status: 'pending', count: '5' },
      { status: 'failed', count: '2' },
      { status: 'skipped', count: '20' },
      { status: 'null', count: '3' },
    ] as any);

    const { handleGetPhashDistribution } = require('../../src/api/routes/statsRoutes');
    const req = {} as any;
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() } as any;
    await handleGetPhashDistribution(req, res);

    expect(res.json).toHaveBeenCalledWith({
      computed: 100,
      pending: 5,
      failed: 2,
      skipped: 20,
      null: 3,
      total: 130,
    });
  });

  it('returns zeros when files table is empty', async () => {
    mockedQueryMany.mockResolvedValueOnce([]);
    const { handleGetPhashDistribution } = require('../../src/api/routes/statsRoutes');
    const req = {} as any;
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() } as any;
    await handleGetPhashDistribution(req, res);
    expect(res.json).toHaveBeenCalledWith({
      computed: 0,
      pending: 0,
      failed: 0,
      skipped: 0,
      null: 0,
      total: 0,
    });
  });

  it('returns 500 on DB error', async () => {
    mockedQueryMany.mockRejectedValueOnce(new Error('db down'));
    const { handleGetPhashDistribution } = require('../../src/api/routes/statsRoutes');
    const req = {} as any;
    const res = { json: jest.fn(), status: jest.fn().mockReturnThis() } as any;
    await handleGetPhashDistribution(req, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});
