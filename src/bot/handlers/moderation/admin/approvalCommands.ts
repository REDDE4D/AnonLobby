import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { isAdmin } from "../shared";
import { escapeHtml } from "../../../../utils/telegram";
import { getAllPendingApprovals } from "../../../services/approvalService";
import { getUserById } from "../../../services/user";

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

    const { config } = await import("../../../../utils/config");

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
