import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger, logModAction } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import { config } from "../../../utils/config";
import { getUserById } from "../../services/user";
import { issueWarning, getUserWarnings } from "../../services/moderationService";
import { getFileDataForMessage } from "../../services/mediaService";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
  flagWarningSessionsMap,
  flagBanSessionsMap,
  flagPreviewMessages,
  deleteFlagPreviewMessage,
  sendLobbyNotification,
} from "./shared/helpers";

export const flagCallbacks = new Composer<BotContext>();

/**
 * Handle view flag callback - displays the flagged content to moderators
 */
flagCallbacks.action(/^view_flag:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin/Mod only");
    return;
  }

  try {
    const { getFlagById } = await import("../../services/flagService");
    const { getMessageById } = await import("../../services/mediaService");
    const { getUserById } = await import("../../services/user");

    const flag = await getFlagById(flagId);
    if (!flag) {
      await safeAnswerCallback(ctx, "❌ Flag not found");
      return;
    }

    const message = await getMessageById(flag.message_id);
    if (!message) {
      await safeAnswerCallback(ctx, "❌ Flagged message not found");
      return;
    }

    const sender = await getUserById(message.sender_user_id);
    const flagger = await getUserById(flag.flagged_by_user_id);

    // Build header with flag details
    let header = `📋 <b>Flagged Content</b>\n\n`;
    header += `<b>Flag ID:</b> #${flag.id}\n`;
    header += `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n`;
    header += `<b>Sender:</b> ${escapeHtml(sender?.alias || "Unknown")}\n`;
    header += `<b>Type:</b> ${message.type}\n`;
    header += `<b>Date:</b> ${new Date(message.created_at).toLocaleString()}\n`;
    header += `<b>Reason:</b> ${escapeHtml(
      flag.reason || "No reason provided"
    )}`;

    interface SendOptions {
      parse_mode: "HTML";
      message_thread_id?: number;
    }

    const sendOptions: SendOptions = { parse_mode: "HTML" };
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_thread_id" in callbackMessage) {
      sendOptions.message_thread_id = callbackMessage.message_thread_id;
    }

    // If it's a text message, send as text
    if (message.type === "text") {
      const fullMessage =
        header + `\n\n<b>Message:</b>\n${message.caption || "No text"}`;
      await ctx.telegram.sendMessage(ctx.chat!.id, fullMessage, sendOptions);
      await safeAnswerCallback(ctx, "✅ Content displayed");
      return;
    }

    // For media messages, send the actual media file
    const fileData = await getFileDataForMessage(message);
    if (fileData) {
      const fileId = fileData.file_id;
      if (!fileId) {
        await ctx.telegram.sendMessage(
          ctx.chat!.id,
          header + `\n\n<i>Media file not available</i>`,
          sendOptions
        );
        await safeAnswerCallback(ctx, "⚠️ Media file not found");
        return;
      }

      // Add caption to the media
      const caption =
        header +
        (message.caption ? `\n\n<b>Caption:</b>\n${message.caption}` : "");

      interface MediaOptions {
        caption: string;
        parse_mode: "HTML";
        message_thread_id?: number;
      }

      const mediaOptions: MediaOptions = { caption, parse_mode: "HTML" };
      if (callbackMessage && "message_thread_id" in callbackMessage) {
        mediaOptions.message_thread_id = callbackMessage.message_thread_id;
      }

      // Send the appropriate media type
      try {
        let sentMessage;
        switch (message.type) {
          case "photo":
            sentMessage = await ctx.telegram.sendPhoto(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "video":
            sentMessage = await ctx.telegram.sendVideo(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "document":
            sentMessage = await ctx.telegram.sendDocument(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "audio":
            sentMessage = await ctx.telegram.sendAudio(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "voice":
            sentMessage = await ctx.telegram.sendVoice(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "animation":
            sentMessage = await ctx.telegram.sendAnimation(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "video_note":
            sentMessage = await ctx.telegram.sendVideoNote(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          default:
            sentMessage = await ctx.telegram.sendMessage(
              ctx.chat!.id,
              header + `\n\n<i>Unsupported media type: ${message.type}</i>`,
              sendOptions
            );
        }

        // Store the preview message ID for later cleanup
        if (sentMessage) {
          const existingMessages = flagPreviewMessages.get(flagId) || [];
          existingMessages.push(sentMessage.message_id);
          flagPreviewMessages.set(flagId, existingMessages);
        }

        await safeAnswerCallback(ctx, "✅ Content displayed");
      } catch (error) {
        logger.error("Failed to send media file", {
          error,
          messageType: message.type,
        });
        await ctx.telegram.sendMessage(
          ctx.chat!.id,
          header + `\n\n<i>Failed to load media file</i>`,
          sendOptions
        );
        await safeAnswerCallback(ctx, "⚠️ Failed to load media");
      }
    } else {
      // No file data available
      await ctx.telegram.sendMessage(
        ctx.chat!.id,
        header + `\n\n<i>No media file data available</i>`,
        sendOptions
      );
      await safeAnswerCallback(ctx, "⚠️ No media data");
    }
  } catch (error) {
    logger.error("Error viewing flag content", { error, flagId });
    await safeAnswerCallback(ctx, "❌ Error viewing content");
  }
});

/**
 * Handle dismiss flag callback
 */
flagCallbacks.action(/^dismiss_flag:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin/Mod only");
    return;
  }

  try {
    const { updateFlagStatus, getFlagById } = await import("../../services/flagService");
    const { getMessageById } = await import("../../services/mediaService");
    const { getUserById } = await import("../../services/user");

    // Get flag details for the updated message
    const flag = await getFlagById(flagId);
    if (!flag) {
      await safeAnswerCallback(ctx, "❌ Flag not found");
      return;
    }

    const message = await getMessageById(flag.message_id);
    const sender = message ? await getUserById(message.sender_user_id) : null;
    const flagger = await getUserById(flag.flagged_by_user_id);

    await updateFlagStatus(flagId, "dismissed");

    // Delete preview message if it exists
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, flagId);

    // Update the notification message instead of deleting it
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_id" in callbackMessage) {
      try {
        await ctx.telegram.editMessageText(
          chatId,
          callbackMessage.message_id,
          undefined,
          `✅ <b>Flag Dismissed</b>\n\n` +
            `<b>Flag ID:</b> #${flag.id}\n` +
            `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${escapeHtml(sender?.alias || "Unknown")}\n` +
            `<b>Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Dismissed\n` +
            `<b>Dismissed by:</b> @${ctx.from?.username || ctx.from?.id}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`,
          { parse_mode: "HTML" }
        );
        logger.info(`Updated flag notification message ${callbackMessage.message_id} for flag ${flagId}`);
      } catch (error) {
        logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
      }
    }

    await safeAnswerCallback(ctx, "✅ Flag dismissed");
    logger.info(`Flag ${flagId} dismissed by ${user.alias}`);
  } catch (error) {
    logger.error("Error dismissing flag", { error, flagId });
    await safeAnswerCallback(ctx, "❌ Error dismissing flag");
  }
});

/**
 * Handle warn from flag callback
 */
flagCallbacks.action(/^warn_from_flag:(\d+):(\d+)$/, async (ctx) => {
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
    const { updateFlagStatus } = await import("../../services/flagService");
    await updateFlagStatus(flagId, "resolved");

    // Delete preview message if it exists
    await deleteFlagPreviewMessage(ctx.telegram, chatId, flagId);

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `⚠️ <b>Warning Issued</b>\n\n` +
          `Reason: ${reason}\n\n` +
          `Warnings: ${warningCount.length}/3\n\n` +
          (result.autoBanned
            ? `🚫 You have been automatically banned for 24 hours for accumulating 3 warnings. You may return after the ban expires.\n\n`
            : ``) +
          `Please review the rules with /rules`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // User may have blocked bot
    }

    // Send notification to lobby
    const { getRankEmoji } = await import("../../services/rankService");
    const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
    const moderatorDisplayName = `${moderatorRankEmoji} ${user.alias || "Moderator"}`;

    await sendLobbyNotification(
      `⚠️ <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Action: Warning issued\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Warnings: ${warningCount.length}/3\n` +
        `Moderator: ${escapeHtml(moderatorDisplayName)}` +
        (result.autoBanned
          ? `\n\n🚫 User was automatically banned for 24 hours for accumulating 3 warnings.`
          : ``),
      user.id,
      user.alias || "Moderator"
    );

    // Update the notification message instead of deleting it
    const callbackMessage = ctx.callbackQuery?.message;
    if (callbackMessage && "message_id" in callbackMessage) {
      try {
        const { getFlagById } = await import("../../services/flagService");

        const flag = await getFlagById(flagId);
        const flagger = flag ? await getUserById(flag.flagged_by_user_id) : null;

        await ctx.telegram.editMessageText(
          chatId,
          callbackMessage.message_id,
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
        logger.info(`Updated flag notification message ${callbackMessage.message_id} for flag ${flagId}`);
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
 * Handle custom warning from flag callback (asks for reason)
 */
flagCallbacks.action(/^warn_custom_flag:(\d+):(\d+)$/, async (ctx) => {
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
flagCallbacks.action(/^warn_custom_cancel_flag:(\d+)$/, async (ctx) => {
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

/**
 * Handle ban from flag callback (asks for reason)
 */
flagCallbacks.action(/^ban_from_flag:(\d+):(\d+)$/, async (ctx) => {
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

  const { Markup } = await import("telegraf");
  const sendOptions: SendOptions = {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [Markup.button.callback("❌ Cancel", `ban_custom_cancel_flag:${moderatorId}`)]
    ]).reply_markup
  };
  const callbackMessage = ctx.callbackQuery?.message;
  if (callbackMessage && "message_thread_id" in callbackMessage) {
    sendOptions.message_thread_id = callbackMessage.message_thread_id;
  }

  await ctx.telegram.sendMessage(
    ctx.chat!.id,
    `🚫 <b>Ban ${escapeHtml(alias)}</b>\n\n` +
      `Please send the ban reason as your next message.`,
    sendOptions
  );
});

/**
 * Handle cancel ban from flag callback
 */
flagCallbacks.action(/^ban_custom_cancel_flag:(\d+)$/, async (ctx) => {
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
