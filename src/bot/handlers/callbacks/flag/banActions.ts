// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Flag Ban Actions
 * Handles banning users from flagged content
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger, logModAction } from "../../../../utils/logger";
import { escapeHtml } from "../../../../utils/telegram";
import * as dynamicSettings from '../../../../utils/dynamicSettings';
import { getUserById } from "../../../services/user";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
  flagBanSessionsMap,
  deleteFlagPreviewMessage,
} from "../shared/helpers";
import { editNotificationInStaffPrivateChats } from "../../../../utils/notificationRouting";

export const flagBanActions = new Composer<BotContext>();

/**
 * Handle flag ban menu - shows options for banning from flag
 * Format: flag_ban_menu:userId:flagId
 */
flagBanActions.callbackQuery(/^flag_ban_menu:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can perform moderation actions from flags
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized flag ban menu attempt", {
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
    // Update the original flag message to show ban menu is active
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "text" in callbackMessage) {
      try {
        await safeEditMessageText(
          ctx,
          callbackMessage.text + `\n\n⏳ <b>Ban menu opened...</b>\n` +
            `Moderator: @${ctx.from?.username || ctx.from?.id}`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.warn("Failed to update flag message during ban menu", {
          error: e instanceof Error ? e.message : e,
          flagId,
        });
      }
    }

    // Show ban options menu
    const { InlineKeyboard } = await import("grammy");
    await safeAnswerCallback(ctx);

    interface SendOptions {
      parse_mode: "HTML";
      message_thread_id?: number;
      reply_markup?: any;
    }

    const sendOptions: SendOptions = {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("🚫 Auto Ban", `flag_ban_auto:${userId}:${flagId}`).style("danger")
        .row()
        .text("✏️ Custom Ban", `flag_ban_custom:${userId}:${flagId}`).style("danger")
        .row()
        .text("❌ Cancel", `flag_ban_cancel:${flagId}`)
    };

    if (callbackMessage && "message_thread_id" in callbackMessage) {
      sendOptions.message_thread_id = callbackMessage.message_thread_id;
    }

    await ctx.api.sendMessage(
      ctx.chat!.id,
      `🚫 <b>Ban User: ${escapeHtml(alias)}</b>\n\n` +
        `<b>Choose ban type:</b>\n` +
        `• <b>Auto Ban:</b> Use default reason "Content flagged as inappropriate - banned"\n` +
        `• <b>Custom Ban:</b> Provide your own reason`,
      sendOptions
    );
  } catch (error) {
    logger.error("Error showing flag ban menu", { error, userId, flagId });
    await safeAnswerCallback(ctx, "❌ Error showing ban menu");
  }
});

/**
 * Handle auto ban from flag menu
 * Format: flag_ban_auto:userId:flagId
 */
flagBanActions.callbackQuery(/^flag_ban_auto:(\d+):(\d+)$/, async (ctx) => {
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
  const reason = "Content flagged as inappropriate - banned";

  // Delete the ban menu message
  const callbackMessage = ctx.callbackQuery?.message;
  if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
    try {
      await ctx.api.deleteMessage(
        callbackMessage.chat.id,
        callbackMessage.message_id
      );
    } catch (e) {
      logger.debug("Failed to delete ban menu message", { error: e });
    }
  }

  // Answer callback immediately
  await safeAnswerCallback(ctx, "⏳ Processing...");

  try {
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    const chatId = adminGroupChatId ? parseInt(adminGroupChatId, 10) : null;
    const { executeBan } = await import("../../../services/moderationService");

    // Load flag data first to get message_id for evidence capture
    const { updateFlagStatus, enqueueFlaggedMessageDeletion, getFlagById } = await import("../../../services/flagService");
    const flag = await getFlagById(flagId);

    const ban = await executeBan(targetUser.id, reason, user.id);

    // Capture evidence before message deletion
    const { captureEvidence } = await import("../../../services/evidenceService");
    await captureEvidence({ banId: ban.id, flagId, messageId: flag?.message_id });

    // Update flag status
    await updateFlagStatus(flagId, "resolved");

    // Delete preview message if it exists
    if (chatId) {
      await deleteFlagPreviewMessage(ctx.api, chatId, flagId);
    }

    // Delete flagged message from all recipients (fire-and-forget)
    enqueueFlaggedMessageDeletion(flagId, user.id, user.alias || "Moderator", reason)
      .catch(err => logger.error("Flag message deletion failed", { err, flagId }));

    // Notify target user using unified notification system
    const { sendBanNotification, sendBanLobbyNotification } = await import("../../../services/moderationNotificationService");
    await sendBanNotification(
      ctx.api,
      targetUser,
      user,
      reason
    );

    // Send notification to lobby using unified notification system
    await sendBanLobbyNotification(
      alias,
      user,
      reason
    );

    // Update flag notification in all staff private topics
    const resolvedText =
      `🚫 <b>Flag Resolved - User Banned</b>\n\n` +
      `<b>Flag ID:</b> #${flagId}\n` +
      `<b>Sender:</b> ${escapeHtml(alias)}\n\n` +
      `<b>Action:</b> Banned\n` +
      `<b>Ban Reason:</b> ${escapeHtml(reason)}\n` +
      `<b>Moderator:</b> @${ctx.from?.username || ctx.from?.id}\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}`;

    editNotificationInStaffPrivateChats(ctx.api, "flag", flagId, resolvedText).catch((err) => {
      logger.error("Failed to edit staff flag notifications", { error: err });
    });

    await safeAnswerCallback(ctx, `✅ User banned: ${alias}`);
    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);
    logger.info(`Flag ${flagId} resolved - auto ban issued to ${alias}`);
  } catch (error) {
    logger.error("Error issuing auto ban from flag", { error });
    await safeAnswerCallback(ctx, "❌ Error issuing ban");
  }
});

/**
 * Handle custom ban from flag menu
 * Format: flag_ban_custom:userId:flagId
 */
flagBanActions.callbackQuery(/^flag_ban_custom:(\d+):(\d+)$/, async (ctx) => {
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
    flagBanSessionsMap.set(moderatorId, {
      alias,
      userId: targetUser.id,
      flagId,
      notificationMessageId
    });
  }

  // Update the ban menu message to show custom input prompt
  const { InlineKeyboard } = await import("grammy");
  await safeEditMessageText(
    ctx,
    `✏️ <b>Custom Ban for ${escapeHtml(alias)}</b>\n\n` +
      `Please type your custom ban reason in this chat.`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("❌ Cancel", `ban_custom_cancel_flag:${moderatorId}`)
    }
  );

  await safeAnswerCallback(ctx, "✏️ Type custom ban reason");
});

/**
 * Handle cancel ban menu
 * Format: flag_ban_cancel:flagId
 */
flagBanActions.callbackQuery(/^flag_ban_cancel:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized");
    return;
  }

  try {
    // Delete the ban menu message
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_id" in callbackMessage && "chat" in callbackMessage) {
      try {
        await ctx.api.deleteMessage(
          callbackMessage.chat.id,
          callbackMessage.message_id
        );
      } catch (e) {
        logger.debug("Failed to delete ban menu message", { error: e });
      }
    }

    await safeAnswerCallback(ctx, "❌ Ban cancelled");
    logger.info(`Flag ban menu cancelled for flag ${flagId} by ${user.alias}`);
  } catch (error) {
    logger.error("Error cancelling flag ban menu", { error, flagId });
    await safeAnswerCallback(ctx, "❌ Error cancelling");
  }
});

/**
 * Handle ban from flag callback (DEPRECATED - kept for backward compatibility)
 * Use flag_ban_menu flow instead
 */
flagBanActions.callbackQuery(/^ban_from_flag:(\d+):(\d+)$/, async (ctx) => {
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
    flagBanSessionsMap.set(moderatorId, {
      alias,
      userId,
      flagId,
      notificationMessageId
    });
  }

  await safeAnswerCallback(ctx, "✏️ Send ban reason as your next message");

  // Send instruction message with cancel button
  interface SendOptions {
    parse_mode: "HTML";
    message_thread_id?: number;
    reply_markup?: any;
  }

  const { InlineKeyboard } = await import("grammy");
  const sendOptions: SendOptions = {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard()
      .text("❌ Cancel", `ban_custom_cancel_flag:${moderatorId}`)
  };
  const callbackMessage = ctx.callbackQuery?.message;
  if (callbackMessage && "message_thread_id" in callbackMessage) {
    sendOptions.message_thread_id = callbackMessage.message_thread_id;
  }

  await ctx.api.sendMessage(
    ctx.chat!.id,
    `🚫 <b>Ban ${escapeHtml(alias)}</b>\n\n` +
      `Please send the ban reason as your next message.`,
    sendOptions
  );
});

/**
 * Handle cancel ban from flag callback
 */
flagBanActions.callbackQuery(/^ban_custom_cancel_flag:(\d+)$/, async (ctx) => {
  const moderatorId = parseInt(ctx.match[1], 10);
  const currentUserId = ctx.from?.id;

  // Verify the user canceling is the one who initiated the ban
  if (currentUserId !== moderatorId) {
    await safeAnswerCallback(ctx, "❌ This is not your session");
    return;
  }

  // Clear the session
  if (flagBanSessionsMap.has(moderatorId)) {
    flagBanSessionsMap.delete(moderatorId);
    await safeAnswerCallback(ctx, "✅ Ban cancelled");

    // Edit the message to show it was cancelled
    await safeEditMessageText(
      ctx,
      "❌ <b>Ban Cancelled</b>\n\nNo action taken.",
      { parse_mode: "HTML" }
    );
  } else {
    await safeAnswerCallback(ctx, "⚠️ No active ban session found");
  }
});
