import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { config } from "../../../utils/config";
import { logger } from "../../../utils/logger";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";

export const userCallbacks = new Composer<BotContext>();

/**
 * Handle leave confirmation callback
 */
userCallbacks.action("confirm_leave", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await safeAnswerCallback(ctx, "You haven't joined yet");
    return;
  }

  try {
    // Import deleteUser function
    const { deleteUser } = await import("../../services/user");

    // Delete the user and all their data
    const deleted = await deleteUser(user.id);

    if (!deleted) {
      await safeAnswerCallback(ctx, "❌ Failed to leave", true);
      await safeEditMessageText(
        ctx,
        `❌ <b>Error</b>\n\n` +
          `An error occurred while trying to leave. Please try again or contact an admin.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    await safeAnswerCallback(ctx, "You have left the lobby");

    // Edit the original message to confirm
    await safeEditMessageText(
      ctx,
      `👋 <b>Goodbye!</b>\n\n` +
        `You have successfully left ${config.lobbyName}.\n\n` +
        `All your data has been permanently deleted:\n` +
        `• Your account and alias\n` +
        `• All your messages\n` +
        `• Your reputation and statistics\n\n` +
        `You can always rejoin by using /start again.\n\n` +
        `Thank you for being part of the lobby! 💫`,
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.telegram_id} (${user.alias}) left the lobby`);
  } catch (error) {
    logger.error("Error processing leave request", {
      error,
      userId: user.id,
    });
    await safeAnswerCallback(ctx, "❌ An error occurred", true);
    await safeEditMessageText(
      ctx,
      `❌ <b>Error</b>\n\n` +
        `An unexpected error occurred. Please try again later.`,
      { parse_mode: "HTML" }
    );
  }
});

/**
 * Handle leave cancellation callback
 */
userCallbacks.action("cancel_leave", async (ctx) => {
  await safeAnswerCallback(ctx, "Leave cancelled");

  await safeEditMessageText(
    ctx,
    `✅ <b>Cancelled</b>\n\n` + `You're still a member of ${config.lobbyName}!`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle noop (for display-only buttons)
 */
userCallbacks.action("noop", async (ctx) => {
  await safeAnswerCallback(ctx);
});

/**
 * Handle admin help button
 */
userCallbacks.action("admin_help", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const adminHelpText =
    `🔧 <b>Admin & Moderator Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>👥 User Management</b>\n` +
    `  /user &lt;alias&gt; - View user info + mod actions\n` +
    `  /warn &lt;alias&gt; [reason] - Issue warning\n` +
    `  /kick &lt;alias&gt; [reason] - Kick user\n` +
    `  /mute &lt;alias&gt; &lt;duration&gt; [reason] - Mute user\n` +
    `  /unmute &lt;alias&gt; - Unmute user\n` +
    `  /ban &lt;alias&gt; [reason] - Ban user\n` +
    `  /unban &lt;alias&gt; - Unban user\n\n` +
    `<b>🔇 Mute Durations</b>\n` +
    `  • 5m, 10m, 30m - Minutes\n` +
    `  • 1h, 2h, 12h - Hours\n` +
    `  • 1d, 3d, 7d - Days\n` +
    `  • 1w, 2w - Weeks\n\n` +
    `<b>🗑️ Action Management</b>\n` +
    `  /delwarn &lt;alias&gt; - Delete last warning\n` +
    `  /delkick &lt;alias&gt; - Delete last kick\n` +
    `  /delban &lt;alias&gt; - Delete last ban\n` +
    `  <i>Note: Use these in reply or with alias</i>\n\n` +
    `<b>🏛️ Lobby Management</b>\n` +
    `  /members - View all members (search available)\n` +
    `  /flags - View all open flags\n` +
    `  /announce &lt;message&gt; - Send pinned announcement to active users${
      user.role === "admin"
        ? "\n  /promote &lt;alias&gt; &lt;role&gt; - Change user role\n" +
          "  /whitelist &lt;alias&gt; - Add to whitelist\n" +
          "  /unwhitelist &lt;alias&gt; - Remove from whitelist\n" +
          "  /editrules - Manage lobby rules\n" +
          "  /editwelcome - Manage welcome message\n" +
          "  /delete - Delete a message (reply to msg)\n" +
          "  /msglink &lt;alias&gt; - Generate clickable link to message\n" +
          "  /checkblocked - Check for blocked/deleted users\n\n" +
          "<b>🧹 Topic Management (Admin Only)</b>\n" +
          "  /clearbotlog - Clear bot log topic\n" +
          "  /clearapprovals - Clear approvals topic\n" +
          "  /clearaudit - Clear audit log topic\n" +
          "  /clearflag - Clear flag topic\n\n" +
          "<b>📊 Poll Management (Admin Only)</b>\n" +
          "  /createpoll - Create interactive poll with options\n" +
          "  /repostpoll &lt;id&gt; - Manually repost a poll\n\n" +
          "<b>💳 Voucher Management (Admin Only)</b>\n" +
          "  /generatevoucher [count] [days] [notes] - Generate archive vouchers\n" +
          "  /listvouchers [status] - View all vouchers\n" +
          "  /voucherinfo &lt;code&gt; - View voucher details\n" +
          "  /revokevoucher &lt;code&gt; - Revoke unused voucher\n" +
          "  /voucherhistory [limit] - View redemption history"
        : ""
    }\n\n` +
    `<b>💡 Tips</b>\n` +
    `  • Use inline buttons for quick actions\n` +
    `  • Use search in /members to find users\n` +
    `  • All actions are logged automatically`;

  await safeEditMessageText(ctx, adminHelpText, { parse_mode: "HTML" });
  await safeAnswerCallback(ctx);
});
