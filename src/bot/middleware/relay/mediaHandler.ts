/**
 * Media Handler Module
 *
 * Handles media relay operations including sending messages to recipients
 * with retry logic and batched confirmations.
 */

import { BotContext } from "../auth";
import {
  formatTextMessage,
  formatMediaCaption,
  isUserDeactivatedError,
} from "../../../utils/telegram";
import {
  sendMessageRateLimited,
  sendPhotoRateLimited,
  sendVideoRateLimited,
  sendDocumentRateLimited,
  sendAudioRateLimited,
  sendVoiceRateLimited,
  sendAnimationRateLimited,
  sendStickerRateLimited,
  sendMediaGroupRateLimited,
} from "../../services/rateLimitService";
import { logger } from "../../../utils/logger";
import { LRUCache, TimerCache } from "../../../utils/lruCache";
import { RELAY_CONFIG, CACHE_CONFIG } from "./types";

/**
 * Result from relay operations that includes information about permanent failures
 */
export interface RelayResult {
  message: any | null;
  isDeactivated: boolean;
  recipientTelegramId?: number;
}

/**
 * Store for batching sequential media uploads
 */
const mediaUploadBatcher = new TimerCache<number>({
  maxSize: CACHE_CONFIG.SMALL_MAX_SIZE,
  ttlMs: CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});

/**
 * Track media counts for batched confirmations
 * Using LRUCache with 10-minute TTL for consistency and to prevent memory leaks
 */
const mediaCountTracker = new LRUCache<number, number>({
  maxSize: CACHE_CONFIG.SMALL_MAX_SIZE,
  ttlMs: CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});

// Start automatic cleanup
mediaUploadBatcher.startAutoCleanup();
mediaCountTracker.startAutoCleanup();

/**
 * Relay single message to a recipient with retry logic
 * Returns RelayResult with message (if successful) and deactivation status
 */
export async function relaySingleMessageToRecipient(
  ctx: BotContext,
  recipientTelegramId: number,
  msg: any,
  messageType: string,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  retries: number = RELAY_CONFIG.MAX_RETRIES,
  role?: import("../../../types/database").UserRole
): Promise<RelayResult> {
  const maxRetries = retries;
  let lastError: any;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      let result: any;

      if (messageType === "text") {
        const formattedText = formatTextMessage(
          rankEmoji,
          alias,
          msg.text,
          replyToAlias,
          role
        );
        result = await sendMessageRateLimited(
          ctx.telegram,
          recipientTelegramId,
          formattedText,
          {
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );
      } else if (messageType === "photo") {
        const caption = formatMediaCaption(
          rankEmoji,
          alias,
          msg.caption,
          replyToAlias,
          role
        );
        result = await sendPhotoRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.photo[msg.photo.length - 1].file_id,
          {
            caption,
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );
      } else if (messageType === "video") {
        const caption = formatMediaCaption(
          rankEmoji,
          alias,
          msg.caption,
          replyToAlias,
          role
        );
        result = await sendVideoRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.video.file_id,
          {
            caption,
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );
      } else if (messageType === "document") {
        const caption = formatMediaCaption(
          rankEmoji,
          alias,
          msg.caption,
          replyToAlias,
          role
        );
        result = await sendDocumentRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.document.file_id,
          {
            caption,
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );
      } else if (messageType === "audio") {
        const caption = formatMediaCaption(
          rankEmoji,
          alias,
          msg.caption,
          replyToAlias,
          role
        );
        result = await sendAudioRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.audio.file_id,
          {
            caption,
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );
      } else if (messageType === "voice") {
        const caption = formatMediaCaption(
          rankEmoji,
          alias,
          msg.caption,
          replyToAlias,
          role
        );
        result = await sendVoiceRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.voice.file_id,
          {
            caption,
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );
      } else if (messageType === "animation") {
        const caption = formatMediaCaption(
          rankEmoji,
          alias,
          msg.caption,
          replyToAlias,
          role
        );
        result = await sendAnimationRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.animation.file_id,
          {
            caption,
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );
      } else if (messageType === "sticker") {
        // Stickers don't support captions, so send alias as a text message first
        const aliasText = formatTextMessage(rankEmoji, alias, "", replyToAlias);
        await sendMessageRateLimited(
          ctx.telegram,
          recipientTelegramId,
          aliasText,
          {
            parse_mode: "HTML",
            reply_parameters: replyToMessageId
              ? {
                  message_id: replyToMessageId,
                }
              : undefined,
          }
        );

        // Then send the sticker
        result = await sendStickerRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.sticker.file_id,
          {}
        );
      }

      // Success - log if retry was needed
      if (result) {
        if (attempt > 0) {
          logger.info("Successfully relayed message after retry", {
            recipientTelegramId,
            messageType,
            attempt: attempt + 1,
          });
        }
        return { message: result, isDeactivated: false };
      }
    } catch (error) {
      lastError = error;

      // Check if error indicates user deactivation/blocking (permanent failure)
      if (isUserDeactivatedError(error)) {
        logger.warn("User is deactivated or has blocked bot", {
          recipientTelegramId,
          messageType,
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
        logger.warn("Failed to relay message, retrying", {
          recipientTelegramId,
          messageType,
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
  logger.error("Failed to relay message to recipient after all retries", {
    recipientTelegramId,
    messageType,
    maxRetries,
    error: lastError,
  });

  return { message: null, isDeactivated: false };
}

/**
 * Relay a single message from a media group with album numbering and retry logic
 */
export async function relaySingleMediaGroupMessage(
  ctx: BotContext,
  recipientTelegramId: number,
  msg: any,
  messageType: string,
  rankEmoji: string,
  alias: string,
  albumNumber: number,
  replyToAlias?: string,
  retries: number = RELAY_CONFIG.MAX_RETRIES,
  role?: import("../../../types/database").UserRole
): Promise<any> {
  const maxRetries = retries;
  let lastError: any;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      // Build caption without album number
      const caption = formatMediaCaption(
        rankEmoji,
        alias,
        msg.caption,
        replyToAlias,
        role
      );

      let result: any;

      if (messageType === "photo") {
        result = await sendPhotoRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.photo[msg.photo.length - 1].file_id,
          {
            caption,
            parse_mode: "HTML",
          }
        );
      } else if (messageType === "video") {
        result = await sendVideoRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.video.file_id,
          {
            caption,
            parse_mode: "HTML",
          }
        );
      } else if (messageType === "document") {
        result = await sendDocumentRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.document.file_id,
          {
            caption,
            parse_mode: "HTML",
          }
        );
      } else if (messageType === "audio") {
        result = await sendAudioRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.audio.file_id,
          {
            caption,
            parse_mode: "HTML",
          }
        );
      } else if (messageType === "animation") {
        result = await sendAnimationRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.animation.file_id,
          {
            caption,
            parse_mode: "HTML",
          }
        );
      } else if (messageType === "voice") {
        result = await sendVoiceRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.voice.file_id,
          {
            caption,
            parse_mode: "HTML",
          }
        );
      } else if (messageType === "sticker") {
        // Stickers don't support captions, so send alias as a text message first
        const aliasText = formatTextMessage(rankEmoji, alias, "", replyToAlias);
        await sendMessageRateLimited(
          ctx.telegram,
          recipientTelegramId,
          aliasText,
          {
            parse_mode: "HTML",
          }
        );

        // Then send the sticker with album info
        result = await sendStickerRateLimited(
          ctx.telegram,
          recipientTelegramId,
          msg.sticker.file_id,
          {}
        );
      }

      // Success - log if retry was needed
      if (result) {
        if (attempt > 0) {
          logger.info("Successfully relayed media group message after retry", {
            recipientTelegramId,
            messageType,
            albumNumber,
            attempt: attempt + 1,
          });
        }
        return result;
      }
    } catch (error) {
      lastError = error;

      // Exponential backoff: 200ms, 400ms, 800ms
      if (attempt < maxRetries - 1) {
        const backoffMs =
          Math.pow(2, attempt) * RELAY_CONFIG.RELAY_BACKOFF_BASE_MS;
        logger.warn("Failed to relay media group message, retrying", {
          recipientTelegramId,
          messageType,
          albumNumber,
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
  logger.error(
    "Failed to relay media group message to recipient after all retries",
    {
      recipientTelegramId,
      messageType,
      albumNumber,
      maxRetries,
      error: lastError,
    }
  );

  return null;
}

/**
 * Relay message back to sender
 */
export async function relaySenderSingleMessage(
  ctx: BotContext,
  msg: any,
  messageType: string,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: import("../../../types/database").UserRole
): Promise<any> {
  return relaySingleMessageToRecipient(
    ctx,
    ctx.dbUser!.telegram_id,
    msg,
    messageType,
    rankEmoji,
    alias,
    replyToAlias,
    replyToMessageId,
    RELAY_CONFIG.MAX_RETRIES,
    role
  );
}

/**
 * Send batched media confirmation (waits for additional uploads)
 *
 * NOTE: mediaUploadBatcher stores timer objects in a TimerCache that automatically
 * manages cleanup. We track the count separately.
 */
export async function sendBatchedMediaConfirmation(
  ctx: BotContext,
  mediaCount: number
): Promise<void> {
  try {
    const user = ctx.dbUser!;

    // Clear existing timer if any
    const existingTimer = mediaUploadBatcher.get(user.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      mediaUploadBatcher.delete(user.id);
      const existingCount = mediaCountTracker.get(user.id) || 0;
      mediaCount += existingCount;
    }

    // Store the count
    mediaCountTracker.set(user.id, mediaCount);

    // Set new timer to send confirmation after 3 seconds of no uploads
    const timer = setTimeout(async () => {
      try {
        const count = mediaCountTracker.get(user.id) || mediaCount;
        const confirmMsg = await sendMessageRateLimited(
          ctx.telegram,
          user.telegram_id,
          count === 1 ? ` 1 media received` : ` ${count} media received`
        );

        // Delete after 5 seconds
        setTimeout(async () => {
          try {
            await ctx.telegram.deleteMessage(
              user.telegram_id,
              confirmMsg.message_id
            );
          } catch (e) {
            // Ignore
          }
        }, RELAY_CONFIG.MEDIA_CONFIRMATION_DELETE_MS);

        // Clean up
        mediaUploadBatcher.delete(user.id);
        mediaCountTracker.delete(user.id);
      } catch (error) {
        // Ignore confirmation errors
        mediaUploadBatcher.delete(user.id);
        mediaCountTracker.delete(user.id);
      }
    }, RELAY_CONFIG.MEDIA_CONFIRMATION_DELAY_MS);

    mediaUploadBatcher.set(user.id, timer);
  } catch (error) {
    // Ignore confirmation errors
  }
}

/**
 * Relay a complete media group (album) to a recipient
 * Uses sendMediaGroup to send all items together
 * Returns RelayResult with messages (if successful) and deactivation status
 */
export async function relayMediaGroupToRecipient(
  ctx: BotContext,
  recipientTelegramId: number,
  messages: any[],
  messageType: string,
  rankEmoji: string,
  alias: string,
  albumNumber: number,
  replyToAlias?: string,
  replyToMessageId?: number,
  retries: number = RELAY_CONFIG.MAX_RETRIES,
  role?: import("../../../types/database").UserRole
): Promise<RelayResult> {
  const maxRetries = retries;
  let lastError: any;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      // Track seen file IDs to detect and remove duplicates within the media group
      const seenFileIds = new Set<string>();

      // Build media array for sendMediaGroup
      const media = messages
        .map((msg, index) => {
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
          } else if ("caption" in msg && msg.caption) {
            // For other items, include their original caption with HTML escaping
            const { escapeHtml } = require("../../../utils/telegram");
            caption = escapeHtml(msg.caption);
          }

          // Build media object based on type
          if ("photo" in msg && msg.photo) {
            return {
              type: "photo",
              media: msg.photo[msg.photo.length - 1].file_id,
              caption,
              parse_mode: "HTML" as const,
            };
          } else if ("video" in msg && msg.video) {
            return {
              type: "video",
              media: msg.video.file_id,
              caption,
              parse_mode: "HTML" as const,
            };
          } else if ("document" in msg && msg.document) {
            return {
              type: "document",
              media: msg.document.file_id,
              caption,
              parse_mode: "HTML" as const,
            };
          } else if ("audio" in msg && msg.audio) {
            return {
              type: "audio",
              media: msg.audio.file_id,
              caption,
              parse_mode: "HTML" as const,
            };
          } else if ("animation" in msg && msg.animation) {
            return {
              type: "animation",
              media: msg.animation.file_id,
              caption,
              parse_mode: "HTML" as const,
            };
          }

          // Fallback - should not happen
          return null;
        })
        .filter(Boolean);

      if (media.length === 0) {
        logger.error("[MEDIA_GROUP] No valid media items in group");
        return { message: null, isDeactivated: false };
      }

      logger.info(
        `[MEDIA_GROUP] Sending media group: recipientId=${recipientTelegramId}, ` +
          `count=${media.length}, album=${albumNumber}, attempt=${
            attempt + 1
          }, ` +
          `mediaTypes=[${media.map((m: any) => m.type).join(", ")}]`
      );

      // Send media group
      const result = await sendMediaGroupRateLimited(
        ctx.telegram,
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
              .map((r: any) => r.message_id)
              .join(", ")}]`
        );
        return { message: result, isDeactivated: false };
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
