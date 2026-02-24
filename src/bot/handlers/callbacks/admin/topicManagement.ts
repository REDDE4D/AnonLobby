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

    let message = `📂 <b>Topic: ${topic.name}</b>\n\n`;
    message += `Admin Only: ${topic.is_admin_only ? "Yes 🔒" : "No"}\n`;
    message += `Display Order: ${topic.display_order}\n`;
    message += `Users with thread: ${userCount}\n`;

    const keyboard = new InlineKeyboard()
      .text("✏️ Rename", `manage_topics:rename:${topicId}`)
      .text(
        topic.is_admin_only ? "🔓 Make Public" : "🔒 Make Admin-Only",
        `manage_topics:toggle_admin:${topicId}`
      )
      .row()
      .text("🔄 Sync to Users", `manage_topics:sync:${topicId}`)
      .row()
      .text("🗑️ Delete", `manage_topics:delete:${topicId}`)
      .row()
      .text("⬅️ Back to List", "manage_topics:list")
      .text("❌ Close", "manage_topics:close");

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
    const updatedTopic = await topicService.getTopicById(topicId);
    if (updatedTopic) {
      const userCount = await topicService.getTopicUserCount(topicId);

      let message = `📂 <b>Topic: ${updatedTopic.name}</b>\n\n`;
      message += `Admin Only: ${updatedTopic.is_admin_only ? "Yes 🔒" : "No"}\n`;
      message += `Display Order: ${updatedTopic.display_order}\n`;
      message += `Users with thread: ${userCount}\n`;

      const keyboard = new InlineKeyboard()
        .text("✏️ Rename", `manage_topics:rename:${topicId}`)
        .text(
          updatedTopic.is_admin_only ? "🔓 Make Public" : "🔒 Make Admin-Only",
          `manage_topics:toggle_admin:${topicId}`
        )
        .row()
        .text("🔄 Sync to Users", `manage_topics:sync:${topicId}`)
        .row()
        .text("🗑️ Delete", `manage_topics:delete:${topicId}`)
        .row()
        .text("⬅️ Back to List", "manage_topics:list")
        .text("❌ Close", "manage_topics:close");

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });
    }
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
    const adminBadge = topic.is_admin_only ? " 🔒" : "";
    keyboard
      .text(`${topic.name}${adminBadge}`, `manage_topics:view:${topic.id}`)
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
