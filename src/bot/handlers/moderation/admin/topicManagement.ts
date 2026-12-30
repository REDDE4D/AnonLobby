// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Management Command Handler
 *
 * /managetopics - Manage lobby topics (admin only)
 * Opens an interactive menu for creating, editing, and deleting topics.
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { hasPermission } from "../../../services/roleService";
import * as topicService from "../../../services/topicService";
import { settingsManager } from "../../../../utils/settingsManager";

export const topicManagementHandler = new Composer<BotContext>();

/**
 * /managetopics - Open topic management menu (requires manage_topics permission)
 */
topicManagementHandler.command("managetopics", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasPermission(user, "manage_topics")) {
    await ctx.reply("❌ You don't have permission to manage topics.");
    return;
  }

  const topicsEnabled = settingsManager.getTopicsEnabled();
  const topics = await topicService.getAllTopics();

  let message = `📂 <b>Lobby Topics Management</b>\n\n`;
  message += `Status: ${topicsEnabled ? "✅ Enabled" : "❌ Disabled"}\n`;
  message += `Topics: ${topics.length}\n\n`;

  if (topics.length > 0) {
    for (const topic of topics) {
      const userCount = await topicService.getTopicUserCount(topic.id);
      const adminBadge = topic.is_admin_only ? " 🔒" : "";
      message += `• <b>${topic.name}</b>${adminBadge} (${userCount} users)\n`;
    }
  } else {
    message += "<i>No topics created yet.</i>\n";
  }

  const keyboard = new InlineKeyboard();

  if (topicsEnabled) {
    keyboard.text("➕ Create Topic", "manage_topics:create").row();
    if (topics.length > 0) {
      keyboard.text("📋 Edit Topics", "manage_topics:list").row();
      keyboard.text("🔄 Sync All Users", "manage_topics:sync_all").row();
    }
  }

  keyboard.text("❌ Close", "manage_topics:close");

  await ctx.reply(message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
});
