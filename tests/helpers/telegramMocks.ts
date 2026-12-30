// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram API mocking utilities for tests
 * Provides mock implementations of Telegram bot API
 */

import { Context } from 'telegraf';

/**
 * Mock Telegram user object
 */
export interface MockTelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

/**
 * Create a mock Telegram user
 */
export function createMockTelegramUser(
  overrides: Partial<MockTelegramUser> = {}
): MockTelegramUser {
  return {
    id: 123456789,
    is_bot: false,
    first_name: 'Test',
    last_name: 'User',
    username: 'testuser',
    ...overrides,
  };
}

/**
 * Mock Telegram chat object
 */
export interface MockTelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

/**
 * Create a mock Telegram chat
 */
export function createMockTelegramChat(
  overrides: Partial<MockTelegramChat> = {}
): MockTelegramChat {
  return {
    id: 123456789,
    type: 'private',
    first_name: 'Test',
    ...overrides,
  };
}

/**
 * Mock Telegram message object
 */
export interface MockTelegramMessage {
  message_id: number;
  from?: MockTelegramUser;
  chat: MockTelegramChat;
  date: number;
  text?: string;
  photo?: Array<{ file_id: string; file_unique_id: string }>;
  video?: { file_id: string; file_unique_id: string };
  document?: { file_id: string; file_unique_id: string };
  caption?: string;
  media_group_id?: string;
  reply_to_message?: MockTelegramMessage;
}

/**
 * Create a mock Telegram message
 */
export function createMockTelegramMessage(
  overrides: Partial<MockTelegramMessage> = {}
): MockTelegramMessage {
  return {
    message_id: 1,
    from: createMockTelegramUser(),
    chat: createMockTelegramChat(),
    date: Math.floor(Date.now() / 1000),
    text: 'Test message',
    ...overrides,
  };
}

/**
 * Mock Telegram API
 */
export interface MockTelegram {
  sendMessage: jest.Mock;
  sendPhoto: jest.Mock;
  sendVideo: jest.Mock;
  sendDocument: jest.Mock;
  sendMediaGroup: jest.Mock;
  deleteMessage: jest.Mock;
  editMessageText: jest.Mock;
  editMessageCaption: jest.Mock;
  copyMessage: jest.Mock;
  forwardMessage: jest.Mock;
}

/**
 * Create a mock Telegram API object
 */
export function createMockTelegram(): MockTelegram {
  return {
    sendMessage: jest.fn().mockResolvedValue(createMockTelegramMessage()),
    sendPhoto: jest.fn().mockResolvedValue(
      createMockTelegramMessage({
        photo: [{ file_id: 'test_photo', file_unique_id: 'test_photo_unique' }],
      })
    ),
    sendVideo: jest.fn().mockResolvedValue(
      createMockTelegramMessage({
        video: { file_id: 'test_video', file_unique_id: 'test_video_unique' },
      })
    ),
    sendDocument: jest.fn().mockResolvedValue(
      createMockTelegramMessage({
        document: { file_id: 'test_doc', file_unique_id: 'test_doc_unique' },
      })
    ),
    sendMediaGroup: jest.fn().mockResolvedValue([createMockTelegramMessage()]),
    deleteMessage: jest.fn().mockResolvedValue(true),
    editMessageText: jest.fn().mockResolvedValue(createMockTelegramMessage()),
    editMessageCaption: jest.fn().mockResolvedValue(createMockTelegramMessage()),
    copyMessage: jest.fn().mockResolvedValue({ message_id: 2 }),
    forwardMessage: jest.fn().mockResolvedValue(createMockTelegramMessage()),
  };
}

/**
 * Mock BotContext (extends Telegraf Context with dbUser)
 */
export interface MockBotContext extends Partial<Context> {
  telegram: MockTelegram;
  message?: MockTelegramMessage;
  from?: MockTelegramUser;
  chat?: MockTelegramChat;
  reply?: jest.Mock;
  replyWithHTML?: jest.Mock;
  dbUser?: any; // Will be populated with MockUser from dbMocks
}

/**
 * Create a mock bot context
 */
export function createMockBotContext(
  overrides: Partial<MockBotContext> = {}
): MockBotContext {
  const message = createMockTelegramMessage();
  return {
    telegram: createMockTelegram(),
    message,
    from: message.from,
    chat: message.chat,
    reply: jest.fn().mockResolvedValue(message),
    replyWithHTML: jest.fn().mockResolvedValue(message),
    ...overrides,
  };
}

/**
 * Helper to reset all Telegram mocks
 */
export function resetTelegramMocks(telegram: MockTelegram) {
  Object.values(telegram).forEach((mock) => {
    if (jest.isMockFunction(mock)) {
      mock.mockClear();
    }
  });
}
