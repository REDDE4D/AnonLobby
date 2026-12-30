// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Regression tests for the duplicate-album bug fixed alongside the global
 * rate-limit work in v3.27.x.
 *
 * Background: when sendMediaGroup returns 429 (or a post-send network error)
 * the album MAY have been delivered server-side even though we got an error
 * client-side. Retrying in that case produces duplicate albums for the
 * recipient. The fix: bail out instead of retrying — the inner rate-limit
 * layer already handles 429 retries safely, so any error reaching this
 * outer layer means "delivery status unknown, do not retry."
 */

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

jest.mock("../src/utils/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
  logAlbumEvent: jest.fn(),
  logError: jest.fn(),
}));

jest.mock("../src/bot/services/rateLimit", () => ({
  sendMediaGroupRateLimited: jest.fn(),
  sendMessageRateLimited: jest.fn(),
}));

jest.mock("../src/utils/settingsManager", () => ({
  settingsManager: {
    getOrDefault: jest.fn().mockReturnValue(false),
    get: jest.fn().mockReturnValue(undefined),
    isInitialized: jest.fn().mockReturnValue(false),
  },
}));

jest.mock("../src/bot/services/ratingService", () => ({
  getRatingCounts: jest.fn(),
  buildRatingKeyboard: jest.fn(),
}));

// Skip the heavy parts of formatMediaCaption — its real implementation
// reaches into the role/rank services and DB. For the retry-classifier
// test we only need a non-empty string.
jest.mock("../src/utils/telegram", () => ({
  formatMediaCaption: jest.fn(
    (rank: string, alias: string) => `${rank} ${alias}`
  ),
  escapeHtml: (s: string) => s,
  isUserDeactivatedError: jest.requireActual(
    "../src/utils/telegram/errors"
  ).isUserDeactivatedError,
  isThreadNotFoundError: jest.requireActual(
    "../src/utils/telegram/errors"
  ).isThreadNotFoundError,
}));

import { relayMediaGroupToRecipient } from "../src/bot/middleware/relay/mediaHandler/mediaGroupRelay";
import { sendMediaGroupRateLimited } from "../src/bot/services/rateLimit";

const sendMediaGroupRateLimitedMock = sendMediaGroupRateLimited as jest.Mock;

function makePhotoMessage(fileId: string) {
  return {
    photo: [{ file_id: fileId, file_unique_id: fileId, width: 1, height: 1 }],
    caption: "hello",
  } as any;
}

function makeCtx() {
  return {
    api: {} as any,
  } as any;
}

describe("relayMediaGroupToRecipient — retry classifier", () => {
  beforeEach(() => {
    sendMediaGroupRateLimitedMock.mockReset();
  });

  it("does NOT retry when sendMediaGroup rejects with a Telegram 429", async () => {
    // Simulate the inner rate-limit layer exhausting its own retries and
    // surfacing a 429-shaped error. If we retry, we may duplicate any album
    // Telegram already queued server-side.
    const error: any = new Error("Too Many Requests");
    error.response = {
      error_code: 429,
      description: "Too Many Requests: retry after 5",
      parameters: { retry_after: 5 },
    };
    sendMediaGroupRateLimitedMock.mockRejectedValue(error);

    const result = await relayMediaGroupToRecipient(
      makeCtx(),
      999,
      [makePhotoMessage("file1"), makePhotoMessage("file2")],
      "photo",
      "🥉",
      "tester",
      1
    );

    expect(sendMediaGroupRateLimitedMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      message: null,
      isDeactivated: false,
      isThreadNotFound: false,
    });
  });

  it("does NOT retry when sendMediaGroup rejects with a wrapped post-send network error", async () => {
    // This is what telegramRateLimit.ts surfaces after a post-send network
    // failure (ECONNRESET, ETIMEDOUT, socket hang up). Delivery status is
    // unknown — retrying risks duplicates.
    sendMediaGroupRateLimitedMock.mockRejectedValue(
      new Error(
        "Post-send network error (not retried to avoid duplicate): socket hang up"
      )
    );

    const result = await relayMediaGroupToRecipient(
      makeCtx(),
      999,
      [makePhotoMessage("file1")],
      "photo",
      "🥉",
      "tester",
      1
    );

    expect(sendMediaGroupRateLimitedMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      message: null,
      isDeactivated: false,
      isThreadNotFound: false,
    });
  });

  it("does NOT retry on a generic Telegram 5xx — delivery status is unknown", async () => {
    const error: any = new Error("Bad Gateway");
    error.response = { error_code: 502, description: "Bad Gateway" };
    sendMediaGroupRateLimitedMock.mockRejectedValue(error);

    const result = await relayMediaGroupToRecipient(
      makeCtx(),
      999,
      [makePhotoMessage("file1")],
      "photo",
      "🥉",
      "tester",
      1
    );

    expect(sendMediaGroupRateLimitedMock).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      message: null,
      isDeactivated: false,
      isThreadNotFound: false,
    });
  });

  it("still returns deactivation result for 403 errors (no retry)", async () => {
    const error: any = new Error("Forbidden: bot was blocked by the user");
    error.response = {
      error_code: 403,
      description: "Forbidden: bot was blocked by the user",
    };
    sendMediaGroupRateLimitedMock.mockRejectedValue(error);

    const result = await relayMediaGroupToRecipient(
      makeCtx(),
      999,
      [makePhotoMessage("file1")],
      "photo",
      "🥉",
      "tester",
      1
    );

    expect(sendMediaGroupRateLimitedMock).toHaveBeenCalledTimes(1);
    expect(result.isDeactivated).toBe(true);
    expect(result.message).toBeNull();
  });

  it("succeeds in one call when sendMediaGroup resolves", async () => {
    // Sanity check: the happy path still works.
    sendMediaGroupRateLimitedMock.mockResolvedValue([
      { message_id: 1001 } as any,
      { message_id: 1002 } as any,
    ]);

    const result = await relayMediaGroupToRecipient(
      makeCtx(),
      999,
      [makePhotoMessage("file1"), makePhotoMessage("file2")],
      "photo",
      "🥉",
      "tester",
      1
    );

    expect(sendMediaGroupRateLimitedMock).toHaveBeenCalledTimes(1);
    expect(result.message).not.toBeNull();
    expect(result.isDeactivated).toBe(false);
  });
});
