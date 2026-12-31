// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { sendProcessingMessage } from "../../src/bot/middleware/relay/mediaGroup/progressMessages";

jest.mock("../../src/utils/logger", () => ({
  logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

describe("media group processing status", () => {
  const makeApi = () => ({
    editMessageText: jest.fn().mockResolvedValue(undefined),
    sendMessage: jest.fn().mockResolvedValue({ message_id: 30 }),
  });

  it("edits the status that was handed off to the worker", async () => {
    const api = makeApi();
    await sendProcessingMessage(api as any, 100, 2, "album-1", 20);

    expect(api.editMessageText).toHaveBeenCalledWith(
      100, 20, "✅ 2 Media received - PROCESSING please wait\nQueue: #album-1"
    );
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("does not recreate a status already deleted by a fast worker", async () => {
    const api = makeApi();
    api.editMessageText.mockRejectedValue({
      description: "Bad Request: message to edit not found",
    });

    await sendProcessingMessage(api as any, 100, 2, "album-1", 20);
    expect(api.sendMessage).not.toHaveBeenCalled();
  });

  it("does not send an untracked status when the initial upload message was unavailable", async () => {
    const api = makeApi();
    await sendProcessingMessage(api as any, 100, 2, "album-1");
    expect(api.editMessageText).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});
