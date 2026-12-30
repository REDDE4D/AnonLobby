// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unit tests for getMessagesByIds soft-delete handling.
 * Default excludes soft-deleted rows (so lobby relay never replays deleted media);
 * includeDeleted=true returns them (for admin audit views like Approval History).
 */

jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

jest.mock('../src/bot/services/fileService', () => ({
  getOrCreateFile: jest.fn().mockResolvedValue(null),
  getFileById: jest.fn(),
  fileToFileData: jest.fn(),
}));

import { getMessagesByIds } from '../src/bot/services/mediaService';
import { queryMany } from '../src/db';

const mockedQueryMany = queryMany as jest.MockedFunction<typeof queryMany>;

describe('getMessagesByIds', () => {
  beforeEach(() => jest.clearAllMocks());

  it('excludes soft-deleted rows by default', async () => {
    mockedQueryMany.mockResolvedValue([]);
    await getMessagesByIds([1, 2]);
    const sql = mockedQueryMany.mock.calls[0][0] as string;
    expect(sql).toContain('is_deleted');
  });

  it('includes soft-deleted rows when includeDeleted=true', async () => {
    mockedQueryMany.mockResolvedValue([]);
    await getMessagesByIds([1, 2], true);
    const sql = mockedQueryMany.mock.calls[0][0] as string;
    expect(sql).not.toContain('is_deleted');
  });

  it('returns [] for empty input without querying', async () => {
    const res = await getMessagesByIds([]);
    expect(res).toEqual([]);
    expect(mockedQueryMany).not.toHaveBeenCalled();
  });
});
