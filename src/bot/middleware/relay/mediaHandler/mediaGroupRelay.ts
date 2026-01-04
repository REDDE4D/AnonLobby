/**
 * Media Group Relay Module
 *
 * Handles relaying media groups (albums) to recipients
 */

import { InputMediaPhoto, InputMediaVideo, InputMediaDocument, InputMediaAudio, InputMediaAnimation } from "telegraf/types";
import { BotContext } from "../../auth";
import { formatMediaCaption, isUserDeactivatedError, escapeHtml } from "../../../../utils/telegram";
import { sendMediaGroupRateLimited } from "../../../services/rateLimit";
import { logger } from "../../../../utils/logger";
import { RELAY_CONFIG } from "../types";
import { RelayResult, SupportedMessageTypes } from "./singleMessageRelay";

/**
 * Union type for input media items in a media group
 */
type InputMediaItem = InputMediaPhoto | InputMediaVideo | InputMediaDocument | InputMediaAudio | InputMediaAnimation;

/**
 * Relay a complete media group (album) to a recipient
 * Uses sendMediaGroup to send all items together
 * Returns RelayResult with messages (if successful) and deactivation status
 */
export async function relayMediaGroupToRecipient(
  ctx: BotContext,
  recipientTelegramId: number,
  messages: SupportedMessageTypes[],
  messageType: string,
  rankEmoji: string,
  alias: string,
  albumNumber: number,
  replyToAlias?: string,
  replyToMessageId?: number,
  retries: number = RELAY_CONFIG.MAX_RETRIES,
  role?: import("../../../../types/database").UserRole
): Promise<RelayResult> {
  const maxRetries = retries;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      // Track seen file IDs to detect and remove duplicates within the media group
      const seenFileIds = new Set<string>();

      // Build media array for sendMediaGroup
      const media: InputMediaItem[] = messages
        .map((msg, index): InputMediaItem | null => {
          // Extract file_id based on media type
          let fileId: string | undefined;
          if ("photo" in msg && msg.photo) {
            fileId = msg.photo[msg.photo.length - 1].file_id;
          } else if ("video" in msg && msg.video) {
            fileId = msg.video.file_id;
          } else if ("document" in msg && msg.document) {
            fileId = msg.document.file_id;
          } else if ("audio" in msg && msg.audio) {
            fileId = msg.audio.file_id;
          } else if ("animation" in msg && msg.animation) {
            fileId = msg.animation.file_id;
          }

          // Skip duplicates silently
          if (fileId && seenFileIds.has(fileId)) {
            logger.debug(
              `[MEDIA_GROUP] Skipping duplicate media: fileId=${fileId}, recipientId=${recipientTelegramId}`
            );
            return null;
          }

          // Mark this file as seen
          if (fileId) {
            seenFileIds.add(fileId);
          }

          // Build caption (only for first item to avoid repetition)
          let caption: string | undefined;
          if (index === 0) {
            const msgCaption = ("caption" in msg && msg.caption) || undefined;
            caption = formatMediaCaption(
              rankEmoji,
              alias,
              msgCaption,
              replyToAlias,
              role
            );

            // Defensive: Log if caption is missing when it should be present
            if (!caption || caption.trim() === "") {
              logger.error("[MEDIA_GROUP] First item caption is empty", {
                recipientTelegramId,
                rankEmoji,
                alias,
                msgCaption,
                albumNumber,
              });
            }
          } else if ("caption" in msg && msg.caption) {
            // For other items, include their original caption with HTML escaping
            caption = escapeHtml(msg.caption);
          }

          // Build media object based on type
          if ("photo" in msg && msg.photo) {
            return {
              type: "photo",
              media: msg.photo[msg.photo.length - 1].file_id,
              caption,
              parse_mode: "HTML" as const,
            } as InputMediaPhoto;
          } else if ("video" in msg && msg.video) {
            return {
              type: "video",
              media: msg.video.file_id,
              caption,
              parse_mode: "HTML" as const,
            } as InputMediaVideo;
          } else if ("document" in msg && msg.document) {
            return {
              type: "document",
              media: msg.document.file_id,
              caption,
              parse_mode: "HTML" as const,
            } as InputMediaDocument;
          } else if ("audio" in msg && msg.audio) {
            return {
              type: "audio",
              media: msg.audio.file_id,
              caption,
              parse_mode: "HTML" as const,
            } as InputMediaAudio;
          } else if ("animation" in msg && msg.animation) {
            return {
              type: "animation",
              media: msg.animation.file_id,
              caption,
              parse_mode: "HTML" as const,
            } as InputMediaAnimation;
          }

          // Fallback - should not happen
          return null;
        })
        .filter((item): item is InputMediaItem => item !== null);

      if (media.length === 0) {
        logger.error("[MEDIA_GROUP] No valid media items in group");
        return { message: null, isDeactivated: false };
      }

      logger.info(
        `[MEDIA_GROUP] Sending media group: recipientId=${recipientTelegramId}, ` +
          `count=${media.length}, album=${albumNumber}, attempt=${
            attempt + 1
          }, ` +
          `mediaTypes=[${media.map((m) => m.type).join(", ")}]`
      );

      // Send media group
      const result = await sendMediaGroupRateLimited(
        ctx.telegram as any,
        recipientTelegramId,
        media as any,
        {
          reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
              }
            : undefined,
        }
      );

      // Success - log if retry was needed
      if (result) {
        logger.info(
          `[MEDIA_GROUP] Successfully sent media group: ` +
            `recipientId=${recipientTelegramId}, ` +
            `messageType=${messageType}, albumNumber=${albumNumber}, ` +
            `sentCount=${messages.length}, resultCount=${result.length}, ` +
            `attempt=${attempt + 1}, resultMessageIds=[${result
              .map((r) => r.message_id)
              .join(", ")}]`
        );
        return { message: result as any, isDeactivated: false };
      }
    } catch (error) {
      lastError = error;

      // Check if error indicates user deactivation/blocking (permanent failure)
      if (isUserDeactivatedError(error)) {
        logger.warn("User is deactivated or has blocked bot", {
          recipientTelegramId,
          messageType,
          albumNumber,
          count: messages.length,
          error,
        });
        return {
          message: null,
          isDeactivated: true,
          recipientTelegramId,
        };
      }

      // Exponential backoff: 200ms, 400ms, 800ms
      if (attempt < maxRetries - 1) {
        const backoffMs =
          Math.pow(2, attempt) * RELAY_CONFIG.RELAY_BACKOFF_BASE_MS;
        logger.warn("Failed to relay media group, retrying", {
          recipientTelegramId,
          messageType,
          albumNumber,
          count: messages.length,
          attempt: attempt + 1,
          maxRetries,
          backoffMs,
          error,
        });
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  // All retries failed - log with full context
  logger.error("Failed to relay media group to recipient after all retries", {
    recipientTelegramId,
    messageType,
    albumNumber,
    count: messages.length,
    maxRetries,
    error: lastError,
  });

  return { message: null, isDeactivated: false };
}
