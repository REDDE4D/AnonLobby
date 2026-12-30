// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { handleBatchUpdate } from '../../src/api/routes/settingsRoutes';
import * as settingsService from '../../src/bot/services/settingsService';

jest.mock('../../src/bot/services/settingsService', () => ({
  updateSettingsBatch: jest.fn(),
  parseSettingValue: (s: any) => s.value,
  // Pass-throughs for other exports the route module imports
  getSettingsGroupedByCategory: jest.fn(),
  getSetting: jest.fn(),
  updateSetting: jest.fn(),
}));
jest.mock('../../src/utils/settingsManager', () => ({
  settingsManager: {
    refresh: jest.fn(),
    get: jest.fn().mockReturnValue(undefined),
    getApprovalConfiguration: jest.fn().mockReturnValue({ mode: 'media' }),
    getInitialMediaRequirement: jest.fn().mockReturnValue(5),
    getWeeklyMediaRequirement: jest.fn().mockReturnValue(25),
    getInitialMediaWindowMinutes: jest.fn().mockReturnValue(30),
  },
}));

function makeRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function makeReq(body: any, user: any = { telegram_id: 42 }) {
  return { body, user } as any;
}

describe('handleBatchUpdate (PUT /api/settings/batch)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 400 when body has no updates', async () => {
    const res = makeRes();
    await handleBatchUpdate(makeReq({}), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(settingsService.updateSettingsBatch).not.toHaveBeenCalled();
  });

  it('returns 400 when updates is empty', async () => {
    const res = makeRes();
    await handleBatchUpdate(makeReq({ updates: [] }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when an update is missing key or value', async () => {
    const res = makeRes();
    await handleBatchUpdate(makeReq({ updates: [{ key: 'foo' }] }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when key is not a string', async () => {
    const res = makeRes();
    await handleBatchUpdate(makeReq({ updates: [{ key: 123, value: 'x' }] }), res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('calls updateSettingsBatch and returns the updated rows', async () => {
    (settingsService.updateSettingsBatch as jest.Mock).mockResolvedValue([
      { key: 'admin_group_chat_id', value: '-100new' },
      { key: 'approval_topic_id', value: '7' },
    ]);

    const res = makeRes();
    await handleBatchUpdate(
      makeReq({
        updates: [
          { key: 'admin_group_chat_id', value: '-100new' },
          { key: 'approval_topic_id', value: '7' },
        ],
      }),
      res
    );

    expect(settingsService.updateSettingsBatch).toHaveBeenCalledWith(
      [
        { key: 'admin_group_chat_id', value: '-100new' },
        { key: 'approval_topic_id', value: '7' },
      ],
      42
    );
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      updated: [
        { key: 'admin_group_chat_id', value: '-100new' },
        { key: 'approval_topic_id', value: '7' },
      ],
    });
  });

  it('returns 400 when service throws', async () => {
    (settingsService.updateSettingsBatch as jest.Mock).mockRejectedValue(
      new Error("Setting 'bogus' not found")
    );
    const res = makeRes();
    await handleBatchUpdate(makeReq({ updates: [{ key: 'bogus', value: 1 }] }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringMatching(/not found/i) }));
  });

  it('falls back to telegram_id 0 when req.user is missing', async () => {
    (settingsService.updateSettingsBatch as jest.Mock).mockResolvedValue([
      { key: 'lobby_name', value: 'new' },
    ]);
    const res = makeRes();
    await handleBatchUpdate(
      { body: { updates: [{ key: 'lobby_name', value: 'new' }] } } as any,
      res
    );
    expect(settingsService.updateSettingsBatch).toHaveBeenCalledWith(
      [{ key: 'lobby_name', value: 'new' }],
      0
    );
  });
});
