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
