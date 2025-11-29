/**
 * Shared media relay logic for approval callbacks
 * Extracted from approvalCallbacks.ts to reduce massive code duplication
 */

import { Telegram } from "telegraf";
import {
  InputMediaPhoto,
  InputMediaVideo,
  InputMediaDocument,
} from "telegraf/types";
import { logger } from "../../../../utils/logger";
import { User } from "../../../../types/database";

interface Message {
  id: number;
  type: string;
  caption?: string | null;
  file_data?: any;
}

/**
 * Relay initial approval media to all lobby recipients
 * This function handles the complex logic of:
 * - Grouping media into albums (batches of 10)
 * - Formatting captions with rank emoji and alias
 * - Handling different media types (photo, video, document, audio, voice, animation, video_note)
 * - Relaying to all recipients including the sender
 */
export async function relayInitialMediaToLobby(
  telegram: Telegram,
  messages: Message[],
  sender: User,
  recipients: User[],
  rankEmoji: string
): Promise<void> {
  if (messages.length === 0) {
    logger.debug("No messages to relay");
    return;
  }

  const { formatMediaCaption } = await import("../../../../utils/telegram");

  const alias = sender.alias!;

  logger.info(
    `Relaying ${messages.length} initial media to ${recipients.length} recipients for approved user ${alias}`
  );

  // Group messages that can be sent as media groups
  const mediaGroupTypes = ["photo", "video", "document"];
  const groupableMessages = messages.filter((m) =>
    mediaGroupTypes.includes(m.type)
  );
  const otherMessages = messages.filter(
    (m) => !mediaGroupTypes.includes(m.type)
  );

  // Relay groupable media in batches of 10 to all recipients (including sender)
  const allRecipients = [...recipients, sender];

  for (const recipient of allRecipients) {
    // Send groupable media in batches
    for (let i = 0; i < groupableMessages.length; i += 10) {
      const batch = groupableMessages.slice(i, i + 10);
      if (batch.length === 0) continue;

      try {
        const mediaGroup: (
          | InputMediaPhoto
          | InputMediaVideo
          | InputMediaDocument
        )[] = [];

        for (let j = 0; j < batch.length; j++) {
          const message = batch[j];
          if (!message.file_data) continue;

          const fileData =
            typeof message.file_data === "string"
              ? JSON.parse(message.file_data)
              : message.file_data;

          const fileId = fileData.file_id;
          if (!fileId) continue;

          // Add caption to first item only
          const caption =
            j === 0
              ? formatMediaCaption(
                  rankEmoji,
                  alias,
                  batch[j].caption || undefined,
                  undefined,
                  sender.role
                )
              : undefined;

          if (message.type === "photo") {
            mediaGroup.push({
              type: "photo" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          } else if (message.type === "video") {
            mediaGroup.push({
              type: "video" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          } else if (message.type === "document") {
            mediaGroup.push({
              type: "document" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          }
        }

        if (mediaGroup.length > 0) {
          await telegram.sendMediaGroup(recipient.telegram_id, mediaGroup as any);
        }
      } catch (error) {
        logger.error(
          `Failed to relay media group to ${recipient.telegram_id}`,
          { error }
        );
      }
    }

    // Send non-groupable media individually
    for (const message of otherMessages) {
      if (!message.file_data) continue;

      const fileData =
        typeof message.file_data === "string"
          ? JSON.parse(message.file_data)
          : message.file_data;

      const fileId = fileData.file_id;
      if (!fileId) continue;

      try {
        const caption = formatMediaCaption(
          rankEmoji,
          alias,
          message.caption || undefined,
          undefined,
          sender.role
        );

        switch (message.type) {
          case "audio":
            await telegram.sendAudio(recipient.telegram_id, fileId, {
              caption,
              parse_mode: "HTML",
            });
            break;
          case "voice":
            await telegram.sendVoice(recipient.telegram_id, fileId, {
              caption,
              parse_mode: "HTML",
            });
            break;
          case "animation":
            await telegram.sendAnimation(recipient.telegram_id, fileId, {
              caption,
              parse_mode: "HTML",
            });
            break;
          case "video_note":
            await telegram.sendVideoNote(recipient.telegram_id, fileId);
            break;
        }
      } catch (error) {
        logger.error(
          `Failed to relay ${message.type} to ${recipient.telegram_id}`,
          { error }
        );
      }
    }
  }

  logger.info(`Successfully relayed initial media for approved user ${alias}`);
}

/**
 * Send welcome message with rules to newly approved user
 */
export async function sendApprovalWelcomeMessage(
  telegram: Telegram,
  userId: number
): Promise<void> {
  try {
    const { getActiveRules, formatRulesMessage } = await import(
      "../../../services/rulesService"
    );
    const { getActiveWelcomeMessage, formatWelcomeMessage } = await import(
      "../../../services/welcomeService"
    );

    const rules = await getActiveRules();
    const rulesText = formatRulesMessage(rules);
    const welcomeMessage = await getActiveWelcomeMessage();
    const welcomeText = formatWelcomeMessage(welcomeMessage);

    await telegram.sendMessage(
      userId,
      `✅ <b>Welcome to the Lobby!</b>\n\n` +
        `Your initial media submissions have been approved.\n\n` +
        `Your initial media is being relayed to the lobby now!\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        welcomeText +
        `\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        rulesText,
      { parse_mode: "HTML" }
    );

    logger.debug(`Sent welcome message to user ${userId}`);
  } catch (error) {
    logger.error("Failed to send welcome message", { userId, error });
  }
}
