// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// tests/syncedRelay/federationGate.test.ts

// Mock the DB module so the dedup INSERT doesn't require a real database.
// Default: rowCount=1 (first delivery accepted).
jest.mock("../../src/db", () => ({
  query: jest.fn().mockResolvedValue({ rowCount: 1, rows: [{ inserted: true }] }),
}));

import { federationGate } from "../../src/bot/middleware/relay/federationGate";
import { __resetForTests, refreshFromFederationInfo } from "../../src/bot/services/syncedRelay/peerAllowlist";
import { encodeSentinel } from "../../src/bot/services/syncedRelay/sentinel";

const SECRET = "abc";

function makeCtx(opts: {
  fromUsername?: string;
  text?: string;
  caption?: string;
  isPrivate?: boolean;
}): any {
  return {
    chat: { type: opts.isPrivate === false ? "group" : "private" },
    message: {
      from: { username: opts.fromUsername, is_bot: !!opts.fromUsername },
      text: opts.text,
      caption: opts.caption,
    },
    state: {},
  };
}

beforeEach(() => {
  __resetForTests();
  refreshFromFederationInfo({
    peers: [{ botId: "botA", username: "BotA" }],
    secret: SECRET,
  });
  // Reset mock to the default "first delivery" behaviour before each test.
  const queryMock = require("../../src/db").query as jest.Mock;
  queryMock.mockResolvedValue({ rowCount: 1, rows: [{ inserted: true }] });
});

test("passes through non-bot messages untouched", async () => {
  const ctx = makeCtx({ text: "hello" });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).toHaveBeenCalled();
  expect(ctx.state.federated).toBeUndefined();
});

test("drops peer messages without sentinel and does NOT call next", async () => {
  const ctx = makeCtx({ fromUsername: "BotA", text: "no sentinel" });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).not.toHaveBeenCalled();
});

test("accepts valid peer message and marks ctx.state.federated", async () => {
  const wire = encodeSentinel(
    { v: 1, k: "relay", o: "botA", m: 1, a: "Alice", r: 100, h: 0 },
    "hi",
    SECRET,
  );
  const ctx = makeCtx({ fromUsername: "BotA", text: wire });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).toHaveBeenCalled();
  expect(ctx.state.federated).toMatchObject({
    origin: "botA",
    originMessageId: 1,
    alias: "Alice",
    reputation: 100,
    kind: "relay",
  });
  expect(ctx.message.text).toBe("hi"); // sentinel stripped
});

test("rejects peer message with bad HMAC", async () => {
  // Build a wire string with the correct ZWS delimiters but a junk HMAC sig.
  // Encode a real envelope with SECRET, then re-encode with a different key
  // so the signature is invalid for SECRET.
  const wireWithWrongSecret = encodeSentinel(
    { v: 1, k: "relay", o: "botA", m: 1, a: "x", r: 0, h: 0 },
    "hi",
    "wrong-secret",
  );
  const ctx = makeCtx({ fromUsername: "BotA", text: wireWithWrongSecret });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).not.toHaveBeenCalled();
  expect(ctx.state.federated).toBeUndefined();
});

test("gate does nothing visible when no peer is configured", async () => {
  __resetForTests();
  const ctx = makeCtx({ fromUsername: "BotA", text: "hi" });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).toHaveBeenCalled();
});

test("duplicate sentinel returns without calling next", async () => {
  // Simulate a peer retry: the dedup INSERT returns rowCount=0 (row already exists).
  const queryMock = require("../../src/db").query as jest.Mock;
  queryMock.mockResolvedValueOnce({ rowCount: 0, rows: [] });

  const wire = encodeSentinel(
    { v: 1, k: "relay", o: "botA", m: 42, a: "Alice", r: 100, h: 0 },
    "duplicate",
    SECRET,
  );
  const ctx = makeCtx({ fromUsername: "BotA", text: wire });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).not.toHaveBeenCalled();
  expect(ctx.state.federated).toBeUndefined();
});

test.skip("duplicate sentinel for same origin/message is dropped on second delivery", async () => {
  // Requires DATABASE_URL — covered by integration tests in Phase 3.5
});
