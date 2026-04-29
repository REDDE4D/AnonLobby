"use strict";
/**
 * Reaction Update Service
 *
 * Handles updating all relayed message copies with new reaction counts.
 * Uses batching and rate limiting to handle 100-1000+ relayed copies efficiently.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateAllRelayedMessagesWithReactions = updateAllRelayedMessagesWithReactions;
const queries_1 = require("../../db/queries");
const logger_1 = require("../../utils/logger");
const reactionService_1 = require("./reactionService");
const rateLimitedSenders_1 = require("./rateLimit/rateLimitedSenders");
const rankService_1 = require("./rankService");
const telegram_1 = require("../../utils/telegram");
const roleService_1 = require("./roleService");
/**
 * Batch configuration for updating relayed messages
 * Similar to relay batch processing
 */
const UPDATE_BATCH_SIZE = 100; // Update 100 messages per batch
const PARALLEL_BATCHES = 2; // Process 2 batches in parallel
const BATCH_DELAY_MS = 100; // 100ms delay between batches
/**
 * Update all relayed copies of a message with new reaction counts
 *
 * Strategy:
 * 1. Fetch all relayed message IDs from relayed_messages table
 * 2. Get original message to reconstruct caption/text
 * 3. Batch process updates to avoid rate limits
 * 4. Handle both text and media messages differently
 */
async function updateAllRelayedMessagesWithReactions(telegram, originalMessageId, reactionCounts) {
    try {
        const startTime = Date.now();
        // Fetch all relayed message locations
        const relayedMessages = await (0, queries_1.queryMany)(`SELECT rm.recipient_user_id, rm.telegram_message_id, u.telegram_id as recipient_telegram_id, u.role_id as recipient_role_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = $1`, [originalMessageId]);
        if (relayedMessages.length === 0) {
            logger_1.logger.debug("[REACTION] No relayed messages to update", {
                originalMessageId,
            });
            return;
        }
        // Get original message with sender info to reconstruct formatted header
        const messageWithSender = await (0, queries_1.queryMany)(`SELECT
        m.id as message_id,
        m.type as message_type,
        m.caption as message_caption,
        m.replied_to_alias,
        u.alias as sender_alias,
        u.reputation as sender_reputation,
        u.role_id as sender_role_id,
        u.telegram_id as sender_telegram_id,
        u.is_whitelisted as sender_is_whitelisted
       FROM messages m
       JOIN users u ON u.id = m.sender_user_id
       WHERE m.id = $1`, [originalMessageId]);
        if (messageWithSender.length === 0) {
            logger_1.logger.error("[REACTION] Original message not found", {
                originalMessageId,
            });
            return;
        }
        const messageData = messageWithSender[0];
        logger_1.logger.info("[REACTION] Updating reactions on relayed messages", {
            originalMessageId,
            relayedCount: relayedMessages.length,
            reactions: reactionCounts,
        });
        // Format reaction display
        const reactionText = (0, reactionService_1.formatReactionDisplay)(reactionCounts);
        // Build per-recipient format data (link only if recipient has view_user_info permission)
        const recipientFormatData = relayedMessages.map((rm) => {
            const canViewIdentity = roleService_1.roleCache.hasPermission(rm.recipient_role_id, "view_user_info");
            return {
                ...rm,
                senderTelegramId: canViewIdentity ? messageData.sender_telegram_id : undefined,
            };
        });
        // Process in batches to avoid rate limits
        const batches = [];
        for (let i = 0; i < recipientFormatData.length; i += UPDATE_BATCH_SIZE) {
            batches.push(recipientFormatData.slice(i, i + UPDATE_BATCH_SIZE));
        }
        let successCount = 0;
        let failureCount = 0;
        // Process batches with parallelization
        for (let i = 0; i < batches.length; i += PARALLEL_BATCHES) {
            const batchPromises = [];
            for (let j = 0; j < PARALLEL_BATCHES && i + j < batches.length; j++) {
                const batch = batches[i + j];
                batchPromises.push(processBatch(telegram, batch, messageData, reactionText));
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
        logger_1.logger.info("[REACTION] Completed updating relayed messages", {
            originalMessageId,
            totalMessages: relayedMessages.length,
            successCount,
            failureCount,
            duration,
            reactions: reactionCounts.length,
        });
    }
    catch (error) {
        logger_1.logger.error("[REACTION] Error updating relayed messages", {
            error,
            originalMessageId,
        });
        throw error;
    }
}
/**
 * Process a batch of relayed message updates
 */
async function processBatch(telegram, batch, messageData, reactionText) {
    let successCount = 0;
    let failureCount = 0;
    for (const relayed of batch) {
        try {
            const success = await updateSingleRelayedMessage(telegram, relayed.recipient_telegram_id, relayed.telegram_message_id, messageData, reactionText, relayed.senderTelegramId);
            if (success) {
                successCount++;
            }
            else {
                failureCount++;
            }
        }
        catch (error) {
            logger_1.logger.debug("[REACTION] Failed to update relayed message", {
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
 * Update a single relayed message with reaction counts
 *
 * Strategy:
 * - For text messages: Use editMessageText with new content
 * - For media messages: Use editMessageCaption with new caption
 * - Reconstruct the formatted header using sender info
 * - Append reaction divider and counts
 */
async function updateSingleRelayedMessage(telegram, chatId, messageId, messageData, reactionText, senderTelegramId) {
    try {
        // Determine if this is a text or media message
        const isTextMessage = messageData.message_type === "text";
        // Get sender's rank emoji
        const rankEmoji = (0, rankService_1.getRankEmoji)(messageData.sender_reputation);
        // Build formatted content with proper header
        let formattedContent;
        if (isTextMessage) {
            // For text messages, reconstruct the formatted text with header
            formattedContent = (0, telegram_1.formatTextMessage)(rankEmoji, messageData.sender_alias, messageData.message_caption || "", messageData.replied_to_alias || undefined, messageData.sender_role_id, messageData.sender_is_whitelisted, messageData.sender_reputation, senderTelegramId);
        }
        else {
            // For media messages, reconstruct the formatted caption with header
            formattedContent = (0, telegram_1.formatMediaCaption)(rankEmoji, messageData.sender_alias, messageData.message_caption || undefined, messageData.replied_to_alias || undefined, messageData.sender_role_id, messageData.sender_is_whitelisted, messageData.sender_reputation, senderTelegramId);
        }
        // Append reactions to the formatted content
        const updatedContent = buildContentWithReactions(formattedContent, reactionText);
        // Update the message
        if (isTextMessage) {
            await (0, rateLimitedSenders_1.editMessageTextRateLimited)(telegram, chatId, messageId, updatedContent, { parse_mode: "HTML" });
        }
        else {
            await (0, rateLimitedSenders_1.editMessageCaptionRateLimited)(telegram, chatId, messageId, updatedContent, { parse_mode: "HTML" });
        }
        return true;
    }
    catch (error) {
        // Check if error is "message not modified" (content is same)
        const errorMsg = String(error);
        if (errorMsg.includes("message is not modified")) {
            // This is fine - message already has correct content
            return true;
        }
        // Check if message was deleted or chat is unavailable
        if (errorMsg.includes("message to edit not found") ||
            errorMsg.includes("chat not found") ||
            errorMsg.includes("bot was blocked")) {
            // User deleted the message or blocked the bot - this is expected
            logger_1.logger.debug("[REACTION] Message no longer accessible", {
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
 * Build message content with reactions appended
 *
 * Format:
 * [original content]
 *
 * ────────────────
 * ❤️ 3 | 👍 2 | 🔥 1
 *
 * If no reactions, returns original content (removes divider if it exists)
 */
function buildContentWithReactions(originalContent, reactionText) {
    // Remove existing reaction section if present
    const dividerIndex = originalContent.indexOf("\n\n────────────────");
    const baseContent = dividerIndex >= 0
        ? originalContent.substring(0, dividerIndex)
        : originalContent;
    // If no reactions, return base content only
    if (!reactionText || reactionText.length === 0) {
        return baseContent;
    }
    // Append reaction section
    return `${baseContent}\n\n────────────────\n${reactionText}`;
}
