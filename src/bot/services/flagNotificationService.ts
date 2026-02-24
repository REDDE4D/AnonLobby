/**
 * Flag Notification Service
 *
 * Sends flag notifications to admin group with action buttons
 */

import { Telegram, Markup } from "telegraf";
import { logger } from "../../utils/logger";
import { config } from "../../utils/config";
import { escapeHtml } from "../../utils/telegram";
import { getMessageById } from "./mediaService";
import { getUserById } from "./user";
import { saveTopicMessage } from "../../db";
import { updateFlagNotificationMessageId } from "./flagService";
import {
  formatNotificationHeader,
  formatFooter,
  formatTimestamp,
  NotificationTypes,
  FieldEmojis,
} from "../../utils/notificationFormatting";
import { emitFlagCreated, systemSource } from "../../events";

interface FlagRecord {
  id: number;
  message_id: number;
  flagged_by_user_id: number;
  reason?: string;
  status: string;
  created_at: Date;
}

/**
 * Send flag notification to admin group with action buttons
 */
export async function sendFlagNotification(
  telegram: Telegram,
  flag: FlagRecord,
  messageId: number,
  flaggerAlias: string,
  reason?: string
): Promise<void> {
  try {
    const message = await getMessageById(messageId);
    if (!message) {
      logger.warn(`Message ${messageId} not found for flag ${flag.id}`);
      return;
    }

    const sender = await getUserById(message.sender_user_id);
    if (!sender) {
      logger.warn(
        `Sender ${message.sender_user_id} not found for flag ${flag.id}`
      );
      return;
    }

    const timestamp = formatTimestamp(new Date(message.created_at));

    const notificationText =
      `${formatNotificationHeader(NotificationTypes.FLAG.emoji, NotificationTypes.FLAG.title)}\n\n` +
      `<b>Flagged by:</b> ${escapeHtml(flaggerAlias)}\n` +
      `<b>Reason:</b> <i>${escapeHtml(reason || "No reason provided")}</i>\n\n` +
      `${FieldEmojis.message_details} <b>Message Details:</b>\n` +
      `<b>Author:</b> ${escapeHtml(sender.alias || "Unknown")} <code>(ID: ${sender.id})</code>\n` +
      `<b>Type:</b> ${message.type}\n` +
      `<b>Sent:</b> ${timestamp}\n` +
      `<b>Flag ID:</b> <code>#${flag.id}</code>\n\n` +
      `${formatFooter(FieldEmojis.review, 'Review content and take appropriate action.')}`;

    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback("👁️ View Content", `view_flag:${flag.id}`),
        Markup.button.callback("✅ Dismiss", `dismiss_flag:${flag.id}`),
      ],
      [
        Markup.button.callback(
          "⚠️ Warn",
          `flag_warn_menu:${sender.id}:${flag.id}`
        ),
        Markup.button.callback(
          "🚫 Ban",
          `flag_ban_menu:${sender.id}:${flag.id}`
        ),
      ],
    ]);

    interface SendOptions {
      parse_mode: "HTML";
      reply_markup: typeof keyboard.reply_markup;
      message_thread_id?: number;
    }

    const sendOptions: SendOptions = {
      parse_mode: "HTML",
      reply_markup: keyboard.reply_markup,
    };

    // Use flag topic ID if configured
    if (config.flagTopicId) {
      sendOptions.message_thread_id = config.flagTopicId;
    }

    const sentMessage = await telegram.sendMessage(
      config.adminGroupChatId,
      notificationText,
      sendOptions
    );

    // Store the notification message ID for later editing (when flag is resolved)
    await updateFlagNotificationMessageId(flag.id, sentMessage.message_id);

    // Track the flag notification message for cleanup
    if (config.flagTopicId) {
      await saveTopicMessage(
        sentMessage.message_id,
        parseInt(config.adminGroupChatId, 10),
        config.flagTopicId,
        "flag"
      );
    }

    logger.info(`Flag notification sent to admin group`, {
      flagId: flag.id,
      messageId,
      flaggerAlias,
      notificationMessageId: sentMessage.message_id,
    });

    // Emit dashboard event for real-time updates
    emitFlagCreated(
      flag.id,
      sender.id,
      sender.alias || "Unknown",
      flag.flagged_by_user_id,
      flaggerAlias,
      reason,
      systemSource()
    ).catch((error) => {
      logger.error("Failed to emit flag created event", { error });
    });
  } catch (error) {
    logger.error("Failed to send flag notification", {
      error,
      flagId: flag.id,
      messageId,
    });
  }
}
