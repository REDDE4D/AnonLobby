"use strict";
/**
 * Message Processor
 * Handles lobby notification and message deletion operations
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processLobbyNotificationOperation = processLobbyNotificationOperation;
exports.processDeleteMessageOperation = processDeleteMessageOperation;
const botClient_1 = require("../../shared/botClient");
const user_1 = require("../../../bot/services/user");
const logger_1 = require("../../../utils/logger");
const rateLimit_1 = require("../../../bot/services/rateLimit");
const settingsManager_1 = require("../../../utils/settingsManager");
const telegram_1 = require("../../../utils/telegram");
const db_1 = require("../../../db");
const relayOrchestrator_1 = require("../../../bot/middleware/relay/relayOrchestrator");
/**
 * Process lobby notification operation
 * Sends a notification message to all active lobby members
 */
async function processLobbyNotificationOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    if (!data.data?.lobbyMessage) {
        throw new Error("Lobby message is required");
    }
    const message = data.data.lobbyMessage;
    try {
        logger_1.logger.info(`Processing lobby notification from admin ${data.adminAlias} (${data.adminUserId})`);
        // Get all users
        const users = await (0, user_1.getAllUsers)();
        // Filter to active users (have alias, not banned, approved)
        const activeUsers = users.filter((u) => u.alias && !u.is_banned && u.is_approved);
        logger_1.logger.info(`Sending lobby notification to ${activeUsers.length} active users`);
        let sentCount = 0;
        let failCount = 0;
        // Use batched processing for efficient delivery
        const results = await (0, relayOrchestrator_1.processBatched)(activeUsers, relayOrchestrator_1.RELAY_BATCH_SIZE, async (user) => {
            await (0, rateLimit_1.sendMessageRateLimited)(telegram, user.telegram_id, message, {
                parse_mode: "HTML",
            });
        }, (batchNumber, totalBatches) => {
            // Progress logging
            logger_1.logger.info(`Lobby notification progress: batch ${batchNumber}/${totalBatches}`);
        }, relayOrchestrator_1.PARALLEL_BATCHES);
        // Count successes and failures
        results.forEach((result) => {
            if (result.status === "fulfilled") {
                sentCount++;
            }
            else {
                failCount++;
                logger_1.logger.debug(`Failed to send lobby notification`, {
                    error: result.reason,
                });
            }
        });
        logger_1.logger.info(`Lobby notification complete: ${sentCount}/${activeUsers.length} successful, ${failCount} failed`);
        // Send completion notification to admin if they have a chat ID
        if (data.adminChatId) {
            try {
                await telegram.sendMessage(data.adminChatId, `✅ <b>Lobby Notification Sent</b>\n\n` +
                    `Successfully delivered to ${sentCount}/${activeUsers.length} users.\n` +
                    (failCount > 0 ? `Failed: ${failCount} users` : ""), { parse_mode: "HTML" });
            }
            catch (error) {
                logger_1.logger.error("Failed to send completion message to admin", { error });
            }
        }
    }
    catch (error) {
        logger_1.logger.error("Error sending lobby notification", { error });
        // Try to notify admin of failure
        if (data.adminChatId) {
            try {
                await telegram.sendMessage(data.adminChatId, "❌ An error occurred while sending the lobby notification. Check the logs for details.", { parse_mode: "HTML" });
            }
            catch (sendError) {
                logger_1.logger.error("Failed to send error message to admin", { sendError });
            }
        }
        throw error;
    }
}
/**
 * Determine deletion strategy per message based on age and type:
 * - <48h: delete (message disappears completely)
 * - >48h: replace with placeholder (Telegram only allows editing after 48h)
 *   - text → replace_text, editable media → replace_caption, non-editable → skip
 */
const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;
function getMessageStrategy(type, createdAt, isMediaGroup, hasImage) {
    const ageMs = Date.now() - new Date(createdAt).getTime();
    if (ageMs < FORTY_EIGHT_HOURS_MS) {
        return "delete";
    }
    // >48h: Telegram doesn't allow deletion, must replace
    if (isMediaGroup) {
        // Can't edit individual media group items
        return "skip";
    }
    const isNonEditable = ["sticker", "voice", "video_note"].includes(type);
    if (isNonEditable) {
        return "skip";
    }
    if (!hasImage && type !== "text") {
        // No placeholder image configured and it's media — can't meaningfully replace
        return "skip";
    }
    return type === "text" ? "replace_text" : "replace_caption";
}
/**
 * Process delete message operation
 * Replaces or deletes a message from all recipients who received it
 * - <48h: messages are fully deleted from Telegram
 * - >48h text: replaced with deletion notice
 * - >48h media: replaced with deleted placeholder image if configured
 * - >48h non-editable (stickers, voice, video notes): skipped (can't edit or delete)
 * - Fallback: if primary strategy fails, try the opposite approach
 */
async function processDeleteMessageOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    if (!data.data?.messageDbId && !data.data?.messageDbIds) {
        throw new Error("Message DB ID(s) are required");
    }
    // Support both single message and media group deletion
    const messageDbIds = data.data.messageDbIds || [data.data.messageDbId];
    // senderTelegramId is optional - when not provided (e.g., bulk purge), skip sender deletion
    const senderTelegramId = data.data.senderTelegramId;
    const reason = data.data.reason;
    try {
        logger_1.logger.info(`Processing delete message operation for ${messageDbIds.length} message(s) by admin ${data.adminAlias}`, { messageDbIds });
        // Get settings and message info
        const deletedImageFileId = settingsManager_1.settingsManager.getDeletedMessageImageFileId();
        const hasImage = deletedImageFileId !== null && deletedImageFileId !== 'null';
        // Verify at least one message is still marked as deleted before processing
        const verifyDeleted = await (0, db_1.query)(`SELECT is_deleted FROM messages WHERE id = $1`, [messageDbIds[0]]);
        if (verifyDeleted.rows.length === 0) {
            throw new Error(`Message ${messageDbIds[0]} not found during deletion verification`);
        }
        if (!verifyDeleted.rows[0].is_deleted) {
            logger_1.logger.warn(`Message ${messageDbIds[0]} is no longer marked as deleted, skipping Telegram deletion`, { jobId: job.id, messageDbIds });
            // Send notification to admin that deletion was skipped
            if (data.adminChatId && data.statusMessageId) {
                await telegram.editMessageText(data.adminChatId, data.statusMessageId, `⚠️ <b>Deletion Skipped</b>\n\nMessage ${messageDbIds[0]} is no longer marked as deleted. The deletion job was cancelled.`, { parse_mode: "HTML" });
            }
            else if (data.adminChatId) {
                await telegram.sendMessage(data.adminChatId, `⚠️ <b>Deletion Skipped</b>\n\nMessage ${messageDbIds[0]} is no longer marked as deleted. The deletion job was cancelled.`, { parse_mode: "HTML" });
            }
            return; // Job succeeds but doesn't delete from Telegram
        }
        logger_1.logger.info(`Verified message ${messageDbIds[0]} is marked as deleted, proceeding with Telegram deletion`);
        // Format placeholder text
        const placeholder = (0, telegram_1.formatDeletedMessagePlaceholder)(reason);
        // Get all relayed messages with age and type info for per-message strategy
        const relayedMessages = await (0, db_1.query)(`SELECT u.telegram_id as recipient_telegram_id, rm.telegram_message_id,
              m.type as message_type, m.created_at as message_created_at,
              m.media_group_id as message_media_group_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       JOIN messages m ON m.id = rm.message_id
       WHERE rm.message_id = ANY($1)
         AND m.is_deleted = TRUE`, [messageDbIds]);
        logger_1.logger.info(`Found ${relayedMessages.rows.length} relayed messages to process`);
        let replacedCount = 0;
        let deletedCount = 0;
        let skippedCount = 0;
        let failedCount = 0;
        // Process each recipient's message with per-message age-based strategy
        for (const relayed of relayedMessages.rows) {
            const isPartOfMediaGroup = relayed.message_media_group_id !== null;
            const strategy = getMessageStrategy(relayed.message_type, relayed.message_created_at, isPartOfMediaGroup, hasImage);
            if (strategy === "skip") {
                skippedCount++;
                continue;
            }
            try {
                if (strategy === "replace_text") {
                    await telegram.editMessageText(relayed.recipient_telegram_id, relayed.telegram_message_id, placeholder, { parse_mode: "HTML" });
                    replacedCount++;
                }
                else if (strategy === "replace_caption") {
                    await telegram.editMessageMedia(relayed.recipient_telegram_id, relayed.telegram_message_id, {
                        type: "photo",
                        media: deletedImageFileId,
                        caption: placeholder,
                        parse_mode: "HTML",
                    });
                    replacedCount++;
                }
                else {
                    // delete
                    await telegram.deleteMessage(relayed.recipient_telegram_id, relayed.telegram_message_id);
                    deletedCount++;
                }
                // Small delay every 10 operations to avoid rate limiting
                if ((replacedCount + deletedCount) % 10 === 0) {
                    await new Promise((resolve) => setTimeout(resolve, 100));
                }
                // Progress update every 50 operations
                if ((replacedCount + deletedCount) % 50 === 0) {
                    logger_1.logger.info(`Progress: ${replacedCount} replaced, ${deletedCount} deleted, ${skippedCount} skipped (${relayedMessages.rows.length} total)`);
                }
            }
            catch (error) {
                // Fallback: if delete fails (<48h), try replace; if replace fails (>48h), try delete
                if (strategy === "delete") {
                    // Delete failed — message might actually be >48h (clock skew), try replace
                    try {
                        if (relayed.message_type === "text") {
                            await telegram.editMessageText(relayed.recipient_telegram_id, relayed.telegram_message_id, placeholder, { parse_mode: "HTML" });
                            replacedCount++;
                        }
                        else if (hasImage && !isPartOfMediaGroup) {
                            await telegram.editMessageMedia(relayed.recipient_telegram_id, relayed.telegram_message_id, {
                                type: "photo",
                                media: deletedImageFileId,
                                caption: placeholder,
                                parse_mode: "HTML",
                            });
                            replacedCount++;
                        }
                        else {
                            failedCount++;
                        }
                    }
                    catch (editError) {
                        failedCount++;
                        logger_1.logger.debug(`Both delete and edit failed for recipient ${relayed.recipient_telegram_id}`, { error, editError });
                    }
                }
                else {
                    // Replace failed — try delete as last resort
                    try {
                        await telegram.deleteMessage(relayed.recipient_telegram_id, relayed.telegram_message_id);
                        deletedCount++;
                        logger_1.logger.debug(`Edit failed for recipient ${relayed.recipient_telegram_id}, deleted as fallback`);
                    }
                    catch (deleteError) {
                        failedCount++;
                        logger_1.logger.debug(`Both edit and delete failed for recipient ${relayed.recipient_telegram_id}`, { error, deleteError });
                    }
                }
            }
        }
        // Also replace/delete sender's original messages (handles media groups)
        // Skip this step for bulk purge operations where senderTelegramId is not provided
        if (senderTelegramId) {
            const senderMessages = await (0, db_1.query)(`SELECT original_message_id, type, created_at, media_group_id FROM messages WHERE id = ANY($1)`, [messageDbIds]);
            if (senderMessages.rows.length > 0) {
                for (const senderMessage of senderMessages.rows) {
                    const senderStrategy = getMessageStrategy(senderMessage.type, senderMessage.created_at, senderMessage.media_group_id !== null, hasImage);
                    if (senderStrategy === "skip")
                        continue;
                    try {
                        if (senderStrategy === "replace_text") {
                            await telegram.editMessageText(senderTelegramId, senderMessage.original_message_id, placeholder, { parse_mode: "HTML" });
                        }
                        else if (senderStrategy === "replace_caption") {
                            await telegram.editMessageMedia(senderTelegramId, senderMessage.original_message_id, {
                                type: "photo",
                                media: deletedImageFileId,
                                caption: placeholder,
                                parse_mode: "HTML",
                            });
                        }
                        else {
                            await telegram.deleteMessage(senderTelegramId, senderMessage.original_message_id);
                        }
                    }
                    catch (error) {
                        // Fallback: try the opposite approach
                        if (senderStrategy === "delete") {
                            try {
                                if (senderMessage.type === "text") {
                                    await telegram.editMessageText(senderTelegramId, senderMessage.original_message_id, placeholder, { parse_mode: "HTML" });
                                }
                            }
                            catch (editError) {
                                logger_1.logger.debug("Failed to replace/delete message from sender", { error, editError });
                            }
                        }
                        else {
                            try {
                                await telegram.deleteMessage(senderTelegramId, senderMessage.original_message_id);
                            }
                            catch (deleteError) {
                                logger_1.logger.debug("Failed to replace/delete message from sender", { error, deleteError });
                            }
                        }
                    }
                }
                logger_1.logger.info(`Processed ${senderMessages.rows.length} original message(s) for sender`);
            }
        }
        logger_1.logger.info(`Message deletion complete: ${replacedCount} replaced, ${deletedCount} deleted, ${skippedCount} skipped, ${failedCount} failed (${relayedMessages.rows.length} total)`);
        // Update the status message with completion results
        if (data.adminChatId && data.statusMessageId) {
            try {
                // Calculate processing duration
                const duration = Date.now() - job.timestamp;
                const durationSeconds = Math.round(duration / 1000);
                const durationDisplay = durationSeconds < 60
                    ? `${durationSeconds}s`
                    : `${Math.floor(durationSeconds / 60)}m ${durationSeconds % 60}s`;
                const totalRecipients = relayedMessages.rows.length;
                const successCount = replacedCount + deletedCount;
                // Build completion message
                let statusMessage = `✅ <b>Message Deletion Complete</b>\n\n`;
                statusMessage += `📤 From: ${data.data?.senderAlias || "Unknown"}\n`;
                statusMessage += `⏱️ Completed in ${durationDisplay}\n\n`;
                // Show breakdown
                if (replacedCount > 0) {
                    statusMessage += `✏️ Replaced: ${replacedCount}/${totalRecipients} chats\n`;
                }
                if (deletedCount > 0) {
                    statusMessage += `🗑️ Deleted: ${deletedCount}/${totalRecipients} chats\n`;
                }
                if (skippedCount > 0) {
                    statusMessage += `⏭️ Skipped: ${skippedCount}/${totalRecipients} (non-editable &gt;48h)\n`;
                }
                if (failedCount > 0) {
                    statusMessage += `⚠️ Failed: ${failedCount}/${totalRecipients} chats\n\n`;
                    statusMessage += `<i>Note: Failures may occur for users who blocked the bot.</i>`;
                }
                // Summary line - shows actual success count
                if (failedCount === 0) {
                    statusMessage += `\n✨ <b>${successCount}/${totalRecipients} messages successfully deleted</b>`;
                }
                else {
                    statusMessage += `\n📊 <b>${successCount}/${totalRecipients} messages deleted (${failedCount} failed)</b>`;
                }
                // EDIT the original message instead of sending a new one
                await telegram.editMessageText(data.adminChatId, data.statusMessageId, statusMessage, { parse_mode: "HTML" });
                logger_1.logger.info(`Updated admin status message with deletion results: ${successCount}/${totalRecipients} successful`);
            }
            catch (error) {
                logger_1.logger.error("Failed to update status message", { error });
                // Fallback: Send a new message if editing fails
                try {
                    await telegram.sendMessage(data.adminChatId, `✅ Deletion complete: ${replacedCount + deletedCount}/${relayedMessages.rows.length} successful, ${failedCount} failed`, { parse_mode: "HTML" });
                }
                catch (sendError) {
                    logger_1.logger.error("Failed to send fallback completion message", { sendError });
                }
            }
        }
        else if (data.adminChatId) {
            // Legacy support: If no statusMessageId, send new message (backwards compatibility)
            logger_1.logger.warn("No statusMessageId provided, sending new completion message instead of editing");
            const successCount = replacedCount + deletedCount;
            try {
                await telegram.sendMessage(data.adminChatId, `✅ <b>Deletion Complete</b>\n\n${successCount}/${relayedMessages.rows.length} messages deleted, ${failedCount} failed`, { parse_mode: "HTML" });
            }
            catch (error) {
                logger_1.logger.error("Failed to send completion message to admin", { error });
            }
        }
    }
    catch (error) {
        logger_1.logger.error("Error deleting message", { error });
        // Try to notify admin of failure
        if (data.adminChatId) {
            try {
                await telegram.sendMessage(data.adminChatId, "❌ An error occurred while deleting the message. Some messages may have been processed.", { parse_mode: "HTML" });
            }
            catch (sendError) {
                logger_1.logger.error("Failed to send error message to admin", { sendError });
            }
        }
        throw error;
    }
}
