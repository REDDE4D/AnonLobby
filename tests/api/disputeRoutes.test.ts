// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../../src/bot/services/disputeService', () => ({
  listOpenDisputes: jest.fn(),
  getOpenDisputeCount: jest.fn(),
  confirmDuplicate: jest.fn(),
  whitelistDispute: jest.fn(),
  dismissDispute: jest.fn(),
}));
jest.mock('../../src/bot/services/disputeNotificationService', () => ({
  editDisputeNotificationResolved: jest.fn(),
}));
jest.mock('../../src/api/index', () => ({
  getDashboardBot: () => null,
}));

import {
  handleListDisputes,
  handleGetCount,
  handleConfirm,
  handleWhitelist,
  handleDismiss,
} from '../../src/api/routes/moderation/disputeRoutes';
import {
  listOpenDisputes,
  getOpenDisputeCount,
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from '../../src/bot/services/disputeService';

beforeEach(() => jest.clearAllMocks());

function mkRes() {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

describe('GET /disputes', () => {
  it('returns paginated open disputes', async () => {
    (listOpenDisputes as jest.Mock).mockResolvedValueOnce([{ id: 1 }]);
    const req: any = { query: { limit: '50', offset: '0' }, user: { id: 99 } };
    const res = mkRes();
    await handleListDisputes(req, res);
    expect(listOpenDisputes).toHaveBeenCalledWith({ limit: 50, offset: 0 });
    expect(res.json).toHaveBeenCalledWith({ disputes: [{ id: 1 }] });
  });

  it('clamps limit at 200', async () => {
    (listOpenDisputes as jest.Mock).mockResolvedValueOnce([]);
    const req: any = { query: { limit: '999999', offset: '0' }, user: { id: 99 } };
    const res = mkRes();
    await handleListDisputes(req, res);
    expect(listOpenDisputes).toHaveBeenCalledWith({ limit: 200, offset: 0 });
  });
});

describe('GET /disputes/count', () => {
  it('returns the open count', async () => {
    (getOpenDisputeCount as jest.Mock).mockResolvedValueOnce(7);
    const res = mkRes();
    await handleGetCount({} as any, res);
    expect(res.json).toHaveBeenCalledWith({ count: 7 });
  });
});

describe('POST /disputes/:id/confirm', () => {
  it('400s if id invalid', async () => {
    const res = mkRes();
    await handleConfirm({ params: { id: 'abc' }, body: {}, user: { id: 99 } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('calls confirmDuplicate with mod id and note', async () => {
    (confirmDuplicate as jest.Mock).mockResolvedValueOnce({ id: 1, status: 'confirmed_duplicate' });
    const res = mkRes();
    await handleConfirm({ params: { id: '1' }, body: { note: 'k' }, user: { id: 99 } } as any, res);
    expect(confirmDuplicate).toHaveBeenCalledWith(1, 99, 'k');
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
});

describe('POST /disputes/:id/whitelist', () => {
  it('500s with the service error when file IDs are missing', async () => {
    (whitelistDispute as jest.Mock).mockRejectedValueOnce(new Error('missing file IDs'));
    const res = mkRes();
    await handleWhitelist({ params: { id: '1' }, body: {}, user: { id: 99 } } as any, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe('POST /disputes/:id/dismiss', () => {
  it('calls dismissDispute', async () => {
    (dismissDispute as jest.Mock).mockResolvedValueOnce({ id: 1, status: 'dismissed' });
    const res = mkRes();
    await handleDismiss({ params: { id: '1' }, body: {}, user: { id: 99 } } as any, res);
    expect(dismissDispute).toHaveBeenCalledWith(1, 99, undefined);
  });
});
