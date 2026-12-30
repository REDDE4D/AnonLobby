// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { hubGateMiddleware } from '../src/bot/middleware/hubGate';
import { settingsManager } from '../src/utils/settingsManager';
import * as hubGroupService from '../src/bot/services/hubGroupService';

jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    get: jest.fn(),
  },
}));
jest.mock('../src/bot/services/hubGroupService');

describe('hubGateMiddleware', () => {
  let next: jest.Mock;
  let ctx: any;

  beforeEach(() => {
    jest.clearAllMocks();
    next = jest.fn();
    ctx = {
      from: { id: 12345 },
      message: { text: 'hi' },
      dbUser: { id: 1, hub_verified_at: null },
      reply: jest.fn(),
      api: { getChatMember: jest.fn() },
      state: {},
    };
  });

  it('skips when hub_enabled is false', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? false : undefined
    );
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('skips when user is already verified', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    ctx.dbUser.hub_verified_at = new Date();
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('exempts /appeal command for unverified users', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    ctx.message.text = '/appeal please reconsider';
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('skips federated messages', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    ctx.state.federated = true;
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('fails open when hub_enabled but chat_id empty', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : ''
    );
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
  });

  it('verifies and continues when user is a member', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    (hubGroupService.checkMembership as jest.Mock).mockResolvedValue({ verified: true, status: 'member' });
    await hubGateMiddleware(ctx, next);
    expect(hubGroupService.markHubVerified).toHaveBeenCalledWith(1);
    expect(next).toHaveBeenCalled();
  });

  it('replies with gate message and stops when not a member', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    (hubGroupService.checkMembership as jest.Mock).mockResolvedValue({ verified: false, status: 'left' });
    await hubGateMiddleware(ctx, next);
    expect(ctx.reply).toHaveBeenCalledWith('This bot is only accessible to verified members.');
    expect(next).not.toHaveBeenCalled();
  });
});
