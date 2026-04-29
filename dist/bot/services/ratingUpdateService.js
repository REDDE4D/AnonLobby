"use strict";
/**
 * Rating Update Service
 *
 * Handles updating all relayed message copies with new rating counts.
 * Uses batching and rate limiting to handle 100-1000+ relayed copies efficiently.
 *
 * Unlike reaction updates, rating updates only modify the inline keyboard (reply_markup),
 * not the message content. This is more efficient since we don't need to reconstruct captions.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateAllRelayedMessagesWithRatings = updateAllRelayedMessagesWithRatings;
exports.updateRaterButton = updateRaterButton;
const queries_1 = require("../../db/queries");
const logger_1 = require("../../utils/logger");
const ratingService_1 = require("./ratingService");
/**
 * Batch configuration for updating relayed messages
 * Similar to relay batch processing
 */
const UPDATE_BATCH_SIZE = 100; // Update 100 messages per batch
const PARALLEL_BATCHES = 2; // Process 2 batches in parallel
const BATCH_DELAY_MS = 100; // 100ms delay between batches
/**
 * Update all relayed copies of a message with new rating counts
 *
 * Strategy:
 * 1. Fetch all relayed message IDs from relayed_messages table
 * 2. Build updated keyboard with new rating counts
 * 3. Batch process updates using editMessageReplyMarkup
 * 4. Handle errors gracefully (deleted messages, blocked users)
 */
async function updateAllRelayedMessagesWithRatings(telegram, originalMessageId, ratingCounts) {
    try {
        const startTime = Date.now();
        // Fetch all relayed message locations
        const relayedMessages = await (0, queries_1.queryMany)(`SELECT rm.recipient_user_id, rm.telegram_message_id, u.telegram_id as recipient_telegram_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = $1`, [originalMessageId]);
        if (relayedMessages.length === 0) {
            logger_1.logger.debug("[RATING] No relayed messages to update", {
                originalMessageId,
            });
            return;
        }
        logger_1.logger.info("[RATING] Updating ratings on relayed messages", {
            originalMessageId,
            relayedCount: relayedMessages.length,
            ratings: ratingCounts,
        });
        // Build rating keyboard with updated counts
        const ratingKeyboard = (0, ratingService_1.buildRatingKeyboard)(originalMessageId, ratingCounts);
        // Process in batches to avoid rate limits
        const batches = [];
        for (let i = 0; i < relayedMessages.length; i += UPDATE_BATCH_SIZE) {
            batches.push(relayedMessages.slice(i, i + UPDATE_BATCH_SIZE));
        }
        let successCount = 0;
        let failureCount = 0;
        // Process batches with parallelization
        for (let i = 0; i < batches.length; i += PARALLEL_BATCHES) {
            const batchPromises = [];
            for (let j = 0; j < PARALLEL_BATCHES && i + j < batches.length; j++) {
                const batch = batches[i + j];
                batchPromises.push(processBatch(telegram, batch, ratingKeyboard));
            }
            const results = await Promise.allSettled(batchPromises);
            // Count successes and failures
            for (const result of results) {
                if (result.status === "fulfilled") {
                    successCount += result.value.success;
                    failureCount += result.value.failures;
                }
                else {
                    failureCount += UPDATE_BATCH_SIZE; // Entire batch failed
                }
            }
            // Delay between batch groups
            if (i + PARALLEL_BATCHES < batches.length) {
                await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS));
            }
        }
        const duration = Date.now() - startTime;
        logger_1.logger.info("[RATING] Completed updating relayed messages", {
            originalMessageId,
            totalMessages: relayedMessages.length,
            successCount,
            failureCount,
            duration,
        });
    }
    catch (error) {
        logger_1.logger.error("[RATING] Error updating relayed messages", {
            error,
            originalMessageId,
        });
        throw error;
    }
}
/**
 * Process a batch of relayed message updates
 */
async function processBatch(telegram, batch, replyMarkup) {
    let successCount = 0;
    let failureCount = 0;
    for (const relayed of batch) {
        try {
            const success = await updateSingleRelayedMessage(telegram, relayed.recipient_telegram_id, relayed.telegram_message_id, replyMarkup);
            if (success) {
                successCount++;
            }
            else {
                failureCount++;
            }
        }
        catch (error) {
            logger_1.logger.debug("[RATING] Failed to update relayed message", {
                error,
                recipientUserId: relayed.recipient_user_id,
                messageId: relayed.telegram_message_id,
            });
            failureCount++;
        }
    }
    return { success: successCount, failures: failureCount };
}
/**
 * Update a single relayed message with rating keyboard
 *
 * Uses editMessageReplyMarkup to only update the inline keyboard,
 * not the message content. This is more efficient than editing text/caption.
 */
async function updateSingleRelayedMessage(telegram, chatId, messageId, replyMarkup) {
    try {
        // Only update the keyboard, not the message content
        await telegram.editMessageReplyMarkup(chatId, messageId, { reply_markup: replyMarkup });
        return true;
    }
    catch (error) {
        // Check if error is "message not modified" (keyboard is same)
        const errorMsg = String(error);
        if (errorMsg.includes("message is not modified")) {
            // This is fine - keyboard already has correct buttons
            return true;
        }
        // Check if message was deleted or chat is unavailable
        if (errorMsg.includes("message to edit not found") ||
            errorMsg.includes("chat not found") ||
            errorMsg.includes("bot was blocked") ||
            errorMsg.includes("message can't be edited")) {
            // User deleted the message or blocked the bot - this is expected
            logger_1.logger.debug("[RATING] Message no longer accessible or not editable", {
                chatId,
                messageId,
                error: errorMsg,
            });
            return false;
        }
        throw error;
    }
}
/**
 * Update only the rater's button immediately after they rate
 * This provides instant feedback without waiting for broadcast interval
 *
 * @param telegram - Telegram API client
 * @param raterChatId - Rater's Telegram chat ID
 * @param buttonMessageId - Message ID containing the rating buttons
 * @param originalMessageId - Original database message ID
 * @param counts - Updated rating counts
 */
async function updateRaterButton(telegram, raterChatId, buttonMessageId, originalMessageId, counts) {
    try {
        const ratingKeyboard = (0, ratingService_1.buildRatingKeyboard)(originalMessageId, counts);
        await telegram.editMessageReplyMarkup(raterChatId, buttonMessageId, { reply_markup: ratingKeyboard });
        logger_1.logger.debug("[RATING] Updated rater's button immediately", {
            raterChatId,
            buttonMessageId,
            originalMessageId,
            counts,
        });
    }
    catch (error) {
        const errorMsg = String(error);
        // Ignore "message not modified" - button is already up to date
        if (errorMsg.includes("message is not modified")) {
            return;
        }
        // Log but don't throw - this is non-critical
        logger_1.logger.warn("[RATING] Failed to update rater's button", {
            error,
            raterChatId,
            buttonMessageId,
            originalMessageId,
        });
    }
}
