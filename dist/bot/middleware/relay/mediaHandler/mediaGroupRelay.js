"use strict";
/**
 * Media Group Relay Module
 *
 * Handles relaying media groups (albums) to recipients
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.relayMediaGroupToRecipient = relayMediaGroupToRecipient;
const telegram_1 = require("../../../../utils/telegram");
const rateLimit_1 = require("../../../services/rateLimit");
const logger_1 = require("../../../../utils/logger");
const types_1 = require("../types");
const settingsManager_1 = require("../../../../utils/settingsManager");
const ratingService_1 = require("../../../services/ratingService");
/**
 * Relay a complete media group (album) to a recipient
 * Uses sendMediaGroup to send all items together
 * Returns RelayResult with messages (if successful) and deactivation status
 */
async function relayMediaGroupToRecipient(ctx, recipientTelegramId, messages, messageType, rankEmoji, alias, albumNumber, replyToAlias, replyToMessageId, retries = types_1.RELAY_CONFIG.MAX_RETRIES, roleId, reputation, messageIds, // Database message IDs for rating buttons
protectContent, messageThreadId, senderTelegramId) {
    const maxRetries = retries;
    let lastError;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
        try {
            // Track seen file IDs to detect and remove duplicates within the media group
            const seenFileIds = new Set();
            // Track whether the header has been applied to any item yet
            // (first non-filtered item gets it, not strictly index 0)
            let headerApplied = false;
            // Build media array for sendMediaGroup
            const media = messages
                .map((msg) => {
                // Extract file_id based on media type
                let fileId;
                if ("photo" in msg && msg.photo) {
                    fileId = msg.photo[msg.photo.length - 1].file_id;
                }
                else if ("video" in msg && msg.video) {
                    fileId = msg.video.file_id;
                }
                else if ("document" in msg && msg.document) {
                    fileId = msg.document.file_id;
                }
                else if ("audio" in msg && msg.audio) {
                    fileId = msg.audio.file_id;
                }
                else if ("animation" in msg && msg.animation) {
                    fileId = msg.animation.file_id;
                }
                // Skip duplicates silently
                if (fileId && seenFileIds.has(fileId)) {
                    logger_1.logger.debug(`[MEDIA_GROUP] Skipping duplicate media: fileId=${fileId}, recipientId=${recipientTelegramId}`);
                    return null;
                }
                // Mark this file as seen
                if (fileId) {
                    seenFileIds.add(fileId);
                }
                // Build caption (only for first non-filtered item to avoid repetition)
                // Uses headerApplied flag instead of index === 0 to handle duplicate filtering
                let caption = "";
                if (!headerApplied) {
                    headerApplied = true;
                    const msgCaption = ("caption" in msg && msg.caption) || undefined;
                    // ADD: Validate inputs before calling formatMediaCaption
                    if (!rankEmoji || !alias) {
                        logger_1.logger.error("[MEDIA_GROUP] Invalid relay params before format", {
                            recipientTelegramId,
                            rankEmoji,
                            alias,
                            albumNumber,
                        });
                        // Use fallbacks
                        rankEmoji = rankEmoji || "🔰";
                        alias = alias || "Unknown User";
                    }
                    caption = (0, telegram_1.formatMediaCaption)(rankEmoji, alias, msgCaption, replyToAlias, roleId, undefined, reputation, senderTelegramId);
                    // Defensive: Ensure caption is never empty for first item
                    if (!caption || caption.trim() === "") {
                        logger_1.logger.error("[MEDIA_GROUP] First item caption is empty after format", {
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
                }
                else if ("caption" in msg && msg.caption) {
                    // For other items, include their original caption with HTML escaping
                    caption = (0, telegram_1.escapeHtml)(msg.caption);
                }
                // ADDED: Explicitly set empty caption for items without captions
                // (prevents undefined from being passed to Telegram API)
                // Build media object based on type
                if ("photo" in msg && msg.photo) {
                    return {
                        type: "photo",
                        media: msg.photo[msg.photo.length - 1].file_id,
                        caption,
                        parse_mode: "HTML",
                    };
                }
                else if ("video" in msg && msg.video) {
                    return {
                        type: "video",
                        media: msg.video.file_id,
                        caption,
                        parse_mode: "HTML",
                    };
                }
                else if ("document" in msg && msg.document) {
                    return {
                        type: "document",
                        media: msg.document.file_id,
                        caption,
                        parse_mode: "HTML",
                    };
                }
                else if ("audio" in msg && msg.audio) {
                    return {
                        type: "audio",
                        media: msg.audio.file_id,
                        caption,
                        parse_mode: "HTML",
                    };
                }
                else if ("animation" in msg && msg.animation) {
                    return {
                        type: "animation",
                        media: msg.animation.file_id,
                        caption,
                        parse_mode: "HTML",
                    };
                }
                // Fallback - should not happen
                return null;
            })
                .filter((item) => item !== null);
            if (media.length === 0) {
                logger_1.logger.error("[MEDIA_GROUP] No valid media items in group");
                return { message: null, isDeactivated: false, isThreadNotFound: false };
            }
            logger_1.logger.debug(`[MEDIA_GROUP] Sending media group: recipientId=${recipientTelegramId}, ` +
                `count=${media.length}, album=${albumNumber}, attempt=${attempt + 1}, ` +
                `mediaTypes=[${media.map((m) => m.type).join(", ")}]`);
            // Send media group
            const result = await (0, rateLimit_1.sendMediaGroupRateLimited)(ctx.api, recipientTelegramId, media, {
                protect_content: protectContent || undefined,
                message_thread_id: messageThreadId || undefined,
                reply_parameters: replyToMessageId
                    ? {
                        message_id: replyToMessageId,
                    }
                    : undefined,
            });
            if (result) {
                if (attempt > 0) {
                    logger_1.logger.info(`[MEDIA_GROUP] Sent media group after retry: ` +
                        `recipientId=${recipientTelegramId}, attempt=${attempt + 1}`);
                }
                else {
                    logger_1.logger.debug(`[MEDIA_GROUP] Sent media group: ` +
                        `recipientId=${recipientTelegramId}, ` +
                        `messageType=${messageType}, albumNumber=${albumNumber}, ` +
                        `sentCount=${messages.length}, resultCount=${result.length}`);
                }
                // ADDED: Small delay to ensure media group processes before rating buttons
                // This prevents rate limiter from batching all media groups before button messages
                // when multiple albums are sent in rapid succession
                await new Promise(resolve => setTimeout(resolve, 75));
                // Send follow-up message with rating buttons
                // (Telegram's sendMediaGroup doesn't support reply_markup)
                let buttonMessageId;
                if (messageIds && messageIds.length > 0) {
                    try {
                        const ratingsEnabled = settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", false);
                        if (ratingsEnabled) {
                            // Use first message ID for rating the entire album
                            const firstMessageId = messageIds[0];
                            const counts = await (0, ratingService_1.getRatingCounts)(firstMessageId);
                            const keyboard = (0, ratingService_1.buildRatingKeyboard)(firstMessageId, counts);
                            // Build descriptive button text with album identifier
                            const albumSize = messageIds.length;
                            const albumIdentifier = messageIds[0]; // First database message ID
                            const itemText = albumSize === 1 ? "item" : "items";
                            const buttonText = `📊 Rate this ${albumSize}-${itemText} album #${albumIdentifier}`;
                            const buttonMessage = await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, recipientTelegramId, buttonText, {
                                protect_content: protectContent || undefined,
                                message_thread_id: messageThreadId || undefined,
                                reply_markup: keyboard,
                            });
                            // Store button message ID for later return
                            if (buttonMessage && "message_id" in buttonMessage) {
                                buttonMessageId = buttonMessage.message_id;
                            }
                            logger_1.logger.debug(`[MEDIA_GROUP] Sent rating keyboard for album (message ${firstMessageId})`);
                        }
                    }
                    catch (keyboardError) {
                        // Non-critical - log but don't fail the relay
                        logger_1.logger.error("[MEDIA_GROUP] Failed to send rating keyboard", {
                            error: keyboardError,
                            recipientTelegramId,
                            messageIds,
                        });
                    }
                }
                // Include button message in result array so it gets stored in relayed_messages
                const resultWithButton = buttonMessageId
                    ? [...result, { message_id: buttonMessageId }]
                    : result;
                return { message: resultWithButton, isDeactivated: false, isThreadNotFound: false };
            }
        }
        catch (error) {
            lastError = error;
            // Check if error indicates user deactivation/blocking (permanent failure)
            if ((0, telegram_1.isUserDeactivatedError)(error)) {
                logger_1.logger.warn("User is deactivated or has blocked bot", {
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
            if (messageThreadId && (0, telegram_1.isThreadNotFoundError)(error)) {
                logger_1.logger.warn("Topic thread not found in media group relay - user may have deleted the topic", {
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
            // Exponential backoff: 200ms, 400ms, 800ms
            if (attempt < maxRetries - 1) {
                const backoffMs = Math.pow(2, attempt) * types_1.RELAY_CONFIG.RELAY_BACKOFF_BASE_MS;
                logger_1.logger.warn("Failed to relay media group, retrying", {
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
    logger_1.logger.error("Failed to relay media group to recipient after all retries", {
        recipientTelegramId,
        messageType,
        albumNumber,
        count: messages.length,
        maxRetries,
        error: lastError,
    });
    return { message: null, isDeactivated: false, isThreadNotFound: false };
}
