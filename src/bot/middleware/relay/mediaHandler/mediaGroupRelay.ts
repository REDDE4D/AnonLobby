// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Media Group Relay Module
 *
 * Handles relaying media groups (albums) to recipients
 */

import { InputMediaPhoto, InputMediaVideo, InputMediaDocument, InputMediaAudio, InputMediaAnimation } from "grammy/types";
import { BotContext } from "../../auth";
import { formatMediaCaption, isUserDeactivatedError, isThreadNotFoundError, escapeHtml } from "../../../../utils/telegram";
import { sendMediaGroupRateLimited, sendMessageRateLimited } from "../../../services/rateLimit";
import { logger, logAlbumEvent } from "../../../../utils/logger";
import { RELAY_CONFIG } from "../types";
import { RelayResult, SupportedMessageTypes } from "./singleMessageRelay";
import { settingsManager } from "../../../../utils/settingsManager";
import { buildRatingKeyboard, EMPTY_RATING_COUNTS } from "../../../services/ratingService";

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
  roleId?: number,
  reputation?: number,
  messageIds?: number[], // Database message IDs for rating buttons
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<RelayResult> {
  const maxRetries = retries;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      // Track seen file IDs to detect and remove duplicates within the media group
      const seenFileIds = new Set<string>();
      // Track whether the header has been applied to any item yet
      // (first non-filtered item gets it, not strictly index 0)
      let headerApplied = false;

      // Build media array for sendMediaGroup
      const media: InputMediaItem[] = messages
        .map((msg): InputMediaItem | null => {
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

          // Build caption (only for first non-filtered item to avoid repetition)
          // Uses headerApplied flag instead of index === 0 to handle duplicate filtering
          let caption: string = "";
          if (!headerApplied) {
            headerApplied = true;
            const msgCaption = ("caption" in msg && msg.caption) || undefined;

            // ADD: Validate inputs before calling formatMediaCaption
            if (!rankEmoji || !alias) {
              logger.error("[MEDIA_GROUP] Invalid relay params before format", {
                recipientTelegramId,
                rankEmoji,
                alias,
                albumNumber,
              });
              // Use fallbacks
              rankEmoji = rankEmoji || "🔰";
              alias = alias || "Unknown User";
            }

            caption = formatMediaCaption(
              rankEmoji,
              alias,
              msgCaption,
              replyToAlias,
              roleId,
              undefined,
              reputation,
              senderTelegramId
            );

            // Defensive: Ensure caption is never empty for first item
            if (!caption || caption.trim() === "") {
              logger.error("[MEDIA_GROUP] First item caption is empty after format", {
                recipientTelegramId,
                rankEmoji,
                alias,
                msgCaption,
                albumNumber,
              });
              // ADDED: Rebuild caption with fallbacks
              caption = `${rankEmoji || "🔰"} <b>${alias || "Unknown"}</b>`;
              if (msgCaption) {
                caption += `\n\n${msgCaption}`;
              }
            }
          } else if ("caption" in msg && msg.caption) {
            // For other items, include their original caption with HTML escaping
            caption = escapeHtml(msg.caption);
          }
          // ADDED: Explicitly set empty caption for items without captions
          // (prevents undefined from being passed to Telegram API)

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
        return { message: null, isDeactivated: false, isThreadNotFound: false };
      }

      if (media.length !== messages.length) {
        logAlbumEvent("relay:input-mismatch", {
          inputCount: messages.length,
          builtCount: media.length,
          recipient: recipientTelegramId,
          threadId: messageThreadId ?? null,
          inputTypes: messages.map((m: any) =>
            "photo" in m ? "photo" : "video" in m ? "video" : "document" in m ? "document" :
            "audio" in m ? "audio" : "animation" in m ? "animation" : "?"
          ),
        });
      }

      logger.debug(
        `[MEDIA_GROUP] Sending media group: recipientId=${recipientTelegramId}, ` +
          `count=${media.length}, album=${albumNumber}, attempt=${
            attempt + 1
          }, ` +
          `mediaTypes=[${media.map((m) => m.type).join(", ")}]`
      );

      // Send media group
      const result = await sendMediaGroupRateLimited(
        ctx.api as any,
        recipientTelegramId,
        media as any,
        {
          protect_content: protectContent || undefined,
          message_thread_id: messageThreadId || undefined,
          reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
              }
            : undefined,
        }
      );

      if (result) {
        if (attempt > 0) {
          logger.info(
            `[MEDIA_GROUP] Sent media group after retry: ` +
              `recipientId=${recipientTelegramId}, attempt=${attempt + 1}`
          );
        } else {
          logger.debug(
            `[MEDIA_GROUP] Sent media group: ` +
              `recipientId=${recipientTelegramId}, ` +
              `messageType=${messageType}, albumNumber=${albumNumber}, ` +
              `sentCount=${messages.length}, resultCount=${result.length}`
          );
        }

        // Telegram should return one message per input. If it returns fewer,
        // some items did not get delivered even though sendMediaGroup did not
        // throw — log it so we can correlate against user reports.
        if (result.length !== media.length) {
          logAlbumEvent("relay:sent-mismatch", {
            recipient: recipientTelegramId,
            threadId: messageThreadId ?? null,
            sentCount: media.length,
            returnedCount: result.length,
            attempt: attempt + 1,
          });
        }

        // ADDED: Small delay to ensure media group processes before rating buttons
        // This prevents rate limiter from batching all media groups before button messages
        // when multiple albums are sent in rapid succession
        await new Promise(resolve => setTimeout(resolve, 75));

        // Send follow-up message with rating buttons
        // (Telegram's sendMediaGroup doesn't support reply_markup)
        let buttonMessageId: number | undefined;
        if (messageIds && messageIds.length > 0) {
          try {
            const ratingsEnabled = settingsManager.getOrDefault("media_ratings_enabled", false);
            if (ratingsEnabled) {
              // Use first message ID for rating the entire album. Counts are
              // zero for a just-relayed album (votes arrive via the rating
              // update broadcast), so skip the per-recipient query.
              const firstMessageId = messageIds[0];
              const keyboard = buildRatingKeyboard(firstMessageId, EMPTY_RATING_COUNTS);

              // Build descriptive button text with album identifier
              const albumSize = messageIds.length;
              const albumIdentifier = messageIds[0]; // First database message ID
              const itemText = albumSize === 1 ? "item" : "items";
              const buttonText = `📊 Rate this ${albumSize}-${itemText} album #${albumIdentifier}`;

              const buttonMessage = await sendMessageRateLimited(
                ctx.api,
                recipientTelegramId,
                buttonText,
                {
                  protect_content: protectContent || undefined,
                  message_thread_id: messageThreadId || undefined,
                  reply_markup: keyboard,
                }
              );

              // Store button message ID for later return
              if (buttonMessage && "message_id" in buttonMessage) {
                buttonMessageId = buttonMessage.message_id;
              }

              logger.debug(`[MEDIA_GROUP] Sent rating keyboard for album (message ${firstMessageId})`);
            }
          } catch (keyboardError) {
            // Non-critical - log but don't fail the relay
            logger.error("[MEDIA_GROUP] Failed to send rating keyboard", {
              error: keyboardError,
              recipientTelegramId,
              messageIds,
            });
          }
        }

        // Include button message in result array so it gets stored in relayed_messages
        const resultWithButton = buttonMessageId
          ? [...result, { message_id: buttonMessageId } as any]
          : result;

        return { message: resultWithButton as any, isDeactivated: false, isThreadNotFound: false };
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
          isThreadNotFound: false,
          recipientTelegramId,
        };
      }

      // Check if error indicates a deleted/invalid topic thread (permanent for this thread_id)
      if (messageThreadId && isThreadNotFoundError(error)) {
        logger.warn("Topic thread not found in media group relay - user may have deleted the topic", {
          recipientTelegramId,
          messageType,
          albumNumber,
          messageThreadId,
          error,
        });
        return {
          message: null,
          isDeactivated: false,
          isThreadNotFound: true,
          recipientTelegramId,
        };
      }

      // Any other thrown error: do NOT retry. The inner rate-limit layer
      // (telegramRateLimit.ts) already handles 429 and pre-send network
      // failures internally with its own retry loop. If a different error
      // reaches here — including a wrapped "Rate limit exceeded after N
      // retries", a wrapped "Post-send network error", a raw socket abort,
      // or a 5xx — the request may have already been transmitted to
      // Telegram and the album delivered server-side. Retrying then risks
      // sending the recipient the same album 2-5 times (the duplication
      // observed during the 2026-05-12 incident). Bail out instead and
      // let this recipient be reported as a single failed delivery.
      logger.warn(
        "Failed to relay media group; not retrying to avoid duplicate delivery",
        {
          recipientTelegramId,
          messageType,
          albumNumber,
          count: messages.length,
          error,
        }
      );
      break;
    }
  }

  // Failed - log with full context (no further retries to avoid duplicates)
  logger.error("Failed to relay media group to recipient (not retrying to avoid duplicates)", {
    recipientTelegramId,
    messageType,
    albumNumber,
    count: messages.length,
    error: lastError,
  });

  return { message: null, isDeactivated: false, isThreadNotFound: false };
}
