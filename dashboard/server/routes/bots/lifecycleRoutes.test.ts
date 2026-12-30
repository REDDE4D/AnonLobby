// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../middleware/auth.js', () => ({
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../../middleware/permissions.js', () => ({
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('./helpers.js', () => ({
  requireManagedBot: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../../services/botRegistry.js', () => ({
  getBotById: vi.fn(),
}));
vi.mock('../../services/lifecycleService.js', () => ({
  startBot: vi.fn(), stopBot: vi.fn(), restartBot: vi.fn(),
  getBotProcessStatus: vi.fn(), getBotLogs: vi.fn(), getBotEnvConfig: vi.fn(),
  updateBotEnvConfig: vi.fn(), runBotMigrations: vi.fn(), deleteFullBot: vi.fn(),
  deactivateBot: vi.fn(), activateBot: vi.fn(), isBotDeactivated: vi.fn(),
}));
vi.mock('../../services/auditLogService.js', () => ({ logAuditEvent: vi.fn() }));
vi.mock('../../services/botFatherService.js', () => ({
  createBotViaBotFather: vi.fn(), revokeBotToken: vi.fn(),
}));
vi.mock('../../services/encryptionService.js', () => ({
  encryptToString: vi.fn((s: string) => `enc(${s})`),
}));
vi.mock('../../services/botProfileService.js', () => ({ consumeUsernameNumber: vi.fn() }));
vi.mock('../../db/models.js', () => ({
  BotModel: { updateOne: vi.fn().mockResolvedValue({}) },
}));

const { replaceBotTokenHandler } = await import('./lifecycleRoutes');
const { getBotById } = await import('../../services/botRegistry.js');
const { updateBotEnvConfig } = await import('../../services/lifecycleService.js');
const { logAuditEvent } = await import('../../services/auditLogService.js');
const { BotModel } = await import('../../db/models.js');

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

const fetchMock = vi.fn();
(globalThis as any).fetch = fetchMock;

const VALID_TOKEN = '1234567890:abcdefghij1234567890abcdefghij1234';

function getMeOk(username: string, id = 555) {
  return { ok: true, json: async () => ({ ok: true, result: { id, username } }) };
}

describe('replaceBotTokenHandler — manual mode identity change', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getBotById as any).mockResolvedValue({ name: 'Pulse', telegramBotUsername: 'PulseBoysBot' });
  });

  it('blocks a mismatched token without allowIdentityChange and returns structured fields', async () => {
    fetchMock.mockResolvedValue(getMeOk('PulseBoyBot', 999));
    const res = makeRes();
    await replaceBotTokenHandler(
      { params: { id: 'b1' }, body: { mode: 'manual', token: VALID_TOKEN, restart: false } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'username_mismatch',
      pastedUsername: 'PulseBoyBot',
      oldUsername: 'PulseBoysBot',
      newBotId: 999,
    }));
    expect(updateBotEnvConfig).not.toHaveBeenCalled();
    expect(BotModel.updateOne).not.toHaveBeenCalled();
  });

  it('repoints when allowIdentityChange is true: persists token + new username, audits identityChanged', async () => {
    fetchMock.mockResolvedValue(getMeOk('PulseBoyBot', 999));
    const res = makeRes();
    await replaceBotTokenHandler(
      { params: { id: 'b1' }, body: { mode: 'manual', token: VALID_TOKEN, restart: false, allowIdentityChange: true },
        dashboardUser: { telegramId: 7 } } as any,
      res,
    );
    expect(updateBotEnvConfig).toHaveBeenCalledWith('b1', { BOT_TOKEN: VALID_TOKEN });
    expect(BotModel.updateOne).toHaveBeenCalledWith(
      { _id: 'b1' },
      { $set: expect.objectContaining({ telegramBotUsername: 'PulseBoyBot' }) },
    );
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ identityChanged: true }),
    }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, botUsername: 'PulseBoyBot' }));
  });

  it('matching identity persists normally with identityChanged false', async () => {
    fetchMock.mockResolvedValue(getMeOk('PulseBoysBot', 555));
    const res = makeRes();
    await replaceBotTokenHandler(
      { params: { id: 'b1' }, body: { mode: 'manual', token: VALID_TOKEN, restart: false },
        dashboardUser: { telegramId: 7 } } as any,
      res,
    );
    expect(updateBotEnvConfig).toHaveBeenCalledWith('b1', { BOT_TOKEN: VALID_TOKEN });
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ identityChanged: false }),
    }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});
