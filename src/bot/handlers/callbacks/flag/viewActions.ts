// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Flag View Actions
 * Handles viewing and dismissing flagged content
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { escapeHtml } from "../../../../utils/telegram";
import * as dynamicSettings from '../../../../utils/dynamicSettings';
import { getFileDataForMessage } from "../../../services/mediaService";
import {
  safeAnswerCallback,
  flagPreviewMessages,
  deleteFlagPreviewMessage,
} from "../shared/helpers";
import { editNotificationInStaffPrivateChats } from "../../../../utils/notificationRouting";

export const flagViewActions = new Composer<BotContext>();

/**
 * Handle view flag callback - displays the flagged content to moderators
 */
flagViewActions.callbackQuery(/^view_flag:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin/Mod only");
    return;
  }

  try {
    const { getFlagById } = await import("../../../services/flagService");
    const { getMessageById } = await import("../../../services/mediaService");
    const { getUserById } = await import("../../../services/user");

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
      await ctx.api.sendMessage(ctx.chat!.id, fullMessage, sendOptions);
      await safeAnswerCallback(ctx, "✅ Content displayed");
      return;
    }

    // For media messages, send the actual media file
    const fileData = await getFileDataForMessage(message);
    if (fileData) {
      const fileId = fileData.file_id;
      if (!fileId) {
        await ctx.api.sendMessage(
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
            sentMessage = await ctx.api.sendPhoto(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "video":
            sentMessage = await ctx.api.sendVideo(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "document":
            sentMessage = await ctx.api.sendDocument(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "audio":
            sentMessage = await ctx.api.sendAudio(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "voice":
            sentMessage = await ctx.api.sendVoice(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "animation":
            sentMessage = await ctx.api.sendAnimation(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "video_note":
            sentMessage = await ctx.api.sendVideoNote(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          default:
            sentMessage = await ctx.api.sendMessage(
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
        await ctx.api.sendMessage(
          ctx.chat!.id,
          header + `\n\n<i>Failed to load media file</i>`,
          sendOptions
        );
        await safeAnswerCallback(ctx, "⚠️ Failed to load media");
      }
    } else {
      // No file data available
      await ctx.api.sendMessage(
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
flagViewActions.callbackQuery(/^dismiss_flag:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin/Mod only");
    return;
  }

  try {
    const { updateFlagStatus, getFlagById } = await import("../../../services/flagService");
    const { getMessageById } = await import("../../../services/mediaService");
    const { getUserById } = await import("../../../services/user");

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

    const dismissedText =
      `✅ <b>Flag Dismissed</b>\n\n` +
      `<b>Flag ID:</b> #${flag.id}\n` +
      `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n` +
      `<b>Sender:</b> ${escapeHtml(sender?.alias || "Unknown")}\n` +
      `<b>Reason:</b> ${escapeHtml(flag.reason || "No reason provided")}\n\n` +
      `<b>Action:</b> Dismissed\n` +
      `<b>Dismissed by:</b> @${ctx.from?.username || ctx.from?.id}\n` +
      `<b>Date:</b> ${new Date().toLocaleString()}`;

    // Delete preview message if it exists
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    const chatId = adminGroupChatId ? parseInt(adminGroupChatId, 10) : null;
    if (chatId) {
      await deleteFlagPreviewMessage(ctx.api, chatId, flagId);

      // Update the notification message instead of deleting it
      const callbackMessage = ctx.callbackQuery?.message;
      if (callbackMessage && "message_id" in callbackMessage) {
        try {
          await ctx.api.editMessageText(
            chatId,
            callbackMessage.message_id,
            dismissedText,
            { parse_mode: "HTML" }
          );
          logger.info(`Updated flag notification message ${callbackMessage.message_id} for flag ${flagId}`);
        } catch (error) {
          logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
        }
      }
    }

    // Update flag notification in all staff private topics
    editNotificationInStaffPrivateChats(ctx.api, "flag", flagId, dismissedText).catch((err) => {
      logger.error("Failed to edit staff flag notifications", { error: err });
    });

    await safeAnswerCallback(ctx, "✅ Flag dismissed");
    logger.info(`Flag ${flagId} dismissed by ${user.alias}`);
  } catch (error) {
    logger.error("Error dismissing flag", { error, flagId });
    await safeAnswerCallback(ctx, "❌ Error dismissing flag");
  }
});
