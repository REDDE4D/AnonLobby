"use strict";
/**
 * Telegram send/delete helpers with error classification baked in.
 *
 * These wrap grammY's Telegram API to provide safer primitives for the
 * common "fire and hope" operations where failures are expected at scale
 * (user deleted the message, user blocked the bot, rate limiting, etc.).
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.safeSendMessage = safeSendMessage;
exports.deleteMessageWithRetry = deleteMessageWithRetry;
exports.safeDeleteMessage = safeDeleteMessage;
const grammy_1 = require("grammy");
const errors_1 = require("./errors");
/**
 * Safely send a message to a user, handling the case where they blocked the bot
 * Returns true if message was sent successfully, false if user blocked the bot
 */
async function safeSendMessage(ctx, message, options) {
    try {
        await ctx.reply(message, options);
        return true;
    }
    catch (error) {
        if ((0, errors_1.isBlockedByUserError)(error)) {
            const { logger } = await Promise.resolve().then(() => __importStar(require("../logger")));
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
async function deleteMessageWithRetry(telegram, chatId, messageId, maxRetries = 3, baseDelayMs = 100) {
    let lastError;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            await telegram.deleteMessage(chatId, messageId);
            // Log successful retry if it wasn't the first attempt
            if (attempt > 0) {
                const { logger } = await Promise.resolve().then(() => __importStar(require("../logger")));
                logger.debug("Message deleted successfully after retry", {
                    chatId,
                    messageId,
                    attempt: attempt + 1,
                });
            }
            return { success: true };
        }
        catch (error) {
            lastError = error;
            // Extract error details from GrammyError or legacy error shapes
            let errorMessage;
            let errorCode;
            if (error instanceof grammy_1.GrammyError) {
                errorMessage = error.description;
                errorCode = error.error_code;
            }
            else {
                const err = error;
                errorMessage = err.message || err.description || String(error);
                errorCode = err.response?.error_code;
            }
            // Check for permanent failures that shouldn't be retried
            const isPermanentFailure = errorMessage.includes("message to delete not found") ||
                errorMessage.includes("message can't be deleted") ||
                errorMessage.includes("MESSAGE_DELETE_FORBIDDEN") ||
                errorMessage.includes("message is too old") ||
                (errorCode === 400 &&
                    (errorMessage.includes("message to delete not found") ||
                        errorMessage.includes("message can't be deleted")));
            if (isPermanentFailure) {
                const { logger } = await Promise.resolve().then(() => __importStar(require("../logger")));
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
                const { logger } = await Promise.resolve().then(() => __importStar(require("../logger")));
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
    let errorMessage;
    if (lastError instanceof grammy_1.GrammyError) {
        errorMessage = lastError.description;
    }
    else {
        const err = lastError;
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
async function safeDeleteMessage(telegram, chatId, messageId) {
    try {
        await telegram.deleteMessage(chatId, messageId);
        return true;
    }
    catch (error) {
        // Extract error details from GrammyError or legacy error shapes
        let errorMessage;
        let errorCode;
        if (error instanceof grammy_1.GrammyError) {
            errorMessage = error.description;
            errorCode = error.error_code;
        }
        else {
            const err = error;
            errorMessage =
                err.response?.description || err.message || err.description || String(error);
            errorCode = err.response?.error_code;
        }
        // These are expected failures that should be silently ignored
        const isExpectedFailure = errorMessage.includes("message to delete not found") ||
            errorMessage.includes("message can't be deleted") ||
            errorMessage.includes("MESSAGE_DELETE_FORBIDDEN") ||
            errorMessage.includes("message is too old") ||
            errorCode === 400 ||
            errorCode === 403;
        if (!isExpectedFailure) {
            // Log unexpected errors for debugging
            const { logger } = await Promise.resolve().then(() => __importStar(require("../logger")));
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
