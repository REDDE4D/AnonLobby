// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// tests/syncedRelay/controlBus.test.ts

// --- Mocks hoisted by Jest (must be declared before imports) ---
const sendMessage = jest.fn();
jest.mock("../../src/workers/shared/botClient", () => ({
  getWorkerBotClient: () => ({
    sendMessage: (...args: any[]) => sendMessage(...args),
  }),
}));
jest.mock("../../src/utils/settingsManager", () => ({
  settingsManager: {
    getDashboardBotId: () => "botSelf",
    get: jest.fn(),
  },
}));

// DB mock — default: UPDATE succeeds, SELECT returns count 0
const dbQuery = jest.fn();
const dbQueryOne = jest.fn();
jest.mock("../../src/db", () => ({
  query: (...args: any[]) => dbQuery(...args),
  queryOne: (...args: any[]) => dbQueryOne(...args),
}));

import { handleControlMessage, broadcastControl, __resetForTests, queueReactionToOrigin }
  from "../../src/bot/services/syncedRelay/controlBus";
import { addDeny, computeDenyKey, isDenied, __resetForTests as resetDeny }
  from "../../src/bot/services/syncedRelay/denyCache";
import {
  __resetForTests as resetPeers,
  refreshFromFederationInfo,
} from "../../src/bot/services/syncedRelay/peerAllowlist";

beforeEach(() => {
  sendMessage.mockReset().mockResolvedValue({ message_id: 1 });
  dbQuery.mockReset().mockResolvedValue({ rowCount: 1, rows: [] });
  dbQueryOne.mockReset().mockResolvedValue({ count: 0 });
  __resetForTests();
  resetDeny();
  resetPeers();
  // Seed a valid secret so broadcastControl can build sentinel envelopes
  refreshFromFederationInfo({ peers: [{ botId: "botA", username: "BotA" }], secret: "test-secret" });
});

test("handles deny.spam control by populating denyCache", async () => {
  const key = computeDenyKey(1, "spam");
  await handleControlMessage(
    {} as any,
    JSON.stringify({ kind: "deny.spam", denyKey: key, ttl: 60000 }),
    { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
  );
  expect(isDenied(key)).toBe(true);
});

test("ignores unknown control kinds without throwing", async () => {
  await expect(
    handleControlMessage(
      {} as any,
      JSON.stringify({ kind: "future.event" }),
      { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
    ),
  ).resolves.toBeUndefined();
});

test("rejects malformed JSON payloads silently", async () => {
  await expect(
    handleControlMessage({} as any, "not json", { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 }),
  ).resolves.toBeUndefined();
});

test("queueReactionToOrigin coalesces same-emoji deltas within 250ms", async () => {
  jest.useFakeTimers();

  // Queue three +1 events for the same emoji — they should collapse to countDelta === 3
  queueReactionToOrigin(42, "BotA", {
    kind: "reaction.set",
    originMessageId: 42,
    emoji: "🔥",
    countDelta: 1,
    fromBotId: "botC",
  });
  queueReactionToOrigin(42, "BotA", {
    kind: "reaction.set",
    originMessageId: 42,
    emoji: "🔥",
    countDelta: 1,
    fromBotId: "botC",
  });
  queueReactionToOrigin(42, "BotA", {
    kind: "reaction.set",
    originMessageId: 42,
    emoji: "🔥",
    countDelta: 1,
    fromBotId: "botC",
  });

  // No broadcast should have happened yet (timer hasn't fired)
  expect(sendMessage).not.toHaveBeenCalled();

  // Advance past the 250 ms debounce window
  jest.advanceTimersByTime(251);
  // Let async microtasks (the broadcastControl await chain) complete
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();

  // Exactly one sendMessage call to @BotA with the coalesced countDelta === 3
  expect(sendMessage).toHaveBeenCalledTimes(1);
  const sentBody = sendMessage.mock.calls[0][1] as string;
  // The wire format is: <sentinel-prefix><envelope-json><ZWS><payload-json>
  // Parse the payload portion (after the second ZWS)
  const zws = "​";
  const parts = sentBody.split(zws);
  // parts[0] == "", parts[1] == envelope JSON, parts[2] == payload JSON
  const payloadJson = parts[parts.length - 1];
  const payload = JSON.parse(payloadJson);
  expect(payload.emoji).toBe("🔥");
  expect(payload.countDelta).toBe(3);
  expect(payload.kind).toBe("reaction.set");

  jest.useRealTimers();
});

// ---------------------------------------------------------------------------
// Task 5.2: reaction.set / reaction.clear consumer tests
// ---------------------------------------------------------------------------

test("reaction.set updates messages.federated_reactions via UPDATE query", async () => {
  dbQueryOne.mockResolvedValueOnce({ count: 2 });

  await handleControlMessage(
    {} as any,
    JSON.stringify({
      kind: "reaction.set",
      originMessageId: 99,
      emoji: "🔥",
      countDelta: 1,
      fromBotId: "botA",
    }),
    { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
  );

  // DB UPDATE should have been called with the correct message id and emoji
  expect(dbQuery).toHaveBeenCalledWith(
    expect.stringContaining("UPDATE messages"),
    expect.arrayContaining([99, "🔥", 1]),
  );
});

test("reaction.set re-broadcasts aggregate to peers after UPDATE", async () => {
  dbQueryOne.mockResolvedValueOnce({ count: 5 });

  await handleControlMessage(
    {} as any,
    JSON.stringify({
      kind: "reaction.set",
      originMessageId: 99,
      emoji: "❤️",
      countDelta: 2,
      fromBotId: "botA",
    }),
    { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
  );

  // broadcastControl should have fired a sendMessage to the peer
  expect(sendMessage).toHaveBeenCalledTimes(1);
  const sentBody = sendMessage.mock.calls[0][1] as string;
  const zws = "​";
  const parts = sentBody.split(zws);
  const payloadJson = parts[parts.length - 1];
  const payload = JSON.parse(payloadJson);
  expect(payload.kind).toBe("reaction.aggregate");
  expect(payload.originMessageId).toBe(99);
  expect(payload.emoji).toBe("❤️");
  expect(payload.aggregateCount).toBe(5);
});

test("reaction.clear with negative delta clamps to 0 in aggregate (GREATEST guard)", async () => {
  // DB returns 0 after GREATEST clamp
  dbQueryOne.mockResolvedValueOnce({ count: 0 });

  await handleControlMessage(
    {} as any,
    JSON.stringify({
      kind: "reaction.clear",
      originMessageId: 7,
      emoji: "👍",
      countDelta: -1,
      fromBotId: "botA",
    }),
    { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
  );

  // Should still re-broadcast with aggregateCount 0
  expect(sendMessage).toHaveBeenCalledTimes(1);
  const sentBody = sendMessage.mock.calls[0][1] as string;
  const zws = "​";
  const parts = sentBody.split(zws);
  const payload = JSON.parse(parts[parts.length - 1]);
  expect(payload.kind).toBe("reaction.aggregate");
  expect(payload.aggregateCount).toBe(0);
});

test("reaction.aggregate updates local federated_reactions mirror", async () => {
  await handleControlMessage(
    {} as any,
    JSON.stringify({
      kind: "reaction.aggregate",
      originMessageId: 42,
      emoji: "🎉",
      aggregateCount: 7,
    }),
    { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
  );

  expect(dbQuery).toHaveBeenCalledWith(
    expect.stringContaining("UPDATE messages"),
    expect.arrayContaining([42, "🎉", 7]),
  );
});

test("malformed reaction.set payload is rejected gracefully", async () => {
  await expect(
    handleControlMessage(
      {} as any,
      // Missing required fields
      JSON.stringify({ kind: "reaction.set", originMessageId: "not-a-number" }),
      { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
    ),
  ).resolves.toBeUndefined();

  // Should not have touched the DB
  expect(dbQuery).not.toHaveBeenCalled();
});

test.skip("reaction.set integration: real DB roundtrip", () => {
  // Requires DATABASE_URL — skip in unit test suite.
  // To verify: start Postgres, run npm run migrate, then call handleControlMessage
  // with a known message id and inspect messages.federated_reactions directly.
});
