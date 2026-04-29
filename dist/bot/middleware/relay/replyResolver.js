"use strict";
/**
 * Reply Resolver Module
 *
 * Handles resolution of reply chains when a user replies to a relayed message.
 * Performs retry-based mapping lookup to handle race conditions with batch storage,
 * and prepares quoted fallback text when the original mapping cannot be found.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveReplyChain = resolveReplyChain;
const mediaService_1 = require("../../services/mediaService");
const user_1 = require("../../services/user");
const rankService_1 = require("../../services/rankService");
const logger_1 = require("../../../utils/logger");
const messageFormatting_1 = require("../../../utils/messageFormatting");
const messageMapper_1 = require("./messageMapper");
/**
 * Retry delays for mapping lookup (in milliseconds).
 * More aggressive delays to handle large relays that can take 30-60 seconds.
 * Total wait: up to 6.7 seconds across 5 retries.
 */
const RETRY_DELAYS = [200, 500, 1000, 2000, 3000];
const MAX_RETRIES = RETRY_DELAYS.length;
/**
 * Resolve a reply chain for a message that is replying to another relayed message.
 *
 * Uses retry logic to handle the race condition where mappings are batch-stored
 * AFTER relay completes, creating a timing window where fast replies might not
 * find the mapping yet.
 *
 * Falls back to parsing the relayed message header directly if the mapping
 * cannot be found after retries.
 *
 * @param msg - The incoming Telegram message
 * @param userId - Database user ID of the sender
 * @param telegramId - Telegram user ID of the sender
 * @returns Resolution result with reply info, or all-undefined if not a reply
 */
async function resolveReplyChain(msg, userId, telegramId) {
    const emptyResult = {
        replyToMessageId: undefined,
        repliedToAlias: undefined,
        quotedMessagePrefix: undefined,
    };
    // DEBUG: Log reply_to_message detection
    const hasReplyProperty = "reply_to_message" in msg;
    const replyValue = msg.reply_to_message;
    logger_1.logger.info(`[REPLY_DEBUG] Checking for reply: hasProperty=${hasReplyProperty}, value=${replyValue ? 'present' : 'missing'}, msgId=${msg.message_id}`);
    if (replyValue) {
        logger_1.logger.info(`[REPLY_DEBUG] reply_to_message details: message_id=${replyValue.message_id}, from=${JSON.stringify(replyValue.from)}`);
    }
    if (!("reply_to_message" in msg) || !msg.reply_to_message) {
        return emptyResult;
    }
    // Attempt to find the original message mapping with retries
    const originalDbMessageId = await lookupOriginalMessageWithRetries(telegramId, msg.reply_to_message.message_id, userId);
    if (originalDbMessageId) {
        return resolveFromMapping(originalDbMessageId);
    }
    // FALLBACK: Could not find reply mapping after retries
    logger_1.logger.warn(`Reply mapping not found after ${MAX_RETRIES} retries, using quoted fallback ` +
        `for user ${userId} replying to telegram_msg_id ${msg.reply_to_message.message_id}`);
    return resolveFromMessageContent(msg.reply_to_message);
}
/**
 * Look up the original database message ID with retry logic.
 *
 * Retries with exponential backoff to handle the race condition where
 * batch-stored mappings may not be available immediately after relay.
 */
async function lookupOriginalMessageWithRetries(telegramId, replyToTelegramMessageId, userId) {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        const originalDbMessageId = await (0, messageMapper_1.getOriginalMessageId)(telegramId, replyToTelegramMessageId, userId);
        if (originalDbMessageId) {
            return originalDbMessageId;
        }
        if (attempt < MAX_RETRIES - 1) {
            // Wait before retry with exponential backoff
            await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]));
            logger_1.logger.debug(`Retry ${attempt + 1}/${MAX_RETRIES} for reply mapping lookup - user ${userId} replying to telegram_msg_id ${replyToTelegramMessageId}`);
        }
    }
    return undefined;
}
/**
 * Resolve reply information from a successful mapping lookup.
 * Fetches the original message and sender to build the reply context.
 */
async function resolveFromMapping(originalDbMessageId) {
    const originalMessage = await (0, mediaService_1.getMessageById)(originalDbMessageId);
    if (!originalMessage) {
        return {
            replyToMessageId: undefined,
            repliedToAlias: undefined,
            quotedMessagePrefix: undefined,
        };
    }
    const originalSender = await (0, user_1.getUserById)(originalMessage.sender_user_id);
    if (!originalSender) {
        return {
            replyToMessageId: undefined,
            repliedToAlias: undefined,
            quotedMessagePrefix: undefined,
        };
    }
    const repliedToAlias = originalSender.alias || undefined;
    logger_1.logger.debug(`Reply detected: replying to message ${originalDbMessageId} from ${repliedToAlias}`);
    // Always prepare fallback quote in case some recipients don't have the original
    // (e.g., they blocked the sender, or partial relay failure)
    const quotedMessagePrefix = (0, messageFormatting_1.formatQuotedMessage)({
        senderAlias: originalSender.alias || "Unknown",
        senderRankEmoji: (0, rankService_1.getRankEmoji)(originalSender.reputation),
        messageType: originalMessage.type,
        content: originalMessage.caption || undefined,
    });
    return {
        replyToMessageId: originalDbMessageId,
        repliedToAlias,
        quotedMessagePrefix,
    };
}
/**
 * Resolve reply information by parsing the content of the relayed message directly.
 * Used as a fallback when the mapping lookup fails after all retries.
 *
 * This happens when:
 * 1. User replied extremely fast (race condition with batch storage)
 * 2. Mapping was never stored (partial batch failure)
 * 3. Cache evicted and DB lookup failed
 */
function resolveFromMessageContent(replyMsg) {
    if (!("text" in replyMsg || "caption" in replyMsg)) {
        return {
            replyToMessageId: undefined,
            repliedToAlias: undefined,
            quotedMessagePrefix: undefined,
        };
    }
    const content = ("text" in replyMsg ? replyMsg.text : replyMsg.caption) || "";
    // Parse the relayed message format to extract alias/rank
    // Format is usually: "[emoji] Alias\n\n[content]"
    const parsed = (0, messageFormatting_1.parseRelayedMessageHeader)(content);
    const quotedMessagePrefix = (0, messageFormatting_1.formatQuotedMessage)({
        senderAlias: parsed.alias || "Unknown",
        senderRankEmoji: parsed.emoji || "",
        messageType: (0, mediaService_1.getMessageType)({ message: replyMsg }) || "text",
        content: parsed.content,
    });
    logger_1.logger.info(`Using fallback quote for reply: alias=${parsed.alias}, emoji=${parsed.emoji}`);
    return {
        replyToMessageId: undefined,
        repliedToAlias: undefined,
        quotedMessagePrefix,
    };
}
