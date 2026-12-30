// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Text Input Sessions
 *
 * Handles text input for topic creation (name) and renaming.
 */

import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import {
  getTopicSession,
  clearTopicSession,
} from "../callbacks/admin/topicManagement";
import * as topicService from "../../services/topicService";
import { hasPermission } from "../../services/roleService";
import { auditAdminAction } from "../../../utils/auditLog";
import { InlineKeyboard } from "grammy";

/**
 * Handle topic text input session (create name or rename)
 * Returns true if a session was active and handled, false otherwise
 */
export async function handleTopicTextInput(
  ctx: BotContext,
  user: any
): Promise<boolean> {
  const session = getTopicSession(user.telegram_id);
  if (!session) return false;

  if (!hasPermission(user, "manage_topics")) {
    clearTopicSession(user.telegram_id);
    return true;
  }

  const text =
    ctx.message && "text" in ctx.message ? (ctx.message.text ?? "") : "";

  // Validate name length
  if (text.length < 3 || text.length > 64) {
    await ctx.reply(
      `❌ Topic name must be 3-64 characters. You entered ${text.length} characters.\n\nPlease try again or press Cancel.`,
      { parse_mode: "HTML" }
    );
    return true;
  }

  try {
    if (session.action === "create_name") {
      // Check for duplicate name
      const existing = await topicService.getAllTopics();
      if (existing.some((t) => t.name.toLowerCase() === text.toLowerCase())) {
        await ctx.reply(
          `❌ A topic named "<b>${escapeHtml(text)}</b>" already exists. Please choose a different name.`,
          { parse_mode: "HTML" }
        );
        return true;
      }

      const topic = await topicService.createTopic(
        text,
        undefined,
        undefined,
        false,
        user.id
      );

      clearTopicSession(user.telegram_id);

      await auditAdminAction(
        user.alias!,
        `Topic: Created "${topic.name}"`,
        ""
      );

      const keyboard = new InlineKeyboard()
        .text("📂 View Topics", "manage_topics:list")
        .text("🔄 Sync to Users", `manage_topics:sync:${topic.id}`);

      await ctx.reply(
        `✅ Topic "<b>${escapeHtml(topic.name)}</b>" created!\n\n` +
          `Use "Sync to Users" to create this topic in all users' chats.`,
        {
          parse_mode: "HTML",
          reply_markup: keyboard,
        }
      );
    } else if (session.action === "edit_name" && session.topicId) {
      const topic = await topicService.getTopicById(session.topicId);
      if (!topic) {
        clearTopicSession(user.telegram_id);
        await ctx.reply("❌ Topic not found. It may have been deleted.");
        return true;
      }

      // Check for duplicate name (excluding current topic)
      const existing = await topicService.getAllTopics();
      if (
        existing.some(
          (t) =>
            t.id !== session.topicId &&
            t.name.toLowerCase() === text.toLowerCase()
        )
      ) {
        await ctx.reply(
          `❌ A topic named "<b>${escapeHtml(text)}</b>" already exists. Please choose a different name.`,
          { parse_mode: "HTML" }
        );
        return true;
      }

      const oldName = topic.name;
      await topicService.updateTopic(session.topicId, { name: text });

      clearTopicSession(user.telegram_id);

      await auditAdminAction(
        user.alias!,
        `Topic: Renamed "${oldName}" to "${text}"`,
        ""
      );

      const keyboard = new InlineKeyboard().text(
        "⬅️ Back to Topic",
        `manage_topics:view:${session.topicId}`
      );

      await ctx.reply(
        `✅ Topic renamed from "<b>${escapeHtml(oldName)}</b>" to "<b>${escapeHtml(text)}</b>"`,
        {
          parse_mode: "HTML",
          reply_markup: keyboard,
        }
      );
    }
  } catch (error) {
    logger.error("Error handling topic text input", { error });
    clearTopicSession(user.telegram_id);
    await ctx.reply("❌ An error occurred. Please try again.");
  }

  return true;
}
