// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { auditAdminAction } from "../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";
import { config } from "../../../utils/config";
import * as dynamicSettings from '../../../utils/dynamicSettings';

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
adminMenuCallbacks.callbackQuery("admin_action:close", async (ctx) => {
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
adminMenuCallbacks.callbackQuery("admin_action:pending", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("📝 Pending Approvals", "admin_action:pendingapprovals").text("❓ Incomplete Users", "admin_action:incompleteusers")
        .row()
        .text("🚩 View Flags", "admin_action:flags")
        .row()
        .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Lobby Config submenu
 */
adminMenuCallbacks.callbackQuery("admin_action:lobby", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("📢 Send Announcement", "admin_action:announce")
        .row()
        .text("📜 Edit Rules", "admin_action:editrules").text("👋 Edit Welcome", "admin_action:editwelcome")
        .row()
        .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Topic Cleanup submenu
 */
adminMenuCallbacks.callbackQuery("admin_action:cleanup", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("📋 Bot Log", "admin_action:clearbotlog").text("✅ Approvals", "admin_action:clearapprovals")
        .row()
        .text("🔍 Audit Log", "admin_action:clearaudit").text("🚩 Flags", "admin_action:clearflag")
        .row()
        .text("🗑️ Clear Queues", "admin_action:clearqueues")
        .row()
        .text("⬅️ Back", "admin:system").text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Create Poll - Launch poll creation menu
 */
adminMenuCallbacks.callbackQuery("admin_action:createpoll", async (ctx) => {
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
adminMenuCallbacks.callbackQuery("admin_action:back", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("👥 Users", "admin_action:users").text("⚡ Moderation", "admin:moderation")
        .row()
        .text("📋 Approvals", "admin_action:pending").text("📊 Polls", "admin:polls:0")
        .row()
        .text("📢 Lobby", "admin_action:lobby").text("🔧 System", "admin:system")
        .row()
        .text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Pending approvals - directly shows the pending approvals list
adminMenuCallbacks.callbackQuery("admin_action:announce", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("⬅️ Back", "admin_action:lobby").text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Edit rules - shows instructions to use /editrules
adminMenuCallbacks.callbackQuery("admin_action:editrules", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("⬅️ Back", "admin_action:lobby").text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Edit welcome - shows instructions to use /editwelcome
adminMenuCallbacks.callbackQuery("admin_action:editwelcome", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("⬅️ Back", "admin_action:lobby").text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear bot log - shows confirmation dialog
adminMenuCallbacks.callbackQuery("admin_action:clearbotlog", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!dynamicSettings.getBotLogTopicId()) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Bot Log Topic Not Configured</b>\n\n" +
        "The bot log topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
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
      reply_markup: new InlineKeyboard()
        .text("✅ Yes, Clear Bot Log", "confirm_clear_botlog")
        .row()
        .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear approvals - shows confirmation dialog
adminMenuCallbacks.callbackQuery("admin_action:clearapprovals", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!dynamicSettings.getApprovalTopicId()) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Approval Topic Not Configured</b>\n\n" +
        "The approval topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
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
      reply_markup: new InlineKeyboard()
        .text("✅ Yes, Clear Approvals", "confirm_clear_approvals")
        .row()
        .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear audit - shows confirmation dialog
adminMenuCallbacks.callbackQuery("admin_action:clearaudit", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!dynamicSettings.getAuditLogTopicId()) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Audit Log Topic Not Configured</b>\n\n" +
        "The audit log topic is not configured in the environment.",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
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
      reply_markup: new InlineKeyboard()
        .text("✅ Yes, Clear Audit Log", "confirm_clear_audit")
        .row()
        .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear flag - shows confirmation dialog
adminMenuCallbacks.callbackQuery("admin_action:clearflag", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  if (!dynamicSettings.getFlagTopicId()) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Flag Topic Not Configured</b>\n\n" +
        "The flag topic is not configured.",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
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
      reply_markup: new InlineKeyboard()
        .text("✅ Yes, Clear Flags", "confirm_clear_flag")
        .row()
        .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    }
  );

  await safeAnswerCallback(ctx);
});

// Clear queues - shows confirmation dialog
adminMenuCallbacks.callbackQuery("admin_action:clearqueues", async (ctx) => {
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
      reply_markup: new InlineKeyboard()
        .text("✅ Yes, Clear All Queues", "confirm_clear_queues")
        .row()
        .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Confirm clear queues
 */
adminMenuCallbacks.callbackQuery("confirm_clear_queues", async (ctx) => {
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
