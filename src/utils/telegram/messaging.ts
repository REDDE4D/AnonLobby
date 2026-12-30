// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram send/delete helpers with error classification baked in.
 *
 * These wrap grammY's Telegram API to provide safer primitives for the
 * common "fire and hope" operations where failures are expected at scale
 * (user deleted the message, user blocked the bot, rate limiting, etc.).
 */

import { GrammyError } from "grammy";
import { isBlockedByUserError } from "./errors";

/**
 * Safely send a message to a user, handling the case where they blocked the bot
 * Returns true if message was sent successfully, false if user blocked the bot
 */
export async function safeSendMessage(
  ctx: {
    reply: (
      message: string,
      options?: Record<string, unknown>
    ) => Promise<unknown>;
    from?: { id?: number; username?: string };
    chat?: { id?: number };
  },
  message: string,
  options?: Record<string, unknown>
): Promise<boolean> {
  try {
    await ctx.reply(message, options);
    return true;
  } catch (error: unknown) {
    if (isBlockedByUserError(error)) {
      const { logger } = await import("../logger");
      logger.info("User has blocked the bot", {
        userId: ctx.from?.id,
        username: ctx.from?.username,
        chatId: ctx.chat?.id,
      });
      return false;
    }
    // Re-throw other errors
    throw error;
  }
}

/**
 * Delete a message with retry logic and exponential backoff
 * Telegram API can fail due to network issues or race conditions
 *
 * @param telegram - Telegram API instance
 * @param chatId - Chat ID where the message is located
 * @param messageId - Message ID to delete
 * @param maxRetries - Maximum number of retry attempts (default: 3)
 * @param baseDelayMs - Base delay for exponential backoff (default: 100ms)
 * @returns Object with success status and error details if failed
 */
export async function deleteMessageWithRetry(
  telegram: any,
  chatId: number,
  messageId: number,
  maxRetries: number = 3,
  baseDelayMs: number = 100
): Promise<{ success: boolean; error?: string; isPermanent?: boolean }> {
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      await telegram.deleteMessage(chatId, messageId);

      // Log successful retry if it wasn't the first attempt
      if (attempt > 0) {
        const { logger } = await import("../logger");
        logger.debug("Message deleted successfully after retry", {
          chatId,
          messageId,
          attempt: attempt + 1,
        });
      }

      return { success: true };
    } catch (error) {
      lastError = error;

      // Extract error details from GrammyError or legacy error shapes
      let errorMessage: string;
      let errorCode: number | undefined;

      if (error instanceof GrammyError) {
        errorMessage = error.description;
        errorCode = error.error_code;
      } else {
        const err = error as {
          message?: string;
          description?: string;
          response?: { error_code?: number };
        };
        errorMessage = err.message || err.description || String(error);
        errorCode = err.response?.error_code;
      }

      // Check for permanent failures that shouldn't be retried
      const isPermanentFailure =
        errorMessage.includes("message to delete not found") ||
        errorMessage.includes("message can't be deleted") ||
        errorMessage.includes("MESSAGE_DELETE_FORBIDDEN") ||
        errorMessage.includes("message is too old") ||
        (errorCode === 400 &&
          (errorMessage.includes("message to delete not found") ||
            errorMessage.includes("message can't be deleted")));

      if (isPermanentFailure) {
        const { logger } = await import("../logger");
        logger.debug("Message deletion failed with permanent error", {
          chatId,
          messageId,
          errorMessage,
          errorCode,
        });
        return {
          success: false,
          error: errorMessage,
          isPermanent: true,
        };
      }

      // If this wasn't the last attempt, wait and retry
      if (attempt < maxRetries - 1) {
        const backoffMs = Math.pow(2, attempt) * baseDelayMs;
        const { logger } = await import("../logger");
        logger.debug("Message deletion failed, retrying", {
          chatId,
          messageId,
          attempt: attempt + 1,
          maxRetries,
          backoffMs,
          errorMessage,
        });
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  // All retries failed
  let errorMessage: string;
  if (lastError instanceof GrammyError) {
    errorMessage = lastError.description;
  } else {
    const err = lastError as {
      message?: string;
      description?: string;
    };
    errorMessage = err?.message || err?.description || String(lastError);
  }

  return {
    success: false,
    error: errorMessage,
    isPermanent: false,
  };
}

/**
 * Safely delete a message, silently ignoring expected failures
 *
 * Use this for UI cleanup where failure is acceptable (e.g., deleting menu messages,
 * confirmation dialogs). For critical deletions where failure should be tracked,
 * use deleteMessageWithRetry instead.
 *
 * Expected failures that are silently ignored:
 * - Message already deleted (404/400 "message to delete not found")
 * - Message too old to delete
 * - No permission to delete
 *
 * @param telegram - Telegram API instance
 * @param chatId - Chat ID where the message is located
 * @param messageId - Message ID to delete
 * @returns true if deleted successfully, false if deletion failed (silently)
 */
export async function safeDeleteMessage(
  telegram: any,
  chatId: number,
  messageId: number
): Promise<boolean> {
  try {
    await telegram.deleteMessage(chatId, messageId);
    return true;
  } catch (error) {
    // Extract error details from GrammyError or legacy error shapes
    let errorMessage: string;
    let errorCode: number | undefined;

    if (error instanceof GrammyError) {
      errorMessage = error.description;
      errorCode = error.error_code;
    } else {
      const err = error as {
        message?: string;
        description?: string;
        response?: { error_code?: number; description?: string };
      };
      errorMessage =
        err.response?.description || err.message || err.description || String(error);
      errorCode = err.response?.error_code;
    }

    // These are expected failures that should be silently ignored
    const isExpectedFailure =
      errorMessage.includes("message to delete not found") ||
      errorMessage.includes("message can't be deleted") ||
      errorMessage.includes("MESSAGE_DELETE_FORBIDDEN") ||
      errorMessage.includes("message is too old") ||
      errorCode === 400 ||
      errorCode === 403;

    if (!isExpectedFailure) {
      // Log unexpected errors for debugging
      const { logger } = await import("../logger");
      logger.warn("Unexpected error deleting message", {
        chatId,
        messageId,
        errorMessage,
        errorCode,
      });
    }

    return false;
  }
}
