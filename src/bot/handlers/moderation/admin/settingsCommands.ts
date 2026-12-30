import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { isAdmin, isMod } from "../shared";
import { escapeHtml } from "../../../../utils/telegram";
import { getAdminGroupChatId, getLobbyName } from "../../../../utils/dynamicSettings";
import { settingsManager } from "../../../../utils/settingsManager";
import { updateSettingsBatch } from "../../../services/settingsService";

export const settingsCommandsHandler = new Composer<BotContext>();

async function showLobbySetup(ctx: BotContext): Promise<void> {
  const approval = settingsManager.getApprovalConfiguration();
  const group = getAdminGroupChatId();
  const registrationOpen = settingsManager.getOrDefault("registration_open", true);
  const registration = !registrationOpen
    ? "Closed"
    : settingsManager.getInviteOnlyEnabled() ? "Invite only" : "Open";
  const approvalStatus = approval.enabled ? approval.mode : "disabled";
  const approvalDetails = approval.enabled && (approval.mode === "text" || approval.mode === "hybrid")
    ? `\n<b>Introduction:</b> ${approval.textMinLength}–${approval.textMaxLength} characters`
    : "";
  const weeklyQuota = settingsManager.getWeeklyMediaRequirement();

  await ctx.reply(
    `<b>Lobby setup</b>\n\n` +
      `<b>Lobby:</b> ${escapeHtml(getLobbyName())}\n` +
      `<b>Registration:</b> ${registration}\n` +
      `<b>Approval mode:</b> ${approvalStatus}${approvalDetails}\n` +
      `<b>Initial quota:</b> ${approval.mediaRequirement} media in ${approval.mediaWindowMinutes} minutes\n` +
      `<b>Weekly quota:</b> ${weeklyQuota} media\n` +
      `<b>Admin group:</b> ${group ? "Configured" : "Not configured"}\n\n` +
      `Use /adminchat with your Telegram group ID to route moderation alerts, or review requests with /pendingapprovals and /appeals in this chat.\n\n` +
      `Use /editrules and /editwelcome to set onboarding text. Return with /setup after changing a setting.`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("Lobby name", "edit_setting:lobby_name")
        .text("Approval mode", "edit_setting:approval_mode").row()
        .text("Require approval", "edit_setting:approval_enabled")
        .text("Approval options", "settings_menu:approval").row()
        .text("Initial quota", "edit_setting:initial_media_requirement")
        .text("Initial window", "edit_setting:initial_media_window_minutes").row()
        .text("Weekly quota", "edit_setting:weekly_media_requirement").row()
        .text("Registration", "edit_setting:registration_open")
        .text("Invite only", "edit_setting:invite_only_enabled"),
    }
  );
}

settingsCommandsHandler.command("setup", async (ctx) => {
  if (ctx.chat.type !== "private" || !isAdmin(ctx)) {
    await ctx.reply("Use /setup in a private chat as a lobby admin.");
    return;
  }
  await showLobbySetup(ctx);
});

settingsCommandsHandler.callbackQuery("lobby_setup:open", async (ctx) => {
  if (ctx.chat?.type !== "private" || !isAdmin(ctx)) {
    await ctx.answerCallbackQuery("Lobby admins only.");
    return;
  }
  await ctx.answerCallbackQuery();
  await showLobbySetup(ctx);
});

/**
 * /settings command - comprehensive admin settings dashboard (admin only)
 */
settingsCommandsHandler.command("settings", async (ctx) => {
  const { isAdmin } = await import("../shared");
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to the bot admins.");
    return;
  }

  await ctx.reply(
    "⚙️ <b>Settings</b>\n\n" +
      "Configure bot behavior:\n" +
      "• <b>Quotas & Moderation</b> - Requirements and thresholds\n" +
      "• <b>Relay & Aliases</b> - Message handling and display\n" +
      "• <b>Rate Limits & Approval</b> - Limits and registration\n" +
      "• <b>System & Rejections</b> - Cache and rejection messages",
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("⚙️ Quotas", "settings_menu:quotas").style("primary")
        .text("🛡️ Moderation", "settings_menu:moderation").style("primary")
        .row()
        .text("📨 Relay", "settings_menu:relay").style("primary")
        .text("👤 Aliases", "settings_menu:aliases").style("primary")
        .row()
        .text("⚡ Rate Limits", "settings_menu:rate_limits").style("primary")
        .text("✅ Approval", "settings_menu:approval").style("primary")
        .row()
        .text("🔧 System", "settings_menu:system").style("primary")
        .text("📝 Rejections", "settings_menu:rejection_reasons").style("primary")
        .row()
        .text("❌ Close", "settings_menu:close").style("danger"),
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

  await ctx.reply(
    "🔧 <b>Admin Panel</b>\n\n" +
      "Manage the lobby:\n" +
      "• <b>Users</b> - Promote, whitelist, view members\n" +
      "• <b>Moderation</b> - Warn, mute, kick, ban, view warnings\n" +
      "• <b>Approvals</b> - Review join requests with /pendingapprovals and ban appeals with /appeals\n" +
      "• <b>Polls</b> - Create and manage polls\n" +
      "• <b>Lobby</b> - Announcements, rules, welcome message\n" +
      "• <b>System</b> - Control, stats, cleanup, rate limits\n" +
      "• <b>Admin group</b> - Configure with /adminchat",
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("👥 Users", "admin_action:users")
        .text("⚡ Moderation", "admin:moderation")
        .row()
        .text("📋 Approvals", "admin_action:pending")
        .text("📊 Polls", "admin:polls:0")
        .row()
        .text("📢 Lobby", "admin_action:lobby")
        .text("🔧 System", "admin:system")
        .row()
        .text("❌ Close", "admin_action:close"),
    }
  );

  logger.info(`Admin command panel opened by ${ctx.dbUser!.alias}`);
});

/**
 * Configure the admin group directly in Telegram.
 */
settingsCommandsHandler.command("adminchat", async (ctx) => {
  if (ctx.chat.type !== "private" || !isAdmin(ctx)) {
    await ctx.reply("Use this command in a private chat as a lobby admin.");
    return;
  }
  const chatId = ctx.match.trim();
  if (!/^-[1-9]\d+$/.test(chatId) || !Number.isSafeInteger(Number(chatId))) {
    await ctx.reply("Usage: /adminchat <negative Telegram group ID>");
    return;
  }

  try {
    const group = await ctx.api.getChat(Number(chatId));
    if (group.type !== "group" && group.type !== "supergroup") {
      await ctx.reply("Choose a Telegram group or supergroup.");
      return;
    }
    const [botMember, caller] = await Promise.all([
      ctx.api.getChatMember(group.id, ctx.me.id),
      ctx.api.getChatMember(group.id, ctx.from.id),
    ]);
    if (
      botMember.status !== "administrator" ||
      (caller.status !== "administrator" && caller.status !== "creator")
    ) {
      await ctx.reply("You and the bot both need to be administrators of that group.");
      return;
    }
    if (getAdminGroupChatId() === chatId) {
      await ctx.reply("That group is already configured.");
      return;
    }

    // Topic IDs belong to the previous group and must not carry over.
    await updateSettingsBatch([
      { key: "admin_group_chat_id", value: chatId },
      { key: "approval_topic_id", value: "" },
      { key: "audit_log_topic_id", value: "" },
      { key: "bot_log_topic_id", value: "" },
      { key: "flag_topic_id", value: "" },
    ], ctx.from.id);
    await ctx.reply("Admin group configured. Notifications will use the default chat thread.");
  } catch (error) {
    logger.error("Failed to configure Telegram admin group", { error });
    await ctx.reply("Could not configure that group. Check the ID and the bot’s group permissions.");
  }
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
    const rateLimitKeyboard = new InlineKeyboard();

    for (const blockedUser of usersToDisplay) {
      const dbUser = await getUserById(blockedUser.userId);
      const label = dbUser?.alias
        ? `Unblock ${dbUser.alias}`
        : `Unblock ID:${blockedUser.userId}`;

      rateLimitKeyboard.text(
        `🔓 ${label}`,
        `ratelimit:unblock:${blockedUser.userId}`
      ).row();
    }

    // Add refresh button
    rateLimitKeyboard.text("🔄 Refresh", "ratelimit:refresh");

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: rateLimitKeyboard,
    });

    logger.info(`Rate limit blocked users viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing rate limit blocked users", { error });
    await ctx.reply("❌ An error occurred while fetching blocked users.");
  }
});
