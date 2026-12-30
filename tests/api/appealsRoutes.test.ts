// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { handleApprove, handleReject } from '../../src/api/routes/appealsRoutes';
import * as appealService from '../../src/bot/services/appealService';
import * as db from '../../src/db';
import * as apiIndex from '../../src/api/index';

jest.mock('../../src/bot/services/appealService', () => ({
  approve: jest.fn(),
  reject: jest.fn(),
  listPending: jest.fn(),
  listDecided: jest.fn(),
}));

jest.mock('../../src/db', () => ({
  queryOne: jest.fn(),
}));

jest.mock('../../src/api/index', () => ({
  getDashboardBot: jest.fn(),
}));

function makeRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function makeReq(params: any, body: any = {}, user: any = { telegram_id: 42 }) {
  return { params, body, user } as any;
}

describe('appealsRoutes handlers (Phase 4 double-DM fix)', () => {
  const sendMessage = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (apiIndex.getDashboardBot as jest.Mock).mockReturnValue({
      api: { sendMessage },
    });
    (db.queryOne as jest.Mock).mockResolvedValue({ telegram_id: 99999 });
  });

  describe('handleApprove', () => {
    it('does not send a redundant DM (unbanUser already DMs)', async () => {
      (appealService.approve as jest.Mock).mockResolvedValue({
        id: 1,
        user_id: 5,
        status: 'approved',
      });

      const res = makeRes();
      await handleApprove(makeReq({ id: '1' }), res);

      expect(appealService.approve).toHaveBeenCalledWith(1, 42);
      expect(sendMessage).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalled();
    });

    it('returns 400 when id is not a number', async () => {
      const res = makeRes();
      await handleApprove(makeReq({ id: 'abc' }), res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(appealService.approve).not.toHaveBeenCalled();
    });
  });

  describe('handleReject', () => {
    it('DMs the user with the rejection reason (kept on this path)', async () => {
      (appealService.reject as jest.Mock).mockResolvedValue({
        id: 1,
        user_id: 5,
        status: 'rejected',
      });

      const res = makeRes();
      await handleReject(
        makeReq({ id: '1' }, { reason: 'Repeat offense' }),
        res
      );

      expect(appealService.reject).toHaveBeenCalledWith(1, 42, 'Repeat offense');
      expect(sendMessage).toHaveBeenCalledTimes(1);
      const [tgId, message] = sendMessage.mock.calls[0];
      expect(tgId).toBe(99999);
      expect(message).toContain('Repeat offense');
    });

    it('returns 400 when reason missing', async () => {
      const res = makeRes();
      await handleReject(makeReq({ id: '1' }, {}), res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(appealService.reject).not.toHaveBeenCalled();
    });
  });
});
