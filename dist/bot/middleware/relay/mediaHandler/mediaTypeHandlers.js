"use strict";
/**
 * Media Type Handlers
 *
 * Type-specific message sending functions for different media types
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendTextToRecipient = sendTextToRecipient;
exports.sendPhotoToRecipient = sendPhotoToRecipient;
exports.sendVideoToRecipient = sendVideoToRecipient;
exports.sendDocumentToRecipient = sendDocumentToRecipient;
exports.sendAudioToRecipient = sendAudioToRecipient;
exports.sendVoiceToRecipient = sendVoiceToRecipient;
exports.sendAnimationToRecipient = sendAnimationToRecipient;
exports.sendStickerToRecipient = sendStickerToRecipient;
const telegram_1 = require("../../../../utils/telegram");
const rateLimit_1 = require("../../../services/rateLimit");
const settingsManager_1 = require("../../../../utils/settingsManager");
const ratingService_1 = require("../../../services/ratingService");
const logger_1 = require("../../../../utils/logger");
/**
 * Send text message to recipient
 */
async function sendTextToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, protectContent, messageThreadId, senderTelegramId) {
    let formattedText = (0, telegram_1.formatTextMessage)(rankEmoji, alias, msg.text, replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        formattedText = quotedMessagePrefix + formattedText;
    }
    return await (0, rateLimit_1.sendMessageRateLimited)(telegram, recipientTelegramId, formattedText, {
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
    });
}
/**
 * Send photo message to recipient
 */
async function sendPhotoToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId) {
    // Log function entry to verify it's being called
    logger_1.logger.info("[RATING] sendPhotoToRecipient called", {
        messageId: messageId ?? null,
        recipientTelegramId,
        hasMessageId: messageId !== undefined,
    });
    let caption = (0, telegram_1.formatMediaCaption)(rankEmoji, alias, msg.caption, replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        caption = quotedMessagePrefix + caption;
    }
    // Build rating keyboard if enabled and messageId provided
    let reply_markup = undefined;
    const ratingsEnabled = settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", false);
    logger_1.logger.info("[RATING] Photo relay - checking rating keyboard", {
        messageId: messageId ?? null,
        ratingsEnabled,
        recipientTelegramId,
        settingsManagerHasValue: settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", "DEFAULT") !== "DEFAULT",
    });
    if (messageId) {
        if (ratingsEnabled) {
            logger_1.logger.info("[RATING] Adding rating keyboard to photo", {
                messageId,
                recipientTelegramId,
            });
            const counts = await (0, ratingService_1.getRatingCounts)(messageId);
            logger_1.logger.info("[RATING] Got rating counts", { messageId, counts });
            reply_markup = (0, ratingService_1.buildRatingKeyboard)(messageId, counts);
            logger_1.logger.info("[RATING] Built keyboard", { messageId, hasReplyMarkup: !!reply_markup });
        }
        else {
            logger_1.logger.info("[RATING] Ratings disabled, skipping keyboard", { messageId });
        }
    }
    else {
        logger_1.logger.warn("[RATING] No messageId provided, cannot add rating keyboard");
    }
    return await (0, rateLimit_1.sendPhotoRateLimited)(telegram, recipientTelegramId, msg.photo[msg.photo.length - 1].file_id, {
        caption,
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        show_caption_above_media: msg.show_caption_above_media || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
        reply_markup,
    });
}
/**
 * Send video message to recipient
 */
async function sendVideoToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId) {
    let caption = (0, telegram_1.formatMediaCaption)(rankEmoji, alias, msg.caption, replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        caption = quotedMessagePrefix + caption;
    }
    // Build rating keyboard if enabled and messageId provided
    let reply_markup = undefined;
    if (messageId) {
        const ratingsEnabled = settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", false);
        if (ratingsEnabled) {
            const counts = await (0, ratingService_1.getRatingCounts)(messageId);
            reply_markup = (0, ratingService_1.buildRatingKeyboard)(messageId, counts);
        }
    }
    // Pass video cover and start_timestamp if available (Bot API 8.3+)
    const videoCover = msg.video.cover;
    const coverFileId = videoCover?.length > 0
        ? videoCover[videoCover.length - 1].file_id
        : undefined;
    const startTimestamp = msg.video.start_timestamp;
    return await (0, rateLimit_1.sendVideoRateLimited)(telegram, recipientTelegramId, msg.video.file_id, {
        caption,
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        show_caption_above_media: msg.show_caption_above_media || undefined,
        cover: coverFileId || undefined,
        start_timestamp: startTimestamp || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
        reply_markup,
    });
}
/**
 * Send document message to recipient
 */
async function sendDocumentToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId) {
    let caption = (0, telegram_1.formatMediaCaption)(rankEmoji, alias, msg.caption, replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        caption = quotedMessagePrefix + caption;
    }
    // Build rating keyboard if enabled and messageId provided
    let reply_markup = undefined;
    if (messageId) {
        const ratingsEnabled = settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", false);
        if (ratingsEnabled) {
            const counts = await (0, ratingService_1.getRatingCounts)(messageId);
            reply_markup = (0, ratingService_1.buildRatingKeyboard)(messageId, counts);
        }
    }
    return await (0, rateLimit_1.sendDocumentRateLimited)(telegram, recipientTelegramId, msg.document.file_id, {
        caption,
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        show_caption_above_media: msg.show_caption_above_media || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
        reply_markup,
    });
}
/**
 * Send audio message to recipient
 */
async function sendAudioToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId) {
    let caption = (0, telegram_1.formatMediaCaption)(rankEmoji, alias, msg.caption, replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        caption = quotedMessagePrefix + caption;
    }
    // Build rating keyboard if enabled and messageId provided
    let reply_markup = undefined;
    if (messageId) {
        const ratingsEnabled = settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", false);
        if (ratingsEnabled) {
            const counts = await (0, ratingService_1.getRatingCounts)(messageId);
            reply_markup = (0, ratingService_1.buildRatingKeyboard)(messageId, counts);
        }
    }
    return await (0, rateLimit_1.sendAudioRateLimited)(telegram, recipientTelegramId, msg.audio.file_id, {
        caption,
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
        reply_markup,
    });
}
/**
 * Send voice message to recipient
 */
async function sendVoiceToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId) {
    let caption = (0, telegram_1.formatMediaCaption)(rankEmoji, alias, msg.caption, replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        caption = quotedMessagePrefix + caption;
    }
    // Build rating keyboard if enabled and messageId provided
    let reply_markup = undefined;
    if (messageId) {
        const ratingsEnabled = settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", false);
        if (ratingsEnabled) {
            const counts = await (0, ratingService_1.getRatingCounts)(messageId);
            reply_markup = (0, ratingService_1.buildRatingKeyboard)(messageId, counts);
        }
    }
    return await (0, rateLimit_1.sendVoiceRateLimited)(telegram, recipientTelegramId, msg.voice.file_id, {
        caption,
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
        reply_markup,
    });
}
/**
 * Send animation message to recipient
 */
async function sendAnimationToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, messageId, protectContent, messageThreadId, senderTelegramId) {
    let caption = (0, telegram_1.formatMediaCaption)(rankEmoji, alias, msg.caption, replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        caption = quotedMessagePrefix + caption;
    }
    // Build rating keyboard if enabled and messageId provided
    let reply_markup = undefined;
    if (messageId) {
        const ratingsEnabled = settingsManager_1.settingsManager.getOrDefault("media_ratings_enabled", false);
        if (ratingsEnabled) {
            const counts = await (0, ratingService_1.getRatingCounts)(messageId);
            reply_markup = (0, ratingService_1.buildRatingKeyboard)(messageId, counts);
        }
    }
    return await (0, rateLimit_1.sendAnimationRateLimited)(telegram, recipientTelegramId, msg.animation.file_id, {
        caption,
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        show_caption_above_media: msg.show_caption_above_media || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
        reply_markup,
    });
}
/**
 * Send sticker message to recipient
 * Note: Stickers don't support captions, so we send alias as a text message first
 */
async function sendStickerToRecipient(telegram, recipientTelegramId, msg, rankEmoji, alias, replyToAlias, replyToMessageId, roleId, isWhitelisted, quotedMessagePrefix, reputation, protectContent, messageThreadId, senderTelegramId) {
    // Stickers don't support captions, so send alias as a text message first
    let aliasText = (0, telegram_1.formatTextMessage)(rankEmoji, alias, "", replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);
    // If recipient doesn't have the reply message, prepend quoted fallback
    if (quotedMessagePrefix && !replyToMessageId) {
        aliasText = quotedMessagePrefix + aliasText;
    }
    await (0, rateLimit_1.sendMessageRateLimited)(telegram, recipientTelegramId, aliasText, {
        parse_mode: "HTML",
        message_thread_id: messageThreadId || undefined,
        protect_content: protectContent || undefined,
        reply_parameters: replyToMessageId
            ? {
                message_id: replyToMessageId,
            }
            : undefined,
    });
    // Then send the sticker (with message effect if present)
    return await (0, rateLimit_1.sendStickerRateLimited)(telegram, recipientTelegramId, msg.sticker.file_id, {
        message_thread_id: messageThreadId || undefined,
        message_effect_id: msg.effect_id || undefined,
        protect_content: protectContent || undefined,
    });
}
