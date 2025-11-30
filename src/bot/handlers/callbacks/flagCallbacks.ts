import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger, logModAction } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import { config } from "../../../utils/config";
import {
  getUserById,
  getUserByAlias,
  findSimilarAliases,
} from "../../services/user";
import { issueWarning, issueBan } from "../../services/moderationService";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
  flagWarningSessionsMap,
  flagPreviewMessages,
  deleteFlagPreviewMessage,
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
    if (message.file_data) {
      const fileData =
        typeof message.file_data === "string"
          ? JSON.parse(message.file_data)
          : message.file_data;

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
    const { updateFlagStatus } = await import("../../services/flagService");
    await updateFlagStatus(flagId, "dismissed");

    // Delete preview message if it exists
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, flagId);

    const callbackMessage = ctx.callbackQuery?.message;
    const originalText =
      callbackMessage && "text" in callbackMessage ? callbackMessage.text : "";

    await safeEditMessageText(ctx, originalText + "\n\n✅ <b>Dismissed</b>", {
      parse_mode: "HTML",
    });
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

  try {
    await issueWarning(targetUser.id, user.id, reason);

    // Update flag status
    const { updateFlagStatus } = await import("../../services/flagService");
    await updateFlagStatus(flagId, "resolved");

    // Delete preview message if it exists
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, flagId);

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `⚠️ <b>Warning Issued</b>\n\n` +
          `Reason: ${reason}\n\n` +
          `Please review the rules with /rules`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // User may have blocked bot
    }

    const callbackMessage = ctx.callbackQuery?.message;
    const originalText =
      callbackMessage && "text" in callbackMessage ? callbackMessage.text : "";

    await safeEditMessageText(
      ctx,
      originalText + `\n\n⚠️ <b>Warning issued to ${alias}</b>`,
      { parse_mode: "HTML" }
    );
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

  // Store session for this moderator
  const moderatorId = ctx.from?.id;
  if (moderatorId) {
    flagWarningSessionsMap.set(moderatorId, { alias, flagId });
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
 * Handle ban from flag callback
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

  const reason = "Banned for flagged content";

  try {
    await issueBan(targetUser.id, user.id, reason);

    // Update flag status
    const { updateFlagStatus } = await import("../../services/flagService");
    await updateFlagStatus(flagId, "resolved");

    // Delete preview message if it exists
    const chatId = parseInt(config.adminGroupChatId);
    await deleteFlagPreviewMessage(ctx.telegram, chatId, flagId);

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `🚫 <b>You Have Been Banned</b>\n\n` + `Reason: ${reason}`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore
    }

    const callbackMessage = ctx.callbackQuery?.message;
    const originalText =
      callbackMessage && "text" in callbackMessage ? callbackMessage.text : "";

    await safeEditMessageText(
      ctx,
      originalText + `\n\n🚫 <b>${alias} has been banned</b>`,
      {
        parse_mode: "HTML",
      }
    );
    await safeAnswerCallback(ctx, `✅ ${alias} has been banned`);
    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);
    logger.info(`Flag ${flagId} resolved - ${alias} banned`);
  } catch (error) {
    logger.error("Error banning user from flag", { error });
    await safeAnswerCallback(ctx, "❌ Error issuing ban");
  }
});

/**
 * Handle text messages during flag warning session (custom warning reason input)
 */
flagCallbacks.on("text", async (ctx, next) => {
  const userId = ctx.from?.id;
  const user = ctx.dbUser!;

  // Check for flag warning session
  if (userId && flagWarningSessionsMap.has(userId)) {
    const session = flagWarningSessionsMap.get(userId)!;
    const text = ctx.message.text;

    // Process the warning
    const targetUser = await getUserByAlias(session.alias);
    if (!targetUser) {
      const suggestions = await findSimilarAliases(session.alias);
      let message = `❌ User "${escapeHtml(session.alias)}" not found.`;

      if (suggestions.length > 0) {
        message += `\n\n<b>Did you mean:</b>\n`;
        suggestions.forEach((alias) => {
          message += `• ${escapeHtml(alias)}\n`;
        });
      }

      await ctx.reply(message, { parse_mode: "HTML" });
      flagWarningSessionsMap.delete(userId);
      return;
    }

    try {
      await issueWarning(targetUser.id, user.id, text);

      // Update flag status
      const { updateFlagStatus } = await import("../../services/flagService");
      await updateFlagStatus(session.flagId, "resolved");

      // Delete preview message if it exists
      const chatId = parseInt(config.adminGroupChatId);
      await deleteFlagPreviewMessage(ctx.telegram, chatId, session.flagId);

      // Notify target
      try {
        await ctx.telegram.sendMessage(
          targetUser.telegram_id,
          `⚠️ <b>Warning Issued</b>\n\n` +
            `Reason: ${text}\n\n` +
            `Please review the rules with /rules`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        // User may have blocked bot
      }

      await ctx.reply(
        `✅ <b>Warning Issued</b>\n\n` +
          `User: ${session.alias}\n` +
          `Reason: ${text}\n` +
          `Flag #${session.flagId} resolved.`,
        { parse_mode: "HTML" }
      );

      logModAction(user.telegram_id, targetUser.telegram_id, "warn", text);
      logger.info(
        `Flag ${session.flagId} resolved - custom warning issued to ${session.alias}`
      );

      // Clean up session
      flagWarningSessionsMap.delete(userId);
    } catch (error) {
      logger.error("Error issuing custom warning from flag", { error });
      await ctx.reply("❌ Error issuing warning. Please try again.");
    }

    return; // Don't pass to next handler
  }

  // No active session, pass to next handler
  return next();
});
