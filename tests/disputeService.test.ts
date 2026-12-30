// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/db', () => ({
  queryOne: jest.fn(),
  queryMany: jest.fn(),
  query: jest.fn(),
}));
jest.mock('../src/bot/services/fileService', () => ({
  getOrCreateFile: jest.fn(),
}));
jest.mock('../src/db/transactions', () => ({
  transaction: jest.fn(),
}));
import { queryOne, queryMany } from '../src/db';
import { getOrCreateFile } from '../src/bot/services/fileService';
import { transaction } from '../src/db/transactions';
import {
  createDisputeInline,
  createDisputeFromCandidate,
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
  listOpenDisputes,
  getOpenDisputeCount,
  createDisputeCandidate,
  sweepExpiredCandidates,
} from '../src/bot/services/disputeService';

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;
const mockedGetOrCreateFile = getOrCreateFile as jest.MockedFunction<typeof getOrCreateFile>;
const mockedTransaction = transaction as unknown as jest.MockedFunction<(cb: (client: any) => Promise<any>) => Promise<any>>;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('disputeService.createDisputeInline', () => {
  it('inserts a tier-2 dispute with both file IDs', async () => {
    mockedQueryOne.mockResolvedValueOnce({ sender_user_id: 42 } as any);
    mockedQueryOne.mockResolvedValueOnce({ id: 7, status: 'open' } as any);

    const dispute = await createDisputeInline({
      disputerUserId: 11,
      previousMessageId: 100,
      newFileId: 200,
      previousFileId: 201,
      tier: 2,
    });

    expect(dispute.id).toBe(7);
    expect(dispute.status).toBe('open');
    expect(mockedQueryOne.mock.calls[1][1]).toEqual(
      expect.arrayContaining([11, 42, 100, 201, 200, 2])
    );
  });

  it('throws if the previous message no longer exists', async () => {
    mockedQueryOne.mockResolvedValueOnce(null);
    await expect(
      createDisputeInline({
        disputerUserId: 11,
        previousMessageId: 100,
        newFileId: 200,
        previousFileId: 201,
        tier: 2,
      })
    ).rejects.toThrow(/previous message/i);
  });
});

describe('disputeService.createDisputeFromCandidate', () => {
  it('reads candidate, creates file, inserts dispute, deletes candidate', async () => {
    mockedQueryOne.mockResolvedValueOnce({
      id: 5,
      telegram_file_id: 'tf123',
      telegram_file_unique_id: 'unq123',
      mime_type: 'image/jpeg',
      media_type: 'photo',
      sender_user_id: 11,
      previous_message_id: 100,
      previous_file_id: 201,
      tier: 1,
      expires_at: new Date(Date.now() + 86400000),
    } as any);
    mockedQueryOne.mockResolvedValueOnce({ sender_user_id: 42 } as any);
    mockedGetOrCreateFile.mockResolvedValueOnce({ id: 200 } as any);
    mockedTransaction.mockImplementation(async (cb: any) => {
      const fakeClient = {
        query: jest.fn()
          .mockResolvedValueOnce({ rows: [{ id: 9, status: 'open' }], rowCount: 1 })
          .mockResolvedValueOnce({ rows: [], rowCount: 1 }),
      };
      return cb(fakeClient);
    });

    const dispute = await createDisputeFromCandidate(5, 11);

    expect(dispute.id).toBe(9);
    expect(mockedGetOrCreateFile).toHaveBeenCalledWith(
      expect.objectContaining({ file_id: 'tf123', file_unique_id: 'unq123' })
    );
  });

  it('throws if the candidate has expired', async () => {
    mockedQueryOne.mockResolvedValueOnce({
      id: 5,
      expires_at: new Date(Date.now() - 1000),
      sender_user_id: 11,
      previous_message_id: 100,
      tier: 1,
    } as any);
    await expect(createDisputeFromCandidate(5, 11)).rejects.toThrow(/expired/i);
  });

  it('throws if the candidate belongs to a different user', async () => {
    mockedQueryOne.mockResolvedValueOnce({
      id: 5,
      expires_at: new Date(Date.now() + 86400000),
      sender_user_id: 99,
      previous_message_id: 100,
      tier: 1,
    } as any);
    await expect(createDisputeFromCandidate(5, 11)).rejects.toThrow(/unauthorized|mismatch/i);
  });
});

describe('disputeService.confirmDuplicate', () => {
  it('marks the dispute confirmed_duplicate with mod + note', async () => {
    (queryOne as jest.Mock).mockResolvedValueOnce({ id: 1, status: 'confirmed_duplicate' });
    await confirmDuplicate(1, 99, 'truly the same');
    expect((queryOne as jest.Mock).mock.calls[0][1]).toEqual([
      'confirmed_duplicate', 99, 'truly the same', 1,
    ]);
  });
});

describe('disputeService.whitelistDispute', () => {
  it('rejects when either file_id is null', async () => {
    mockedTransaction.mockImplementation(async (cb: any) => {
      const fakeClient = {
        query: jest.fn().mockResolvedValueOnce({
          rows: [{ id: 1, new_file_id: null, previous_file_id: 7 }],
        }),
      };
      return cb(fakeClient);
    });
    await expect(whitelistDispute(1, 99)).rejects.toThrow(/missing.*file/i);
  });

  it('inserts whitelist pair (canonical order) then UPDATEs dispute, all in one txn', async () => {
    const queries: any[] = [];
    mockedTransaction.mockImplementation(async (cb: any) => {
      const fakeClient = {
        query: jest.fn((sql: string, params: any[]) => {
          queries.push({ sql, params });
          if (sql.includes('SELECT * FROM dedupe_disputes')) {
            return Promise.resolve({ rows: [{ id: 1, new_file_id: 5, previous_file_id: 7 }] });
          }
          if (sql.includes('INSERT INTO dedupe_whitelist')) {
            return Promise.resolve({ rows: [], rowCount: 1 });
          }
          if (sql.includes('UPDATE dedupe_disputes')) {
            return Promise.resolve({ rows: [{ id: 1, status: 'whitelisted' }] });
          }
          return Promise.resolve({ rows: [] });
        }),
      };
      return cb(fakeClient);
    });

    await whitelistDispute(1, 99, 'pair confirmed distinct');

    // Verify the whitelist insert used canonical (lo, hi) ordering (5, 7)
    const wlInsert = queries.find((q) => q.sql.includes('INSERT INTO dedupe_whitelist'));
    expect(wlInsert.params).toEqual([5, 7, 99]);
  });
});

describe('disputeService.listOpenDisputes', () => {
  it('returns the rows queryMany returns', async () => {
    (queryMany as jest.Mock).mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    const out = await listOpenDisputes({ limit: 50, offset: 0 });
    expect(out).toHaveLength(2);
  });
});

describe('disputeService.createDisputeCandidate', () => {
  it('inserts a candidate with 24h expiry', async () => {
    (queryOne as jest.Mock).mockResolvedValueOnce({ id: 77 });
    const id = await createDisputeCandidate({
      telegramFileId: 'tf',
      telegramFileUniqueId: 'unq',
      mimeType: 'image/jpeg',
      mediaType: 'photo',
      senderUserId: 11,
      previousMessageId: 100,
      previousFileId: 201,
      tier: 1,
    });
    expect(id).toBe(77);
    const args = (queryOne as jest.Mock).mock.calls[0][1];
    expect(args[0]).toBe('tf');
    expect(args[8].getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
  });
});

describe('disputeService.sweepExpiredCandidates', () => {
  it('returns the count returned by the DELETE-RETURNING aggregate', async () => {
    (queryOne as jest.Mock).mockResolvedValueOnce({ count: '4' });
    const n = await sweepExpiredCandidates();
    expect(n).toBe(4);
  });
});
