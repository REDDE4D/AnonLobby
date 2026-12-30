// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// Mock database and config before imports
jest.mock("../src/db", () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

jest.mock("../src/utils/config", () => ({
  config: {
    botToken: "test_token",
    databaseUrl: "postgresql://test:test@localhost:5432/test",
    adminGroupChatId: -100123456789,
    lobbyName: "Test Lobby",
    weeklyMediaRequirement: 25,
    initialMediaRequirement: 5,
    initialMediaWindowMinutes: 30,
    skipPendingUpdatesOnRestart: false,
    clearQueuesOnRestart: false,
    maintenanceMode: false,
    dbRetryMaxRetries: 3,
    dbRetryInitialDelayMs: 1000,
    dbRetryMaxDelayMs: 10000,
    dbRetryBackoffMultiplier: 2,
  },
}));

import {
  checkUserRateLimit,
  resetUserRateLimit,
} from "../src/bot/services/rateLimit/userRateLimit";

describe("User Rate Limiting - Bulk Messages", () => {
  const testUserId = 999999;

  beforeEach(() => {
    // Reset rate limit for test user before each test
    resetUserRateLimit(testUserId);
  });

  afterEach(() => {
    // Clean up
    resetUserRateLimit(testUserId);
  });

  it("should only increment violations once when user sends many messages in bulk", () => {
    // Note: Default rate limit is 50 messages per minute
    // We'll send 70 messages to exceed the limit

    let violationCount = 0;
    let warningMessage = "";
    let rejectedCount = 0;

    // Simulate sending 70 messages rapidly
    for (let i = 1; i <= 70; i++) {
      const result = checkUserRateLimit(testUserId);

      if (!result.allowed) {
        rejectedCount++;
        // Extract violation number from message
        if (result.reason && result.reason.includes("Warning")) {
          const match = result.reason.match(/Warning (\d+)\/3/);
          if (match) {
            const currentViolation = parseInt(match[1]);
            if (currentViolation > violationCount) {
              violationCount = currentViolation;
              warningMessage = result.reason;
            }
          }
        }
      }
    }

    // Should only have 1 violation despite sending 70 messages (20 over the limit)
    expect(violationCount).toBe(1);
    expect(warningMessage).toContain("Warning 1/3");
    expect(warningMessage).toContain(
      "2 more violations will result in a 1-hour block"
    );

    // Should have rejected the messages after the 50th one
    expect(rejectedCount).toBeGreaterThan(0);
  });

  it("should show same violation count for all rejected messages in the same window", () => {
    let warningMessages: string[] = [];

    // Send 70 messages (50 allowed, 20 rejected)
    for (let i = 1; i <= 70; i++) {
      const result = checkUserRateLimit(testUserId);

      // Collect all warning messages after limit is exceeded
      if (!result.allowed && result.reason?.includes("Warning")) {
        warningMessages.push(result.reason);
      }
    }

    // All warnings should show "Warning 1/3"
    expect(warningMessages.length).toBeGreaterThan(0);

    // Check that all warnings show the same violation count
    for (const msg of warningMessages) {
      expect(msg).toContain("Warning 1/3");
    }
  });

  it("should allow messages when under the limit", () => {
    // Send 30 messages (under the limit of 50)
    for (let i = 1; i <= 30; i++) {
      const result = checkUserRateLimit(testUserId);
      expect(result.allowed).toBe(true);
    }
  });
});
