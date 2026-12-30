// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for POST /api/users/import-profile handler.
 * Verifies cross-bot copy carries NO stats (reputation / media counts).
 */

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../src/db/queries', () => ({
  query: mockQuery,
  queryOne: mockQueryOne,
}));

jest.mock('../src/bot/services/roleService', () => ({
  roleCache: {
    getByName: jest.fn((name: string) =>
      name === 'mod' ? { id: 2, name: 'mod' } : { id: 1, name: 'user' }),
    getById: jest.fn(),
  },
}));

jest.mock('../src/bot/services/user/recipientFilter', () => ({
  invalidateRecipientCache: jest.fn(),
}));

jest.mock('../src/bot/services/user', () => ({
  getUserByTelegramId: jest.fn(),
}));

import { handleImportProfile } from '../src/api/routes/users/userTransferRoutes';

function makeRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

beforeEach(() => {
  mockQuery.mockReset();
  mockQueryOne.mockReset();
});

test('new user copy zeroes stats even when body supplies non-zero values', async () => {
  // 1st queryOne = existing-user lookup -> none; 2nd = alias-owner lookup -> none;
  // 3rd = INSERT ... RETURNING id
  mockQueryOne
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ id: 42 });

  const req: any = {
    body: {
      telegramId: 555, alias: 'NeoCopy', role: 'mod',
      reputation: 999, weeklyMediaCount: 50, initialMediaCount: 7,
      isWhitelisted: true, firstName: 'N', overwrite: false,
    },
  };
  const res = makeRes();

  await handleImportProfile(req, res);

  // The INSERT is the 3rd queryOne call; params are the 2nd arg.
  const insertParams = mockQueryOne.mock.calls[2][1];
  // INSERT param order: telegramId, alias, roleId, roleName, reputation,
  // isWhitelisted, firstName, lastName, username, weeklyMediaCount, initialMediaCount
  expect(insertParams[4]).toBe(0);   // reputation
  expect(insertParams[9]).toBe(0);   // weekly_media_count
  expect(insertParams[10]).toBe(0);  // initial_media_count
  expect(res.json).toHaveBeenCalledWith({ success: true, userId: 42, created: true });
});

test('overwrite leaves existing target stats untouched (no stat columns in UPDATE)', async () => {
  // existing-user lookup -> found; alias-owner lookup -> none
  mockQueryOne
    .mockResolvedValueOnce({ id: 7, alias: 'old', reputation: 500 })
    .mockResolvedValueOnce(null);
  mockQuery.mockResolvedValueOnce(undefined);

  const req: any = {
    body: {
      telegramId: 555, alias: 'NeoCopy', role: 'user',
      reputation: 999, weeklyMediaCount: 50, initialMediaCount: 7,
      overwrite: true,
    },
  };
  const res = makeRes();

  await handleImportProfile(req, res);

  const updateSql: string = mockQuery.mock.calls[0][0];
  expect(updateSql).not.toMatch(/reputation/);
  expect(updateSql).not.toMatch(/weekly_media_count/);
  expect(updateSql).not.toMatch(/initial_media_count/);
  expect(res.json).toHaveBeenCalledWith({ success: true, userId: 7, created: false });
});

test('existing user without overwrite returns user_exists (regression)', async () => {
  mockQueryOne.mockResolvedValueOnce({ id: 7, alias: 'old', reputation: 500 });

  const req: any = { body: { telegramId: 555, alias: 'NeoCopy', overwrite: false } };
  const res = makeRes();

  await handleImportProfile(req, res);

  expect(res.json).toHaveBeenCalledWith({
    success: false,
    error: 'user_exists',
    existingUser: { id: 7, alias: 'old', reputation: 500 },
  });
});

test('alias owned by the SAME user (pg BIGINT string vs number) is NOT alias_taken', async () => {
  // overwrite path: existing user found, and the alias is owned by that same
  // telegram id — but pg returns telegram_id as a string. The handler must
  // coerce before comparing, else it falsely reports alias_taken.
  mockQueryOne
    .mockResolvedValueOnce({ id: 7, alias: 'old', reputation: 500 }) // existing user
    .mockResolvedValueOnce({ id: 7, telegram_id: '555' });           // alias owner = same user (string id)
  mockQuery.mockResolvedValueOnce(undefined);

  const req: any = { body: { telegramId: 555, alias: 'NeoCopy', overwrite: true } };
  const res = makeRes();

  await handleImportProfile(req, res);

  expect(res.json).toHaveBeenCalledWith({ success: true, userId: 7, created: false });
  expect(res.json).not.toHaveBeenCalledWith(
    expect.objectContaining({ error: 'alias_taken' })
  );
});

test('alias owned by a DIFFERENT user returns alias_taken', async () => {
  mockQueryOne
    .mockResolvedValueOnce(null)                          // no existing user by telegram_id
    .mockResolvedValueOnce({ id: 9, telegram_id: '999' }); // alias owned by a different user

  const req: any = { body: { telegramId: 555, alias: 'NeoCopy', overwrite: false } };
  const res = makeRes();

  await handleImportProfile(req, res);

  expect(res.json).toHaveBeenCalledWith({
    success: false,
    error: 'alias_taken',
    takenBy: { id: 9, telegramId: '999' },
  });
});
