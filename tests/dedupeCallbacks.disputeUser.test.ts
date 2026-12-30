// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/bot/services/disputeService', () => ({
  createDisputeFromCandidate: jest.fn(),
  createDisputeInline: jest.fn(),
}));
jest.mock('../src/bot/services/disputeNotificationService', () => ({
  sendDisputeNotification: jest.fn(),
  editDisputeNotificationResolved: jest.fn(),
}));
jest.mock('../src/bot/services/user', () => ({
  getUserById: jest.fn(async (id: number) => ({ id, alias: `user${id}`, role_id: 0 })),
}));
jest.mock('../src/utils/logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  logError: jest.fn(),
}));

import { handleUserDisputeCallback } from '../src/bot/handlers/callbacks/dedupeCallbacks';
import { createDisputeFromCandidate, createDisputeInline } from '../src/bot/services/disputeService';
import { sendDisputeNotification } from '../src/bot/services/disputeNotificationService';

beforeEach(() => jest.clearAllMocks());

function fakeCtx(matchArr: any[]) {
  return {
    match: matchArr,
    dbUser: { id: 11, alias: 'Alice', role_id: 0 },
    api: {},
    answerCallbackQuery: jest.fn(async () => {}),
    editMessageReplyMarkup: jest.fn(async () => {}),
  } as any;
}

describe('handleUserDisputeCallback (candidate path)', () => {
  it('creates dispute from candidate id and notifies admins', async () => {
    (createDisputeFromCandidate as jest.Mock).mockResolvedValueOnce({
      id: 42, tier: 1, disputer_user_id: 11, original_sender_user_id: 22,
      previous_message_id: 100, previous_file_id: null, new_file_id: 200,
      status: 'open',
      admin_notification_message_id: null,
    });
    const ctx = fakeCtx([undefined, 'c', '55', undefined, undefined, undefined]);
    await handleUserDisputeCallback(ctx);
    expect(createDisputeFromCandidate).toHaveBeenCalledWith(55, 11);
    expect(sendDisputeNotification).toHaveBeenCalledTimes(1);
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalled();
  });
});

describe('handleUserDisputeCallback (inline tier-2 path)', () => {
  it('creates dispute inline from prev/new/file IDs', async () => {
    (createDisputeInline as jest.Mock).mockResolvedValueOnce({
      id: 43, tier: 2, disputer_user_id: 11, original_sender_user_id: 22,
      previous_message_id: 100, previous_file_id: 7, new_file_id: 5,
      status: 'open',
      admin_notification_message_id: null,
    });
    const ctx = fakeCtx([undefined, 't2', undefined, '100', '5', '7']);
    await handleUserDisputeCallback(ctx);
    expect(createDisputeInline).toHaveBeenCalledWith({
      disputerUserId: 11,
      previousMessageId: 100,
      newFileId: 5,
      previousFileId: 7,
      tier: 2,
    });
  });
});
