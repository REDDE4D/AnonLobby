// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../middleware/auth.js', () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../middleware/permissions.js', () => ({
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../middleware/csrf.js', () => ({
  csrfProtection: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../services/botTokenResolver.js', () => ({
  getBotTokenById: vi.fn(),
}));
vi.mock('../services/telegramValidationService.js', () => ({
  validateAdminGroupAccess: vi.fn(),
}));
vi.mock('../services/botRegistry.js', () => ({
  getDecryptedApiKey: vi.fn(),
}));
vi.mock('../db/models.js', () => ({
  BotModel: {
    findById: vi.fn(() => ({
      select: () => ({ lean: () => Promise.resolve({ apiUrl: 'http://bot.local' }) }),
    })),
  },
}));

const { handleAdminGroupApply } = await import('./adminGroupRoutes');
const { getBotTokenById } = await import('../services/botTokenResolver.js');
const { validateAdminGroupAccess } = await import('../services/telegramValidationService.js');
const { getDecryptedApiKey } = await import('../services/botRegistry.js');

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

const fetchMock = vi.fn();
(globalThis as any).fetch = fetchMock;

describe('handleAdminGroupApply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getBotTokenById as any).mockResolvedValue('test-token');
    (getDecryptedApiKey as any).mockResolvedValue('test-api-key');
  });

  it('returns 400 when chatId is missing', async () => {
    const res = makeRes();
    await handleAdminGroupApply({ body: { botId: 'b1' } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when botId is missing', async () => {
    const res = makeRes();
    await handleAdminGroupApply({ body: { chatId: '-100new' } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 404 when token cannot be resolved', async () => {
    (getBotTokenById as any).mockResolvedValue(null);
    const res = makeRes();
    await handleAdminGroupApply(
      { body: { botId: 'unknown', chatId: '-100', topicIds: {} } } as any,
      res
    );
    expect(res.status).toHaveBeenCalledWith(404);
  });

  it('returns 400 when validateAdminGroupAccess says invalid', async () => {
    (validateAdminGroupAccess as any).mockResolvedValue({ valid: false, error: 'Bot is not a member' });
    const res = makeRes();
    await handleAdminGroupApply(
      { body: { botId: 'b1', chatId: '-100bogus', topicIds: {} } } as any,
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.stringMatching(/not a member/i) }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards validated update to bot batch endpoint and returns success', async () => {
    (validateAdminGroupAccess as any).mockResolvedValue({ valid: true, isForum: true, chatTitle: 'Test' });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, updated: [{ key: 'admin_group_chat_id', value: '-100new' }] }),
    });

    const res = makeRes();
    await handleAdminGroupApply(
      {
        body: {
          botId: 'b1',
          chatId: '-100new',
          topicIds: { approval: '7', auditLog: '8', botLog: '9', flag: '10' },
        },
      } as any,
      res
    );

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    expect(fetchMock).toHaveBeenCalledWith(
      'http://bot.local/api/settings/batch',
      expect.objectContaining({
        method: 'PUT',
        headers: expect.objectContaining({ 'X-Dashboard-API-Key': 'test-api-key' }),
      })
    );

    const callBody = JSON.parse((fetchMock.mock.calls[0][1] as any).body);
    expect(callBody.updates).toEqual(
      expect.arrayContaining([
        { key: 'admin_group_chat_id', value: '-100new' },
        { key: 'approval_topic_id', value: '7' },
        { key: 'audit_log_topic_id', value: '8' },
        { key: 'bot_log_topic_id', value: '9' },
        { key: 'flag_topic_id', value: '10' },
      ])
    );
  });

  it('returns 502 when bot HTTP responds non-OK', async () => {
    (validateAdminGroupAccess as any).mockResolvedValue({ valid: true });
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'rejected' }),
    });

    const res = makeRes();
    await handleAdminGroupApply(
      { body: { botId: 'b1', chatId: '-100new', topicIds: {} } } as any,
      res
    );

    expect(res.status).toHaveBeenCalledWith(502);
  });

  it('omits topic IDs that are not provided in the body', async () => {
    (validateAdminGroupAccess as any).mockResolvedValue({ valid: true, isForum: false });
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ success: true, updated: [] }) });

    const res = makeRes();
    await handleAdminGroupApply(
      { body: { botId: 'b1', chatId: '-100new' } } as any, // no topicIds
      res
    );

    const callBody = JSON.parse((fetchMock.mock.calls[0][1] as any).body);
    expect(callBody.updates).toEqual([{ key: 'admin_group_chat_id', value: '-100new' }]);
  });
});
