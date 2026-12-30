// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Commands Handler
 * Admin commands for connecting to and managing the multi-bot dashboard
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { isAdmin } from "../shared";
import { escapeHtml } from "../../../../utils/telegram";
import {
  registerWithDashboard,
  disconnectFromDashboard,
  getDashboardStatus,
  getBotVersion,
} from "../../../services/dashboardService";
import * as dynamicSettings from "../../../../utils/dynamicSettings";

export const dashboardCommandsHandler = new Composer<BotContext>();

/**
 * /connectdashboard <invite_key> <dashboard_url>
 * Connect this bot to a multi-bot dashboard using an invite key
 */
dashboardCommandsHandler.command("connectdashboard", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  const args = ctx.message!.text.split(" ").slice(1);

  if (args.length < 2) {
    await ctx.reply(
      "<b>Usage:</b> <code>/connectdashboard &lt;invite_key&gt; &lt;dashboard_url&gt;</code>\n\n" +
        "Connect this bot to a multi-bot dashboard.\n\n" +
        "<b>Example:</b>\n" +
        "<code>/connectdashboard abc123def456 https://dashboard.example.com</code>\n\n" +
        "Get an invite key from the dashboard admin panel.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const inviteKey = args[0];
  const dashboardUrl = args[1];

  // Validate URL format
  try {
    new URL(dashboardUrl);
  } catch {
    await ctx.reply(
      "Invalid dashboard URL format. Please provide a valid URL (e.g., https://dashboard.example.com)"
    );
    return;
  }

  // Check if already connected
  const currentStatus = await getDashboardStatus();
  if (currentStatus.connected) {
    await ctx.reply(
      `<b>Already Connected</b>\n\n` +
        `This bot is already connected to a dashboard:\n` +
        `<b>URL:</b> ${escapeHtml(currentStatus.dashboardUrl || "Unknown")}\n` +
        `<b>Bot ID:</b> <code>${currentStatus.botId || "Unknown"}</code>\n\n` +
        `Use /disconnectdashboard first to disconnect before connecting to a new dashboard.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Show progress message
  const progressMsg = await ctx.reply(
    "Connecting to dashboard... Please wait."
  );

  try {
    const result = await registerWithDashboard(
      inviteKey,
      dashboardUrl,
      Number(user.telegram_id)
    );

    if (result.success) {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        progressMsg.message_id,
        `<b>Successfully Connected!</b>\n\n` +
          `This bot is now connected to the dashboard.\n\n` +
          `<b>Dashboard URL:</b> ${escapeHtml(dashboardUrl)}\n` +
          `<b>Bot ID:</b> <code>${result.botId}</code>\n\n` +
          `The dashboard can now monitor this bot's health and status.\n\n` +
          `Use /dashboardstatus to check connection status.\n` +
          `Use /disconnectdashboard to disconnect from the dashboard.`,
        { parse_mode: "HTML" }
      );

      logger.info(`Admin ${user.alias} connected bot to dashboard`, {
        dashboardUrl,
        botId: result.botId,
      });
    } else {
      await ctx.api.editMessageText(
        ctx.chat!.id,
        progressMsg.message_id,
        `<b>Connection Failed</b>\n\n` +
          `Could not connect to the dashboard.\n\n` +
          `<b>Error:</b> ${escapeHtml(result.error || "Unknown error")}\n\n` +
          `Please check:\n` +
          `- The invite key is valid and not expired\n` +
          `- The dashboard URL is correct\n` +
          `- The dashboard server is accessible`,
        { parse_mode: "HTML" }
      );
    }
  } catch (error) {
    logger.error("Error connecting to dashboard", { error });

    await ctx.api.editMessageText(
      ctx.chat!.id,
      progressMsg.message_id,
      `<b>Connection Failed</b>\n\n` +
        `An unexpected error occurred while connecting to the dashboard.\n\n` +
        `Please try again or check the bot logs for details.`,
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /dashboardstatus - Show the current dashboard connection status
 */
dashboardCommandsHandler.command("dashboardstatus", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("This command is only available to admins.");
    return;
  }

  try {
    const status = await getDashboardStatus();

    if (status.connected) {
      await ctx.reply(
        `<b>Dashboard Connection Status</b>\n\n` +
          `<b>Status:</b> Connected\n` +
          `<b>Dashboard URL:</b> ${escapeHtml(status.dashboardUrl || "Unknown")}\n` +
          `<b>Bot ID:</b> <code>${status.botId || "Unknown"}</code>\n` +
          `<b>Bot Version:</b> ${getBotVersion()}\n` +
          `<b>Lobby Name:</b> ${escapeHtml(dynamicSettings.getLobbyName())}\n\n` +
          `Use /disconnectdashboard to disconnect from the dashboard.`,
        { parse_mode: "HTML" }
      );
    } else {
      let message = `<b>Dashboard Connection Status</b>\n\n` +
        `<b>Status:</b> Not connected\n\n`;

      if (status.error) {
        message += `<b>Error:</b> ${escapeHtml(status.error)}\n\n`;
      }

      message += `Use /connectdashboard to connect this bot to a dashboard.`;

      await ctx.reply(message, { parse_mode: "HTML" });
    }
  } catch (error) {
    logger.error("Error getting dashboard status", { error });
    await ctx.reply("An error occurred while checking dashboard status.");
  }
});

/**
 * /disconnectdashboard - Disconnect from the dashboard
 */
dashboardCommandsHandler.command("disconnectdashboard", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("This command is only available to admins.");
    return;
  }

  try {
    const currentStatus = await getDashboardStatus();

    if (!currentStatus.connected) {
      await ctx.reply(
        "This bot is not connected to any dashboard.\n\n" +
          "Use /connectdashboard to connect to a dashboard."
      );
      return;
    }

    const { InlineKeyboard } = await import("grammy");

    await ctx.reply(
      `<b>Confirm Disconnect</b>\n\n` +
        `Are you sure you want to disconnect from the dashboard?\n\n` +
        `<b>Dashboard URL:</b> ${escapeHtml(currentStatus.dashboardUrl || "Unknown")}\n` +
        `<b>Bot ID:</b> <code>${currentStatus.botId || "Unknown"}</code>\n\n` +
        `This will stop the dashboard from monitoring this bot.`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("Yes, Disconnect", "dashboard_disconnect_confirm")
          .text("Cancel", "dashboard_disconnect_cancel"),
      }
    );
  } catch (error) {
    logger.error("Error showing disconnect confirmation", { error });
    await ctx.reply("An error occurred. Please try again.");
  }
});

/**
 * Callback handler for dashboard disconnect confirmation
 */
dashboardCommandsHandler.callbackQuery("dashboard_disconnect_confirm", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.answerCallbackQuery("This action is only available to admins.");
    return;
  }

  const dbUser = ctx.dbUser!;

  try {
    const result = await disconnectFromDashboard(Number(dbUser.telegram_id));

    if (result.success) {
      await ctx.editMessageText(
        `<b>Disconnected</b>\n\n` +
          `This bot has been disconnected from the dashboard.\n\n` +
          `Use /connectdashboard to connect to a dashboard again.`,
        { parse_mode: "HTML" }
      );

      logger.info(`Admin ${dbUser.alias} disconnected bot from dashboard`);
    } else {
      await ctx.editMessageText(
        `<b>Disconnect Failed</b>\n\n` +
          `Could not disconnect from the dashboard.\n\n` +
          `<b>Error:</b> ${escapeHtml(result.error || "Unknown error")}`,
        { parse_mode: "HTML" }
      );
    }

    await ctx.answerCallbackQuery();
  } catch (error) {
    logger.error("Error disconnecting from dashboard", { error });
    await ctx.answerCallbackQuery("An error occurred");
  }
});

/**
 * Callback handler for dashboard disconnect cancellation
 */
dashboardCommandsHandler.callbackQuery("dashboard_disconnect_cancel", async (ctx) => {
  await ctx.editMessageText(
    "Disconnect cancelled. The bot remains connected to the dashboard.",
    { parse_mode: "HTML" }
  );
  await ctx.answerCallbackQuery();
});
