// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { PassThrough } from 'stream';

jest.mock('../../src/api/index', () => ({
  getDashboardBot: jest.fn(),
}));
jest.mock('../../src/bot/services/approvalService', () => ({
  getPendingApproval: jest.fn(),
}));
jest.mock('../../src/bot/services/mediaService', () => ({
  getMessagesByIds: jest.fn(),
  getFileDataForMessage: jest.fn(),
}));
jest.mock('../../src/db', () => ({
  queryOne: jest.fn(),
}));

import { handleApprovalDownload, handleBulkApprovalDownload } from '../../src/api/routes/moderation/mediaRoutes';
import * as approvalService from '../../src/bot/services/approvalService';
import * as mediaService from '../../src/bot/services/mediaService';
import * as db from '../../src/db';

function makeRes() {
  const res: any = new PassThrough();
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.setHeader = jest.fn();
  res.getHeader = jest.fn();
  res.json = jest.fn((body) => { res._body = body; res.end(); return res; });
  return res;
}
function makeReq(params: any) {
  return { params } as any;
}

describe('handleApprovalDownload — pre-stream errors', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 400 on non-numeric id', async () => {
    const res = makeRes();
    await handleApprovalDownload(makeReq({ id: 'abc' }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid approval ID' });
  });

  it('returns 404 when approval is not found', async () => {
    (approvalService.getPendingApproval as jest.Mock).mockResolvedValue(null);
    const res = makeRes();
    await handleApprovalDownload(makeReq({ id: '999' }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Approval not found' });
  });

  it('returns 410 when every file in the approval is oversize', async () => {
    (approvalService.getPendingApproval as jest.Mock).mockResolvedValue({
      id: 7, user_id: 100, message_ids: '[1,2]', transferred_media: null,
    });
    (db.queryOne as jest.Mock).mockResolvedValue({ alias: 'big', telegram_id: '555' });
    (mediaService.getMessagesByIds as jest.Mock).mockResolvedValue([
      { id: 1, type: 'document' }, { id: 2, type: 'document' },
    ]);
    (mediaService.getFileDataForMessage as jest.Mock).mockImplementation(async (m: any) => ({
      file_id: `F${m.id}`, file_size: 30 * 1024 * 1024, mime_type: 'application/pdf',
    }));
    const res = makeRes();
    await handleApprovalDownload(makeReq({ id: '7' }), res);
    expect(res.status).toHaveBeenCalledWith(410);
    expect(res.json).toHaveBeenCalledWith({ error: 'All files exceed Bot API 20MB limit' });
  });
});

describe('handleBulkApprovalDownload — pre-stream errors', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 400 when ids is missing', async () => {
    const res = makeRes();
    await handleBulkApprovalDownload({ body: {} } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'ids required' });
  });

  it('returns 400 when ids is empty', async () => {
    const res = makeRes();
    await handleBulkApprovalDownload({ body: { ids: [] } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when more than 50 ids', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1);
    const res = makeRes();
    await handleBulkApprovalDownload({ body: { ids } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Maximum 50 approvals per bulk download' });
  });

  it('returns 404 with missingIds when any id is not found', async () => {
    (approvalService.getPendingApproval as jest.Mock).mockImplementation(async (id: number) => {
      if (id === 99) return null;
      return { id, user_id: 1, message_ids: '[]', transferred_media: null, created_at: '2026-05-21T00:00:00Z' };
    });
    (db.queryOne as jest.Mock).mockResolvedValue({ alias: 'a', telegram_id: '1' });

    const res = makeRes();
    await handleBulkApprovalDownload({ body: { ids: [1, 99, 2] } } as any, res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'Approvals not found',
      missingIds: [99],
    }));
  });
});
