// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// Mock config + Redis connection so the module loads without env vars.
jest.mock("../src/utils/config", () => ({
  config: {
    botToken: "test_token:abcdef",
    databaseUrl: "postgresql://test:test@localhost:5432/test",
    redisHost: "localhost",
    redisPort: 6379,
    redisPassword: "",
    redisDb: 0,
  },
}));

jest.mock("../src/queue/queueConfig", () => ({
  redisConnection: { host: "localhost", port: 6379 },
}));

jest.mock("../src/utils/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

import {
  acquireGlobalTelegramToken,
  jitterRetryAfter,
  _testing,
} from "../src/bot/services/rateLimit/globalTelegramRateLimit";

/**
 * Pure-JS port of the Lua ACQUIRE script. We use this in tests to back
 * the fake Redis client; it mirrors what the production Lua executes so
 * the bucket dynamics are validated as a unit even though we don't run
 * Lua here. If the Lua script's logic ever drifts, this fake should be
 * updated alongside it (and the script reviewed by hand).
 */
class FakeBucketRedis {
  private store = new Map<
    string,
    { tokens: number; last_refill_at: number }
  >();
  public callCount = 0;
  public failNext = 0;

  async eval(
    _script: string,
    _numKeys: number,
    key: string,
    nowStr: string,
    capacityStr: string,
    refillStr: string
  ): Promise<number> {
    this.callCount++;
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("simulated redis failure");
    }
    const now = Number(nowStr);
    const capacity = Number(capacityStr);
    const refill = Number(refillStr);

    let entry = this.store.get(key);
    if (!entry) {
      entry = { tokens: capacity, last_refill_at: now };
    }
    const elapsedSec = (now - entry.last_refill_at) / 1000;
    if (elapsedSec > 0) {
      entry.tokens = Math.min(capacity, entry.tokens + elapsedSec * refill);
      entry.last_refill_at = now;
    }
    let waitMs: number;
    if (entry.tokens >= 1) {
      entry.tokens -= 1;
      waitMs = 0;
    } else {
      const needed = 1 - entry.tokens;
      waitMs = Math.ceil((needed / refill) * 1000);
    }
    this.store.set(key, entry);
    return waitMs;
  }

  async quit(): Promise<void> {
    // no-op
  }

  on(): this {
    return this;
  }

  get status() {
    return "ready" as const;
  }
}

describe("globalTelegramRateLimit", () => {
  describe("jitterRetryAfter", () => {
    it("never returns less than the input (Telegram's floor)", () => {
      for (let i = 0; i < 200; i++) {
        const input = 5 + Math.random() * 90;
        expect(jitterRetryAfter(input)).toBeGreaterThanOrEqual(input);
      }
    });

    it("never exceeds 1.25x the input", () => {
      for (let i = 0; i < 200; i++) {
        const input = 5 + Math.random() * 90;
        expect(jitterRetryAfter(input)).toBeLessThanOrEqual(input * 1.25);
      }
    });

    it("produces a spread of values (not all identical)", () => {
      const seen = new Set<number>();
      for (let i = 0; i < 50; i++) seen.add(jitterRetryAfter(60));
      // With 50 samples we expect well over 10 unique values from Math.random.
      expect(seen.size).toBeGreaterThan(10);
    });

    it("returns 0 for non-positive or non-finite inputs", () => {
      expect(jitterRetryAfter(0)).toBe(0);
      expect(jitterRetryAfter(-5)).toBe(0);
      expect(jitterRetryAfter(Number.NaN)).toBe(0);
      expect(jitterRetryAfter(Infinity)).toBe(0);
    });
  });

  describe("acquireGlobalTelegramToken", () => {
    let fake: FakeBucketRedis;

    beforeEach(() => {
      fake = new FakeBucketRedis();
      _testing.setClient(fake as unknown as never);
    });

    afterEach(() => {
      _testing.setClient(null);
    });

    it("releases CAPACITY tokens immediately without sleeping", async () => {
      const { GLOBAL_CAPACITY } = _testing.config;
      const start = Date.now();
      for (let i = 0; i < GLOBAL_CAPACITY; i++) {
        await acquireGlobalTelegramToken();
      }
      const elapsed = Date.now() - start;
      // CAPACITY immediate awaits should finish in well under a second.
      expect(elapsed).toBeLessThan(500);
      expect(fake.callCount).toBe(GLOBAL_CAPACITY);
    });

    it("blocks once the bucket is empty until a token is refilled", async () => {
      const { GLOBAL_CAPACITY } = _testing.config;
      // Drain the bucket.
      for (let i = 0; i < GLOBAL_CAPACITY; i++) {
        await acquireGlobalTelegramToken();
      }
      const callsAfterDrain = fake.callCount;
      const start = Date.now();
      // Next acquire should wait ~1 token's worth of refill time
      // (1000 / 28 ≈ 36ms), but our scheduler granularity makes it noisy —
      // assert it slept *some*, not the exact value.
      await acquireGlobalTelegramToken();
      const elapsed = Date.now() - start;
      expect(elapsed).toBeGreaterThanOrEqual(10);
      // We loop until acquired, so call count grows by at least 2 (one
      // "wait" eval + one acquiring eval).
      expect(fake.callCount).toBeGreaterThanOrEqual(callsAfterDrain + 2);
    });

    it("fails open when Redis throws (does not block the send path)", async () => {
      fake.failNext = 1;
      const start = Date.now();
      await acquireGlobalTelegramToken();
      const elapsed = Date.now() - start;
      // Should return immediately without retrying — gating is best-effort.
      expect(elapsed).toBeLessThan(50);
    });

    it("uses a per-bot-token bucket key", () => {
      const key = _testing.bucketKey();
      expect(key.startsWith("tg:ratebucket:")).toBe(true);
      // Hash is 16 chars; full key is "tg:ratebucket:" (14) + 16 = 30.
      expect(key.length).toBe(30);
    });
  });
});
