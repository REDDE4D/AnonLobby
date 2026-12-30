// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock all external deps before importing the SUT.
vi.mock('./botMessenger.js', () => ({
  getBotUsernameAndId: vi.fn(),
  sendBotMediaByFileId: vi.fn(),
}));
vi.mock('./pythonBridge.js', () => ({ runPyScript: vi.fn() }));
vi.mock('./telegramAccountService.js', () => ({
  loadDecryptedAccount: vi.fn(),
  getDisputePreviewAccountId: vi.fn(),
}));
vi.mock('../db/models.js', () => {
  const store = new Map<string, any>();
  // accountStore lets tests control which Telegram accounts "exist".
  const accountStore = new Map<string, any>([['acct-1', { _id: 'acct-1', status: 'active' }]]);
  return {
    __store: store,
    __accountStore: accountStore,
    DisputeMaterializationModel: {
      findById: (id: string) => ({ lean: async () => store.get(id) ?? null }),
      findOneAndUpdate: async (q: any, doc: any) => { store.set(doc._id, doc); return doc; },
      deleteOne: async (q: any) => { store.delete(q._id); return { deletedCount: 1 }; },
      find: (q: any) => ({ lean: async () => Array.from(store.values()) }),
    },
    TelegramAccountModel: {
      findById: (id: string) => ({ lean: async () => accountStore.get(id) ?? null }),
      findOne: (q: any) => ({
        sort: () => ({
          lean: async () =>
            Array.from(accountStore.values()).find((a) => a.status === 'active') ?? null,
        }),
        // some call sites use findOne(...).lean() without sort()
        lean: async () =>
          Array.from(accountStore.values()).find((a) => a.status === 'active') ?? null,
      }),
    },
  };
});

import { materializeDispute, cleanupDisputePreview, sweepStaleMaterializations, pickPreviewAccount } from './disputePreviewService';
import { getBotUsernameAndId, sendBotMediaByFileId } from './botMessenger.js';
import { runPyScript } from './pythonBridge.js';
import { loadDecryptedAccount, getDisputePreviewAccountId } from './telegramAccountService.js';
import * as models from '../db/models.js';

const mGetMe = getBotUsernameAndId as unknown as ReturnType<typeof vi.fn>;
const mSend = sendBotMediaByFileId as unknown as ReturnType<typeof vi.fn>;
const mPy = runPyScript as unknown as ReturnType<typeof vi.fn>;
const mAcct = loadDecryptedAccount as unknown as ReturnType<typeof vi.fn>;
const mPickId = getDisputePreviewAccountId as unknown as ReturnType<typeof vi.fn>;

function resetAccountStore() {
  const s = (models as any).__accountStore as Map<string, any>;
  s.clear();
  s.set('acct-1', { _id: 'acct-1', status: 'active' });
}

beforeEach(() => {
  vi.clearAllMocks();
  (models as any).__store.clear();
  resetAccountStore();
  mPickId.mockResolvedValue(null);
  mAcct.mockResolvedValue({ id: 'acct-1', apiId: 1, apiHash: 'h', sessionString: 's', telegramUserId: 555, label: 'dash' });
  mGetMe.mockResolvedValue({ id: 999, username: 'mybot' });
  mSend.mockResolvedValue({ ok: true, messageId: 42 });
  // start_bot.py then download_messages.py
  mPy.mockImplementation(async (script: string) => {
    if (script === 'start_bot.py') return { ok: true, botUserId: 999 };
    if (script === 'download_messages.py') {
      return { ok: true, files: [{ messageId: 42, path: '/tmp/x/42', mimeType: 'video/mp4', size: 123 }] };
    }
    return { ok: false, error: 'unexpected' };
  });
});

describe('materializeDispute', () => {
  it('sends each side, downloads, and returns a manifest', async () => {
    const manifest = await materializeDispute({
      botId: 'bot-1',
      disputeId: 7,
      sides: [
        { side: 'previous', fileId: 'fid-a', mediaType: 'video' },
        { side: 'new', fileId: 'fid-b', mediaType: 'video' },
      ],
    });
    expect(mSend).toHaveBeenCalledTimes(2);
    expect(manifest.sides).toEqual([
      { side: 'previous', contentType: 'video/mp4' },
      { side: 'new', contentType: 'video/mp4' },
    ]);
    // Regression: download must resolve the bot by USERNAME, not bare user_id
    // (a fresh StringSession client can't resolve a bare numeric id).
    const dlCall = mPy.mock.calls.find((c) => c[0] === 'download_messages.py');
    expect(dlCall?.[1]).toMatchObject({ botUsername: 'mybot' });
    expect(dlCall?.[1]).not.toHaveProperty('botUserId');
  });

  it('throws a typed error when the bot cannot be resolved', async () => {
    mGetMe.mockResolvedValue(null);
    await expect(materializeDispute({
      botId: 'bot-x', disputeId: 7,
      sides: [{ side: 'new', fileId: 'fid', mediaType: 'video' }],
    })).rejects.toThrow(/bot/i);
  });
});

describe('cleanupDisputePreview', () => {
  it('deletes DM messages then removes the record', async () => {
    // Seed a record via materialize first.
    await materializeDispute({
      botId: 'bot-1', disputeId: 7,
      sides: [{ side: 'new', fileId: 'fid-b', mediaType: 'video' }],
    });
    mPy.mockResolvedValueOnce({ ok: true, deleted: 1 }); // delete_messages.py
    await cleanupDisputePreview('bot-1', 7);
    const delCall = mPy.mock.calls.find((c) => c[0] === 'delete_messages.py');
    expect(delCall).toBeTruthy();
    // delete must also resolve by username (from the stored record).
    expect(delCall?.[1]).toMatchObject({ botUsername: 'mybot' });
  });

  it('is a no-op when there is no materialization', async () => {
    await expect(cleanupDisputePreview('bot-1', 999)).resolves.toBeUndefined();
  });
});

describe('sweepStaleMaterializations', () => {
  it('cleans records older than the cutoff', async () => {
    const n = await sweepStaleMaterializations(0); // everything is "stale"
    expect(typeof n).toBe('number');
  });
});

describe('pickPreviewAccount', () => {
  it('uses the designated account when set and active', async () => {
    const accts = (models as any).__accountStore as Map<string, any>;
    accts.set('acct-2', { _id: 'acct-2', status: 'active' });
    mPickId.mockResolvedValue('acct-2');
    expect(await pickPreviewAccount()).toBe('acct-2');
  });

  it('falls back to an active account when the designated one is inactive', async () => {
    const accts = (models as any).__accountStore as Map<string, any>;
    accts.set('acct-2', { _id: 'acct-2', status: 'logged_out' });
    mPickId.mockResolvedValue('acct-2');
    expect(await pickPreviewAccount()).toBe('acct-1'); // the active fallback
  });

  it('falls back to an active account when no designation is set', async () => {
    mPickId.mockResolvedValue(null);
    expect(await pickPreviewAccount()).toBe('acct-1');
  });

  it('throws when there is no active account at all', async () => {
    const accts = (models as any).__accountStore as Map<string, any>;
    accts.clear();
    mPickId.mockResolvedValue(null);
    await expect(pickPreviewAccount()).rejects.toThrow(/No active Dashboard Account/);
  });
});
