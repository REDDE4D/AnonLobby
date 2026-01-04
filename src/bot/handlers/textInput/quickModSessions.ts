import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import {
  issueWarning,
  issueKick,
  issueBan,
} from "../../services/moderationService";

/**
 * Handle Quick Mod custom duration input
 */
export async function handleQuickModCustomDuration(
  ctx: BotContext,
  user: any,
  session: any
): Promise<void> {
  const message = ctx.message;
  if (!message || !("text" in message)) {
    await ctx.reply("❌ Please provide a text message.");
    return;
  }
  const text = message.text.trim();

  if (!text) {
    await ctx.reply("❌ Please provide a duration in minutes.");
    return;
  }

  const duration = parseInt(text, 10);

  if (isNaN(duration) || duration <= 0) {
    await ctx.reply("❌ Invalid duration. Please enter a positive number of minutes.");
    return;
  }

  if (duration > 525600) { // 1 year
    await ctx.reply("❌ Duration too long. Maximum is 525,600 minutes (1 year).");
    return;
  }

  // Import session managers
  const {
    clearDurationSelectorSession,
    setModerationActionSession,
  } = await import("../callbacks/admin/quickModeration");
  const { Markup } = await import("telegraf");

  // Clear duration selector and create moderation action session
  clearDurationSelectorSession(user.telegram_id);

  setModerationActionSession(user.telegram_id, {
    action: "mute",
    targetUserId: session.targetUserId,
    targetAlias: session.targetAlias,
    duration: duration,
    awaitingReason: true,
    sourceCallback: "admin:quickmod",
  });

  await ctx.reply(
    `🔇 <b>Mute ${escapeHtml(session.targetAlias)}</b>\n\n` +
      `Duration: <b>${duration} minutes</b>\n\n` +
      `Please reply with the reason for this mute.\n\n` +
      `<i>Type your reason below (or /cancel to abort):</i>`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("❌ Cancel", "admin:quickmod")],
      ]).reply_markup,
    }
  );
}

/**
 * Handle Quick Mod moderation action reason input
 */
export async function handleQuickModModerationAction(
  ctx: BotContext,
  user: any,
  session: any
): Promise<void> {
  const message = ctx.message;
  if (!message || !("text" in message)) {
    await ctx.reply("❌ Please provide a text message.");
    return;
  }
  const reason = message.text.trim();

  if (!reason) {
    await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason.");
    return;
  }

  if (reason.length > 500) {
    await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
    return;
  }

  // Import required functions
  const { clearModerationActionSession } = await import("../callbacks/admin/quickModeration");
  const { auditAdminAction } = await import("../../../utils/auditLog");
  const { query, queryOne } = await import("../../../db");

  try {
    // Get target user
    const targetUser = await queryOne<any>(
      "SELECT id, alias, telegram_id FROM users WHERE id = $1",
      [session.targetUserId]
    );

    if (!targetUser) {
      await ctx.reply("❌ Target user not found.");
      clearModerationActionSession(user.telegram_id);
      return;
    }

    // Execute moderation action
    switch (session.action) {
      case "warn":
        await issueWarning(
          targetUser.id,
          user.id,
          reason
        );

        await auditAdminAction(
          user.alias,
          `Warned User: ${targetUser.alias}`,
          reason
        );

        // Notify target user
        if (targetUser.telegram_id) {
          try {
            await ctx.telegram.sendMessage(
              targetUser.telegram_id,
              `⚠️ <b>Warning</b>\n\n` +
                `You have received a warning from a moderator.\n\n` +
                `<b>Reason:</b> ${escapeHtml(reason)}\n\n` +
                `<i>Please follow the lobby rules to avoid further action.</i>`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            logger.warn("Failed to send warning notification", { error });
          }
        }

        await ctx.reply(
          `✅ <b>Warning Issued</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;

      case "mute":
        // Insert mute record
        await query(
          `INSERT INTO moderation_actions (user_id, action, moderator_user_id, reason, duration_minutes, created_at)
           VALUES ($1, 'mute', $2, $3, $4, NOW())`,
          [targetUser.id, user.id, reason, session.duration || null]
        );

        const durationText = session.duration
          ? `${session.duration} minutes`
          : "permanent";

        await auditAdminAction(
          user.alias,
          `Muted User: ${targetUser.alias}`,
          `Duration: ${durationText} | Reason: ${reason}`
        );

        // Notify target user
        if (targetUser.telegram_id) {
          try {
            await ctx.telegram.sendMessage(
              targetUser.telegram_id,
              `🔇 <b>You have been muted</b>\n\n` +
                `Duration: ${durationText}\n` +
                `Reason: ${escapeHtml(reason)}\n\n` +
                `<i>You cannot send messages while muted.</i>`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            logger.warn("Failed to send mute notification", { error });
          }
        }

        await ctx.reply(
          `✅ <b>User Muted</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Duration: ${durationText}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;

      case "kick":
        await issueKick(
          targetUser.id,
          user.id,
          reason
        );

        await auditAdminAction(
          user.alias,
          `Kicked User: ${targetUser.alias}`,
          reason
        );

        await ctx.reply(
          `✅ <b>User Kicked</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;

      case "ban":
        await issueBan(
          targetUser.id,
          user.id,
          reason
        );

        const banDurationText = session.duration
          ? `${session.duration} minutes`
          : "permanent";

        await auditAdminAction(
          user.alias,
          `Banned User: ${targetUser.alias}`,
          `Duration: ${banDurationText} | Reason: ${reason}`
        );

        await ctx.reply(
          `✅ <b>User Banned</b>\n\n` +
            `User: ${escapeHtml(targetUser.alias)}\n` +
            `Duration: ${banDurationText}\n` +
            `Reason: ${escapeHtml(reason)}`,
          { parse_mode: "HTML" }
        );
        break;
    }

    // Clear session
    clearModerationActionSession(user.telegram_id);
  } catch (error) {
    logger.error("Failed to execute Quick Mod action", {
      error,
      action: session.action,
      targetUserId: session.targetUserId,
    });
    await ctx.reply(
      `❌ Failed to ${session.action} user: ${error instanceof Error ? error.message : "Unknown error"}`
    );
  }
}
