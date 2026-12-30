// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// tests/syncedRelay/denyCache.test.ts
import { computeDenyKey, addDeny, isDenied, __resetForTests } from "../../src/bot/services/syncedRelay/denyCache";

beforeEach(() => __resetForTests());

test("computeDenyKey is stable for identical inputs", () => {
  const k1 = computeDenyKey(123, "Buy now!! Free $$$");
  const k2 = computeDenyKey(123, "Buy now!! Free $$$");
  expect(k1).toBe(k2);
});

test("computeDenyKey ignores whitespace and case in content", () => {
  const k1 = computeDenyKey(123, "Buy NOW");
  const k2 = computeDenyKey(123, " buy   now ");
  expect(k1).toBe(k2);
});

test("isDenied returns true after addDeny within TTL", () => {
  const key = computeDenyKey(1, "spam");
  addDeny(key, 60_000);
  expect(isDenied(key)).toBe(true);
});

test("isDenied returns false after TTL expires", () => {
  jest.useFakeTimers();
  const key = computeDenyKey(1, "spam");
  addDeny(key, 100);
  jest.advanceTimersByTime(101);
  expect(isDenied(key)).toBe(false);
  jest.useRealTimers();
});
