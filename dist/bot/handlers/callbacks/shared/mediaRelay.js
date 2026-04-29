"use strict";
/**
 * Shared media relay logic for approval callbacks
 * Extracted from approvalCallbacks.ts to reduce massive code duplication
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
exports.relayInitialMediaToLobby = relayInitialMediaToLobby;
exports.sendApprovalWelcomeMessage = sendApprovalWelcomeMessage;
const logger_1 = require("../../../../utils/logger");
const mediaService_1 = require("../../../services/mediaService");
const messageMapper_1 = require("../../../middleware/relay/messageMapper");
const queue_1 = require("../../../../queue");
/**
 * Relay initial approval media to all lobby recipients
 * This function handles the complex logic of:
 * - Grouping media into albums (batches of 10)
 * - Formatting captions with rank emoji and alias
 * - Handling different media types (photo, video, document, audio, voice, animation, video_note)
 * - Relaying to all recipients including the sender
 * - Creating message mappings for deletion/reaction support
 */
async function relayInitialMediaToLobby(telegram, messages, sender, recipients, rankEmoji, defaultTopicId) {
    if (messages.length === 0) {
        logger_1.logger.debug("No messages to relay");
        return;
    }
    const { formatMediaCaption } = await Promise.resolve().then(() => __importStar(require("../../../../utils/telegram")));
    const alias = sender.alias;
    logger_1.logger.info(`Relaying ${messages.length} initial media to ${recipients.length} recipients for approved user ${alias}` +
        (defaultTopicId ? ` (topic: ${defaultTopicId})` : ""));
    // Pre-fetch thread IDs for topic-scoped relay (fetch-only, no lazy creation)
    let recipientThreadMap;
    if (defaultTopicId) {
        const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
        const allRecipientIds = [...recipients, sender].map((r) => r.id);
        recipientThreadMap = await topicService.getThreadIdsForRecipients(allRecipientIds, defaultTopicId);
    }
    // Group messages by type - Telegram only allows:
    // - Photos + Videos together
    // - Documents only with other documents (not mixed with photos/videos)
    const photoVideoMessages = messages.filter((m) => ["photo", "video"].includes(m.type));
    const documentMessages = messages.filter((m) => m.type === "document");
    const otherMessages = messages.filter((m) => !["photo", "video", "document"].includes(m.type));
    // Relay to all recipients (including sender)
    const allRecipients = [...recipients, sender];
    // Collect all mappings for batch storage
    const allMappings = [];
    for (const recipient of allRecipients) {
        // Resolve recipient's thread ID for topic-scoped relay
        const recipientThreadId = recipientThreadMap?.get(recipient.id);
        // Skip recipients whose topic thread creation failed
        if (defaultTopicId && recipientThreadMap && recipientThreadId === undefined) {
            logger_1.logger.warn(`[APPROVAL_RELAY] Skipping recipient ${recipient.id} for topic ${defaultTopicId}: no thread mapping available`);
            continue;
        }
        // Send photo/video media groups in batches of 10
        for (let i = 0; i < photoVideoMessages.length; i += 10) {
            const batch = photoVideoMessages.slice(i, i + 10);
            if (batch.length === 0)
                continue;
            try {
                const mediaGroup = [];
                const batchDbIds = []; // Track which DB message IDs are in this batch
                for (let j = 0; j < batch.length; j++) {
                    const message = batch[j];
                    const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
                    if (!fileData)
                        continue;
                    const fileId = fileData.file_id;
                    if (!fileId)
                        continue;
                    // Add caption to first item only
                    const caption = j === 0
                        ? formatMediaCaption(rankEmoji, alias, batch[j].caption || undefined, undefined, sender.role_id)
                        : undefined;
                    if (message.type === "photo") {
                        mediaGroup.push({
                            type: "photo",
                            media: fileId,
                            caption,
                            parse_mode: "HTML",
                        });
                        batchDbIds.push(message.id);
                    }
                    else if (message.type === "video") {
                        mediaGroup.push({
                            type: "video",
                            media: fileId,
                            caption,
                            parse_mode: "HTML",
                        });
                        batchDbIds.push(message.id);
                    }
                }
                if (mediaGroup.length > 0) {
                    const sentMessages = await telegram.sendMediaGroup(recipient.telegram_id, mediaGroup, { message_thread_id: recipientThreadId });
                    // Create mappings for each sent message
                    if (Array.isArray(sentMessages)) {
                        for (let k = 0; k < sentMessages.length && k < batchDbIds.length; k++) {
                            allMappings.push({
                                recipientTelegramId: recipient.telegram_id,
                                relayedMessageId: sentMessages[k].message_id,
                                originalMessageDbId: batchDbIds[k],
                                recipientUserId: recipient.id,
                            });
                        }
                    }
                }
            }
            catch (error) {
                logger_1.logger.error(`Failed to relay photo/video group to ${recipient.telegram_id}`, { error });
            }
        }
        // Send document media groups separately in batches of 10
        for (let i = 0; i < documentMessages.length; i += 10) {
            const batch = documentMessages.slice(i, i + 10);
            if (batch.length === 0)
                continue;
            try {
                const mediaGroup = [];
                const batchDbIds = [];
                for (let j = 0; j < batch.length; j++) {
                    const message = batch[j];
                    const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
                    if (!fileData)
                        continue;
                    const fileId = fileData.file_id;
                    if (!fileId)
                        continue;
                    // Add caption to first item only
                    const caption = j === 0
                        ? formatMediaCaption(rankEmoji, alias, batch[j].caption || undefined, undefined, sender.role_id)
                        : undefined;
                    mediaGroup.push({
                        type: "document",
                        media: fileId,
                        caption,
                        parse_mode: "HTML",
                    });
                    batchDbIds.push(message.id);
                }
                if (mediaGroup.length > 0) {
                    const sentMessages = await telegram.sendMediaGroup(recipient.telegram_id, mediaGroup, { message_thread_id: recipientThreadId });
                    // Create mappings for each sent message
                    if (Array.isArray(sentMessages)) {
                        for (let k = 0; k < sentMessages.length && k < batchDbIds.length; k++) {
                            allMappings.push({
                                recipientTelegramId: recipient.telegram_id,
                                relayedMessageId: sentMessages[k].message_id,
                                originalMessageDbId: batchDbIds[k],
                                recipientUserId: recipient.id,
                            });
                        }
                    }
                }
            }
            catch (error) {
                logger_1.logger.error(`Failed to relay document group to ${recipient.telegram_id}`, { error });
            }
        }
        // Send non-groupable media individually
        for (const message of otherMessages) {
            const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
            if (!fileData)
                continue;
            const fileId = fileData.file_id;
            if (!fileId)
                continue;
            try {
                const caption = formatMediaCaption(rankEmoji, alias, message.caption || undefined, undefined, sender.role_id);
                let sentMessage;
                switch (message.type) {
                    case "audio":
                        sentMessage = await telegram.sendAudio(recipient.telegram_id, fileId, {
                            caption,
                            parse_mode: "HTML",
                            message_thread_id: recipientThreadId,
                        });
                        break;
                    case "voice":
                        sentMessage = await telegram.sendVoice(recipient.telegram_id, fileId, {
                            caption,
                            parse_mode: "HTML",
                            message_thread_id: recipientThreadId,
                        });
                        break;
                    case "animation":
                        sentMessage = await telegram.sendAnimation(recipient.telegram_id, fileId, {
                            caption,
                            parse_mode: "HTML",
                            message_thread_id: recipientThreadId,
                        });
                        break;
                    case "video_note":
                        sentMessage = await telegram.sendVideoNote(recipient.telegram_id, fileId, {
                            message_thread_id: recipientThreadId,
                        });
                        break;
                }
                // Create mapping for the sent message
                if (sentMessage && sentMessage.message_id) {
                    allMappings.push({
                        recipientTelegramId: recipient.telegram_id,
                        relayedMessageId: sentMessage.message_id,
                        originalMessageDbId: message.id,
                        recipientUserId: recipient.id,
                    });
                }
            }
            catch (error) {
                logger_1.logger.error(`Failed to relay ${message.type} to ${recipient.telegram_id}`, { error });
            }
        }
    }
    // Store all message mappings using Redis cache + async DB persist
    if (allMappings.length > 0) {
        try {
            // Prepare data for Redis cache
            const mappingsToCache = allMappings.map((m) => ({
                recipientTelegramId: m.recipientTelegramId,
                relayedMessageId: m.relayedMessageId,
                originalMessageDbId: m.originalMessageDbId,
            }));
            // Prepare data for PostgreSQL persistence
            const mappingsToPersist = allMappings.map((m) => ({
                messageId: m.originalMessageDbId,
                recipientUserId: m.recipientUserId,
                telegramMessageId: m.relayedMessageId,
            }));
            // Batch write to Redis cache (fast, shared across all processes)
            await (0, messageMapper_1.addMappingsToCacheBatch)(mappingsToCache);
            // Enqueue async job for PostgreSQL persistence
            await (0, queue_1.enqueueMessageMappingPersistJob)({
                mappings: mappingsToPersist,
                createdAt: Date.now(),
            });
            logger_1.logger.info(`[APPROVAL_RELAY] Cached ${mappingsToCache.length} mappings to Redis, enqueued for DB persistence`);
        }
        catch (error) {
            logger_1.logger.error("[APPROVAL_RELAY] Failed to store message mappings", {
                error,
                mappingCount: allMappings.length,
            });
            // Don't throw - media was sent successfully, mappings are secondary
        }
    }
    logger_1.logger.info(`Successfully relayed initial media for approved user ${alias} (${allMappings.length} mappings created)`);
}
/**
 * Send welcome message with rules to newly approved user
 */
async function sendApprovalWelcomeMessage(telegram, userId) {
    try {
        const { getActiveRules, formatRulesMessage } = await Promise.resolve().then(() => __importStar(require("../../../services/rulesService")));
        const { getActiveWelcomeMessage, formatWelcomeMessage } = await Promise.resolve().then(() => __importStar(require("../../../services/welcomeService")));
        const rules = await getActiveRules();
        const rulesText = formatRulesMessage(rules);
        const welcomeMessage = await getActiveWelcomeMessage();
        const welcomeText = formatWelcomeMessage(welcomeMessage);
        await telegram.sendMessage(userId, `✅ <b>Welcome to the Lobby!</b>\n\n` +
            `Your initial media submissions have been approved.\n\n` +
            `Your initial media is being relayed to the lobby now!\n\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            welcomeText +
            `\n\n━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            rulesText, { parse_mode: "HTML" });
        logger_1.logger.debug(`Sent welcome message to user ${userId}`);
    }
    catch (error) {
        logger_1.logger.error("Failed to send welcome message", { userId, error });
    }
}
