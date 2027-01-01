// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { isAdmin } from "../shared";
import { hasModerationPermission } from "../../callbacks/shared/helpers";
import { listPending as listPendingAppeals } from "../../../services/appealService";
import * as dynamicSettings from '../../../../utils/dynamicSettings';
import { escapeHtml } from "../../../../utils/telegram";
import { getAllPendingApprovals } from "../../../services/approvalService";
import { getUserById } from "../../../services/user";
import { settingsManager } from "../../../../utils/settingsManager";
import { updateSetting } from "../../../services/settingsService";

export const approvalCommandsHandler = new Composer<BotContext>();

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
 * /pendingapprovals command - list all pending approval requests with remove options (admin only)
 */
approvalCommandsHandler.command("pendingapprovals", async (ctx) => {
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

    const pageSize = 5;
    const totalPages = Math.ceil(pendingApprovals.length / pageSize);
    const page = Math.min(totalPages, Math.max(1, Number.parseInt(ctx.match, 10) || 1));
    const approvals = pendingApprovals.slice((page - 1) * pageSize, page * pageSize);
    let message = `📋 <b>Pending approvals</b> (${pendingApprovals.length}) · Page ${page}/${totalPages}\n\n`;
    const keyboard = new InlineKeyboard();

    for (const approval of approvals) {
      const approvalUser = await getUserById(approval.user_id);
      const alias = approvalUser?.alias || `User #${approval.user_id}`;
      const messageIds = JSON.parse(approval.message_ids);
      message += `• #${approval.id} ${escapeHtml(alias)} · ${messageIds.length} media · ${getTimeAgo(approval.created_at)}\n`;
      if (approval.introduction_text) {
        message += `  ${escapeHtml(approval.introduction_text.slice(0, 250))}\n`;
      }
      keyboard
        .text(`Approve #${approval.id}`, `approve:${approval.id}`)
        .text(`Reject #${approval.id}`, `reject:${approval.id}`)
        .text(`Remove #${approval.id}`, `remove_approval:${approval.id}`).row();
    }

    if (totalPages > 1) message += "\nUse /pendingapprovals followed by the page number.";
    keyboard.text("🗑️ Remove All", "remove_all_approvals");

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });

    logger.info(`Pending approvals list viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error listing pending approvals", { error });
    await ctx.reply("❌ An error occurred while fetching pending approvals.");
  }
});

/**
 * Review appeals in Telegram even when no admin group is configured.
 */
approvalCommandsHandler.command("appeals", showAppeals);
approvalCommandsHandler.callbackQuery("admin_menu:appeals", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showAppeals(ctx);
});

async function showAppeals(ctx: BotContext) {
  if (!ctx.dbUser || !hasModerationPermission(ctx.dbUser)) {
    await ctx.reply("❌ This command is only available to moderators and admins.");
    return;
  }
  try {
    const appeals = await listPendingAppeals();
    if (appeals.length === 0) {
      await ctx.reply("No pending appeals.");
      return;
    }
    const pageSize = 5;
    const totalPages = Math.ceil(appeals.length / pageSize);
    const page = Math.min(totalPages, Math.max(1, Number.parseInt(typeof ctx.match === "string" ? ctx.match : "", 10) || 1));
    const keyboard = new InlineKeyboard();
    const lines = [`<b>Pending appeals</b> (${appeals.length}) · Page ${page}/${totalPages}`];
    for (const appeal of appeals.slice((page - 1) * pageSize, page * pageSize)) {
      const user = await getUserById(appeal.user_id);
      lines.push(`#${appeal.id} · ${escapeHtml(user?.alias || `User #${appeal.user_id}`)}\n${escapeHtml(appeal.reason.slice(0, 400))}`);
      keyboard
        .text(`Approve #${appeal.id}`, `appeal:approve:${appeal.id}`)
        .text(`Reject #${appeal.id}`, `appeal:reject:${appeal.id}`).row();
    }
    if (totalPages > 1) lines.push("Use /appeals followed by the page number.");
    await ctx.reply(lines.join("\n\n"), { parse_mode: "HTML", reply_markup: keyboard });
  } catch (error) {
    logger.error("Error listing pending appeals", { error });
    await ctx.reply("❌ An error occurred while fetching pending appeals.");
  }
}

/**
 * /incompleteusers command - list all users who contacted the bot but never started approval flow (admin only)
 */
approvalCommandsHandler.command("incompleteusers", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { queryMany } = await import("../../../../db");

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

    const { InlineKeyboard } = await import("grammy");

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("🗑️ Remove All Incomplete Users", "remove_all_incomplete"),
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
approvalCommandsHandler.command("viewadmins", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllAdmins } = await import("../../../services/user");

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
approvalCommandsHandler.command("viewmoderators", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllMods } = await import("../../../services/user");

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
approvalCommandsHandler.command("viewwhitelist", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getAllWhitelistedUsers } = await import("../../../services/user");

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
 * /recreateapprovals command - recreate approval notifications for pending approvals (admin only, queued)
 */
approvalCommandsHandler.command("recreateapprovals", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    // Enqueue the admin operation job
    const { enqueueAdminOpsJob } = await import("../../../../queue");

    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "recreateApprovals",
      data: {
        // Pass admin group chat ID so worker uses the correct group
        adminGroupChatId: dynamicSettings.getAdminGroupChatId(),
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
 * /allowregister <telegram_id> - Allow a specific Telegram ID to register when registration is closed (admin only)
 */
approvalCommandsHandler.command("allowregister", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  const args = ctx.message!.text.split(" ").slice(1);

  if (args.length === 0) {
    await ctx.reply(
      "❌ <b>Usage:</b> <code>/allowregister &lt;telegram_id&gt;</code>\n\n" +
        "This allows a specific Telegram ID to register even when registration is closed.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const telegramId = parseInt(args[0], 10);

  if (isNaN(telegramId) || telegramId <= 0) {
    await ctx.reply("❌ Invalid Telegram ID. Please provide a valid numeric ID.");
    return;
  }

  try {
    const currentAllowed = settingsManager.getRegistrationAllowedIds();

    if (currentAllowed.includes(telegramId)) {
      await ctx.reply(
        `ℹ️ Telegram ID <code>${telegramId}</code> is already on the registration allowlist.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const newAllowed = [...currentAllowed, telegramId];

    await updateSetting("registration_allowed_ids", newAllowed, user.telegram_id);
    await settingsManager.refresh();

    await ctx.reply(
      `✅ <b>Registration Allowlist Updated</b>\n\n` +
        `Telegram ID <code>${telegramId}</code> can now register even when registration is closed.\n\n` +
        `Total allowed IDs: ${newAllowed.length}`,
      { parse_mode: "HTML" }
    );

    logger.info(`Admin ${user.alias} added ${telegramId} to registration allowlist`);
  } catch (error) {
    logger.error("Error adding to registration allowlist", { error, telegramId });
    await ctx.reply("❌ An error occurred while updating the allowlist.");
  }
});

/**
 * /denyregister <telegram_id> - Remove a Telegram ID from the registration allowlist (admin only)
 */
approvalCommandsHandler.command("denyregister", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  const args = ctx.message!.text.split(" ").slice(1);

  if (args.length === 0) {
    await ctx.reply(
      "❌ <b>Usage:</b> <code>/denyregister &lt;telegram_id&gt;</code>\n\n" +
        "This removes a Telegram ID from the registration allowlist.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const telegramId = parseInt(args[0], 10);

  if (isNaN(telegramId) || telegramId <= 0) {
    await ctx.reply("❌ Invalid Telegram ID. Please provide a valid numeric ID.");
    return;
  }

  try {
    const currentAllowed = settingsManager.getRegistrationAllowedIds();

    if (!currentAllowed.includes(telegramId)) {
      await ctx.reply(
        `ℹ️ Telegram ID <code>${telegramId}</code> is not on the registration allowlist.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const newAllowed = currentAllowed.filter((id: number) => id !== telegramId);

    await updateSetting("registration_allowed_ids", newAllowed, user.telegram_id);
    await settingsManager.refresh();

    await ctx.reply(
      `✅ <b>Registration Allowlist Updated</b>\n\n` +
        `Telegram ID <code>${telegramId}</code> has been removed from the allowlist.\n\n` +
        `Remaining allowed IDs: ${newAllowed.length}`,
      { parse_mode: "HTML" }
    );

    logger.info(`Admin ${user.alias} removed ${telegramId} from registration allowlist`);
  } catch (error) {
    logger.error("Error removing from registration allowlist", { error, telegramId });
    await ctx.reply("❌ An error occurred while updating the allowlist.");
  }
});

/**
 * /viewallowlist - View all Telegram IDs on the registration allowlist (admin only)
 */
approvalCommandsHandler.command("viewallowlist", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const allowedIds = settingsManager.getRegistrationAllowedIds();
    const registrationOpen = settingsManager.getRegistrationOpen();

    let message = `📋 <b>Registration Allowlist</b>\n\n`;
    message += `Registration Status: ${registrationOpen ? "✅ Open" : "🚫 Closed"}\n\n`;

    if (allowedIds.length === 0) {
      message += `<i>No Telegram IDs on the allowlist.</i>\n\n`;
    } else {
      message += `<b>Allowed IDs (${allowedIds.length}):</b>\n`;
      for (const id of allowedIds) {
        message += `• <code>${id}</code>\n`;
      }
      message += `\n`;
    }

    message += `<b>Commands:</b>\n`;
    message += `• <code>/allowregister &lt;id&gt;</code> - Add ID to allowlist\n`;
    message += `• <code>/denyregister &lt;id&gt;</code> - Remove ID from allowlist`;

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Registration allowlist viewed by ${user.alias}`);
  } catch (error) {
    logger.error("Error viewing registration allowlist", { error });
    await ctx.reply("❌ An error occurred while fetching the allowlist.");
  }
});
