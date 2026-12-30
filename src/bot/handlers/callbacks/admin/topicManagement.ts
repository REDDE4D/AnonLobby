// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Management Callbacks
 *
 * Handles inline keyboard callbacks for lobby topic CRUD operations.
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import {
  safeAnswerCallback,
  safeEditMessageText,
} from "../shared/helpers";
import { hasPermission } from "../../../services/roleService";
import * as topicService from "../../../services/topicService";
import { settingsManager } from "../../../../utils/settingsManager";
import { logger } from "../../../../utils/logger";
import { auditAdminAction } from "../../../../utils/auditLog";
import { LRUCache } from "../../../../utils/lruCache";
import { invalidateRecipientCache } from "../../../services/user/recipientFilter";

export const topicManagementCallbacks = new Composer<BotContext>();

// Session state for topic text input
interface TopicSession {
  action: "create_name" | "edit_name";
  topicId?: number;
}

const topicSessions = new LRUCache<number, TopicSession>({
  maxSize: 100,
  ttlMs: 10 * 60 * 1000, // 10 minutes
});

// Accessors for text input handler
export function getTopicSession(
  telegramId: number
): TopicSession | undefined {
  return topicSessions.get(telegramId);
}

export function setTopicSession(
  telegramId: number,
  session: TopicSession
): void {
  topicSessions.set(telegramId, session);
}

export function clearTopicSession(telegramId: number): void {
  topicSessions.delete(telegramId);
}

/**
 * Close menu
 */
topicManagementCallbacks.callbackQuery("manage_topics:close", async (ctx) => {
  try {
    await ctx.deleteMessage();
  } catch (e) {
    // Ignore deletion errors
  }
  await safeAnswerCallback(ctx);
});

/**
 * Start topic creation - prompt for name
 */
topicManagementCallbacks.callbackQuery(
  "manage_topics:create",
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    // Set session for text input handler
    setTopicSession(user.telegram_id, { action: "create_name" });

    await safeEditMessageText(
      ctx,
      `📂 <b>Create New Topic</b>\n\n` +
        `Please type the name for the new topic (3-64 characters):`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text(
          "❌ Cancel",
          "manage_topics:cancel_input"
        ),
      }
    );

    await safeAnswerCallback(ctx);
  }
);

/**
 * Cancel text input
 */
topicManagementCallbacks.callbackQuery(
  "manage_topics:cancel_input",
  async (ctx) => {
    const user = ctx.dbUser!;
    clearTopicSession(user.telegram_id);
    await showTopicList(ctx);
    await safeAnswerCallback(ctx, "Cancelled");
  }
);

/**
 * List all topics for editing
 */
topicManagementCallbacks.callbackQuery(
  "manage_topics:list",
  async (ctx) => {
    await showTopicList(ctx);
    await safeAnswerCallback(ctx);
  }
);

/**
 * Helper: Build topic detail view message and keyboard
 */
function buildTopicDetailView(topic: Awaited<ReturnType<typeof topicService.getTopicById>>, userCount: number) {
  const topicId = topic!.id;

  let message = `📂 <b>Topic: ${topic!.name}</b>\n\n`;
  message += `Admin Only: ${topic!.is_admin_only ? "Yes 🔒" : "No"}\n`;
  message += `Status: ${topic!.is_closed ? "🔴 Closed" : "🟢 Open"}\n`;
  message += `Pinned: ${topic!.is_pinned ? "Yes 📌" : "No"}\n`;
  message += `Display Order: ${topic!.display_order}\n`;
  message += `Users with thread: ${userCount}\n`;

  const keyboard = new InlineKeyboard()
    .text("✏️ Rename", `manage_topics:rename:${topicId}`)
    .text(
      topic!.is_admin_only ? "🔓 Make Public" : "🔒 Make Admin-Only",
      `manage_topics:toggle_admin:${topicId}`
    )
    .row()
    .text(
      topic!.is_closed ? "🟢 Reopen" : "🔴 Close",
      topic!.is_closed ? `manage_topics:reopen:${topicId}` : `manage_topics:close_topic:${topicId}`
    )
    .text(
      topic!.is_pinned ? "📌 Unpin" : "📌 Pin",
      topic!.is_pinned ? `manage_topics:unpin:${topicId}` : `manage_topics:pin:${topicId}`
    )
    .row()
    .text("⬆️", `manage_topics:move_up:${topicId}`)
    .text("⬇️", `manage_topics:move_down:${topicId}`)
    .text("🔄 Sync", `manage_topics:sync:${topicId}`)
    .row()
    .text("🗑️ Delete", `manage_topics:delete:${topicId}`)
    .row()
    .text("⬅️ Back to List", "manage_topics:list")
    .text("❌ Close", "manage_topics:close");

  return { message, keyboard };
}

/**
 * Show individual topic details
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:view:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);

    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    const userCount = await topicService.getTopicUserCount(topicId);
    const { message, keyboard } = buildTopicDetailView(topic, userCount);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });

    await safeAnswerCallback(ctx);
  }
);

/**
 * Toggle admin-only flag
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:toggle_admin:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    const newValue = !topic.is_admin_only;
    await topicService.updateTopic(topicId, { is_admin_only: newValue });

    await auditAdminAction(
      user.alias!,
      `Topic: ${topic.name} set to ${newValue ? "admin-only" : "public"}`,
      ""
    );

    await safeAnswerCallback(
      ctx,
      `✅ Topic is now ${newValue ? "admin-only" : "public"}`
    );

    // Refresh the view
    await refreshTopicDetailView(ctx, topicId);
  }
);

/**
 * Close topic (prevents relay + closes in user chats)
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:close_topic:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    await topicService.closeTopic(topicId);
    invalidateRecipientCache();

    // Queue background job to close in user chats
    try {
      const { enqueueAdminOpsJob } = await import("../../../../queue");
      await enqueueAdminOpsJob({
        adminUserId: user.id,
        adminChatId: ctx.chat!.id,
        adminAlias: user.alias!,
        operation: "closeTopicInChats",
        data: { topicId },
        createdAt: Date.now(),
      });
    } catch (error) {
      logger.error("Error queuing close topic job", { error, topicId });
    }

    await auditAdminAction(user.alias!, `Topic: Closed "${topic.name}"`, "");
    await safeAnswerCallback(ctx, `✅ Topic "${topic.name}" closed`);
    await refreshTopicDetailView(ctx, topicId);
  }
);

/**
 * Reopen topic
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:reopen:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    await topicService.reopenTopic(topicId);
    invalidateRecipientCache();

    // Queue background job to reopen in user chats
    try {
      const { enqueueAdminOpsJob } = await import("../../../../queue");
      await enqueueAdminOpsJob({
        adminUserId: user.id,
        adminChatId: ctx.chat!.id,
        adminAlias: user.alias!,
        operation: "reopenTopicInChats",
        data: { topicId },
        createdAt: Date.now(),
      });
    } catch (error) {
      logger.error("Error queuing reopen topic job", { error, topicId });
    }

    await auditAdminAction(user.alias!, `Topic: Reopened "${topic.name}"`, "");
    await safeAnswerCallback(ctx, `✅ Topic "${topic.name}" reopened`);
    await refreshTopicDetailView(ctx, topicId);
  }
);

/**
 * Pin topic
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:pin:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    await topicService.pinTopic(topicId);
    await auditAdminAction(user.alias!, `Topic: Pinned "${topic.name}"`, "");
    await safeAnswerCallback(ctx, `✅ Topic "${topic.name}" pinned`);
    await refreshTopicDetailView(ctx, topicId);
  }
);

/**
 * Unpin topic
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:unpin:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    await topicService.unpinTopic(topicId);
    await auditAdminAction(user.alias!, `Topic: Unpinned "${topic.name}"`, "");
    await safeAnswerCallback(ctx, `✅ Topic "${topic.name}" unpinned`);
    await refreshTopicDetailView(ctx, topicId);
  }
);

/**
 * Move topic up in display order
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:move_up:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topics = await topicService.getAllTopics();
    const idx = topics.findIndex((t) => t.id === topicId);

    if (idx <= 0) {
      await safeAnswerCallback(ctx, "Already at the top");
      return;
    }

    // Swap display_order with previous topic
    const prev = topics[idx - 1];
    const curr = topics[idx];
    await topicService.updateTopic(prev.id, { display_order: curr.display_order });
    await topicService.updateTopic(curr.id, { display_order: prev.display_order });

    await safeAnswerCallback(ctx, "⬆️ Moved up");
    await refreshTopicDetailView(ctx, topicId);
  }
);

/**
 * Move topic down in display order
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:move_down:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topics = await topicService.getAllTopics();
    const idx = topics.findIndex((t) => t.id === topicId);

    if (idx < 0 || idx >= topics.length - 1) {
      await safeAnswerCallback(ctx, "Already at the bottom");
      return;
    }

    // Swap display_order with next topic
    const next = topics[idx + 1];
    const curr = topics[idx];
    await topicService.updateTopic(next.id, { display_order: curr.display_order });
    await topicService.updateTopic(curr.id, { display_order: next.display_order });

    await safeAnswerCallback(ctx, "⬇️ Moved down");
    await refreshTopicDetailView(ctx, topicId);
  }
);

/**
 * Rename topic - prompt for new name
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:rename:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    setTopicSession(user.telegram_id, {
      action: "edit_name",
      topicId,
    });

    await safeEditMessageText(
      ctx,
      `✏️ <b>Rename Topic: ${topic.name}</b>\n\n` +
        `Please type the new name (3-64 characters):`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text(
          "❌ Cancel",
          `manage_topics:view:${topicId}`
        ),
      }
    );

    await safeAnswerCallback(ctx);
  }
);

/**
 * Delete topic - confirmation
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:delete:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    await safeEditMessageText(
      ctx,
      `⚠️ <b>Delete Topic: ${topic.name}?</b>\n\n` +
        `This will remove the topic from the database. ` +
        `The Telegram forum threads in users' chats will remain but become inactive.\n\n` +
        `Are you sure?`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("✅ Yes, Delete", `manage_topics:confirm_delete:${topicId}`)
          .text("❌ Cancel", `manage_topics:view:${topicId}`),
      }
    );

    await safeAnswerCallback(ctx);
  }
);

/**
 * Confirm delete topic
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:confirm_delete:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    try {
      await topicService.deleteTopic(topicId);

      await auditAdminAction(
        user.alias!,
        `Topic: Deleted "${topic.name}"`,
        ""
      );

      await safeAnswerCallback(ctx, "✅ Topic deleted");
      await showTopicList(ctx);
    } catch (error) {
      logger.error("Error deleting topic", { error, topicId });
      await safeAnswerCallback(ctx, "❌ Error deleting topic", true);
    }
  }
);

/**
 * Sync specific topic to all users
 */
topicManagementCallbacks.callbackQuery(
  /^manage_topics:sync:(\d+)$/,
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    const topicId = parseInt(ctx.match![1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
      await safeAnswerCallback(ctx, "❌ Topic not found");
      return;
    }

    try {
      const { enqueueAdminOpsJob } = await import("../../../../queue");

      const result = await enqueueAdminOpsJob({
        adminUserId: user.id,
        adminChatId: ctx.chat!.id,
        adminAlias: user.alias!,
        operation: "syncTopics",
        data: {
          topicIds: [topicId],
        },
        createdAt: Date.now(),
      });

      if (result.success) {
        await safeAnswerCallback(
          ctx,
          `✅ Sync job queued for "${topic.name}"`
        );
      } else {
        await safeAnswerCallback(ctx, "❌ Failed to queue sync job", true);
      }
    } catch (error) {
      logger.error("Error queuing topic sync", { error, topicId });
      await safeAnswerCallback(ctx, "❌ Error", true);
    }
  }
);

/**
 * Sync all topics to all users
 */
topicManagementCallbacks.callbackQuery(
  "manage_topics:sync_all",
  async (ctx) => {
    const user = ctx.dbUser!;
    if (!hasPermission(user, "manage_topics")) {
      await safeAnswerCallback(ctx, "❌ No permission");
      return;
    }

    try {
      const { enqueueAdminOpsJob } = await import("../../../../queue");

      const result = await enqueueAdminOpsJob({
        adminUserId: user.id,
        adminChatId: ctx.chat!.id,
        adminAlias: user.alias!,
        operation: "syncTopics",
        createdAt: Date.now(),
      });

      if (result.success) {
        await safeAnswerCallback(ctx, "✅ Full topic sync queued");
      } else {
        await safeAnswerCallback(ctx, "❌ Failed to queue sync", true);
      }
    } catch (error) {
      logger.error("Error queuing full topic sync", { error });
      await safeAnswerCallback(ctx, "❌ Error", true);
    }
  }
);

/**
 * Helper: Refresh topic detail view after an action
 */
async function refreshTopicDetailView(ctx: BotContext, topicId: number): Promise<void> {
  const updatedTopic = await topicService.getTopicById(topicId);
  if (!updatedTopic) return;
  const userCount = await topicService.getTopicUserCount(topicId);
  const { message, keyboard } = buildTopicDetailView(updatedTopic, userCount);
  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
}

/**
 * Helper: Show topic list view
 */
async function showTopicList(ctx: BotContext): Promise<void> {
  const topicsEnabled = settingsManager.getTopicsEnabled();
  const topics = await topicService.getAllTopics();

  let message = `📂 <b>Lobby Topics</b>\n\n`;
  message += `Status: ${topicsEnabled ? "✅ Enabled" : "❌ Disabled"}\n\n`;

  if (topics.length === 0) {
    message += "<i>No topics created yet.</i>";
  }

  const keyboard = new InlineKeyboard();

  for (const topic of topics) {
    const badges: string[] = [];
    if (topic.is_admin_only) badges.push("🔒");
    if (topic.is_closed) badges.push("🔴");
    if (topic.is_pinned) badges.push("📌");
    const badgeStr = badges.length > 0 ? " " + badges.join("") : "";
    keyboard
      .text(`${topic.name}${badgeStr}`, `manage_topics:view:${topic.id}`)
      .row();
  }

  if (topicsEnabled) {
    keyboard.text("➕ Create Topic", "manage_topics:create").row();
  }
  keyboard.text("❌ Close", "manage_topics:close");

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
}
