// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// tests/syncedRelay/peerAllowlist.test.ts
import { __resetForTests, isPeerUsername, getPeerByUsername, refreshFromFederationInfo, getActiveSecrets }
  from "../../src/bot/services/syncedRelay/peerAllowlist";

beforeEach(() => __resetForTests());

test("returns false when no federation info loaded", () => {
  expect(isPeerUsername("BotB")).toBe(false);
});

test("matches peer username case-insensitively after refresh", () => {
  refreshFromFederationInfo({
    peers: [{ botId: "botB", username: "BotB" }],
    secret: "s1",
  });
  expect(isPeerUsername("botb")).toBe(true);
  expect(isPeerUsername("BotB")).toBe(true);
  expect(getPeerByUsername("botb")?.botId).toBe("botB");
});

test("getActiveSecrets returns current then previous", () => {
  refreshFromFederationInfo({
    peers: [],
    secret: "new",
    previousSecret: "old",
  });
  expect(getActiveSecrets()).toEqual(["new", "old"]);
});

test("strips leading @ on lookup", () => {
  refreshFromFederationInfo({
    peers: [{ botId: "botB", username: "BotB" }],
    secret: "s1",
  });
  expect(isPeerUsername("@BotB")).toBe(true);
});
