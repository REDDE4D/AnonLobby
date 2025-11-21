import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { config } from "../../../utils/config";
import { isAdmin } from "./shared";

/**
 * Topic cleanup commands handler
 * Handles clearing messages from various admin topics and queue management
 */
const topicCleanupHandler = new Composer<BotContext>();

/**
 * /clearbotlog command - Clear all messages in bot log topic (admin only)
 */
topicCleanupHandler.command("clearbotlog", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.botLogTopicId) {
    await ctx.reply("❌ Bot log topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Bot Log Topic</b>\n\n" +
      "This will delete all messages in the bot log topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Bot Log",
            "confirm_clear_botlog"
          ),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /clearapprovals command - Clear all messages in approval topic (admin only)
 */
topicCleanupHandler.command("clearapprovals", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.approvalTopicId) {
    await ctx.reply("❌ Approval topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Approval Topic</b>\n\n" +
      "This will delete all messages in the approval topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Approvals",
            "confirm_clear_approvals"
          ),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /clearaudit command - Clear all messages in audit log topic (admin only)
 */
topicCleanupHandler.command("clearaudit", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.auditLogTopicId) {
    await ctx.reply("❌ Audit log topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Audit Log Topic</b>\n\n" +
      "This will delete all messages in the audit log topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear Audit Log",
            "confirm_clear_audit"
          ),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /clearflag command - Clear all messages in flag topic (admin only)
 */
topicCleanupHandler.command("clearflag", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  if (!config.flagTopicId) {
    await ctx.reply("❌ Flag topic is not configured.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚠️ <b>Clear Flag Topic</b>\n\n" +
      "This will delete all messages in the flag topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("✅ Yes, Clear Flags", "confirm_clear_flag"),
          Markup.button.callback("❌ Cancel", "cancel_clear_topic"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * /queuestats - Show sender queue and rate limit queue statistics (admin only)
 */
topicCleanupHandler.command("queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  // Admin only
  if (user.role !== "admin") {
    await ctx.reply("⛔ This command is only available to administrators.");
    return;
  }

  try {
    // Import queue stats functions
    const { getAllSenderQueueStats } = await import(
      "../../middleware/relay/senderThrottle"
    );
    const { getQueueStats } = await import("../../services/rateLimit");

    // Get sender queue stats
    const senderStats = getAllSenderQueueStats();

    // Get rate limit queue stats
    const rateLimitStats = getQueueStats();

    const statsMessage =
      "📊 <b>Queue Statistics</b>\n\n" +
      "<b>Sender Throttle Queue:</b>\n" +
      `• Active senders: ${senderStats.totalSenders}\n` +
      `• Messages queued: ${senderStats.totalQueued}\n` +
      `• Currently processing: ${senderStats.processing}\n\n` +
      "<b>Rate Limit Queue:</b>\n" +
      `• Total messages queued: ${rateLimitStats.queueLength}\n` +
      `• Active user queues: ${rateLimitStats.activeUsers}\n` +
      `• Currently processing: ${rateLimitStats.processingUsers}\n` +
      `• Tracked chats: ${rateLimitStats.trackedChats}\n\n` +
      "The sender throttle prevents relay storms by queuing rapid messages from individual users.\n" +
      "The rate limit queue manages outbound Telegram API calls to respect rate limits.";

    await ctx.reply(statsMessage, { parse_mode: "HTML" });

    logger.info(`Admin ${user.alias} checked queue statistics`, {
      senderStats,
      rateLimitStats,
    });
  } catch (error) {
    logger.error("Error getting queue statistics", { error });
    await ctx.reply("❌ Failed to retrieve queue statistics.");
  }
});

/**
 * /clearqueues command - Clear all message queues (emergency recovery command)
 */
topicCleanupHandler.command("clearqueues", async (ctx) => {
  const user = ctx.dbUser!;

  // Admin only
  if (user.role !== "admin") {
    await ctx.reply("⛔ This command is only available to administrators.");
    return;
  }

  try {
    logger.info(`Admin ${user.alias} is clearing all queues`);

    // Import clear functions
    const { clearQueue } = await import("../../services/rateLimit");
    const { clearAllSenderQueues } = await import(
      "../../middleware/relay/senderThrottle"
    );
    const { clearAllRelayState } = await import("../../middleware/relay");

    // Clear all queues
    clearQueue(); // Rate limit queue
    clearAllSenderQueues(); // Sender throttle queue
    clearAllRelayState(); // Processing messages and media group buffers

    const successMessage =
      "🧹 <b>All Queues Cleared</b>\n\n" +
      "✅ Rate limit queue cleared\n" +
      "✅ Sender throttle queue cleared\n" +
      "✅ Relay state reset\n" +
      "✅ Media group buffers cleared\n\n" +
      "The bot is now in a clean state and ready to process new messages.";

    await ctx.reply(successMessage, { parse_mode: "HTML" });

    // Log to audit
    const { auditAdminAction } = await import("../../../utils/auditLog");
    await auditAdminAction(
      user.alias!,
      "Clear Queues",
      "Manually cleared all message queues and reset bot state"
    );

    logger.info(`Admin ${user.alias} successfully cleared all queues`);
  } catch (error) {
    logger.error("Error clearing queues", { error });
    await ctx.reply("❌ Failed to clear queues. Check logs for details.");
  }
});

export { topicCleanupHandler };
