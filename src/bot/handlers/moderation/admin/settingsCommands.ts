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
    "⚙️ <b>Settings</b>\n\n" +
      "Configure bot behavior:\n" +
      "• <b>Quotas & Moderation</b> - Requirements and thresholds\n" +
      "• <b>Relay & Aliases</b> - Message handling and display\n" +
      "• <b>Rate Limits & Approval</b> - Limits and registration\n" +
      "• <b>System & Rejections</b> - Cache and rejection messages",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⚙️ Quotas", "settings_menu:quotas"),
          Markup.button.callback("🛡️ Moderation", "settings_menu:moderation"),
        ],
        [
          Markup.button.callback("📨 Relay", "settings_menu:relay"),
          Markup.button.callback("👤 Aliases", "settings_menu:aliases"),
        ],
        [
          Markup.button.callback("⚡ Rate Limits", "settings_menu:rate_limits"),
          Markup.button.callback("✅ Approval", "settings_menu:approval"),
        ],
        [
          Markup.button.callback("🔧 System", "settings_menu:system"),
          Markup.button.callback("📝 Rejections", "settings_menu:rejection_reasons"),
        ],
        [Markup.button.callback("❌ Close", "settings_menu:close")],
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
