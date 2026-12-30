// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import * as settingsService from '../../src/bot/services/settingsService';
import { transaction } from '../../src/db';
import { settingsManager } from '../../src/utils/settingsManager';
import { auditSystemEvent } from '../../src/utils/auditLog';

jest.mock('../../src/db', () => ({
  transaction: jest.fn(),
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));
jest.mock('../../src/utils/settingsManager', () => ({
  settingsManager: { refresh: jest.fn().mockResolvedValue(undefined) },
  parseSettingValue: (s: any) => {
    if (typeof s.value === 'string') {
      try { return JSON.parse(s.value); } catch { return s.value; }
    }
    return s.value;
  },
}));
jest.mock('../../src/utils/auditLog', () => ({
  auditSystemEvent: jest.fn().mockResolvedValue(undefined),
}));

const mockTransaction = transaction as jest.MockedFunction<typeof transaction>;

describe('updateSettingsBatch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls transaction() once with all updates inside the callback', async () => {
    const fakeClient: any = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100old"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100new"', type: 'string' }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'approval_topic_id', value: '""', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'approval_topic_id', value: '"7"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    const result = await settingsService.updateSettingsBatch(
      [
        { key: 'admin_group_chat_id', value: '-100new' },
        { key: 'approval_topic_id', value: '7' },
      ],
      999
    );

    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(fakeClient.query).toHaveBeenCalledTimes(4);
    expect(result).toHaveLength(2);
    expect(result[0].key).toBe('admin_group_chat_id');
    expect(result[1].key).toBe('approval_topic_id');
  });

  it('refreshes settingsManager once after the transaction commits', async () => {
    const fakeClient: any = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ key: 'lobby_name', value: '"old"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'lobby_name', value: '"new"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await settingsService.updateSettingsBatch(
      [{ key: 'lobby_name', value: 'new' }],
      999
    );

    expect(settingsManager.refresh).toHaveBeenCalledTimes(1);
  });

  it('fires admin_group_chat_id audit event when that key changed', async () => {
    const fakeClient: any = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100old"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100new"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await settingsService.updateSettingsBatch(
      [{ key: 'admin_group_chat_id', value: '-100new' }],
      999
    );

    expect(auditSystemEvent).toHaveBeenCalledWith(
      expect.stringContaining('Admin Group Changed'),
      expect.stringContaining('-100new')
    );
  });

  it('does not fire admin_group audit when value unchanged', async () => {
    const fakeClient: any = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100same"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100same"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await settingsService.updateSettingsBatch(
      [{ key: 'admin_group_chat_id', value: '-100same' }],
      999
    );

    expect(auditSystemEvent).not.toHaveBeenCalled();
  });

  it('rejects when updates array is empty', async () => {
    await expect(
      settingsService.updateSettingsBatch([], 999)
    ).rejects.toThrow(/at least one update/i);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it('throws when a setting key is unknown', async () => {
    const fakeClient: any = {
      query: jest.fn().mockResolvedValueOnce({ rows: [], rowCount: 0 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await expect(
      settingsService.updateSettingsBatch(
        [{ key: 'nonexistent_key', value: 1 }],
        999
      )
    ).rejects.toThrow(/not found/i);
  });
});
