import { Composer, Markup } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { auditAdminAction } from "../../../utils/auditLog";
import { escapeHtml } from "../../../utils/telegram";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../utils/progressBar";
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
 * User Management submenu
 */
adminMenuCallbacks.action("admin_action:users", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "👥 <b>User Management</b>\n\n" +
      "Select an action:\n\n" +
      "• <b>Promote User</b> - Change user role to mod/admin\n" +
      "• <b>Whitelist User</b> - Add user to whitelist (bypass quotas)\n" +
      "• <b>Unwhitelist User</b> - Remove user from whitelist\n" +
      "• <b>View Members</b> - Browse all lobby members\n" +
      "• <b>Check Blocked</b> - Find blocked/deleted/deactivated users",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("👑 Promote User", "admin_action:promote"),
          Markup.button.callback("✅ Whitelist", "admin_action:whitelist"),
        ],
        [Markup.button.callback("❌ Unwhitelist", "admin_action:unwhitelist")],
        [
          Markup.button.callback("👥 View Members", "admin_action:members"),
          Markup.button.callback(
            "🔍 Check Blocked",
            "admin_action:checkblocked"
          ),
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
 * Pending Items submenu
 */
adminMenuCallbacks.action("admin_action:pending", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "📋 <b>Pending Items</b>\n\n" +
      "Select an action:\n\n" +
      "• <b>Pending Approvals</b> - View users awaiting media approval\n" +
      "• <b>Incomplete Users</b> - View users who never set an alias\n" +
      "• <b>View Flags</b> - View all flagged content",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "📝 Pending Approvals",
            "admin_action:pendingapprovals"
          ),
        ],
        [
          Markup.button.callback(
            "❓ Incomplete Users",
            "admin_action:incompleteusers"
          ),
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
    "📢 <b>Lobby Configuration</b>\n\n" +
      "Select an action:\n\n" +
      "• <b>Send Announcement</b> - Broadcast message to active users\n" +
      "• <b>Edit Rules</b> - Manage lobby rules\n" +
      "• <b>Edit Welcome Message</b> - Customize welcome message",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "📢 Send Announcement",
            "admin_action:announce"
          ),
        ],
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
    "🧹 <b>Topic Cleanup</b>\n\n" +
      "Select a topic to clear:\n\n" +
      "• <b>Bot Log</b> - Clear bot log topic\n" +
      "• <b>Approvals</b> - Clear approvals topic\n" +
      "• <b>Audit Log</b> - Clear audit log topic\n" +
      "• <b>Flags</b> - Clear flag topic\n" +
      "• <b>Clear Queues</b> - Clear all message queues",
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
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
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
    "🔧 <b>Admin Command Panel</b>\n\n" +
      "Quick access to admin commands and actions:\n\n" +
      "👥 <b>User Management</b>\n" +
      "• Promote users to mod/admin\n" +
      "• Whitelist/unwhitelist users\n" +
      "• View all members\n" +
      "• Check blocked users\n\n" +
      "📋 <b>Pending Items</b>\n" +
      "• View pending approvals\n" +
      "• View incomplete users\n" +
      "• View flagged content\n\n" +
      "🚫 <b>Rate Limits</b>\n" +
      "• View auto-blocked users\n" +
      "• Manage rate limit violations\n\n" +
      "📢 <b>Lobby Management</b>\n" +
      "• Send announcements\n" +
      "• Edit rules & welcome message\n\n" +
      "🧹 <b>Topic Cleanup</b>\n" +
      "• Clear bot log, approvals, audit, flags\n" +
      "• View queue statistics\n" +
      "• Clear message queues",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("👥 User Management", "admin_action:users"),
          Markup.button.callback("📋 Pending Items", "admin_action:pending"),
        ],
        [
          Markup.button.callback("🚫 Rate Limits", "admin_action:ratelimits"),
          Markup.button.callback("📢 Lobby Config", "admin_action:lobby"),
        ],
        [
          Markup.button.callback("🧹 Topic Cleanup", "admin_action:cleanup"),
          Markup.button.callback("📊 Queue Stats", "admin_action:queuestats"),
        ],
        [Markup.button.callback("❌ Close Menu", "admin_action:close")],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Action button handlers that execute commands directly
 * These trigger the same functionality as text commands but via buttons
 */

// Promote user - shows instructions
adminMenuCallbacks.action("admin_action:promote", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "👑 <b>Promote User</b>\n\n" +
      "To promote a user, use the command:\n" +
      "<code>/promote &lt;alias&gt; &lt;role&gt;</code>\n\n" +
      "<b>Available roles:</b>\n" +
      "• <code>user</code> - Regular user\n" +
      "• <code>mod</code> - Moderator\n" +
      "• <code>admin</code> - Administrator\n\n" +
      "<b>Example:</b>\n" +
      "<code>/promote JohnDoe mod</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Whitelist user - shows instructions
adminMenuCallbacks.action("admin_action:whitelist", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "✅ <b>Whitelist User</b>\n\n" +
      "To whitelist a user, use the command:\n" +
      "<code>/whitelist &lt;alias&gt;</code>\n\n" +
      "Whitelisted users bypass media approval quotas.\n\n" +
      "<b>Example:</b>\n" +
      "<code>/whitelist JohnDoe</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// Unwhitelist user - shows instructions
adminMenuCallbacks.action("admin_action:unwhitelist", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "❌ <b>Unwhitelist User</b>\n\n" +
      "To remove a user from whitelist, use the command:\n" +
      "<code>/unwhitelist &lt;alias&gt;</code>\n\n" +
      "<b>Example:</b>\n" +
      "<code>/unwhitelist JohnDoe</code>",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

// View members - directly shows the members list
adminMenuCallbacks.action("admin_action:members", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading members...");

  // Get member counts for display
  const { queryOne } = await import("../../../db");

  const activeCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE joined_at IS NOT NULL AND is_banned = false"
  );
  const inactiveCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE joined_at IS NULL"
  );
  const bannedCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE is_banned = true"
  );

  await safeEditMessageText(
    ctx,
    `👥 <b>Member Management</b>\n\n` +
      `<b>Member Statistics:</b>\n` +
      `• Active members: ${activeCount?.count || 0}\n` +
      `• Inactive members: ${inactiveCount?.count || 0}\n` +
      `• Banned members: ${bannedCount?.count || 0}\n\n` +
      `To view the full interactive member list with search and pagination, use:\n` +
      `<code>/members</code>`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );
});

adminMenuCallbacks.action("admin_action:checkblocked", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Starting check...");

  // Update message to show progress
  await safeEditMessageText(
    ctx,
    "🔍 <b>Checking for Blocked/Deleted Users...</b>\n\nLoading users...",
    { parse_mode: "HTML" }
  );

  // Run the check blocked users logic
  const { queryMany } = await import("../../../db");
  const users = await queryMany<any>(
    "SELECT id, telegram_id, alias, first_name, last_name, username FROM users WHERE joined_at IS NOT NULL ORDER BY id"
  );

  const blockedOrDeleted: Array<{
    name: string;
    username: string | null;
    telegramId: number;
    alias: string | null;
    status: "blocked" | "deleted" | "deactivated" | "unreachable";
  }> = [];
  let checked = 0;
  let lastUpdate = 0;
  const startTime = Date.now();

  for (const checkUser of users) {
    checked++;

    // Update progress with visual progress bar
    if (shouldUpdateProgress(checked, users.length, lastUpdate)) {
      lastUpdate = checked;
      try {
        const progressBar = createProgressBar(
          checked,
          users.length,
          15,
          true,
          startTime
        );

        await safeEditMessageText(
          ctx,
          `🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n` +
            `${progressBar}\n` +
            `Found: ${blockedOrDeleted.length} inaccessible`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        // Ignore edit errors
      }
    }

    try {
      await ctx.telegram.sendChatAction(checkUser.telegram_id, "typing");
      await new Promise((resolve) => setTimeout(resolve, 50));
    } catch (error: any) {
      // Determine the type of error
      let status: "blocked" | "deleted" | "deactivated" | "unreachable" =
        "blocked";
      const errorMsg = (
        error instanceof Error ? error.message : String(error)
      ).toLowerCase();
      const errorDescription = error.response?.description?.toLowerCase() || "";

      if (
        errorMsg.includes("user is deactivated") ||
        errorDescription.includes("user is deactivated")
      ) {
        status = "deactivated";
      } else if (
        errorMsg.includes("user not found") ||
        errorMsg.includes("chat not found") ||
        errorDescription.includes("user not found") ||
        errorDescription.includes("chat not found")
      ) {
        status = "deleted";
      } else if (
        errorMsg.includes("bot was blocked") ||
        errorDescription.includes("bot was blocked")
      ) {
        status = "blocked";
      } else {
        status = "unreachable";
      }

      // Construct name from available data
      const nameParts = [];
      if (checkUser.first_name) nameParts.push(checkUser.first_name);
      if (checkUser.last_name) nameParts.push(checkUser.last_name);
      const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";

      blockedOrDeleted.push({
        name,
        username: checkUser.username || null,
        telegramId: checkUser.telegram_id,
        alias: checkUser.alias,
        status,
      });
    }
  }

  if (blockedOrDeleted.length === 0) {
    await safeEditMessageText(
      ctx,
      `✅ <b>Check Complete</b>\n\n` +
        `No blocked, deleted, or deactivated users found.\n` +
        `All ${users.length} users are reachable.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:users"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    return;
  }

  // Store scan results in cache for deletion callbacks
  const { storeCheckBlockedResults } = await import(
    "../callbacks/checkBlockedCallbacks"
  );
  const scanId = await storeCheckBlockedResults(
    user.telegram_id,
    blockedOrDeleted
  );

  // Group by status
  const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
  const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
  const deactivated = blockedOrDeleted.filter(
    (u) => u.status === "deactivated"
  );
  const unreachable = blockedOrDeleted.filter(
    (u) => u.status === "unreachable"
  );

  let message = `⚠️ <b>Found ${blockedOrDeleted.length} Inaccessible Users</b>\n\n`;

  if (blocked.length > 0) message += `🚫 Blocked: ${blocked.length}\n`;
  if (deleted.length > 0) message += `❌ Deleted: ${deleted.length}\n`;
  if (deactivated.length > 0)
    message += `⚠️ Deactivated: ${deactivated.length}\n`;
  if (unreachable.length > 0)
    message += `📵 Unreachable: ${unreachable.length}\n`;
  message += `\n`;

  const displayLimit = 10;
  const usersToDisplay = blockedOrDeleted.slice(0, displayLimit);

  for (const blockedUser of usersToDisplay) {
    const aliasStr = blockedUser.alias
      ? `${escapeHtml(blockedUser.alias)} - `
      : "";
    const statusEmoji = {
      blocked: "🚫",
      deleted: "❌",
      deactivated: "⚠️",
      unreachable: "📵",
    }[blockedUser.status];
    message += `${statusEmoji} ${aliasStr}${escapeHtml(
      blockedUser.name
    )} (ID: ${blockedUser.telegramId})\n`;
  }

  if (blockedOrDeleted.length > displayLimit) {
    message += `\n<i>...and ${
      blockedOrDeleted.length - displayLimit
    } more</i>\n`;
  }

  // Create buttons for deletion options
  const buttons: any[][] = [];

  if (blocked.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Blocked (${blocked.length})`,
        `delete_blocked:${scanId}:blocked`
      ),
    ]);
  }
  if (deleted.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Deleted (${deleted.length})`,
        `delete_blocked:${scanId}:deleted`
      ),
    ]);
  }
  if (deactivated.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Deactivated (${deactivated.length})`,
        `delete_blocked:${scanId}:deactivated`
      ),
    ]);
  }
  if (unreachable.length > 0) {
    buttons.push([
      Markup.button.callback(
        `🗑️ Delete Unreachable (${unreachable.length})`,
        `delete_blocked:${scanId}:unreachable`
      ),
    ]);
  }

  buttons.push([
    Markup.button.callback(
      `🗑️ Delete All (${blockedOrDeleted.length})`,
      `delete_blocked:${scanId}:all`
    ),
  ]);

  buttons.push([
    Markup.button.callback("⬅️ Back", "admin_action:users"),
    Markup.button.callback("❌ Close", "admin_action:close"),
  ]);

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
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
