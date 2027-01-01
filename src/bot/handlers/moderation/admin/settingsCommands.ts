// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { isAdmin, isMod } from "../shared";
import { escapeHtml } from "../../../../utils/telegram";
import { getAdminGroupChatId, getLobbyName } from "../../../../utils/dynamicSettings";
import { settingsManager } from "../../../../utils/settingsManager";
import { adminHomeView } from "../../../views/adminMenu";
import { clearSettingEditSession } from "../../callbacks/admin/settingsMenu";
import { adminGroupSetupHandler } from "./adminGroupSetup";

export const settingsCommandsHandler = new Composer<BotContext>();
settingsCommandsHandler.use(adminGroupSetupHandler);

async function showLobbySetup(ctx: BotContext): Promise<void> {
  if (ctx.from) clearSettingEditSession(ctx.from.id);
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

  const text =
    `<b>Lobby setup</b>\n\n` +
      `<b>Lobby:</b> ${escapeHtml(getLobbyName())}\n` +
      `<b>Registration:</b> ${registration}\n` +
      `<b>Approval mode:</b> ${approvalStatus}${approvalDetails}\n` +
      `<b>Initial quota:</b> ${approval.mediaRequirement} media in ${approval.mediaWindowMinutes} minutes\n` +
      `<b>Weekly quota:</b> ${weeklyQuota} media\n` +
      `<b>Admin group:</b> ${group ? "Configured" : "Not configured"}\n\n` +
      `Use /adminchat with your Telegram group ID to route moderation alerts, or review requests with /pendingapprovals and /appeals in this chat.\n\n` +
      `Use /editrules and /editwelcome to set onboarding text.`;
  const options =
    {
      parse_mode: "HTML" as const,
      reply_markup: new InlineKeyboard()
        .text("Lobby name", "edit_setting:lobby_name:u")
        .text("Approval mode", "edit_setting:approval_mode:u").row()
        .text("Require approval", "edit_setting:approval_enabled:u")
        .text("Approval options", "settings_menu:approval:u").row()
        .text("Initial quota", "edit_setting:initial_media_requirement:u")
        .text("Initial window", "edit_setting:initial_media_window_minutes:u").row()
        .text("Weekly quota", "edit_setting:weekly_media_requirement:u").row()
        .text("Registration", "edit_setting:registration_open:u")
        .text("Invite only", "edit_setting:invite_only_enabled:u").row()
        .text("Admin group setup", "adminchat:open").row()
        .text("Back", "admin_menu:joining"),
    };
  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, options);
  } else {
    await ctx.reply(text, options);
  }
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

settingsCommandsHandler.command(["admin", "settings"], async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("Admin tools are only available to lobby admins.");
    return;
  }

  clearSettingEditSession(ctx.dbUser!.telegram_id);
  const { text, keyboard } = await adminHomeView();
  await ctx.reply(text, { parse_mode: "HTML", reply_markup: keyboard });
});

/**
 * /ratelimits command - view and manage auto-blocked users (admin/mod only)
 */
settingsCommandsHandler.command("ratelimits", (ctx) => showRateLimits(ctx, false));
settingsCommandsHandler.callbackQuery(["admin_action:ratelimits", "ratelimit:refresh", "ratelimit:refresh:chat"], async (ctx) => {
  await ctx.answerCallbackQuery();
  await showRateLimits(ctx, ctx.callbackQuery.data !== "ratelimit:refresh");
});

settingsCommandsHandler.callbackQuery(/^ratelimit:unblock:(\d+)(:chat)?$/, async (ctx) => {
  if (!isMod(ctx) && !isAdmin(ctx)) {
    await ctx.answerCallbackQuery("Moderators and admins only.");
    return;
  }
  const { unblockUser } = await import("../../../services/rateLimit/userRateLimit");
  const unblocked = unblockUser(Number(ctx.match[1]));
  await ctx.answerCallbackQuery(unblocked ? "Member unblocked." : "This block has already expired.");
  await showRateLimits(ctx, Boolean(ctx.match[2]));
});

async function showRateLimits(ctx: BotContext, fromChatMenu: boolean) {
  async function show(text: string, keyboard: InlineKeyboard) {
    const options = { parse_mode: "HTML" as const, reply_markup: keyboard };
    if (ctx.callbackQuery) {
      await ctx.editMessageText(text, options);
    } else {
      await ctx.reply(text, options);
    }
  }

  const suffix = fromChatMenu ? ":chat" : "";
  function addNavigation(keyboard: InlineKeyboard) {
    keyboard.text("Refresh", `ratelimit:refresh${suffix}`);
    if (fromChatMenu) keyboard.text("Back", "admin_menu:chat");
    return keyboard;
  }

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
      await show("<b>No temporarily blocked members</b>", addNavigation(new InlineKeyboard()));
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
        `ratelimit:unblock:${blockedUser.userId}${suffix}`
      ).row();
    }

    // Add refresh button
    await show(message, addNavigation(rateLimitKeyboard));

    logger.info(`Rate limit blocked users viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing rate limit blocked users", { error });
    await ctx.reply("❌ An error occurred while fetching blocked users.");
  }
}
