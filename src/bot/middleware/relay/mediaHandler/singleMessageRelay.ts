/**
 * Single Message Relay Module
 *
 * Handles relaying individual messages to recipients with retry logic
 */

import { BotContext } from "../../auth";
import { isUserDeactivatedError } from "../../../../utils/telegram";
import { logger } from "../../../../utils/logger";
import { RELAY_CONFIG } from "../types";
import {
  sendTextToRecipient,
  sendPhotoToRecipient,
  sendVideoToRecipient,
  sendDocumentToRecipient,
  sendAudioToRecipient,
  sendVoiceToRecipient,
  sendAnimationToRecipient,
  sendStickerToRecipient,
} from "./mediaTypeHandlers";

/**
 * Result from relay operations that includes information about permanent failures
 */
export interface RelayResult {
  message: any | null;
  isDeactivated: boolean;
  recipientTelegramId?: number;
}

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
  role?: import("../../../../types/database").UserRole
): Promise<RelayResult> {
  const maxRetries = retries;
  let lastError: any;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      let result: any;

      // Route to appropriate handler based on message type
      if (messageType === "text") {
        result = await sendTextToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
        );
      } else if (messageType === "photo") {
        result = await sendPhotoToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
        );
      } else if (messageType === "video") {
        result = await sendVideoToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
        );
      } else if (messageType === "document") {
        result = await sendDocumentToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
        );
      } else if (messageType === "audio") {
        result = await sendAudioToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
        );
      } else if (messageType === "voice") {
        result = await sendVoiceToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
        );
      } else if (messageType === "animation") {
        result = await sendAnimationToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
        );
      } else if (messageType === "sticker") {
        result = await sendStickerToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          role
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
  role?: import("../../../../types/database").UserRole
): Promise<any> {
  const maxRetries = retries;
  let lastError: any;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      let result: any;

      // Route to appropriate handler based on message type (no reply parameters for media group items)
      if (messageType === "photo") {
        result = await sendPhotoToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          role
        );
      } else if (messageType === "video") {
        result = await sendVideoToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          role
        );
      } else if (messageType === "document") {
        result = await sendDocumentToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          role
        );
      } else if (messageType === "audio") {
        result = await sendAudioToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          role
        );
      } else if (messageType === "animation") {
        result = await sendAnimationToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          role
        );
      } else if (messageType === "voice") {
        result = await sendVoiceToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          role
        );
      } else if (messageType === "sticker") {
        result = await sendStickerToRecipient(
          ctx.telegram,
          recipientTelegramId,
          msg,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          role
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
