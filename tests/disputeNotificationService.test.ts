// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

jest.mock('../src/utils/dynamicSettings', () => ({
  getAdminGroupChatId: jest.fn(() => '-100123'),
  getFlagTopicId: jest.fn(() => null),
}));
jest.mock('../src/db', () => ({
  queryOne: jest.fn(async () => undefined),
  saveTopicMessage: jest.fn(async () => undefined),
}));

import { sendDisputeNotification, editDisputeNotificationResolved } from '../src/bot/services/disputeNotificationService';

beforeEach(() => jest.clearAllMocks());

describe('sendDisputeNotification', () => {
  it('sends to admin group with three buttons and records the message id', async () => {
    const sendMessage = jest.fn(async () => ({ message_id: 777 }));
    const dispute = {
      id: 42, tier: 1 as const, disputer_user_id: 11, original_sender_user_id: 22,
      previous_message_id: 100, previous_file_id: null, new_file_id: null,
      status: 'open' as const, created_at: new Date(),
      resolved_at: null, resolved_by_user_id: null, resolution_note: null,
      admin_notification_message_id: null, admin_notification_chat_id: null,
    };
    const api = { sendMessage } as any;
    await sendDisputeNotification(api, dispute, {
      disputerAlias: 'Alice', originalSenderAlias: 'Bob',
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [, , opts] = sendMessage.mock.calls[0] as any[];
    const callbacks = opts.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
    expect(callbacks).toEqual([
      'dispute_confirm:42',
      'dispute_whitelist:42',
      'dispute_dismiss:42',
    ]);
  });
});

describe('editDisputeNotificationResolved', () => {
  it('edits the message text + clears keyboard when admin_notification_message_id is set', async () => {
    const editMessageText = jest.fn(async () => ({}));
    const api = { editMessageText } as any;
    await editDisputeNotificationResolved(api, {
      id: 42, status: 'whitelisted' as const, tier: 1 as const,
      admin_notification_message_id: 777, admin_notification_chat_id: '-100123',
      disputer_user_id: 11, original_sender_user_id: 22, previous_message_id: 100,
      previous_file_id: 5, new_file_id: 7, created_at: new Date(),
      resolved_at: new Date(), resolved_by_user_id: 99, resolution_note: 'ok',
    } as any);
    expect(editMessageText).toHaveBeenCalledTimes(1);
    expect((editMessageText as jest.Mock).mock.calls[0][0]).toBe('-100123');
    expect((editMessageText as jest.Mock).mock.calls[0][1]).toBe(777);
  });

  it('is a no-op when admin_notification_message_id is null', async () => {
    const editMessageText = jest.fn();
    const api = { editMessageText } as any;
    await editDisputeNotificationResolved(api, {
      id: 42, admin_notification_message_id: null, admin_notification_chat_id: null,
    } as any);
    expect(editMessageText).not.toHaveBeenCalled();
  });
});
