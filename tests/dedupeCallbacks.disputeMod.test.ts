// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/bot/services/disputeService', () => ({
  confirmDuplicate: jest.fn(),
  whitelistDispute: jest.fn(),
  dismissDispute: jest.fn(),
  // Pulled in transitively by the callbacks file; mock to avoid actual calls.
  createDisputeFromCandidate: jest.fn(),
  createDisputeInline: jest.fn(),
}));
jest.mock('../src/bot/services/disputeNotificationService', () => ({
  editDisputeNotificationResolved: jest.fn(),
  sendDisputeNotification: jest.fn(),
}));
jest.mock('../src/bot/services/user', () => ({
  getUserById: jest.fn(),
}));
jest.mock('../src/bot/services/roleService', () => ({
  ...jest.requireActual('../src/bot/services/roleService'),
  hasAnyPermission: jest.fn(({ role_id }) => role_id === 2),
}));
jest.mock('../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  logError: jest.fn(),
}));

import {
  handleDisputeConfirmCallback,
  handleDisputeWhitelistCallback,
  handleDisputeDismissCallback,
} from '../src/bot/handlers/callbacks/dedupeCallbacks';
import {
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from '../src/bot/services/disputeService';

beforeEach(() => jest.clearAllMocks());

function modCtx(disputeId: number, roleId = 2) {
  return {
    match: [undefined, String(disputeId)],
    dbUser: { id: 99, alias: 'mod', role_id: roleId },
    api: {},
    answerCallbackQuery: jest.fn(async () => {}),
    editMessageReplyMarkup: jest.fn(async () => {}),
  } as any;
}

describe('dispute mod callbacks', () => {
  it('confirm calls confirmDuplicate', async () => {
    (confirmDuplicate as jest.Mock).mockResolvedValueOnce({ id: 1, status: 'confirmed_duplicate' });
    await handleDisputeConfirmCallback(modCtx(1));
    expect(confirmDuplicate).toHaveBeenCalledWith(1, 99);
  });

  it('whitelist calls whitelistDispute', async () => {
    (whitelistDispute as jest.Mock).mockResolvedValueOnce({ id: 1, status: 'whitelisted' });
    await handleDisputeWhitelistCallback(modCtx(1));
    expect(whitelistDispute).toHaveBeenCalledWith(1, 99);
  });

  it('dismiss calls dismissDispute', async () => {
    (dismissDispute as jest.Mock).mockResolvedValueOnce({ id: 1, status: 'dismissed' });
    await handleDisputeDismissCallback(modCtx(1));
    expect(dismissDispute).toHaveBeenCalledWith(1, 99);
  });

  it('rejects users without moderation permissions', async () => {
    await handleDisputeConfirmCallback(modCtx(1, 1));
    expect(confirmDuplicate).not.toHaveBeenCalled();
  });

  it('rejects malformed dispute id', async () => {
    const ctx = modCtx(0);
    ctx.match = [undefined, '0'];
    await handleDisputeConfirmCallback(ctx);
    expect(confirmDuplicate).not.toHaveBeenCalled();
  });
});
