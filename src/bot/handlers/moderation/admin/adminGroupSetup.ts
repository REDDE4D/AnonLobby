// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer, InlineKeyboard } from "grammy";
import type { BotContext } from "../../../middleware/auth";
import { getAdminGroupChatId } from "../../../../utils/dynamicSettings";
import { logger } from "../../../../utils/logger";
import { settingsManager } from "../../../../utils/settingsManager";
import { escapeHtml } from "../../../../utils/telegram";
import { getSetting, parseSettingValue, updateSetting, updateSettingsBatch } from "../../../services/settingsService";
import { isAdmin } from "../shared";

export const adminGroupSetupHandler = new Composer<BotContext>();

class AdminGroupSetupError extends Error {}

const topics = [
  { command: "approvals", key: "approval_topic_id", name: "Approvals" },
  { command: "audit", key: "audit_log_topic_id", name: "Audit Log" },
  { command: "botlog", key: "bot_log_topic_id", name: "Bot Log" },
  { command: "flags", key: "flag_topic_id", name: "Flags" },
  { command: "purchases", key: "purchase_topic_id", name: "Purchase Log" },
] as const;

async function validateGroup(ctx: BotContext, chatId: string) {
  const group = await ctx.api.getChat(Number(chatId));
  if (group.type !== "group" && group.type !== "supergroup") {
    throw new AdminGroupSetupError("Choose a Telegram group or supergroup.");
  }
  const [botMember, caller] = await Promise.all([
    ctx.api.getChatMember(group.id, ctx.me.id),
    ctx.api.getChatMember(group.id, ctx.from!.id),
  ]);
  if (caller.status !== "administrator" && caller.status !== "creator") {
    throw new AdminGroupSetupError("You must be an administrator of the Telegram group.");
  }
  if (botMember.status !== "administrator" || !botMember.can_delete_messages) {
    throw new AdminGroupSetupError("Make the bot an administrator with permission to delete messages.");
  }
  return {
    title: group.title,
    forum: group.type === "supergroup" && !!group.is_forum,
    canCreateTopics: !!botMember.can_manage_topics,
  };
}

async function replyWithGroupSetup(ctx: BotContext, chatId: string) {
  const group = await validateGroup(ctx, chatId);
  const configured = getAdminGroupChatId() === chatId;
  const keyboard = new InlineKeyboard();
  const lines = [`<b>Admin group setup</b> · ${escapeHtml(group.title)}`];

  if (!configured) {
    lines.push("Confirm to send moderation notifications to this group. Switching groups clears the previous group's topic mappings.");
    keyboard.text("Use this group", `adminchat:use:${chatId}`);
  } else if (group.forum) {
    const currentTopics = topics.map(({ key, name, command }) => {
      const current = settingsManager.getOrDefault(key, "");
      return `• ${name}: ${current ? escapeHtml(current) : `unmapped · <code>/admintopic ${command}</code>`}`;
    });
    const unmapped = topics.some(({ key }) => !settingsManager.getOrDefault(key, ""));
    lines.push(
      currentTopics.join("\n"),
      "To reuse a topic, send its /admintopic command inside that topic. Then create any topics still missing."
    );
    if (unmapped && group.canCreateTopics) {
      keyboard.text("Create missing topics", `adminchat:create:${chatId}`);
    } else if (unmapped) {
      lines.push("Grant the bot permission to manage topics to enable creation.");
    }
  } else {
    lines.push("This group receives notifications in its main chat. Enable Telegram Topics to organize notifications by topic.");
  }

  await ctx.reply(lines.join("\n\n"), { parse_mode: "HTML", reply_markup: keyboard });
}

async function explainFailure(ctx: BotContext, error: unknown) {
  // Telegram errors can contain requests and response payloads. Reply with
  // validation guidance and keep the raw Telegram payload out of messages.
  const reason = error instanceof Error ? error.message : "Unknown error";
  logger.warn("Admin group setup failed", { reason });
  if (error instanceof AdminGroupSetupError) {
    await ctx.reply(reason);
  } else {
    await ctx.reply("Telegram could not complete admin group setup. Check the group ID and bot permissions.");
  }
}

adminGroupSetupHandler.command("adminchat", async (ctx) => {
  if (ctx.chat.type !== "private" || !isAdmin(ctx)) {
    await ctx.reply("Use /adminchat in a private chat as a lobby admin.");
    return;
  }
  const chatId = ctx.match.trim() || getAdminGroupChatId();
  if (!chatId || !/^-[1-9]\d+$/.test(chatId) || !Number.isSafeInteger(Number(chatId))) {
    await ctx.reply("Usage: /adminchat <negative Telegram group ID>");
    return;
  }
  try {
    await replyWithGroupSetup(ctx, chatId);
  } catch (error) {
    await explainFailure(ctx, error);
  }
});

adminGroupSetupHandler.callbackQuery("adminchat:open", async (ctx) => {
  if (ctx.chat?.type !== "private" || !isAdmin(ctx)) {
    await ctx.answerCallbackQuery("Lobby admins only.");
    return;
  }
  await ctx.answerCallbackQuery();
  const chatId = getAdminGroupChatId();
  if (!chatId) {
    await ctx.reply("Add the bot to your Telegram group as an administrator, then run /adminchat <negative group ID> here.");
    return;
  }
  try {
    await replyWithGroupSetup(ctx, chatId);
  } catch (error) {
    await explainFailure(ctx, error);
  }
});

adminGroupSetupHandler.callbackQuery(/^adminchat:(use|create):(-[1-9]\d+)$/, async (ctx) => {
  if (ctx.chat?.type !== "private" || !isAdmin(ctx)) {
    await ctx.answerCallbackQuery("Lobby admins only.");
    return;
  }
  const [, action, chatId] = ctx.match;
  const actor = ctx.from.id;
  await ctx.answerCallbackQuery();

  try {
    const group = await validateGroup(ctx, chatId);
    if (action === "use") {
      if (getAdminGroupChatId() !== chatId) {
        await updateSettingsBatch([
          { key: "admin_group_chat_id", value: chatId },
          ...topics.map(({ key }) => ({ key, value: "" })),
        ], actor);
      }
    } else {
      if (getAdminGroupChatId() !== chatId || !group.forum || !group.canCreateTopics) {
        throw new AdminGroupSetupError("Open /adminchat for the current group, and check its topic permissions.");
      }
      for (const { key, name } of topics) {
        const setting = await getSetting(key);
        if (!setting) throw new AdminGroupSetupError(`The ${name} setting is missing. Run the database migrations first.`);
        if (parseSettingValue(setting)) continue;
        const topic = await ctx.api.createForumTopic(Number(chatId), name);
        try {
          await updateSetting(key, String(topic.message_thread_id), actor);
        } catch (error) {
          logger.error("Could not save an admin topic mapping", { key, error });
          await ctx.reply(`Telegram created ${name}. To reuse it, run /adminchat and follow the mapping instructions before retrying.`);
          return;
        }
      }
    }
    await replyWithGroupSetup(ctx, chatId);
  } catch (error) {
    await explainFailure(ctx, error);
  }
});

adminGroupSetupHandler.command("admintopic", async (ctx) => {
  const chatId = getAdminGroupChatId();
  if (!isAdmin(ctx) || ctx.chat.id.toString() !== chatId || !ctx.message.message_thread_id) {
    await ctx.reply("Run /admintopic as a lobby admin inside a topic in the configured admin group.");
    return;
  }
  const topic = topics.find(({ command }) => command === ctx.match.trim().toLowerCase());
  if (!topic) {
    await ctx.reply(`Usage: /admintopic <${topics.map(({ command }) => command).join("|")}>`);
    return;
  }
  try {
    await validateGroup(ctx, chatId);
    await updateSetting(topic.key, String(ctx.message.message_thread_id), ctx.from.id);
    await ctx.reply(`This topic now receives ${topic.name} notifications.`);
  } catch (error) {
    await explainFailure(ctx, error);
  }
});
