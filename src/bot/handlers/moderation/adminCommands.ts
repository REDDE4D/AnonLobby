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
        "Usage: `/promote <alias> <role>`\n\n" +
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
        "Usage: `/promote <alias> <role>`\n\n" +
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
        "Usage: `/whitelist <alias>`\n\n" +
        "Adds user to whitelist (bypasses quotas)."
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");

  // Debug logging to investigate encoding issues
  logger.info(`Whitelist command - searching for alias: "${targetAlias}"`, {
    aliasLength: targetAlias.length,
    aliasBytes: Buffer.from(targetAlias).toString('hex'),
    codePoints: Array.from(targetAlias).map(c => c.codePointAt(0)),
    admin: user.alias
  });

  // Query all aliases containing similar characters for comparison
  const { queryMany } = await import("../../../db");
  const allUsers = await queryMany<any>(
    `SELECT alias, encode(alias::bytea, 'hex') as alias_hex FROM users WHERE alias LIKE $1 LIMIT 10`,
    [`%${targetAlias.substring(0, 3)}%`]
  );
  logger.info(`Similar aliases in database:`, {
    count: allUsers.length,
    aliases: allUsers.map((u: any) => ({ alias: u.alias, hex: u.alias_hex }))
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
        "Usage: `/unwhitelist <alias>`\n\n" +
        "Removes user from whitelist."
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
  const { isOwner } = await import("./shared");
  if (!isOwner(ctx)) {
    await ctx.reply("❌ This command is only available to the bot owner.");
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
 * /recreateapprovals command - recreate approval notifications for pending approvals (admin only)
 */
adminCommandsHandler.command("recreateapprovals", async (ctx) => {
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

    await ctx.reply(
      `🔄 <b>Recreating Approval Notifications</b>\n\n` +
        `Found ${pendingApprovals.length} pending approval${
          pendingApprovals.length > 1 ? "s" : ""
        }.\n\n` +
        `<i>Sending approval notifications to admin group...</i>`,
      { parse_mode: "HTML" }
    );

    let successCount = 0;
    let failedCount = 0;
    const failedApprovals: string[] = [];

    for (const approval of pendingApprovals) {
      try {
        const approvalUser = await getUserById(approval.user_id);
        if (!approvalUser) {
          logger.warn(
            `User ${approval.user_id} not found for approval ${approval.id}`
          );
          failedCount++;
          failedApprovals.push(`Approval #${approval.id} (User #${approval.user_id})`);
          continue;
        }

        const { config } = await import("../../../utils/config");
        const { settingsManager } = await import("../../../utils/settingsManager");
        const { createApprovalKeyboard } = await import("../../../utils/telegram");
        const { sendMessageRateLimited } = await import("../../services/rateLimit");
        const { updateApprovalNotificationMessageId } = await import(
          "../../services/approvalService"
        );

        const messageIds = JSON.parse(approval.message_ids);

        const notificationMessage =
          `🔔 <b>NEW USER APPROVAL REQUEST</b>\n\n` +
          `<b>User:</b> ${approvalUser.alias || "Not set"}\n` +
          `<b>User ID:</b> <code>${approvalUser.id}</code>\n` +
          `<b>Telegram ID:</b> <code>${approvalUser.telegram_id}</code>\n\n` +
          `<b>Status:</b> ✅ Requirements Met (${messageIds.length}/${settingsManager.getInitialMediaRequirement()} media)\n` +
          `<b>Approval ID:</b> <code>#${approval.id}</code>\n\n` +
          `<i>👁️ Click "View Media" to review • ⚖️ Approve or reject below</i>\n\n` +
          `⚠️ <i>Recreated by @${ctx.from?.username || ctx.from?.id}</i>`;

        const keyboard = createApprovalKeyboard(
          approvalUser.id,
          approval.id.toString()
        );

        const sendOptions: any = {
          parse_mode: "HTML",
          reply_markup: keyboard.reply_markup,
        };

        // If using a forum/topics group, specify the topic ID
        if (config.approvalTopicId) {
          sendOptions.message_thread_id = config.approvalTopicId;
        }

        const result = await sendMessageRateLimited(
          ctx.telegram,
          Number(config.adminGroupChatId),
          notificationMessage,
          sendOptions
        );

        // Update the notification message ID in the approval record
        await updateApprovalNotificationMessageId(approval.id, result.message_id);

        // Track the approval message in topic_messages table for topic cleanup commands
        if (config.approvalTopicId) {
          const { saveTopicMessage } = await import("../../../db/index");
          await saveTopicMessage(
            result.message_id,
            Number(config.adminGroupChatId),
            config.approvalTopicId,
            "approval"
          );
        }

        successCount++;
        logger.info(
          `Recreated approval notification for approval ${approval.id} (user: ${approvalUser.alias})`
        );
      } catch (error) {
        logger.error("Error recreating approval notification", {
          approvalId: approval.id,
          error: error instanceof Error ? error.message : error,
        });
        failedCount++;
        failedApprovals.push(`Approval #${approval.id}`);
      }
    }

    let message = `✅ <b>Approval Notifications Recreated</b>\n\n`;
    message += `✅ Successfully recreated: ${successCount}\n`;
    if (failedCount > 0) {
      message += `❌ Failed: ${failedCount}\n\n`;
      if (failedApprovals.length > 0) {
        message += `<b>Failed approvals:</b>\n`;
        failedApprovals.forEach((approval) => {
          message += `• ${escapeHtml(approval)}\n`;
        });
      }
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    await auditAdminAction(
      user.alias!,
      "Recreated Approval Notifications",
      `Recreated ${successCount} approval notification${successCount !== 1 ? "s" : ""}`
    );

    logger.info(
      `Recreated ${successCount} approval notifications by ${user.alias}`
    );
  } catch (error) {
    logger.error("Error in recreateapprovals command", { error });
    await ctx.reply("❌ An error occurred while recreating approvals.");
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
