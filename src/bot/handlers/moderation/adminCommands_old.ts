import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  findSimilarAliases,
  setUserRole,
  setWhitelist,
  UserRole,
} from "../../services/user";
import { escapeHtml } from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import { auditAdminAction, logCriticalError } from "../../../utils/auditLog";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { isMod, isAdmin, extractAliasAndArgs } from "./shared";
import { getAllPendingApprovals } from "../../services/approvalService";
import { getUserById } from "../../services/user";

export const adminCommandsHandler = new Composer<BotContext>();

/**
 * /promote command - change user role (admin only)
 */
adminCommandsHandler.command("promote", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  if (parts.length < 3) {
    await ctx.reply(
      "❓ <b>Promote User</b>\n\n" +
        "Usage: `/promote &lt;alias&gt; &lt;role&gt;`\n\n" +
        "Roles: user, mod, admin",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Use extractAliasAndArgs to properly handle multi-word aliases
  const {
    alias: targetAlias,
    remainingArgs,
    searchedAlias,
  } = await extractAliasAndArgs(parts.slice(1));

  if (!targetAlias) {
    const suggestions = searchedAlias
      ? await findSimilarAliases(searchedAlias)
      : [];
    let message = `❌ User not found. Make sure the alias is correct.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  // The first remaining arg should be the role
  const newRole = remainingArgs[0] as UserRole;

  if (!newRole || !["user", "mod", "admin"].includes(newRole)) {
    await ctx.reply(
      "❌ Invalid or missing role.\n\n" +
        "Usage: `/promote &lt;alias&gt; &lt;role&gt;`\n\n" +
        "Roles: user, mod, admin",
      { parse_mode: "HTML" }
    );
    return;
  }

  const targetUser = await getUserByAlias(targetAlias);
  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>`;

      const { createDidYouMeanKeyboard } = await import(
        "../../../utils/telegram"
      );
      const keyboard = createDidYouMeanKeyboard(
        suggestions,
        "promote",
        newRole
      );

      await ctx.reply(message, {
        parse_mode: "HTML",
        reply_markup: keyboard.reply_markup,
      });
    } else {
      await ctx.reply(message, { parse_mode: "HTML" });
    }
    return;
  }

  try {
    await setUserRole(targetUser.id, newRole);

    await ctx.reply(`✅ ${targetAlias} is now a ${newRole}.`);

    // Notify user
    await sendMessageRateLimited(
      ctx.telegram,
      targetUser.telegram_id,
      `🎖️ Your role has been changed to: <b>${newRole}</b>`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      user.alias!,
      `User Promoted: ${targetAlias}`,
      `New role: ${newRole}`
    );

    logger.info(`User ${targetAlias} promoted to ${newRole} by ${user.alias}`);
  } catch (error) {
    logger.error("Error promoting user", { error });
    await logCriticalError(
      `Failed to promote user ${targetAlias} to ${newRole}`,
      {
        admin: user.alias,
        targetAlias,
        newRole,
        error: error instanceof Error ? error.message : String(error),
      }
    ).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /whitelist command - add/remove from whitelist (admin only)
 */
adminCommandsHandler.command("whitelist", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Whitelist User</b>\n\n" +
        "Usage: `/whitelist &lt;alias&gt;`\n\n" +
        "Adds user to whitelist (bypasses quotas).",
      { parse_mode: "HTML" }
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");

  // Debug logging to investigate encoding issues
  logger.info(`Whitelist command - searching for alias: "${targetAlias}"`, {
    aliasLength: targetAlias.length,
    aliasBytes: Buffer.from(targetAlias).toString("hex"),
    codePoints: Array.from(targetAlias).map((c) => c.codePointAt(0)),
    admin: user.alias,
  });

  // Query all aliases containing similar characters for comparison
  const { queryMany } = await import("../../../db");
  const allUsers = await queryMany<any>(
    `SELECT alias, encode(alias::bytea, 'hex') as alias_hex FROM users WHERE alias LIKE $1 LIMIT 10`,
    [`%${targetAlias.substring(0, 3)}%`]
  );
  logger.info(`Similar aliases in database:`, {
    count: allUsers.length,
    aliases: allUsers.map((u: any) => ({ alias: u.alias, hex: u.alias_hex })),
  });

  const targetUser = await getUserByAlias(targetAlias);

  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  try {
    await setWhitelist(targetUser.id, true);
    await ctx.reply(`✅ ${targetAlias} has been whitelisted.`);

    await auditAdminAction(
      user.alias!,
      `User Whitelisted: ${targetAlias}`,
      "User can now send media without approval"
    );

    logger.info(`User ${targetAlias} whitelisted by ${user.alias}`);
  } catch (error) {
    logger.error("Error whitelisting user", { error });
    await logCriticalError(`Failed to whitelist user ${targetAlias}`, {
      admin: user.alias,
      targetAlias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /unwhitelist command - remove from whitelist (admin only)
 */
adminCommandsHandler.command("unwhitelist", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ");

  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Remove from Whitelist</b>\n\n" +
        "Usage: `/unwhitelist &lt;alias&gt;`\n\n" +
        "Removes user from whitelist.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");
  const targetUser = await getUserByAlias(targetAlias);

  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  try {
    await setWhitelist(targetUser.id, false);
    await ctx.reply(`✅ ${targetAlias} has been removed from whitelist.`);

    await auditAdminAction(
      user.alias!,
      `User Unwhitelisted: ${targetAlias}`,
      "Media now requires approval again"
    );

    logger.info(`User ${targetAlias} un-whitelisted by ${user.alias}`);
  } catch (error) {
    logger.error("Error removing from whitelist", { error });
    await ctx.reply("❌ An error occurred.");
  }
});

/**
 * /settings command - comprehensive admin settings dashboard (admin only)
 */
adminCommandsHandler.command("settings", async (ctx) => {
  const { isAdmin } = await import("./shared");
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to the bot admins.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "⚙️ <b>Settings Control Panel</b>\n\n" +
      "Select a category to manage bot settings and operations:\n\n" +
      "⚙️ <b>Quota Settings</b> - Media requirements and time windows\n" +
      "🛡️ <b>Moderation</b> - Auto-ban thresholds and mute durations\n" +
      "📨 <b>Relay Settings</b> - Message batching and parallel processing\n" +
      "👤 <b>Alias Settings</b> - Length limits and banned words\n" +
      "⚡ <b>Rate Limits</b> - User rate limits and pagination\n" +
      "🔧 <b>System</b> - Maintenance mode and cache settings\n" +
      "📝 <b>Rejection Reasons</b> - Manage approval rejection reasons\n" +
      "📋 <b>View Warnings</b> - Browse and manage all user warnings\n" +
      "🔄 <b>System Control</b> - Reload config or restart bot",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⚙️ Quota Settings", "settings_menu:quotas"),
          Markup.button.callback("🛡️ Moderation", "settings_menu:moderation"),
        ],
        [
          Markup.button.callback("📨 Relay Settings", "settings_menu:relay"),
          Markup.button.callback("👤 Alias Settings", "settings_menu:aliases"),
        ],
        [
          Markup.button.callback("⚡ Rate Limits", "settings_menu:rate_limits"),
          Markup.button.callback("🔧 System", "settings_menu:system"),
        ],
        [
          Markup.button.callback(
            "📝 Rejection Reasons",
            "settings_menu:rejection_reasons"
          ),
        ],
        [
          Markup.button.callback("📋 View Warnings", "settings_menu:warnings"),
          Markup.button.callback("🔄 System Control", "settings_menu:control"),
        ],
        [Markup.button.callback("❌ Close Menu", "settings_menu:close")],
      ]).reply_markup,
    }
  );

  logger.info(`Settings menu opened by ${ctx.dbUser!.alias}`);
});

/**
 * /admin command - comprehensive admin actions menu (admin only)
 */
adminCommandsHandler.command("admin", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const { Markup } = await import("telegraf");

  await ctx.reply(
    "🔧 <b>Admin Command Panel</b>\n\n" +
      "Quick access to admin commands and actions:\n\n" +
      "👥 <b>User Management</b>\n" +
      "• Promote users to mod/admin\n" +
      "• Whitelist/unwhitelist users\n" +
      "• View all members\n" +
      "• Check blocked users\n\n" +
      "⚡ <b>Quick Moderation</b>\n" +
      "• Warn, mute, kick, or ban users\n" +
      "• View active mutes\n" +
      "• Interactive user picker\n\n" +
      "📋 <b>Pending Items</b>\n" +
      "• View pending approvals\n" +
      "• View incomplete users\n" +
      "• View flagged content\n\n" +
      "📊 <b>Poll Management</b>\n" +
      "• View poll history\n" +
      "• View results with charts\n" +
      "• Create and close polls\n\n" +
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
          Markup.button.callback("⚡ Quick Moderation", "admin:quickmod"),
        ],
        [
          Markup.button.callback("📋 Pending Items", "admin_action:pending"),
          Markup.button.callback("📊 Poll Management", "admin:polls:0"),
        ],
        [
          Markup.button.callback("🚫 Rate Limits", "admin_action:ratelimits"),
          Markup.button.callback("📢 Lobby Config", "admin_action:lobby"),
        ],
        [
          Markup.button.callback("🧹 Topic Cleanup", "admin_action:cleanup"),
          Markup.button.callback("📈 Queue Stats", "admin_action:queuestats"),
        ],
        [Markup.button.callback("❌ Close Menu", "admin_action:close")],
      ]).reply_markup,
    }
  );

  logger.info(`Admin command panel opened by ${ctx.dbUser!.alias}`);
});

/**
 * /pendingapprovals command - list all pending approval requests with remove options (admin only)
 */
adminCommandsHandler.command("pendingapprovals", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await ctx.reply("✅ No pending approval requests found.");
      return;
    }

    const { Markup } = await import("telegraf");

    // Build message with approval list
    let message = `📋 <b>Pending Approval Requests</b>\n\n`;
    message += `Found ${pendingApprovals.length} pending approval${
      pendingApprovals.length > 1 ? "s" : ""
    }:\n\n`;

    // Create buttons for each approval
    const buttons = [];

    for (const approval of pendingApprovals) {
      const approvalUser = await getUserById(approval.user_id);
      const userAlias = approvalUser?.alias || `User #${approval.user_id}`;
      const messageIds = JSON.parse(approval.message_ids);
      const timeAgo = getTimeAgo(approval.created_at);

      message += `• ${escapeHtml(userAlias)} - ${
        messageIds.length
      } media (${timeAgo})\n`;

      // Add remove button for this approval
      buttons.push([
        Markup.button.callback(
          `🗑️ Remove ${userAlias}`,
          `remove_approval:${approval.id}`
        ),
      ]);
    }

    // Add "Remove All" button at the bottom
    buttons.push([
      Markup.button.callback("🗑️ Remove All", "remove_all_approvals"),
    ]);

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    logger.info(`Pending approvals list viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing pending approvals", { error });
    await ctx.reply("❌ An error occurred while fetching pending approvals.");
  }
});

/**
 * /incompleteusers command - list all users who contacted the bot but never started approval flow (admin only)
 */
adminCommandsHandler.command("incompleteusers", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { queryMany } = await import("../../../db");

    // Get all users with null alias AND null joined_at
    // These are users who contacted the bot but never started the approval flow
    const incompleteUsers = await queryMany<any>(
      `SELECT id, telegram_id, created_at, last_active_at, first_name, last_name, username
       FROM users
       WHERE alias IS NULL
       AND joined_at IS NULL
       ORDER BY created_at DESC`
    );

    if (incompleteUsers.length === 0) {
      await ctx.reply("✅ No incomplete users found.");
      return;
    }

    // Build message with user list
    let message = `👥 <b>Incomplete Users</b>\n\n`;
    message += `Found ${incompleteUsers.length} user${
      incompleteUsers.length > 1 ? "s" : ""
    } who contacted the bot but never started the approval flow:\n\n`;

    // Show first 20 users (to avoid message length limits)
    const displayLimit = 20;
    const usersToDisplay = incompleteUsers.slice(0, displayLimit);

    for (const incompleteUser of usersToDisplay) {
      const timeAgo = getTimeAgo(incompleteUser.created_at);
      const name =
        incompleteUser.first_name ||
        incompleteUser.username ||
        `User #${incompleteUser.telegram_id}`;
      const lastActive = getTimeAgo(incompleteUser.last_active_at);

      message += `• ${escapeHtml(name)} (ID: ${incompleteUser.telegram_id})\n`;
      message += `  Created: ${timeAgo} | Last active: ${lastActive}\n\n`;
    }

    if (incompleteUsers.length > displayLimit) {
      message += `\n<i>...and ${
        incompleteUsers.length - displayLimit
      } more</i>\n`;
    }

    message += `\n<b>Note:</b> These users contacted /start but never set an alias.`;

    const { Markup } = await import("telegraf");

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "🗑️ Remove All Incomplete Users",
            "remove_all_incomplete"
          ),
        ],
      ]).reply_markup,
    });

    logger.info(`Incomplete users list viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing incomplete users", { error });
    await ctx.reply("❌ An error occurred while fetching incomplete users.");
  }
});

/**
 * /viewadmins command - list all bot admins (admin only)
 */
adminCommandsHandler.command("viewadmins", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllAdmins } = await import("../../services/user");

    const admins = await getAllAdmins();

    if (admins.length === 0) {
      await ctx.reply("❌ No admins found in the system.");
      return;
    }

    let message = `👑 <b>Bot Administrators</b>\n\n`;
    message += `Total Admins: ${admins.length}\n\n`;

    for (const admin of admins) {
      message += `• ${escapeHtml(admin.alias || "Unknown")} (ID: ${
        admin.telegram_id
      })\n`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Admins list viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing admins", { error });
    await ctx.reply("❌ An error occurred while fetching admins.");
  }
});

/**
 * /viewmoderators command - list all bot moderators (admin only)
 */
adminCommandsHandler.command("viewmoderators", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllMods } = await import("../../services/user");

    const moderators = await getAllMods();

    if (moderators.length === 0) {
      await ctx.reply("❌ No moderators found in the system.");
      return;
    }

    let message = `👥 <b>Bot Moderators</b>\n\n`;
    message += `Total Moderators: ${moderators.length}\n\n`;

    for (const moderator of moderators) {
      message += `• ${escapeHtml(moderator.alias || "Unknown")} (ID: ${
        moderator.telegram_id
      })\n`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Moderators list viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing moderators", { error });
    await ctx.reply("❌ An error occurred while fetching moderators.");
  }
});

/**
 * Get all whitelisted users (admin only)
 */
adminCommandsHandler.command("viewwhitelist", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllWhitelistedUsers } = await import("../../services/user");

    const whitelistedUsers = await getAllWhitelistedUsers();

    if (whitelistedUsers.length === 0) {
      await ctx.reply("✅ No whitelisted users found.");
      return;
    }

    let message = `🛡️ <b>Whitelisted Users</b>\n\n`;
    message += `Total Whitelisted Users: ${whitelistedUsers.length}\n\n`;

    for (const whitelistedUser of whitelistedUsers) {
      message += `• ${escapeHtml(whitelistedUser.alias || "Unknown")} (ID: ${
        whitelistedUser.telegram_id
      })\n`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Whitelisted users list viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing whitelisted users", { error });
    await ctx.reply("❌ An error occurred while fetching whitelisted users.");
  }
});

/**
 * Helper function to format time ago
 */
function getTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - new Date(date).getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${diffDays}d ago`;
}

/**
 * /recreateapprovals command - recreate approval notifications for pending approvals (admin only, queued)
 */
adminCommandsHandler.command("recreateapprovals", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    // Enqueue the admin operation job
    const { enqueueAdminOpsJob } = await import("../../../queue");

    const { config } = await import("../../../utils/config");

    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "recreateApprovals",
      data: {
        // Pass admin group chat ID so worker uses the correct group
        adminGroupChatId: config.adminGroupChatId,
      },
      createdAt: Date.now(),
    });

    if (result.success) {
      await ctx.reply(
        "✅ <b>Recreate Approvals - Job Queued</b>\n\n" +
          `Your request has been queued for processing.\n\n` +
          `Job ID: <code>${result.jobId}</code>\n\n` +
          `Approval notifications will be recreated shortly. The bot will remain responsive while this processes in the background.`,
        { parse_mode: "HTML" }
      );

      logger.info(`Admin ${user.alias} queued recreateApprovals operation`, {
        jobId: result.jobId,
      });
    } else {
      throw new Error(result.error || "Failed to enqueue job");
    }
  } catch (error) {
    logger.error("Error enqueueing recreateApprovals job", { error });
    await ctx.reply(
      "❌ An error occurred while queueing the operation. Check the logs for details.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /ratelimits command - view and manage auto-blocked users (admin/mod only)
 */
adminCommandsHandler.command("ratelimits", async (ctx) => {
  if (!isMod(ctx) && !isAdmin(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllAutoBlockedUsers } = await import("../../services/rateLimit");
    const { getUserById } = await import("../../services/user");
    const { Markup } = await import("telegraf");

    const blockedUsers = getAllAutoBlockedUsers();

    if (blockedUsers.length === 0) {
      await ctx.reply(
        "✅ <b>No Auto-Blocked Users</b>\n\n" +
          "There are currently no users blocked by the rate limiting system.",
        { parse_mode: "HTML" }
      );
      return;
    }

    let message =
      `🚫 <b>Rate Limit Auto-Blocked Users</b>\n` +
      `<i>Users temporarily blocked for spam violations</i>\n\n` +
      `<b>Total Blocked:</b> ${blockedUsers.length}\n\n`;

    // Display up to 10 blocked users
    const displayLimit = 10;
    const usersToDisplay = blockedUsers.slice(0, displayLimit);

    for (const blockedUser of usersToDisplay) {
      const dbUser = await getUserById(blockedUser.userId);
      const userDisplay = dbUser
        ? `${escapeHtml(dbUser.alias || "Unknown")} (ID: ${blockedUser.userId})`
        : `User ID: ${blockedUser.userId}`;

      const remainingMinutes = Math.ceil(blockedUser.remainingMs / (60 * 1000));
      const expiresTime = blockedUser.expiresAt.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

      message +=
        `👤 ${userDisplay}\n` +
        `⚠️ Violations: ${blockedUser.violations}/3\n` +
        `⏰ Expires: ${expiresTime} (${remainingMinutes} min)\n\n`;
    }

    if (blockedUsers.length > displayLimit) {
      message += `<i>...and ${blockedUsers.length - displayLimit} more</i>\n\n`;
    }

    message += `<i>💡 Use the buttons below to unblock users or refresh the list</i>`;

    // Create inline keyboard with buttons for each user
    const buttons = [];

    for (const blockedUser of usersToDisplay) {
      const dbUser = await getUserById(blockedUser.userId);
      const label = dbUser?.alias
        ? `Unblock ${dbUser.alias}`
        : `Unblock ID:${blockedUser.userId}`;

      buttons.push([
        Markup.button.callback(
          `🔓 ${label}`,
          `ratelimit:unblock:${blockedUser.userId}`
        ),
      ]);
    }

    // Add refresh button
    buttons.push([Markup.button.callback("🔄 Refresh", "ratelimit:refresh")]);

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    logger.info(`Rate limit blocked users viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing rate limit blocked users", { error });
    await ctx.reply("❌ An error occurred while fetching blocked users.");
  }
});

/**
 * /pollhistory command - view poll history (admin only)
 */
adminCommandsHandler.command("pollhistory", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getRecentPolls, getPollStats, getTotalPollCount } = await import(
      "../../services/pollService"
    );

    // Get statistics
    const stats = await getPollStats();
    const totalCount = await getTotalPollCount();

    // Get recent polls (last 10)
    const recentPolls = await getRecentPolls(10);

    let message = "📊 <b>Poll History</b>\n\n";

    // Show statistics
    message += `<b>Statistics:</b>\n`;
    message += `  • Total polls: ${stats.totalPolls}\n`;
    message += `  • Regular polls: ${stats.totalRegular}\n`;
    message += `  • Quiz polls: ${stats.totalQuiz}\n`;
    message += `  • Successfully sent: ${stats.totalSent}\n`;
    message += `  • Average recipients: ${stats.averageSentTo}\n\n`;

    if (recentPolls.length === 0) {
      message += `<i>No polls have been created yet.</i>\n\n`;
      message += `Use /createpoll to create your first poll!`;
    } else {
      message += `<b>Recent Polls (last ${recentPolls.length}):</b>\n\n`;

      for (const poll of recentPolls) {
        const pollType = poll.poll_type === "quiz" ? "🎓 Quiz" : "📊 Poll";
        const votingType = poll.is_anonymous ? "🔒" : "🔓";
        const multipleChoice = poll.allows_multiple_answers ? "☑️" : "◻️";
        const createdAt = new Date(poll.created_at).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });

        message += `<b>ID ${poll.id}</b> • ${pollType} ${votingType} ${multipleChoice}\n`;
        message += `<b>Q:</b> ${escapeHtml(poll.question.substring(0, 60))}${
          poll.question.length > 60 ? "..." : ""
        }\n`;
        message += `<b>Options:</b> ${poll.options.length} • `;
        message += `<b>Sent to:</b> ${poll.sent_to_count}`;
        if (poll.failed_count > 0) {
          message += ` (${poll.failed_count} failed)`;
        }
        message += `\n`;
        message += `<b>By:</b> ${escapeHtml(poll.created_by_alias)} • `;
        message += `<b>When:</b> ${createdAt}\n\n`;
      }

      if (totalCount > 10) {
        message += `<i>Showing 10 of ${totalCount} polls</i>\n\n`;
      }

      message += `\n<b>Commands:</b>\n`;
      message += `• <code>/pollinfo &lt;id&gt;</code> - View poll details\n`;
      message += `• <code>/searchpolls &lt;text&gt;</code> - Search polls`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Poll history viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error viewing poll history", { error });
    await ctx.reply("❌ An error occurred while fetching poll history.");
  }
});

/**
 * /pollinfo command - view detailed poll information (admin only)
 */
adminCommandsHandler.command("pollinfo", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  const parts = ctx.message.text.split(" ");

  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Poll Info</b>\n\n" +
        "Usage: <code>/pollinfo &lt;poll_id&gt;</code>\n\n" +
        "Get detailed information about a specific poll.\n\n" +
        "Example: <code>/pollinfo 5</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const pollId = parseInt(parts[1], 10);

  if (isNaN(pollId)) {
    await ctx.reply("❌ Invalid poll ID. Please provide a numeric ID.");
    return;
  }

  try {
    const { getPollById } = await import("../../services/pollService");

    const poll = await getPollById(pollId);

    if (!poll) {
      await ctx.reply(`❌ Poll with ID ${pollId} not found.`);
      return;
    }

    const pollType = poll.poll_type === "quiz" ? "🎓 Quiz" : "📊 Regular Poll";
    const votingType = poll.is_anonymous ? "🔒 Anonymous" : "🔓 Public";
    const multipleChoice = poll.allows_multiple_answers
      ? "☑️ Multiple choice"
      : "◻️ Single choice";
    const createdAt = new Date(poll.created_at).toLocaleString("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    });
    const sentAt = poll.sent_at
      ? new Date(poll.sent_at).toLocaleString("en-US", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "Not sent yet";

    let message = `📊 <b>Poll #${poll.id}</b>\n\n`;

    message += `<b>Question:</b>\n${escapeHtml(poll.question)}\n\n`;

    message += `<b>Options:</b>\n`;
    poll.options.forEach((opt, idx) => {
      const isCorrect =
        poll.poll_type === "quiz" && poll.correct_option_id === idx;
      const marker = isCorrect ? "✅ " : "";
      message += `${idx + 1}. ${marker}${escapeHtml(opt)}\n`;
    });
    message += `\n`;

    message += `<b>Settings:</b>\n`;
    message += `  • Type: ${pollType}\n`;
    message += `  • Voting: ${votingType}\n`;
    message += `  • Mode: ${multipleChoice}\n`;

    if (poll.poll_type === "quiz") {
      if (poll.explanation) {
        message += `  • Explanation: ${escapeHtml(poll.explanation)}\n`;
      }
    }

    if (poll.close_date) {
      const closeDate = new Date(poll.close_date * 1000).toLocaleString(
        "en-US",
        {
          dateStyle: "medium",
          timeStyle: "short",
        }
      );
      message += `  • Auto-closes: ${closeDate}\n`;
    }

    message += `\n`;

    message += `<b>Delivery:</b>\n`;
    message += `  • Successfully sent: ${poll.sent_to_count}\n`;
    if (poll.failed_count > 0) {
      message += `  • Failed: ${poll.failed_count}\n`;
    }
    message += `\n`;

    message += `<b>Metadata:</b>\n`;
    message += `  • Created by: ${escapeHtml(poll.created_by_alias)}\n`;
    message += `  • Created at: ${createdAt}\n`;
    message += `  • Sent at: ${sentAt}\n`;
    if (poll.job_id) {
      message += `  • Job ID: <code>${poll.job_id}</code>\n`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Poll ${pollId} info viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error viewing poll info", { error, pollId });
    await ctx.reply("❌ An error occurred while fetching poll information.");
  }
});

/**
 * /searchpolls command - search polls by question text (admin only)
 */
adminCommandsHandler.command("searchpolls", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  const parts = ctx.message.text.split(" ").slice(1);

  if (parts.length === 0) {
    await ctx.reply(
      "❓ <b>Search Polls</b>\n\n" +
        "Usage: <code>/searchpolls &lt;search term&gt;</code>\n\n" +
        "Search polls by question text.\n\n" +
        "Example: <code>/searchpolls favorite color</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const searchTerm = parts.join(" ");

  try {
    const { searchPolls } = await import("../../services/pollService");

    const results = await searchPolls(searchTerm, 10);

    if (results.length === 0) {
      await ctx.reply(
        `🔍 No polls found matching: <b>${escapeHtml(searchTerm)}</b>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    let message = `🔍 <b>Search Results</b>\n\n`;
    message += `Found ${results.length} poll${
      results.length !== 1 ? "s" : ""
    } matching: <b>${escapeHtml(searchTerm)}</b>\n\n`;

    for (const poll of results) {
      const pollType = poll.poll_type === "quiz" ? "🎓" : "📊";
      const createdAt = new Date(poll.created_at).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
      });

      message += `<b>ID ${poll.id}</b> ${pollType} • `;
      message += `${escapeHtml(poll.question.substring(0, 50))}${
        poll.question.length > 50 ? "..." : ""
      }\n`;
      message += `By ${escapeHtml(poll.created_by_alias)} • ${createdAt} • `;
      message += `Sent to ${poll.sent_to_count}\n\n`;
    }

    message += `\nUse <code>/pollinfo &lt;id&gt;</code> to view details.`;

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Poll search by ${user.alias}: "${searchTerm}"`);
  } catch (error) {
    logger.error("Error searching polls", { error, searchTerm });
    await ctx.reply("❌ An error occurred while searching polls.");
  }
});

/**
 * /pollresults command - view poll voting results (admin only)
 */
adminCommandsHandler.command("pollresults", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  const parts = ctx.message.text.split(" ");

  if (parts.length < 2) {
    await ctx.reply(
      "❓ <b>Poll Results</b>\n\n" +
        "Usage: <code>/pollresults &lt;poll_id&gt;</code>\n\n" +
        "View detailed voting results for a poll.\n\n" +
        "Example: <code>/pollresults 5</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const pollId = parseInt(parts[1], 10);

  if (isNaN(pollId)) {
    await ctx.reply("❌ Invalid poll ID. Please provide a numeric ID.");
    return;
  }

  try {
    const { getPollById } = await import("../../services/pollService");
    const { getPollResults, getRecentVoters } = await import(
      "../../services/voteService"
    );

    const poll = await getPollById(pollId);

    if (!poll) {
      await ctx.reply(`❌ Poll with ID ${pollId} not found.`);
      return;
    }

    const results = await getPollResults(pollId, !poll.is_anonymous);

    if (!results) {
      await ctx.reply("❌ Could not load poll results.");
      return;
    }

    let message = `📊 <b>Poll Results #${pollId}</b>\n\n`;
    message += `<b>Q:</b> ${escapeHtml(poll.question)}\n\n`;

    // Show options with vote counts and percentages
    poll.options.forEach((option, index) => {
      const voteCount = results.vote_counts[index] || 0;
      const percentage = results.percentages[index] || 0;

      // Visual progress bar
      const barLength = 10;
      const filledBars = Math.round((percentage / 100) * barLength);
      const progressBar =
        "▰".repeat(filledBars) + "▱".repeat(barLength - filledBars);

      // Mark correct answer for quiz polls
      const isCorrectAnswer =
        poll.poll_type === "quiz" && poll.correct_option_id === index;
      const correctMark = isCorrectAnswer ? " ✅" : "";

      message += `${index + 1}. ${escapeHtml(option)}${correctMark}\n`;
      message += `   ${progressBar} ${percentage.toFixed(
        1
      )}% (${voteCount} vote${voteCount !== 1 ? "s" : ""})\n\n`;
    });

    message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

    // Show statistics
    message += `<b>Statistics:</b>\n`;
    message += `  • Unique voters: ${results.unique_voters}\n`;
    message += `  • Total votes: ${results.total_votes}\n`;
    message += `  • Sent to: ${poll.sent_to_count} users\n`;
    message += `  • Participation: ${(
      (results.unique_voters / poll.sent_to_count) *
      100
    ).toFixed(1)}%\n\n`;

    // Show voting type
    message += `<b>Settings:</b>\n`;
    message += `  • Type: ${
      poll.poll_type === "quiz" ? "Quiz 📝" : "Regular 📊"
    }\n`;
    message += `  • Voting: ${
      poll.is_anonymous ? "Anonymous 🎭" : "Public 🔓"
    }\n`;
    message += `  • Mode: ${
      poll.allows_multiple_answers ? "Multiple choice ☑️" : "Single choice ⚪"
    }\n`;
    message += `  • Status: ${poll.is_closed ? "Closed 🔒" : "Active ✅"}\n\n`;

    // Show recent voters
    const recentVoters = await getRecentVoters(pollId, 5);
    if (recentVoters.length > 0) {
      message += `<b>Recent Voters:</b>\n`;
      recentVoters.forEach((voter) => {
        const votedAt = new Date(voter.voted_at).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
        message += `  • ${escapeHtml(voter.alias)} - ${votedAt}\n`;
      });
      message += `\n`;
    }

    // For quiz polls, show explanation
    if (poll.poll_type === "quiz" && poll.explanation) {
      message += `<b>Explanation:</b>\n${escapeHtml(poll.explanation)}\n\n`;
    }

    // Show close date info
    if (poll.close_date && !poll.is_closed) {
      const now = Math.floor(Date.now() / 1000);
      const timeLeft = poll.close_date - now;

      if (timeLeft > 0) {
        const timeLeftStr = formatTimeRemaining(timeLeft);
        message += `⏰ <b>Auto-closes in:</b> ${timeLeftStr}\n\n`;
      }
    } else if (poll.is_closed && poll.closed_at) {
      const closedAt = new Date(poll.closed_at).toLocaleString("en-US", {
        dateStyle: "medium",
        timeStyle: "short",
      });
      message += `🔒 <b>Closed at:</b> ${closedAt}\n\n`;
    }

    message += `<i>💡 Tip: Users can view results by clicking "View Results" on the poll</i>`;

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Poll ${pollId} results viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error viewing poll results", { error, pollId });
    await ctx.reply("❌ An error occurred while fetching poll results.");
  }
});

/**
 * /repostpoll command - Manually repost a poll (admin only)
 */
adminCommandsHandler.command("repostpoll", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  const args = ctx.message.text.split(" ").slice(1);

  if (args.length !== 1) {
    await ctx.reply(
      "❌ Usage: /repostpoll <poll_id>\n\n" + "Example: /repostpoll 123",
      { parse_mode: "HTML" }
    );
    return;
  }

  const pollId = parseInt(args[0], 10);
  if (isNaN(pollId)) {
    await ctx.reply("❌ Invalid poll ID. Must be a number.");
    return;
  }

  try {
    const { enqueueAdminOpsJob } = await import("../../../queue");

    // Trigger repost with manual flag
    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "repostPoll",
      data: {
        pollId,
        isManualRepost: true,
      },
      createdAt: Date.now(),
    });

    if (result.success) {
      await ctx.reply(
        `✅ Poll #${pollId} repost queued!\n\n` +
          `Job ID: <code>${result.jobId}</code>\n\n` +
          `The poll will be reposted to all active users shortly.`,
        { parse_mode: "HTML" }
      );

      logger.info(
        `Admin ${user.alias} manually triggered repost of poll ${pollId}`,
        {
          pollId,
          jobId: result.jobId,
        }
      );
    } else {
      await ctx.reply(
        `❌ Failed to queue poll repost\n\n` + `Reason: ${result.error}`,
        { parse_mode: "HTML" }
      );
    }
  } catch (error) {
    logger.error("Error in /repostpoll command", { error, pollId });
    await ctx.reply(
      "❌ An error occurred while queueing the poll repost. Check the logs.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /listtickets command - List all support tickets (mod/admin only)
 */
adminCommandsHandler.command("listtickets", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply("❌ This command is only available to mods and admins.");
    return;
  }

  try {
    const { getAllTickets } = await import("../../services/ticketService");
    const { TICKET_CATEGORIES } = await import("../../../types/ticket");
    const { getUserById } = await import("../../services/user");

    const tickets = await getAllTickets();

    // Group by status
    const openTickets = tickets.filter((t) => t.status === "open");
    const assignedTickets = tickets.filter((t) => t.status === "assigned");
    const resolvedTickets = tickets.filter((t) => t.status === "resolved");

    let message = `🎫 <b>All Support Tickets</b>\n\n`;
    message += `📂 Open: ${openTickets.length}\n`;
    message += `👤 Assigned: ${assignedTickets.length}\n`;
    message += `✅ Resolved: ${resolvedTickets.length}\n\n`;

    if (openTickets.length > 0) {
      message += `<b>🆕 Unassigned Tickets:</b>\n`;
      for (const ticket of openTickets.slice(0, 10)) {
        const category = TICKET_CATEGORIES[ticket.category];
        const ticketUser = await getUserById(ticket.user_id);
        message += `${category.icon} #${ticket.ticket_number} - ${escapeHtml(
          ticketUser?.alias || "Unknown"
        )}\n`;
        message += `   Created: ${new Date(
          ticket.created_at
        ).toLocaleDateString()}\n`;
      }
      if (openTickets.length > 10) {
        message += `\n<i>...and ${openTickets.length - 10} more</i>\n`;
      }
    }

    if (assignedTickets.length > 0) {
      message += `\n<b>👤 Assigned Tickets:</b>\n`;
      for (const ticket of assignedTickets.slice(0, 5)) {
        const category = TICKET_CATEGORIES[ticket.category];
        const ticketUser = await getUserById(ticket.user_id);
        const assignedUser = ticket.assigned_to_user_id
          ? await getUserById(ticket.assigned_to_user_id)
          : null;
        message += `${category.icon} #${ticket.ticket_number} - ${escapeHtml(
          ticketUser?.alias || "Unknown"
        )}\n`;
        message += `   Assigned to: ${escapeHtml(
          assignedUser?.alias || "Unknown"
        )}\n`;
      }
      if (assignedTickets.length > 5) {
        message += `\n<i>...and ${assignedTickets.length - 5} more</i>\n`;
      }
    }

    if (tickets.length === 0) {
      message += `\n<i>No tickets found.</i>`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Admin ${ctx.dbUser!.alias} listed all tickets`, {
      adminId: ctx.dbUser!.id,
      totalTickets: tickets.length,
    });
  } catch (error) {
    logger.error("Failed to list tickets", {
      error,
      adminId: ctx.dbUser!.id,
    });
    await ctx.reply("❌ Failed to retrieve tickets. Please try again later.");
  }
});

/**
 * /archive command - retrieve all lobby files with filtering (admin only)
 */
adminCommandsHandler.command("archive", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getArchiveFileCounts } = await import(
      "../../services/archiveService"
    );
    const { Markup } = await import("telegraf");

    // Get file counts by type
    const counts = await getArchiveFileCounts();

    // Calculate total
    const total = Object.values(counts).reduce((a, b) => a + b, 0);

    if (total === 0) {
      await ctx.reply(
        "📁 <b>Archive Empty</b>\n\n" +
          "No media files have been sent to the lobby yet.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Build message with counts
    let message = "📁 <b>Media Archive</b>\n\n";
    message += "<b>File Counts by Type:</b>\n\n";
    message += `📸 Photos: ${counts.photo || 0}\n`;
    message += `🎥 Videos: ${counts.video || 0}\n`;
    message += `📄 Documents: ${counts.document || 0}\n`;
    message += `🎵 Audio: ${counts.audio || 0}\n`;
    message += `🎙️ Voice: ${counts.voice || 0}\n`;
    message += `🎬 GIFs: ${counts.animation || 0}\n`;
    message += `📹 Video Notes: ${counts.video_note || 0}\n`;
    message += `🎨 Stickers: ${counts.sticker || 0}\n\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n`;
    message += `<b>Total Files:</b> ${total}\n\n`;
    message += `<i>Select a filter to download files:</i>`;

    // Create inline keyboard with filter buttons
    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback("📸 Images Only", "archive:photo")],
      [Markup.button.callback("🎥 Videos Only", "archive:video")],
      [Markup.button.callback("📄 Documents Only", "archive:document")],
      [Markup.button.callback("📁 All Media", "archive:all")],
    ]);

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: keyboard.reply_markup,
    });

    logger.info(`Archive command used by ${user.alias}`, {
      adminId: user.id,
      totalFiles: total,
    });
  } catch (error) {
    logger.error("Error in /archive command", { error, adminId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving archive statistics. Check the logs for details."
    );
  }
});

/**
 * Format time remaining in human-readable format
 */
function formatTimeRemaining(seconds: number): string {
  if (seconds < 60) {
    return `${seconds}s`;
  } else if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60);
    return `${minutes}m`;
  } else if (seconds < 86400) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  } else {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
}
