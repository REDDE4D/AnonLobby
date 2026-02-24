/**
 * Flag Warning Actions
 * Handles warning users from flagged content
 */

import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger, logModAction } from "../../../../utils/logger";
import { escapeHtml } from "../../../../utils/telegram";
import { config } from "../../../../utils/config";
import { getUserById } from "../../../services/user";
import { issueWarning, getUserWarnings } from "../../../services/moderationService";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
  flagWarningSessionsMap,
  deleteFlagPreviewMessage,
} from "../shared/helpers";
import {
  sendWarningNotification,
  sendWarningLobbyNotification,
} from "../../../services/moderationNotificationService";

export const flagWarnActions = new Composer<BotContext>();

/**
 * Handle flag warn menu - shows options for warning from flag
 * Format: flag_warn_menu:userId:flagId
 */
flagWarnActions.action(/^flag_warn_menu:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can perform moderation actions from flags
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized flag warn menu attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
      flagId,
    });
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  try {
    // Update the original flag message to show warn menu is active
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "text" in callbackMessage) {
      try {
        await safeEditMessageText(
          ctx,
          callbackMessage.text + `\n\n⏳ <b>Warning menu opened...</b>\n` +
            `Moderator: @${ctx.from?.username || ctx.from?.id}`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.warn("Failed to update flag message during warn menu", {
          error: e instanceof Error ? e.message : e,
          flagId,
        });
      }
    }

    // Show warning options menu
    const { Markup } = await import("telegraf");
    await safeAnswerCallback(ctx);

    interface SendOptions {
      parse_mode: "HTML";
      message_thread_id?: number;
      reply_markup?: any;
    }

    const sendOptions: SendOptions = {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("⚠️ Auto Warn", `flag_warn_auto:${userId}:${flagId}`)],
        [Markup.button.callback("✏️ Custom Warn", `flag_warn_custom:${userId}:${flagId}`)],
        [Markup.button.callback("❌ Cancel", `flag_warn_cancel:${flagId}`)]
      ]).reply_markup
    };

    if (callbackMessage && "message_thread_id" in callbackMessage) {
      sendOptions.message_thread_id = callbackMessage.message_thread_id;
    }

    await ctx.telegram.sendMessage(
      ctx.chat!.id,
      `⚠️ <b>Warn User: ${escapeHtml(alias)}</b>\n\n` +
        `<b>Choose warning type:</b>\n` +
        `• <b>Auto Warn:</b> Use default reason "Content flagged as inappropriate"\n` +
        `• <b>Custom Warn:</b> Provide your own reason`,
      sendOptions
    );
  } catch (error) {
    logger.error("Error showing flag warn menu", { error, userId, flagId });
    await safeAnswerCallback(ctx, "❌ Error showing warn menu");
  }
});

/**
 * Handle auto warn from flag menu
 * Format: flag_warn_auto:userId:flagId
 */
flagWarnActions.action(/^flag_warn_auto:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";
  const reason = "Content flagged as inappropriate";

  // Delete the warn menu message
  const callbackMessage = ctx.callbackQuery?.message;
  if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
    try {
      await ctx.telegram.deleteMessage(
        callbackMessage.chat.id,
        callbackMessage.message_id
      );
    } catch (e) {
      logger.debug("Failed to delete warn menu message", { error: e });
    }
  }

  // Answer callback immediately
  await safeAnswerCallback(ctx, "⏳ Processing...");

  try {
    const chatId = parseInt(config.adminGroupChatId);
    const result = await issueWarning(targetUser.id, user.id, reason);
    const warningCount = await getUserWarnings(targetUser.id);

    // Update flag status
    const { updateFlagStatus } = await import("../../../services/flagService");
    await updateFlagStatus(flagId, "resolved");

    // Delete preview message if it exists
    await deleteFlagPreviewMessage(ctx.telegram, chatId, flagId);

    // Delete flagged message from all recipients (fire-and-forget)
    const { enqueueFlaggedMessageDeletion } = await import("../../../services/flagService");
    enqueueFlaggedMessageDeletion(flagId, user.id, user.alias || "Moderator", reason)
      .catch(err => logger.error("Flag message deletion failed", { err, flagId }));

    // Notify target user using unified notification system
    await sendWarningNotification(
      ctx.telegram,
      targetUser,
      user,
      reason,
      result.warning.id,
      result.autoBanned
    );

    // Send notification to lobby using unified notification system
    await sendWarningLobbyNotification(
      alias,
      user,
      reason,
      warningCount.length,
      result.autoBanned
    );

    // Log success
    logger.info(`Flag ${flagId} resolved - auto warning issued to ${alias}`);

    await safeAnswerCallback(ctx, `✅ Warning issued to ${alias}`);
    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);
  } catch (error) {
    logger.error("Error issuing auto warning from flag", { error });
    await safeAnswerCallback(ctx, "❌ Error issuing warning");
  }
});

/**
 * Handle custom warn from flag menu
 * Format: flag_warn_custom:userId:flagId
 */
flagWarnActions.action(/^flag_warn_custom:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Store session for this moderator
  const moderatorId = ctx.from?.id;
  const notificationMessageId = ctx.callbackQuery?.message?.message_id;
  if (moderatorId) {
    flagWarningSessionsMap.set(moderatorId, {
      alias,
      flagId,
      notificationMessageId
    });
  }

  // Update the warn menu message to show custom input prompt
  const { Markup } = await import("telegraf");
  await safeEditMessageText(
    ctx,
    `✏️ <b>Custom Warning for ${escapeHtml(alias)}</b>\n\n` +
      `Please type your custom warning reason in this chat.`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("❌ Cancel", `warn_custom_cancel_flag:${moderatorId}`)]
      ]).reply_markup
    }
  );

  await safeAnswerCallback(ctx, "✏️ Type custom warning reason");
});

/**
 * Handle cancel warn menu
 * Format: flag_warn_cancel:flagId
 */
flagWarnActions.action(/^flag_warn_cancel:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  try {
    // Delete the warn menu message
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
      try {
        await ctx.telegram.deleteMessage(
          callbackMessage.chat.id,
          callbackMessage.message_id
        );
      } catch (e) {
        logger.debug("Failed to delete warn menu message", { error: e });
      }
    }

    await safeAnswerCallback(ctx, "❌ Warning cancelled");
    logger.info(`Flag warn menu cancelled for flag ${flagId} by ${user.alias}`);
  } catch (error) {
    logger.error("Error cancelling flag warn menu", { error, flagId });
    await safeAnswerCallback(ctx, "❌ Error cancelling");
  }
});

/**
 * Handle warn from flag callback (DEPRECATED - kept for backward compatibility)
 */
flagWarnActions.action(/^warn_from_flag:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can perform moderation actions from flags
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized moderation from flag attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
      flagId,
    });
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";
  const reason = "Content flagged as inappropriate";

  // Update the message to show processing status
  const callbackMessage = ctx.callbackQuery?.message;
  if (callbackMessage && "text" in callbackMessage) {
    try {
      await safeEditMessageText(
        ctx,
        callbackMessage.text + `\n\n⏳ <b>Processing warning...</b>\n` +
          `Moderator: @${ctx.from?.username || ctx.from?.id}`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      logger.warn("Failed to update flag message during warning", {
        error: e instanceof Error ? e.message : e,
        flagId,
      });
    }
  }

  // Answer callback immediately to show responsiveness
  await safeAnswerCallback(ctx, "⏳ Processing...");

  try {
    const chatId = parseInt(config.adminGroupChatId);
    const result = await issueWarning(targetUser.id, user.id, reason);
    const warningCount = await getUserWarnings(targetUser.id);

    // Update flag status
    const { updateFlagStatus } = await import("../../../services/flagService");
    await updateFlagStatus(flagId, "resolved");

    // Delete preview message if it exists
    await deleteFlagPreviewMessage(ctx.telegram, chatId, flagId);

    // Delete flagged message from all recipients (fire-and-forget)
    const { enqueueFlaggedMessageDeletion } = await import("../../../services/flagService");
    enqueueFlaggedMessageDeletion(flagId, user.id, user.alias || "Moderator", reason)
      .catch(err => logger.error("Flag message deletion failed", { err, flagId }));

    // Notify target user using unified notification system
    await sendWarningNotification(
      ctx.telegram,
      targetUser,
      user,
      reason,
      result.warning.id,
      result.autoBanned
    );

    // Send notification to lobby using unified notification system
    await sendWarningLobbyNotification(
      alias,
      user,
      reason,
      warningCount.length,
      result.autoBanned
    );

    // Update the notification message instead of deleting it
    const cbMessage = ctx.callbackQuery?.message;
    if (cbMessage && "message_id" in cbMessage) {
      try {
        const { getFlagById } = await import("../../../services/flagService");

        const flag = await getFlagById(flagId);
        const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;

        await ctx.telegram.editMessageText(
          chatId,
          cbMessage.message_id,
          undefined,
          `⚠️ <b>Flag Resolved - Warning Issued</b>\n\n` +
            `<b>Flag ID:</b> #${flagId}\n` +
            `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${escapeHtml(alias)}\n` +
            `<b>Flag Reason:</b> ${escapeHtml(flag?.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Warning issued\n` +
            `<b>Warning Reason:</b> ${escapeHtml(reason)}\n` +
            `<b>Warnings:</b> ${warningCount.length}/3\n` +
            `<b>Moderator:</b> @${ctx.from?.username || ctx.from?.id}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}` +
            (result.autoBanned ? `\n\n🚫 <b>User was auto-banned for 24 hours for accumulating 3 warnings</b>` : ``),
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${cbMessage.message_id} for flag ${flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    await safeAnswerCallback(ctx, `✅ Warning issued to ${alias}`);
    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);
    logger.info(`Flag ${flagId} resolved - warning issued to ${alias}`);
  } catch (error) {
    logger.error("Error issuing warning from flag", { error });
    await safeAnswerCallback(ctx, "❌ Error issuing warning");
  }
});

/**
 * Handle custom warning from flag callback (DEPRECATED - kept for backward compatibility)
 * Use flag_warn_menu flow instead
 */
flagWarnActions.action(/^warn_custom_flag:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can perform moderation actions from flags
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized moderation from flag attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
      flagId,
    });
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Store session for this moderator including notification message ID
  const moderatorId = ctx.from?.id;
  const notificationMessageId = ctx.callbackQuery?.message?.message_id;
  if (moderatorId) {
    flagWarningSessionsMap.set(moderatorId, {
      alias,
      flagId,
      notificationMessageId
    });
  }

  await safeAnswerCallback(ctx, "✏️ Send warning reason as your next message");

  // Send instruction message with cancel button
  interface SendOptions {
    parse_mode: "HTML";
    message_thread_id?: number;
    reply_markup?: any;
  }

  const { Markup } = await import("telegraf");
  const sendOptions: SendOptions = {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [Markup.button.callback("❌ Cancel", `warn_custom_cancel_flag:${moderatorId}`)]
    ]).reply_markup
  };
  const callbackMessage = ctx.callbackQuery?.message;
  if (callbackMessage && "message_thread_id" in callbackMessage) {
    sendOptions.message_thread_id = callbackMessage.message_thread_id;
  }

  await ctx.telegram.sendMessage(
    ctx.chat!.id,
    `⚠️ <b>Custom Warning for ${escapeHtml(alias)}</b>\n\n` +
      `Please send the warning reason as your next message.`,
    sendOptions
  );
});

/**
 * Handle cancel custom warning from flag callback
 */
flagWarnActions.action(/^warn_custom_cancel_flag:(\d+)$/, async (ctx) => {
  const moderatorId = parseInt(ctx.match[1], 10);
  const currentUserId = ctx.from?.id;

  // Verify the user canceling is the one who initiated the warning
  if (currentUserId !== moderatorId) {
    await safeAnswerCallback(ctx, "❌ This is not your session");
    return;
  }

  // Clear the session
  if (flagWarningSessionsMap.has(moderatorId)) {
    flagWarningSessionsMap.delete(moderatorId);
    await safeAnswerCallback(ctx, "✅ Custom warning cancelled");

    // Edit the message to show it was cancelled
    await safeEditMessageText(
      ctx,
      "❌ <b>Custom Warning Cancelled</b>\n\nNo action taken.",
      { parse_mode: "HTML" }
    );
  } else {
    await safeAnswerCallback(ctx, "⚠️ No active warning session found");
  }
});
