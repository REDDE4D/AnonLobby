// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// tests/syncedRelay/integrationFanout.test.ts
//
// End-to-end fanout integration test (mocked).
//
// The processor does:
//   const api = getWorkerBotClient();   // returns the grammy Api instance
//   const bot = { api } as Bot;         // peerSender calls bot.api.sendPhoto(...)
//
// So the mock must return an object whose methods match what grammy Api exposes,
// since the processor wraps the return value as { api: <returnValue> }.

const sendPhoto = jest.fn();
const sendMessage = jest.fn();
const sendVideo = jest.fn();
const sendDocument = jest.fn();

// Mock botClient BEFORE importing the processor so Jest hoists correctly.
jest.mock("../../src/workers/shared/botClient", () => ({
  getWorkerBotClient: () => ({
    // This object IS the `api` in `{ api } as Bot`.
    // peerSender calls bot.api.sendPhoto(...) — so these must live here.
    sendPhoto: (...args: any[]) => sendPhoto(...args),
    sendMessage: (...args: any[]) => sendMessage(...args),
    sendVideo: (...args: any[]) => sendVideo(...args),
    sendDocument: (...args: any[]) => sendDocument(...args),
  }),
}));

import {
  __resetForTests,
  refreshFromFederationInfo,
} from "../../src/bot/services/syncedRelay/peerAllowlist";
import { processFederationFanoutJob } from "../../src/workers/processors/federationFanoutJobProcessor";

const SECRET = "integ-secret";

beforeEach(() => {
  sendPhoto.mockReset().mockResolvedValue({ message_id: 1 });
  sendMessage.mockReset().mockResolvedValue({ message_id: 1 });
  sendVideo.mockReset().mockResolvedValue({ message_id: 1 });
  sendDocument.mockReset().mockResolvedValue({ message_id: 1 });

  __resetForTests();
  refreshFromFederationInfo({
    peers: [{ botId: "botB", username: "BotB" }],
    secret: SECRET,
  });
});

test("fanout job sends a sentinel-prefixed photo to peer username", async () => {
  await processFederationFanoutJob({
    id: "1",
    data: {
      peerBotId: "botB",
      peerBotUsername: "BotB",
      originBotId: "botA",
      originMessageId: 42,
      originAlias: "Alice",
      originReputation: 100,
      messageType: "photo",
      body: "hi",
      fileData: { file_id: "AgADAB", file_unique_id: "u" } as any,
      createdAt: Date.now(),
    },
    attemptsMade: 0,
  } as any);

  expect(sendPhoto).toHaveBeenCalledTimes(1);
  const [chat, fileId, opts] = sendPhoto.mock.calls[0];
  expect(chat).toBe("@BotB");
  expect(fileId).toBe("AgADAB");
  // Sentinel wire form: ZWS + JSON({...envelope, sig}) + ZWS + payload
  expect(opts.caption).toContain("​"); // ZWS sentinel prefix
  expect(opts.caption).toContain("hi");
});

test("fanout job past TTL is dropped silently — no send calls", async () => {
  await processFederationFanoutJob({
    id: "2",
    data: {
      peerBotId: "botB",
      peerBotUsername: "BotB",
      originBotId: "botA",
      originMessageId: 43,
      originAlias: "Alice",
      originReputation: 100,
      messageType: "text",
      body: "hi",
      // 10 minutes old — exceeds 5-minute TTL
      createdAt: Date.now() - 10 * 60 * 1000,
    },
    attemptsMade: 0,
  } as any);

  expect(sendPhoto).not.toHaveBeenCalled();
  expect(sendMessage).not.toHaveBeenCalled();
  expect(sendVideo).not.toHaveBeenCalled();
});
