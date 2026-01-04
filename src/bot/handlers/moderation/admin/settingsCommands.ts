import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { isAdmin, isMod } from "../shared";
import { escapeHtml } from "../../../../utils/telegram";

export const settingsCommandsHandler = new Composer<BotContext>();

/**
 * /settings command - comprehensive admin settings dashboard (admin only)
 */
settingsCommandsHandler.command("settings", async (ctx) => {
  const { isAdmin } = await import("../shared");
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
settingsCommandsHandler.command("admin", async (ctx) => {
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
 * /ratelimits command - view and manage auto-blocked users (admin/mod only)
 */
settingsCommandsHandler.command("ratelimits", async (ctx) => {
  if (!isMod(ctx) && !isAdmin(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllAutoBlockedUsers } = await import("../../../services/rateLimit");
    const { getUserById } = await import("../../../services/user");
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
