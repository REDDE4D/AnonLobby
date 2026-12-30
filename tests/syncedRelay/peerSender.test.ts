// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// tests/syncedRelay/peerSender.test.ts
import { sendToPeer, PeerSendInput } from "../../src/bot/services/syncedRelay/peerSender";

const fakeBot: any = {
  api: {
    sendMessage: jest.fn().mockResolvedValue({ message_id: 9 }),
    sendPhoto: jest.fn().mockResolvedValue({ message_id: 10 }),
    sendVideo: jest.fn().mockResolvedValue({ message_id: 11 }),
    sendDocument: jest.fn().mockResolvedValue({ message_id: 12 }),
  },
};

const baseInput: Omit<PeerSendInput, "messageType" | "fileId"> = {
  peerUsername: "BotB",
  envelope: { v: 1, k: "relay", o: "botA", m: 1, a: "Alice", r: 100, h: 0 },
  body: "hi",
  secret: "s",
  fileData: undefined,
};

test("dispatches text via sendMessage with sentinel-prefixed text", async () => {
  await sendToPeer(fakeBot, { ...baseInput, messageType: "text" });
  expect(fakeBot.api.sendMessage).toHaveBeenCalled();
  const [chat, text] = fakeBot.api.sendMessage.mock.calls[0];
  expect(chat).toBe("@BotB");
  expect(text).toContain("​");
  expect(text).toContain("hi");
});

test("dispatches photo via sendPhoto with caption", async () => {
  await sendToPeer(fakeBot, {
    ...baseInput,
    messageType: "photo",
    fileData: { fileId: "AgADAB", fileUniqueId: "u" },
  });
  expect(fakeBot.api.sendPhoto).toHaveBeenCalled();
  const [, fileId, opts] = fakeBot.api.sendPhoto.mock.calls[0];
  expect(fileId).toBe("AgADAB");
  expect(opts.caption).toContain("​");
});

test("throws on unsupported types (fall back at caller)", async () => {
  await expect(
    sendToPeer(fakeBot, { ...baseInput, messageType: "live_photo" as any }),
  ).rejects.toThrow(/unsupported/i);
});
