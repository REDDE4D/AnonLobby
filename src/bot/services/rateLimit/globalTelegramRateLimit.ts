// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot-wide Telegram rate limiter (Redis-backed token bucket).
 *
 * Telegram enforces ~30 messages/sec globally per bot token, *shared across
 * every process using that token*. The per-chat limiter in
 * `telegramRateLimit.ts` only spaces sends inside one chat — with N
 * processes (1 main bot + 3 workers) each sending in parallel, the bot can
 * easily exceed 30/s collectively and earn a 429 with retry_after of 60-90s.
 *
 * This module gates every send through a token bucket whose state lives in
 * Redis, so all processes for the same bot token share one budget. We refill
 * a few tokens below 30/s to leave headroom for clock skew and bursts.
 *
 * Fail-open on Redis errors: rate limiting is a performance optimization,
 * not a correctness invariant. If Redis is unreachable the bot should keep
 * working (it may earn some 429s, but that is no worse than today).
 */

import { createHash } from "crypto";
import Redis from "ioredis";
import { redisConnection } from "../../../queue/queueConfig";
import { config } from "../../../utils/config";
import { logger } from "../../../utils/logger";

/**
 * Capacity (max burst). One full second of headroom over the sustained
 * refill rate so brief spikes don't block the queue.
 */
const GLOBAL_CAPACITY = 30;

/**
 * Sustained refill rate. Kept a couple under 30/s so we stay clear of
 * Telegram's ceiling even with rounding/clock skew across processes.
 */
const GLOBAL_REFILL_PER_SEC = 28;

/**
 * Upper bound on a single wait when the bucket is empty. The Lua script
 * returns the precise wait time required to acquire one token; we cap it
 * so a flapping clock or stale state can't put a caller to sleep for
 * unreasonable durations.
 */
const MAX_WAIT_MS_PER_ITER = 2000;

/**
 * Lua script for atomic refill + conditional decrement.
 *
 * KEYS[1]   – bucket hash key
 * ARGV[1]   – now (epoch ms)
 * ARGV[2]   – capacity
 * ARGV[3]   – refill_per_sec
 *
 * Returns 0 if a token was acquired, otherwise an integer wait time in ms
 * before the caller should retry. Tokens are stored as a float-as-string in
 * the hash so partial refill carries forward across calls.
 */
const ACQUIRE_LUA = `
  local key = KEYS[1]
  local now = tonumber(ARGV[1])
  local capacity = tonumber(ARGV[2])
  local refill_per_sec = tonumber(ARGV[3])

  local data = redis.call('HMGET', key, 'tokens', 'last_refill_at')
  local tokens = tonumber(data[1])
  local last_refill_at = tonumber(data[2])

  if tokens == nil then
    tokens = capacity
    last_refill_at = now
  end

  local elapsed_sec = (now - last_refill_at) / 1000.0
  if elapsed_sec > 0 then
    tokens = math.min(capacity, tokens + elapsed_sec * refill_per_sec)
    last_refill_at = now
  end

  local wait_ms
  if tokens >= 1 then
    tokens = tokens - 1
    wait_ms = 0
  else
    local needed = 1 - tokens
    wait_ms = math.ceil((needed / refill_per_sec) * 1000)
  end

  redis.call('HMSET', key, 'tokens', tokens, 'last_refill_at', last_refill_at)
  redis.call('EXPIRE', key, 60)
  return wait_ms
`;

let client: Redis | null = null;
let isShuttingDown = false;

/**
 * Per-bot bucket key. Hashing the token avoids leaking secrets into Redis
 * key names while keeping each bot's bucket isolated when many bots share
 * one Redis instance.
 */
function bucketKey(): string {
  const hash = createHash("sha256")
    .update(config.botToken || "missing-token")
    .digest("hex")
    .slice(0, 16);
  return `tg:ratebucket:${hash}`;
}

function getClient(): Redis | null {
  if (isShuttingDown) return null;
  if (client && client.status === "ready") return client;
  if (client) return client; // connecting — let ioredis queue the command
  client = new Redis(redisConnection);
  client.on("error", (err) => {
    logger.warn(`[GLOBAL_RATE] Redis error: ${err.message}`, { err });
  });
  client.on("close", () => {
    if (!isShuttingDown) client = null;
  });
  return client;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Block until the bot-wide bucket has a token, then consume it.
 *
 * Fails open: any Redis-side error returns immediately without throwing,
 * since gating is a performance feature, not a correctness invariant.
 */
export async function acquireGlobalTelegramToken(): Promise<void> {
  const redis = getClient();
  if (!redis) return;

  const key = bucketKey();
  // Bound iterations so a misconfigured bucket can't loop forever.
  for (let i = 0; i < 64; i++) {
    let waitMs: number;
    try {
      const result = await redis.eval(
        ACQUIRE_LUA,
        1,
        key,
        Date.now().toString(),
        GLOBAL_CAPACITY.toString(),
        GLOBAL_REFILL_PER_SEC.toString()
      );
      waitMs = Number(result);
    } catch (err) {
      logger.warn(
        `[GLOBAL_RATE] acquire failed, proceeding without gate: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      return;
    }

    if (!Number.isFinite(waitMs) || waitMs <= 0) return;
    await sleep(Math.min(waitMs, MAX_WAIT_MS_PER_ITER));
  }
  logger.warn(
    "[GLOBAL_RATE] hit max acquire iterations without obtaining a token; proceeding"
  );
}

/**
 * Add jittered headroom on top of Telegram's `retry_after`. We never sleep
 * less than what Telegram asked for — that just earns another 429 — but
 * we add up to 25% extra so processes that were all woken by the same
 * retry_after don't synchronize on the next attempt.
 */
export function jitterRetryAfter(retryAfterSec: number): number {
  if (!Number.isFinite(retryAfterSec) || retryAfterSec <= 0) return 0;
  return retryAfterSec * (1 + Math.random() * 0.25);
}

export async function closeGlobalTelegramRateLimit(): Promise<void> {
  isShuttingDown = true;
  if (client) {
    try {
      await client.quit();
    } catch {
      // best-effort
    }
    client = null;
  }
}

/**
 * Test seam — swap in an in-memory fake or reset state between tests.
 * Not part of the public API.
 */
export const _testing = {
  setClient(fake: Redis | null): void {
    client = fake;
    isShuttingDown = false;
  },
  bucketKey,
  config: {
    GLOBAL_CAPACITY,
    GLOBAL_REFILL_PER_SEC,
  },
};
