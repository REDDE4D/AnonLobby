// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import {
  MessagePriority,
  clearQueue,
  queueMessage,
  stopRateLimitWatchdog,
} from "../src/bot/services/rateLimit/telegramRateLimit";

// The global Redis token bucket fails open when no client is configured, so
// these tests exercise the in-process queue priority logic without touching
// Redis or the network.
jest.mock(
  "../src/bot/services/rateLimit/globalTelegramRateLimit",
  () => ({
    acquireGlobalTelegramToken: jest.fn().mockResolvedValue(undefined),
    jitterRetryAfter: (n: number) => n,
  })
);

afterAll(() => {
  stopRateLimitWatchdog();
});

beforeEach(() => {
  clearQueue();
});

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (v: T) => void;
} {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test("processAllQueues runs URGENT chats before BULK chats waiting in line", async () => {
  // CONCURRENT_SENDS in production = 2. We queue 4 chats — 2 BULK first, then
  // 2 URGENT. The first call kicks off processing for the first BULK chat;
  // the rest queue up while it's in flight. When the second batch fires,
  // chats with URGENT priority must be picked before the remaining BULK.
  const sendOrder: string[] = [];
  const bulkAGate = deferred(); // hold BULK-A send open until everything queued

  const sendFn = (label: string, gate?: Promise<unknown>) => async () => {
    sendOrder.push(label);
    if (gate) await gate;
    return { ok: true };
  };

  const bulkA = queueMessage(101, sendFn("BULK-A", bulkAGate.promise), MessagePriority.BULK);
  // Allow the microtask in queueMessage that triggers processAllQueues to run,
  // so BULK-A actually enters the in-flight slot before the next enqueues.
  await Promise.resolve();
  await Promise.resolve();

  const bulkB = queueMessage(102, sendFn("BULK-B"), MessagePriority.BULK);
  const urgentC = queueMessage(103, sendFn("URGENT-C"), MessagePriority.URGENT);
  const urgentD = queueMessage(104, sendFn("URGENT-D"), MessagePriority.URGENT);

  // Release BULK-A so the queue moves on to the second pick.
  bulkAGate.resolve();

  await Promise.all([bulkA, bulkB, urgentC, urgentD]);

  // BULK-A runs first because it was alone when picked. After it releases,
  // the next pick must favor URGENT-C and URGENT-D over the still-waiting
  // BULK-B; otherwise reaction sweeps continue starving relays.
  expect(sendOrder[0]).toBe("BULK-A");
  expect(sendOrder.slice(1, 3).sort()).toEqual(["URGENT-C", "URGENT-D"]);
  expect(sendOrder[3]).toBe("BULK-B");
});
