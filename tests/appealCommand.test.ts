// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { handleAppealCommand } from "../src/bot/handlers/commands/appealCommand";
import * as appealService from "../src/bot/services/appealService";
import * as dynamicSettings from "../src/utils/dynamicSettings";

jest.mock("../src/utils/dynamicSettings");
jest.mock("../src/bot/services/appealService");
jest.mock("../src/utils/logger", () => ({
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

describe("handleAppealCommand", () => {
  let ctx: any;

  beforeEach(() => {
    jest.clearAllMocks();
    ctx = {
      dbUser: { id: 1 },
      from: { id: 100 },
      message: { text: "/appeal please reconsider my case" },
      reply: jest.fn(),
      api: { sendMessage: jest.fn() },
    };
    (dynamicSettings.getAppealEnabled as jest.Mock).mockReturnValue(true);
    (dynamicSettings.getAppealCooldownHours as jest.Mock).mockReturnValue(24);
    (dynamicSettings.getAdminGroupChatId as jest.Mock).mockReturnValue("-100456");
    (dynamicSettings.getAppealsTopicId as jest.Mock).mockReturnValue("789");
  });

  it('replies "feature disabled" when appeal_enabled=false', async () => {
    (dynamicSettings.getAppealEnabled as jest.Mock).mockReturnValue(false);
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith("Appeals are not available.");
  });

  it("rejects empty reason", async () => {
    ctx.message.text = "/appeal";
    (appealService.getEligibility as jest.Mock).mockResolvedValue({
      allowed: true,
    });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/usage/i));
  });

  it("rejects too-long reason", async () => {
    ctx.message.text = "/appeal " + "x".repeat(501);
    (appealService.getEligibility as jest.Mock).mockResolvedValue({
      allowed: true,
    });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/too long/i));
  });

  it("rejects when ineligible (not perm banned)", async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({
      allowed: false,
      reason: "not_perm_banned",
    });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringMatching(/active permanent ban/i)
    );
  });

  it("rejects when already pending", async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({
      allowed: false,
      reason: "already_pending",
    });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringMatching(/pending appeal/i)
    );
  });

  it("rejects when in cooldown", async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({
      allowed: false,
      reason: "cooldown",
      cooldownRemainingHours: 12,
    });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/12/));
  });

  it("creates appeal and posts to admin group when eligible", async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({
      allowed: true,
    });
    (appealService.createAppeal as jest.Mock).mockResolvedValue({
      id: 42,
      user_id: 1,
      reason: "please reconsider my case",
    });
    await handleAppealCommand(ctx);
    expect(appealService.createAppeal).toHaveBeenCalledWith(
      1,
      "please reconsider my case"
    );
    expect(ctx.api.sendMessage).toHaveBeenCalledWith(
      "-100456",
      expect.stringContaining("Appeal #42"),
      expect.objectContaining({
        message_thread_id: 789,
        reply_markup: expect.any(Object),
      })
    );
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringMatching(/submitted/i)
    );
  });

  it("creates appeal even when admin group is not configured", async () => {
    (dynamicSettings.getAdminGroupChatId as jest.Mock).mockReturnValue(undefined);
    (appealService.getEligibility as jest.Mock).mockResolvedValue({
      allowed: true,
    });
    (appealService.createAppeal as jest.Mock).mockResolvedValue({
      id: 7,
      user_id: 1,
      reason: "test",
    });
    await handleAppealCommand(ctx);
    expect(appealService.createAppeal).toHaveBeenCalled();
    expect(ctx.api.sendMessage).not.toHaveBeenCalled();
    expect(ctx.reply).toHaveBeenCalledWith(
      expect.stringMatching(/submitted/i)
    );
  });
});
