/**
 * Single Message Relay Module
 *
 * Handles relaying individual messages to recipients with retry logic
 */

import { Message as TelegramMessage } from "grammy/types";
import { BotContext } from "../../auth";
import { isUserDeactivatedError, isRateLimitError, isThreadNotFoundError } from "../../../../utils/telegram";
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
 * Union type for all supported message types
 */
export type SupportedMessageTypes =
  | TelegramMessage.TextMessage
  | TelegramMessage.PhotoMessage
  | TelegramMessage.VideoMessage
  | TelegramMessage.DocumentMessage
  | TelegramMessage.AudioMessage
  | TelegramMessage.VoiceMessage
  | TelegramMessage.AnimationMessage
  | TelegramMessage.StickerMessage;

/**
 * Result from relay operations that includes information about permanent failures
 */
export interface RelayResult {
  message: SupportedMessageTypes | null;
  isDeactivated: boolean;
  isThreadNotFound: boolean;
  recipientTelegramId?: number;
}

/**
 * Parameters for relaying a single message to a recipient
 */
export interface RelayParams {
  ctx: BotContext;
  recipientTelegramId: number;
  msg: SupportedMessageTypes;
  messageType: string;
  rankEmoji: string;
  alias: string;
  replyToAlias?: string;
  replyToMessageId?: number;
  retries?: number;
  roleId?: number;
  isWhitelisted?: boolean;
  quotedMessagePrefix?: string;
  reputation?: number;
  messageId?: number;
  protectContent?: boolean;
  messageThreadId?: number;
  senderTelegramId?: number;
}

/**
 * Relay single message to a recipient with retry logic
 * Returns RelayResult with message (if successful) and deactivation status
 */
export async function relaySingleMessageToRecipient(
  params: RelayParams
): Promise<RelayResult> {
  const {
    ctx,
    recipientTelegramId,
    msg,
    messageType,
    rankEmoji,
    alias,
    replyToAlias,
    replyToMessageId,
    retries = RELAY_CONFIG.MAX_RETRIES,
    roleId,
    isWhitelisted,
    quotedMessagePrefix,
    reputation,
    messageId,
    protectContent,
    messageThreadId,
    senderTelegramId,
  } = params;
  const maxRetries = retries;
  let lastError: unknown;

  logger.info("[RATING] relaySingleMessageToRecipient called", {
    messageId: messageId ?? null,
    messageType,
    recipientTelegramId,
    hasMessageId: messageId !== undefined,
  });

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      let result: SupportedMessageTypes | undefined;

      // Route to appropriate handler based on message type
      if (messageType === "text" && "text" in msg) {
        result = await sendTextToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.TextMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "photo" && "photo" in msg) {
        result = await sendPhotoToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.PhotoMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "video" && "video" in msg) {
        result = await sendVideoToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.VideoMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "document" && "document" in msg) {
        result = await sendDocumentToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.DocumentMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "audio" && "audio" in msg) {
        result = await sendAudioToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.AudioMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "voice" && "voice" in msg) {
        result = await sendVoiceToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.VoiceMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "animation" && "animation" in msg) {
        result = await sendAnimationToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.AnimationMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "sticker" && "sticker" in msg) {
        result = await sendStickerToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.StickerMessage,
          rankEmoji,
          alias,
          replyToAlias,
          replyToMessageId,
          roleId,
          isWhitelisted,
          quotedMessagePrefix,
          reputation,
          protectContent,
          messageThreadId,
          senderTelegramId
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
        return { message: result, isDeactivated: false, isThreadNotFound: false };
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
          isThreadNotFound: false,
          recipientTelegramId,
        };
      }

      // Check if error indicates a deleted/invalid topic thread (permanent for this thread_id)
      if (messageThreadId && isThreadNotFoundError(error)) {
        logger.warn("Topic thread not found - user may have deleted the topic", {
          recipientTelegramId,
          messageType,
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

      // Check for rate limiting (429 errors)
      const rateLimitInfo = isRateLimitError(error);
      if (rateLimitInfo.isRateLimited) {
        // Use Telegram's retry_after value (plus small buffer) for rate limit errors
        const waitMs = (rateLimitInfo.retryAfterSeconds + 1) * 1000;
        logger.warn("Rate limited by Telegram, waiting before retry", {
          recipientTelegramId,
          messageType,
          attempt: attempt + 1,
          maxRetries,
          retryAfterSeconds: rateLimitInfo.retryAfterSeconds,
          waitMs,
        });
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue; // Retry immediately after waiting
      }

      // Standard exponential backoff for other errors: 200ms, 400ms, 800ms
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

  return { message: null, isDeactivated: false, isThreadNotFound: false };
}

/**
 * Relay a single message from a media group with album numbering and retry logic
 */
export async function relaySingleMediaGroupMessage(
  ctx: BotContext,
  recipientTelegramId: number,
  msg: SupportedMessageTypes,
  messageType: string,
  rankEmoji: string,
  alias: string,
  albumNumber: number,
  replyToAlias?: string,
  retries: number = RELAY_CONFIG.MAX_RETRIES,
  roleId?: number,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<SupportedMessageTypes | null> {
  const maxRetries = retries;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      let result: SupportedMessageTypes | undefined;

      // Route to appropriate handler based on message type (no reply parameters for media group items)
      if (messageType === "photo" && "photo" in msg) {
        result = await sendPhotoToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.PhotoMessage,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          roleId,
          undefined,
          undefined,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "video" && "video" in msg) {
        result = await sendVideoToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.VideoMessage,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          roleId,
          undefined,
          undefined,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "document" && "document" in msg) {
        result = await sendDocumentToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.DocumentMessage,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          roleId,
          undefined,
          undefined,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "audio" && "audio" in msg) {
        result = await sendAudioToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.AudioMessage,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          roleId,
          undefined,
          undefined,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "animation" && "animation" in msg) {
        result = await sendAnimationToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.AnimationMessage,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          roleId,
          undefined,
          undefined,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "voice" && "voice" in msg) {
        result = await sendVoiceToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.VoiceMessage,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          roleId,
          undefined,
          undefined,
          reputation,
          messageId,
          protectContent,
          messageThreadId,
          senderTelegramId
        );
      } else if (messageType === "sticker" && "sticker" in msg) {
        result = await sendStickerToRecipient(
          ctx.api,
          recipientTelegramId,
          msg as TelegramMessage.StickerMessage,
          rankEmoji,
          alias,
          replyToAlias,
          undefined,
          roleId,
          undefined,
          undefined,
          reputation,
          protectContent,
          messageThreadId,
          senderTelegramId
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

      // Check for rate limiting (429 errors)
      const rateLimitInfo = isRateLimitError(error);
      if (rateLimitInfo.isRateLimited) {
        // Use Telegram's retry_after value (plus small buffer) for rate limit errors
        const waitMs = (rateLimitInfo.retryAfterSeconds + 1) * 1000;
        logger.warn("Rate limited by Telegram, waiting before retry", {
          recipientTelegramId,
          messageType,
          albumNumber,
          attempt: attempt + 1,
          maxRetries,
          retryAfterSeconds: rateLimitInfo.retryAfterSeconds,
          waitMs,
        });
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue; // Retry immediately after waiting
      }

      // Standard exponential backoff for other errors: 200ms, 400ms, 800ms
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
