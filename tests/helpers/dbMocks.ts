// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Database mocking utilities for tests
 * Provides mock implementations of database query functions
 */

import { QueryResult, QueryResultRow } from 'pg';

/**
 * Create a mock QueryResult object
 */
export function createMockQueryResult<T extends QueryResultRow = QueryResultRow>(
  rows: T[],
  rowCount: number | null = null
): QueryResult<T> {
  return {
    rows,
    rowCount: rowCount !== null ? rowCount : rows.length,
    command: 'SELECT',
    oid: 0,
    fields: [],
  };
}

/**
 * Mock database user object - matches User interface from src/types/database.ts
 */
export interface MockUser {
  id: number;
  telegram_id: number;
  alias: string | null;
  created_at: Date;
  joined_at: Date | null;
  last_active_at: Date;
  role: 'user' | 'mod' | 'admin';
  role_id: number;
  is_banned: boolean;
  ban_reason: string | null;
  banned_until?: Date | null;
  is_whitelisted: boolean;
  reputation: number;
  initial_media_count: number;
  initial_window_expires_at: Date | null;
  weekly_media_count: number;
  weekly_period_start: Date | null;
  alias_changed_at?: Date | null;
  last_media_at?: Date | null;
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
  language_code?: string | null;
  is_archived: boolean;
}

/**
 * Create a mock user with sensible defaults
 */
export function createMockUser(overrides: Partial<MockUser> = {}): MockUser {
  const now = new Date();
  return {
    id: 1,
    telegram_id: 123456789,
    alias: 'TestUser',
    created_at: now,
    joined_at: null,
    last_active_at: now,
    role: 'user',
    role_id: 1,
    is_banned: false,
    ban_reason: null,
    is_whitelisted: false,
    reputation: 0,
    initial_media_count: 0,
    initial_window_expires_at: null,
    weekly_media_count: 0,
    weekly_period_start: null,
    is_archived: false,
    ...overrides,
  };
}

/**
 * Mock message object
 */
export interface MockMessage {
  id: number;
  sender_user_id: number;
  message_type: string;
  caption: string | null;
  file_id: string | null;
  file_unique_id: string | null;
  replied_to_message_id: number | null;
  replied_to_alias: string | null;
  media_group_id: string | null;
  created_at: Date;
}

/**
 * Create a mock message with sensible defaults
 */
export function createMockMessage(overrides: Partial<MockMessage> = {}): MockMessage {
  return {
    id: 1,
    sender_user_id: 1,
    message_type: 'photo',
    caption: null,
    file_id: 'test_file_id',
    file_unique_id: 'test_unique_id',
    replied_to_message_id: null,
    replied_to_alias: null,
    media_group_id: null,
    created_at: new Date(),
    ...overrides,
  };
}

/**
 * Setup mock for query function
 */
export function setupQueryMock(mockImplementation?: jest.Mock) {
  const mock = mockImplementation || jest.fn();
  jest.mock('../../src/db/queries', () => ({
    query: mock,
    queryOne: jest.fn(),
    queryMany: jest.fn(),
  }));
  return mock;
}

/**
 * Create a spy on database module
 */
export function createDbSpy() {
  const query = jest.fn();
  const queryOne = jest.fn();
  const queryMany = jest.fn();

  return {
    query,
    queryOne,
    queryMany,
    mockQueryResult: <T extends QueryResultRow = QueryResultRow>(rows: T[]) => {
      query.mockResolvedValue(createMockQueryResult(rows));
      return query;
    },
    mockQueryOneResult: <T extends QueryResultRow = QueryResultRow>(row: T | null) => {
      queryOne.mockResolvedValue(row);
      return queryOne;
    },
    mockQueryManyResult: <T extends QueryResultRow = QueryResultRow>(rows: T[]) => {
      queryMany.mockResolvedValue(rows);
      return queryMany;
    },
    mockError: (error: Error) => {
      query.mockRejectedValue(error);
      queryOne.mockRejectedValue(error);
      queryMany.mockRejectedValue(error);
    },
    resetAll: () => {
      query.mockReset();
      queryOne.mockReset();
      queryMany.mockReset();
    },
  };
}
