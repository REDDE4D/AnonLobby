"use strict";
/**
 * Single Message Relay Module
 *
 * Handles relaying individual messages to recipients with retry logic
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.relaySingleMessageToRecipient = relaySingleMessageToRecipient;
exports.relaySingleMediaGroupMessage = relaySingleMediaGroupMessage;
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const types_1 = require("../types");
const mediaTypeHandlers_1 = require("./mediaTypeHandlers");
/**
 * Relay single message to a recipient with retry logic
 * Returns RelayResult with message (if successful) and deactivation status
 */
async function relaySingleMessageToRecipient(params) {
    const { ctx, recipientTelegramId, msg, messageType, rankEmoji, alias, replyToAlias, replyToMessageId, retries = types_1.RELAY_CONFIG.MAX_RETRIES, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId, } = params;
    const maxRetries = retries;
    let lastError;
    logger_1.logger.info("[RATING] relaySingleMessageToRecipient called", {
        messageId: messageId ?? null,
        messageType,
        recipientTelegramId,
        hasMessageId: messageId !== undefined,
    });
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            let result;
            // Route to appropriate handler based on message type
            if (messageType === "text" && "text" in msg) {
                result = await (0, mediaTypeHandlers_1.sendTextToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "photo" && "photo" in msg) {
                result = await (0, mediaTypeHandlers_1.sendPhotoToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "video" && "video" in msg) {
                result = await (0, mediaTypeHandlers_1.sendVideoToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "document" && "document" in msg) {
                result = await (0, mediaTypeHandlers_1.sendDocumentToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "audio" && "audio" in msg) {
                result = await (0, mediaTypeHandlers_1.sendAudioToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "voice" && "voice" in msg) {
                result = await (0, mediaTypeHandlers_1.sendVoiceToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "animation" && "animation" in msg) {
                result = await (0, mediaTypeHandlers_1.sendAnimationToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "sticker" && "sticker" in msg) {
                result = await (0, mediaTypeHandlers_1.sendStickerToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, protectContent, messageThreadId, senderTelegramId);
            }
            // Success - log if retry was needed
            if (result) {
                if (attempt > 0) {
                    logger_1.logger.info("Successfully relayed message after retry", {
                        recipientTelegramId,
                        messageType,
                        attempt: attempt + 1,
                    });
                }
                return { message: result, isDeactivated: false, isThreadNotFound: false };
            }
        }
        catch (error) {
            lastError = error;
            // Check if error indicates user deactivation/blocking (permanent failure)
            if ((0, telegram_1.isUserDeactivatedError)(error)) {
                logger_1.logger.warn("User is deactivated or has blocked bot", {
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
            if (messageThreadId && (0, telegram_1.isThreadNotFoundError)(error)) {
                logger_1.logger.warn("Topic thread not found - user may have deleted the topic", {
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
            const rateLimitInfo = (0, telegram_1.isRateLimitError)(error);
            if (rateLimitInfo.isRateLimited) {
                // Use Telegram's retry_after value (plus small buffer) for rate limit errors
                const waitMs = (rateLimitInfo.retryAfterSeconds + 1) * 1000;
                logger_1.logger.warn("Rate limited by Telegram, waiting before retry", {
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
                const backoffMs = Math.pow(2, attempt) * types_1.RELAY_CONFIG.RELAY_BACKOFF_BASE_MS;
                logger_1.logger.warn("Failed to relay message, retrying", {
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
    logger_1.logger.error("Failed to relay message to recipient after all retries", {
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
async function relaySingleMediaGroupMessage(ctx, recipientTelegramId, msg, messageType, rankEmoji, alias, albumNumber, replyToAlias, retries = types_1.RELAY_CONFIG.MAX_RETRIES, roleId, reputation, messageId, protectContent, messageThreadId, senderTelegramId) {
    const maxRetries = retries;
    let lastError;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            let result;
            // Route to appropriate handler based on message type (no reply parameters for media group items)
            if (messageType === "photo" && "photo" in msg) {
                result = await (0, mediaTypeHandlers_1.sendPhotoToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, undefined, roleId, undefined, undefined, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "video" && "video" in msg) {
                result = await (0, mediaTypeHandlers_1.sendVideoToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, undefined, roleId, undefined, undefined, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "document" && "document" in msg) {
                result = await (0, mediaTypeHandlers_1.sendDocumentToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, undefined, roleId, undefined, undefined, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "audio" && "audio" in msg) {
                result = await (0, mediaTypeHandlers_1.sendAudioToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, undefined, roleId, undefined, undefined, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "animation" && "animation" in msg) {
                result = await (0, mediaTypeHandlers_1.sendAnimationToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, undefined, roleId, undefined, undefined, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "voice" && "voice" in msg) {
                result = await (0, mediaTypeHandlers_1.sendVoiceToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, undefined, roleId, undefined, undefined, reputation, messageId, protectContent, messageThreadId, senderTelegramId);
            }
            else if (messageType === "sticker" && "sticker" in msg) {
                result = await (0, mediaTypeHandlers_1.sendStickerToRecipient)(ctx.api, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, undefined, roleId, undefined, undefined, reputation, protectContent, messageThreadId, senderTelegramId);
            }
            // Success - log if retry was needed
            if (result) {
                if (attempt > 0) {
                    logger_1.logger.info("Successfully relayed media group message after retry", {
                        recipientTelegramId,
                        messageType,
                        albumNumber,
                        attempt: attempt + 1,
                    });
                }
                return result;
            }
        }
        catch (error) {
            lastError = error;
            // Check for rate limiting (429 errors)
            const rateLimitInfo = (0, telegram_1.isRateLimitError)(error);
            if (rateLimitInfo.isRateLimited) {
                // Use Telegram's retry_after value (plus small buffer) for rate limit errors
                const waitMs = (rateLimitInfo.retryAfterSeconds + 1) * 1000;
                logger_1.logger.warn("Rate limited by Telegram, waiting before retry", {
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
                const backoffMs = Math.pow(2, attempt) * types_1.RELAY_CONFIG.RELAY_BACKOFF_BASE_MS;
                logger_1.logger.warn("Failed to relay media group message, retrying", {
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
    logger_1.logger.error("Failed to relay media group message to recipient after all retries", {
        recipientTelegramId,
        messageType,
        albumNumber,
        maxRetries,
        error: lastError,
    });
    return null;
}
