import { Composer, Markup } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { auditAdminAction } from "../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";
import { config } from "../../../utils/config";

// Import submodules
import {
  settingsMenuCallbacks,
  getSettingEditSession,
  clearSettingEditSession,
} from "./admin/settingsMenu";
import { systemControlCallbacks } from "./admin/systemControl";
import { dataActionsCallbacks } from "./admin/dataActions";
import { rejectionReasonsMenuCallbacks } from "./admin/rejectionReasonsMenu";

export const adminMenuCallbacks = new Composer<BotContext>();

// Compose submodules into main callbacks
adminMenuCallbacks.use(settingsMenuCallbacks);
adminMenuCallbacks.use(systemControlCallbacks);
adminMenuCallbacks.use(dataActionsCallbacks);
adminMenuCallbacks.use(rejectionReasonsMenuCallbacks);

// Re-export session accessors for external use
export { getSettingEditSession, clearSettingEditSession };

/**
 * ==========================================
 * NEW ADMIN ACTION MENU CALLBACKS
 * ==========================================
 */

/**
 * Close admin action menu
 */
adminMenuCallbacks.action("admin_action:close", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    await ctx.deleteMessage();
  } catch (error) {
    logger.debug("Failed to delete menu message", { error });
  }

  await safeAnswerCallback(ctx, "Menu closed");
});

/**
 * Approvals & Flags submenu
 */
adminMenuCallbacks.action("admin_action:pending", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 Admin / 📋 Approvals\n\n" +
      "Select an item:",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("📝 Pending Approvals", "admin_action:pendingapprovals"),
          Markup.button.callback("❓ Incomplete Users", "admin_action:incompleteusers"),
        ],
        [Markup.button.callback("🚩 View Flags", "admin_action:flags")],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Lobby Config submenu
 */
adminMenuCallbacks.action("admin_action:lobby", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 Admin / 📢 Lobby\n\n" +
      "Select an action:",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("📢 Send Announcement", "admin_action:announce")],
        [
          Markup.button.callback("📜 Edit Rules", "admin_action:editrules"),
          Markup.button.callback("👋 Edit Welcome", "admin_action:editwelcome"),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Topic Cleanup submenu
 */
adminMenuCallbacks.action("admin_action:cleanup", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 Admin / 🔧 System / 🧹 Cleanup\n\n" +
      "Select a topic to clear:",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("📋 Bot Log", "admin_action:clearbotlog"),
          Markup.button.callback("✅ Approvals", "admin_action:clearapprovals"),
        ],
        [
          Markup.button.callback("🔍 Audit Log", "admin_action:clearaudit"),
          Markup.button.callback("🚩 Flags", "admin_action:clearflag"),
        ],
        [Markup.button.callback("🗑️ Clear Queues", "admin_action:clearqueues")],
        [
          Markup.button.callback("⬅️ Back", "admin:system"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Create Poll - Launch poll creation menu
 */
adminMenuCallbacks.action("admin_action:createpoll", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { startPollCreation } = await import("./admin/pollCreationMenu");
    await safeAnswerCallback(ctx);
    await startPollCreation(ctx);
  } catch (error) {
    logger.error("Error starting poll creation", { error });
    await safeAnswerCallback(ctx, "❌ Error starting poll creation");
  }
});

/**
 * Back to main admin action menu
 */
adminMenuCallbacks.action("admin_action:back", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 <b>Admin Panel</b>\n\n" +
      "Manage the lobby:\n" +
      "• <b>Users</b> - Promote, whitelist, view members\n" +
      "• <b>Moderation</b> - Warn, mute, kick, ban, view warnings\n" +
      "• <b>Approvals</b> - Pending approvals, incomplete users, flags\n" +
      "• <b>Polls</b> - Create and manage polls\n" +
      "• <b>Lobby</b> - Announcements, rules, welcome message\n" +
      "• <b>System</b> - Control, stats, cleanup, rate limits",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("👥 Users", "admin_action:users"),
          Markup.button.callback("⚡ Moderation", "admin:moderation"),
        ],
        [
          Markup.button.callback("📋 Approvals", "admin_action:pending"),
          Markup.button.callback("📊 Polls", "admin:polls:0"),
        ],
        [
          Markup.button.callback("📢 Lobby", "admin_action:lobby"),
          Markup.button.callback("🔧 System", "admin:system"),
        ],
        [Markup.button.callback("❌ Close", "admin_action:close")],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Pending approvals - directly shows the pending approvals list
adminMenuCallbacks.action("admin_action:announce", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "📢 <b>Send Announcement</b>\n\n" +
      "To send an announcement to all active users, use the command:\n" +
      "<code>/announce &lt;message&gt;</code>\n\n" +
      "The announcement will be sent as a pinned message to all users who have been active recently.\n\n" +
      "<b>Example:</b>\n" +
      "<code>/announce Important: Server maintenance tomorrow at 2 PM UTC</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Edit rules - shows instructions to use /editrules
adminMenuCallbacks.action("admin_action:editrules", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "📜 <b>Edit Rules</b>\n\n" +
      "To manage lobby rules, use the command:\n" +
      "<code>/editrules</code>\n\n" +
      "This opens an interactive editor where you can:\n" +
      "• Add new rules\n" +
      "• Toggle rules on/off\n" +
      "• Delete existing rules\n" +
      "• Reorder rules",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Edit welcome - shows instructions to use /editwelcome
adminMenuCallbacks.action("admin_action:editwelcome", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "👋 <b>Edit Welcome Message</b>\n\n" +
      "To manage the welcome message shown to new users, use the command:\n" +
      "<code>/editwelcome</code>\n\n" +
      "This opens an interactive editor where you can customize the message sent when users join.",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear bot log - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearbotlog", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.botLogTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Bot Log Topic Not Configured</b>\n\n" +
        "The bot log topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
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
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear approvals - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearapprovals", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.approvalTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Approval Topic Not Configured</b>\n\n" +
        "The approval topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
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
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear audit - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearaudit", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.auditLogTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Audit Log Topic Not Configured</b>\n\n" +
        "The audit log topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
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
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear flag - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearflag", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!config.flagTopicId) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Flag Topic Not Configured</b>\n\n" +
        "The flag topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  await safeEditMessageText(
    ctx,
    "⚠️ <b>Clear Flag Topic</b>\n\n" +
      "This will delete all messages in the flag topic.\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("✅ Yes, Clear Flags", "confirm_clear_flag")],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear queues - shows confirmation dialog
adminMenuCallbacks.action("admin_action:clearqueues", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "⚠️ <b>Clear Message Queues</b>\n\n" +
      "This will clear all message processing queues:\n" +
      "• Telegram API queue\n" +
      "• Sender throttle queue\n" +
      "• Media group buffer\n\n" +
      "⚠️ Use this only if messages are stuck in queues!\n\n" +
      "Are you sure you want to continue?",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Clear All Queues",
            "confirm_clear_queues"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:cleanup"),
          Markup.button.callback("❌ Cancel", "admin_action:cleanup"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Confirm clear queues
 */
adminMenuCallbacks.action("confirm_clear_queues", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await safeEditMessageText(ctx, "🔄 Clearing all queues...", {
    parse_mode: "HTML",
  });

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

    await safeEditMessageText(ctx, successMessage, { parse_mode: "HTML" });

    // Log to audit
    await auditAdminAction(
      user.alias!,
      "Clear Queues",
      "Manually cleared all message queues and reset bot state via admin menu"
    );

    await safeAnswerCallback(ctx, "✅ Queues cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared all queues`);
  } catch (error) {
    logger.error("Error clearing queues", { error, userId: user.id });
    await safeEditMessageText(
      ctx,
      "❌ Failed to clear queues. Check logs for details.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});
