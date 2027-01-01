// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Bot } from "grammy";
import type { BotContext } from "../src/bot/middleware/auth";
import { settingsCommandsHandler } from "../src/bot/handlers/moderation/admin/settingsCommands";

jest.mock("../src/bot/handlers/moderation/shared", () => ({
  isAdmin: (ctx: BotContext) => ctx.from?.id === 1,
  isMod: () => false,
}));

jest.mock("../src/utils/settingsManager", () => ({
  settingsManager: {
    get: (key: string) => key === "lobby_name" ? "Setup Test Lobby" : undefined,
    getOrDefault: (_key: string, fallback: unknown) => fallback,
    getInviteOnlyEnabled: () => false,
    getWeeklyMediaRequirement: () => 25,
    getApprovalConfiguration: () => ({
      enabled: true,
      mode: "hybrid",
      mediaRequirement: 5,
      mediaWindowMinutes: 30,
      textMinLength: 10,
      textMaxLength: 500,
    }),
  },
}));

const botInfo = {
  id: 100,
  is_bot: true as const,
  first_name: "Setup Test",
  username: "setup_test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  supports_guest_queries: false,
  needs_inline_query_location: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

async function runSetup(userId: number) {
  const bot = new Bot<BotContext>("test:token", { botInfo });
  const reply = jest.fn();
  bot.api.config.use(async (_previous, method, payload) => {
    if (method === "sendMessage") reply(payload);
    return { ok: true, result: true as never };
  });
  bot.use(settingsCommandsHandler);
  await bot.handleUpdate({
    update_id: 1,
    message: {
      message_id: 1,
      date: 1,
      chat: { id: userId, type: "private", first_name: "Test User" },
      from: { id: userId, is_bot: false, first_name: "Test User" },
      text: "/setup",
      entities: [{ offset: 0, length: 6, type: "bot_command" }],
    },
  });
  return reply.mock.calls[0]?.[0];
}

describe("/setup", () => {
  it("shows current approval settings and shortcuts for an admin", async () => {
    const reply = await runSetup(1);
    expect(reply.text).toContain("<b>Approval mode:</b> hybrid");
    expect(reply.text).toContain("5 media in 30 minutes");
    const callbacks = reply.reply_markup.inline_keyboard
      .flat()
      .map((button: { callback_data: string }) => button.callback_data);
    expect(callbacks).toEqual(expect.arrayContaining([
      "edit_setting:approval_mode:u",
      "edit_setting:approval_enabled:u",
      "edit_setting:registration_open:u",
      "edit_setting:initial_media_requirement:u",
    ]));
  });

  it("does not give a regular user a setup keyboard", async () => {
    const reply = await runSetup(2);
    expect(reply.text).toContain("lobby admin");
    expect(reply.reply_markup).toBeUndefined();
  });
});
