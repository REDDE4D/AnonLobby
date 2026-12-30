// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Bot } from "grammy";
import type { BotFullInfo } from "grammy/types";
import { adminGroupSetupHandler } from "../src/bot/handlers/moderation/admin/adminGroupSetup";
import type { BotContext } from "../src/bot/middleware/auth";
import { getSetting, updateSetting, updateSettingsBatch } from "../src/bot/services/settingsService";

jest.mock("../src/bot/handlers/moderation/shared", () => ({
  isAdmin: () => true,
}));
jest.mock("../src/utils/dynamicSettings", () => ({
  getAdminGroupChatId: () => "-100123",
}));
jest.mock("../src/utils/settingsManager", () => ({
  settingsManager: { getOrDefault: (_key: string, fallback: unknown) => fallback },
}));
jest.mock("../src/bot/services/settingsService", () => ({
  getSetting: jest.fn(),
  parseSettingValue: (setting: { value: string }) => setting.value,
  updateSetting: jest.fn(),
  updateSettingsBatch: jest.fn(),
}));

const botUser = { id: 100, is_bot: true as const, first_name: "Test", username: "test_bot" };
const admin = { id: 1, is_bot: false as const, first_name: "Admin" };

async function createTopics(botCanManageTopics: boolean) {
  const bot = new Bot<BotContext>("test:token", { botInfo: botUser as BotFullInfo });
  const create = jest.fn((name: string) => ({ name, message_thread_id: 50 + create.mock.calls.length }));
  bot.api.config.use(async (_previous, method, payload) => {
    let result: unknown = true;
    if (method === "getChat") result = { id: -100123, type: "supergroup", title: "Test forum", is_forum: true };
    if (method === "getChatMember") {
      result = { status: "administrator", can_delete_messages: true, can_manage_topics: botCanManageTopics };
    }
    if (method === "createForumTopic") result = create((payload as { name: string }).name);
    return { ok: true, result: result as never };
  });
  bot.use(adminGroupSetupHandler);

  await bot.handleUpdate({
    update_id: 1,
    callback_query: {
      id: "setup",
      chat_instance: "test",
      from: admin,
      data: "adminchat:create:-100123",
      message: {
        message_id: 1,
        date: 1,
        from: botUser,
        chat: { id: admin.id, type: "private", first_name: admin.first_name },
        text: "Admin group setup",
      },
    },
  });
  return create;
}

beforeEach(() => {
  jest.clearAllMocks();
  (getSetting as jest.Mock).mockImplementation(async (key) => ({
    value: key === "approval_topic_id" ? "21" : "",
  }));
});

it("creates unmapped topics and saves each separately without replacing mapped topics", async () => {
  const create = await createTopics(true);
  expect(create.mock.calls.map(([name]) => name)).toEqual(["Audit Log", "Bot Log", "Flags", "Purchase Log"]);
  expect(updateSetting).toHaveBeenCalledTimes(4);
  expect(updateSetting).toHaveBeenCalledWith("audit_log_topic_id", "51", 1);
  expect(updateSettingsBatch).not.toHaveBeenCalled();
});

it("creates no topics when Telegram topic-management permission is missing", async () => {
  const create = await createTopics(false);
  expect(create).not.toHaveBeenCalled();
  expect(updateSetting).not.toHaveBeenCalled();
});
