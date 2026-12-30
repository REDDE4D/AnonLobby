// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Test setup file
 * Runs before all tests to configure the test environment
 */

import dotenv from 'dotenv';

// Load test environment variables
// You can create a .env.test file for test-specific config
dotenv.config({ path: '.env.test' });

// Set NODE_ENV to test
process.env.NODE_ENV = 'test';

// Set required environment variables for tests if not already set
if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test_db';
}
if (!process.env.BOT_TOKEN) {
  process.env.BOT_TOKEN = 'test_bot_token';
}
if (!process.env.ADMIN_GROUP_CHAT_ID) {
  process.env.ADMIN_GROUP_CHAT_ID = '-100123456789';
}
if (!process.env.LOBBY_NAME) {
  process.env.LOBBY_NAME = 'Test Lobby';
}

// Mock console methods to reduce noise in test output (optional)
global.console = {
  ...console,
  // Uncomment to suppress logs during tests:
  // log: jest.fn(),
  // debug: jest.fn(),
  // info: jest.fn(),
  // warn: jest.fn(),
  // error: jest.fn(),
};
