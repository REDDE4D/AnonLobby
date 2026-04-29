"use strict";
/**
 * Media Group Relay Module
 *
 * Handles relay orchestration for media groups including recipient filtering,
 * batching, message mapping, and delivery coordination.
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
exports.relayMediaGroupToUsers = relayMediaGroupToUsers;
const mediaService_1 = require("../../../services/mediaService");
const user_1 = require("../../../services/user");
const rankService_1 = require("../../../services/rankService");
const rateLimit_1 = require("../../../services/rateLimit");
const logger_1 = require("../../../../utils/logger");
const time_1 = require("../../../../utils/time");
const messageMapper_1 = require("../messageMapper");
const queue_1 = require("../../../../queue");
const index_1 = require("../mediaHandler/index");
const relayOrchestrator_1 = require("../relayOrchestrator");
const deactivatedUserHandler_1 = require("../deactivatedUserHandler");
const blockedUsersCache_1 = require("../../../../utils/blockedUsersCache");
const settingsManager_1 = require("../../../../utils/settingsManager");
const roleService_1 = require("../../../services/roleService");
const topicService = __importStar(require("../../../services/topicService"));
const chainParticipantsService_1 = require("../../../services/chainParticipantsService");
const conversationBoost_1 = require("../conversationBoost");
/**
 * Relay media group to all recipients
 * Handles batching, message mapping, and deactivated user cleanup
 */
async function relayMediaGroupToUsers(minimalCtx, messages, messageType, user, dbMessageIds, telegram, chatId, mediaGroupId, topicId, replyToMessageId) {
    // Get recipients and relay (topic filtering applied inside when topicId is set)
    let recipients = await (0, user_1.getRecipientsForRelay)(user.id, topicId ?? undefined);
    // Conversation boost: if this album is a reply, pull other recent
    // participants in the chain to the front of their role tier.
    if (replyToMessageId) {
        try {
            const chainRootId = await (0, chainParticipantsService_1.getChainRootForMessage)(replyToMessageId);
            if (chainRootId !== null) {
                const participants = await (0, chainParticipantsService_1.getChainParticipants)(chainRootId, user.id);
                if (participants.size > 0) {
                    recipients = (0, conversationBoost_1.reorderForConversation)(recipients, participants);
                    logger_1.logger.debug(`[MEDIA_GROUP] Conversation boost applied: chain_root=${chainRootId}, ` +
                        `participants=${participants.size}, sender=${user.id}`);
                }
            }
        }
        catch (err) {
            logger_1.logger.warn('[MEDIA_GROUP] Conversation boost failed; continuing with normal order', {
                error: err,
                replyToMessageId,
                userId: user.id,
            });
        }
    }
    // Pre-fetch recipient thread IDs for topic-scoped relay (fetch-only, no lazy creation)
    // Missing mappings are handled by skipping those recipients — background sync fills gaps
    let recipientThreadMap;
    if (topicId && settingsManager_1.settingsManager.getTopicsEnabled()) {
        recipientThreadMap = await topicService.getThreadIdsForRecipients(recipients.map((r) => r.id), topicId);
    }
    // Filter out users who are already marked as blocked in Redis cache
    // This prevents race conditions where multiple concurrent operations try to send to blocked users
    if (recipients.length > 0) {
        const blockedUserIds = await (0, blockedUsersCache_1.getBlockedUsersFromList)(recipients.map((r) => r.telegram_id));
        if (blockedUserIds.size > 0) {
            const originalCount = recipients.length;
            recipients = recipients.filter((r) => !blockedUserIds.has(r.telegram_id));
            logger_1.logger.info(`[MEDIA_GROUP] Filtered ${blockedUserIds.size} blocked users from recipient list ` +
                `(${originalCount} → ${recipients.length})`);
        }
    }
    const rankEmoji = (0, rankService_1.getRankEmoji)(user.reputation);
    // For very large audiences, send immediate acknowledgment
    let statusMessageId = undefined;
    if (recipients.length > 200) {
        try {
            const statusMsg = await (0, rateLimit_1.sendMessageRateLimited)(telegram, chatId, `📤 <b>Sending to ${recipients.length} users...</b>\n\nThis may take a moment.`, { parse_mode: "HTML" });
            if (statusMsg && "message_id" in statusMsg) {
                statusMessageId = statusMsg.message_id;
            }
        }
        catch (e) {
            // Ignore if acknowledgment fails
        }
    }
    // Get reply info from first message
    let repliedToAlias = undefined;
    const firstMsg = messages[0];
    if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
        const originalDbMessageId = await (0, messageMapper_1.getOriginalMessageId)(user.telegram_id, firstMsg.reply_to_message.message_id, user.id);
        if (originalDbMessageId) {
            const originalMessage = await (0, mediaService_1.getMessageById)(originalDbMessageId);
            if (originalMessage) {
                const originalSender = await (0, user_1.getUserById)(originalMessage.sender_user_id);
                if (originalSender) {
                    repliedToAlias = originalSender.alias || undefined;
                }
            }
        }
    }
    // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
    let replyMessageIdMap = new Map();
    let originalReplyDbMessageId = undefined;
    if (repliedToAlias) {
        const firstMsg = messages[0];
        if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
            originalReplyDbMessageId = await (0, messageMapper_1.getOriginalMessageId)(user.telegram_id, firstMsg.reply_to_message.message_id, user.id);
            if (originalReplyDbMessageId) {
                replyMessageIdMap = await (0, messageMapper_1.getRelayedMessageIdsBatch)(originalReplyDbMessageId, recipients.map((r) => r.id));
                const missingCount = recipients.length - replyMessageIdMap.size;
                if (missingCount > 0) {
                    logger_1.logger.warn(`[MEDIA_GROUP] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
                        `they may not have received the original message (user ${user.id} replying to message ${originalReplyDbMessageId}, media group ${mediaGroupId})`);
                }
                else {
                    logger_1.logger.debug(`[MEDIA_GROUP] Batch fetched ${replyMessageIdMap.size} reply message IDs for ${recipients.length} recipients`);
                }
            }
        }
    }
    // ===== SENDER-FIRST RELAY =====
    // Relay to sender BEFORE recipients for instant feedback
    try {
        let senderReplyToMessageId = undefined;
        if (repliedToAlias) {
            const firstMsgForReply = messages[0];
            if ("reply_to_message" in firstMsgForReply && firstMsgForReply.reply_to_message) {
                const originalDbMsgId = await (0, messageMapper_1.getOriginalMessageId)(user.telegram_id, firstMsgForReply.reply_to_message.message_id, user.id);
                if (originalDbMsgId) {
                    const relayedMsgId = await (0, messageMapper_1.getRelayedMessageId)(originalDbMsgId, user.id);
                    if (relayedMsgId) {
                        senderReplyToMessageId = relayedMsgId;
                    }
                }
            }
        }
        // Look up (or lazily create) sender's thread ID for topic-scoped relay
        const senderThreadId = topicId
            ? await topicService.ensureThreadIdForRecipient(telegram, user.telegram_id, user.id, topicId)
            : undefined;
        const senderProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, user.is_whitelisted, user.role_id);
        let senderResult = await (0, index_1.relayMediaGroupToRecipient)(minimalCtx, user.telegram_id, messages, messageType, rankEmoji, user.alias, 1, repliedToAlias, senderReplyToMessageId, undefined, user.role_id, user.reputation, dbMessageIds, senderProtectContent, senderThreadId ?? undefined);
        // Self-healing: if sender's topic thread was deleted, recreate and retry once
        if (senderResult.isThreadNotFound && topicId && senderThreadId) {
            const topic = await topicService.getTopicById(topicId);
            if (topic) {
                await topicService.deleteThreadMapping(user.id, topicId);
                const newThreadId = await topicService.createTopicInUserChat(telegram, user.telegram_id, user.id, topic);
                if (newThreadId) {
                    logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for sender ${user.id} (media group), new thread_id=${newThreadId}`);
                    senderResult = await (0, index_1.relayMediaGroupToRecipient)(minimalCtx, user.telegram_id, messages, messageType, rankEmoji, user.alias, 1, repliedToAlias, senderReplyToMessageId, undefined, user.role_id, user.reputation, dbMessageIds, senderProtectContent, newThreadId);
                }
            }
        }
        const senderMessages = senderResult.message;
        if (senderMessages &&
            Array.isArray(senderMessages) &&
            senderMessages.length > 0) {
            const senderMappings = [];
            for (let i = 0; i < senderMessages.length && i < dbMessageIds.length; i++) {
                if (senderMessages[i]?.message_id) {
                    senderMappings.push({
                        recipientTelegramId: user.telegram_id,
                        relayedMessageId: senderMessages[i].message_id,
                        originalMessageDbId: dbMessageIds[i],
                        recipientUserId: user.id,
                    });
                }
            }
            // Store button message mapping if present
            if (senderMessages.length > dbMessageIds.length) {
                const buttonMessage = senderMessages[senderMessages.length - 1];
                if (buttonMessage?.message_id) {
                    senderMappings.push({
                        recipientTelegramId: user.telegram_id,
                        relayedMessageId: buttonMessage.message_id,
                        originalMessageDbId: dbMessageIds[0],
                        recipientUserId: user.id,
                    });
                }
            }
            if (senderMappings.length > 0) {
                await (0, messageMapper_1.storeMessageMappingBatch)(senderMappings);
            }
        }
        // Delete status message now that sender has their relayed message
        if (statusMessageId) {
            try {
                await telegram.deleteMessage(chatId, statusMessageId);
                statusMessageId = undefined; // Prevent double-deletion later
            }
            catch (e) {
                // Ignore deletion errors
            }
        }
    }
    catch (senderRelayError) {
        // Log but don't fail - recipient relay should still proceed
        logger_1.logger.error("Failed to relay media group to sender (sender-first)", {
            userId: user.id,
            mediaGroupId,
            error: senderRelayError,
        });
    }
    // Relay to all recipients as media group using batched processing
    let failedRelays = 0;
    const startTime = Date.now();
    logger_1.logger.info(`[MEDIA_GROUP] Starting relay to ${recipients.length} recipients for media group ${mediaGroupId}`);
    // Wrap relay operations with timeout protection (3 minutes)
    // Track deactivated users for removal
    const deactivatedUserTelegramIds = [];
    // Accumulate all mappings for batch Redis write + async DB persist
    const allMappings = [];
    const relayResults = await (0, time_1.withTimeout)((0, relayOrchestrator_1.processBatched)(recipients, relayOrchestrator_1.RELAY_BATCH_SIZE, async (recipient) => {
        try {
            // Use pre-fetched reply message ID from batch query
            const recipientReplyToMessageId = originalReplyDbMessageId
                ? replyMessageIdMap.get(recipient.id)
                : undefined;
            // Log when a recipient is missing the reply link
            if (originalReplyDbMessageId && !recipientReplyToMessageId) {
                logger_1.logger.debug(`[MEDIA_GROUP] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${originalReplyDbMessageId}`);
            }
            // Look up recipient's thread ID for topic-scoped relay
            const recipientThreadId = recipientThreadMap?.get(recipient.id);
            // Skip recipients whose topic thread creation failed — don't send to General
            // Self-healing: next relay or background renewal will fill the missing mapping
            if (topicId && recipientThreadMap && recipientThreadId === undefined) {
                logger_1.logger.warn(`[MEDIA_GROUP] Skipping recipient ${recipient.id} (${recipient.alias}) for topic ${topicId}: no thread mapping available`);
                return { success: false, isDeactivated: false };
            }
            const recipientProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
            // Clickable alias link for recipients with view_user_info permission
            const identityLinkEnabled = settingsManager_1.settingsManager.getOrDefault("relay_identity_link_enabled", false);
            const recipientSenderTelegramId = identityLinkEnabled && roleService_1.roleCache.hasPermission(recipient.role_id, "view_user_info")
                ? user.telegram_id : undefined;
            let relayResult = await (0, index_1.relayMediaGroupToRecipient)(minimalCtx, recipient.telegram_id, messages, messageType, rankEmoji, user.alias, 1, // album number (simplified)
            repliedToAlias, recipientReplyToMessageId, undefined, // use default retries
            user.role_id, user.reputation, dbMessageIds, // Pass message IDs for rating buttons
            recipientProtectContent, recipientThreadId, recipientSenderTelegramId);
            // Check if user is deactivated/blocked
            if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
                // Mark as blocked in Redis IMMEDIATELY so other concurrent operations skip this user
                await (0, deactivatedUserHandler_1.markUserAsBlockedImmediate)(relayResult.recipientTelegramId);
                deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
                return { success: false, isDeactivated: true };
            }
            // Self-healing: if recipient's topic thread was deleted, recreate and retry once
            if (relayResult.isThreadNotFound && topicId && recipientThreadId) {
                const topic = await topicService.getTopicById(topicId);
                if (topic) {
                    await topicService.deleteThreadMapping(recipient.id, topicId);
                    const newThreadId = await topicService.createTopicInUserChat(telegram, recipient.telegram_id, recipient.id, topic);
                    if (newThreadId) {
                        logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for recipient ${recipient.id} (media group), new thread_id=${newThreadId}`);
                        relayResult = await (0, index_1.relayMediaGroupToRecipient)(minimalCtx, recipient.telegram_id, messages, messageType, rankEmoji, user.alias, 1, repliedToAlias, recipientReplyToMessageId, undefined, user.role_id, user.reputation, dbMessageIds, recipientProtectContent, newThreadId, recipientSenderTelegramId);
                    }
                }
            }
            const relayedMessages = relayResult.message;
            if (relayedMessages &&
                Array.isArray(relayedMessages) &&
                relayedMessages.length > 0) {
                // Collect mappings for progressive batch insert
                for (let i = 0; i < relayedMessages.length && i < dbMessageIds.length; i++) {
                    // Validate message_id before storing to prevent null constraint violation
                    if (relayedMessages[i]?.message_id) {
                        allMappings.push({
                            recipientTelegramId: recipient.telegram_id,
                            relayedMessageId: relayedMessages[i].message_id,
                            originalMessageDbId: dbMessageIds[i],
                            recipientUserId: recipient.id,
                        });
                    }
                    else {
                        logger_1.logger.warn(`[MEDIA_GROUP] Skipping message mapping - invalid message_id`, {
                            recipientId: recipient.id,
                            index: i,
                            relayedMessage: relayedMessages[i],
                        });
                    }
                }
                // Store button message mapping if present (will be last item in array)
                // Button message is mapped to first DB message ID (represents the album)
                if (relayedMessages.length > dbMessageIds.length) {
                    const buttonMessage = relayedMessages[relayedMessages.length - 1];
                    if (buttonMessage?.message_id) {
                        allMappings.push({
                            recipientTelegramId: recipient.telegram_id,
                            relayedMessageId: buttonMessage.message_id,
                            originalMessageDbId: dbMessageIds[0], // Map to first message (album)
                            recipientUserId: recipient.id,
                        });
                        logger_1.logger.debug(`[MEDIA_GROUP] Stored button message mapping for album`, {
                            recipientId: recipient.id,
                            buttonMessageId: buttonMessage.message_id,
                            albumMessageId: dbMessageIds[0],
                        });
                    }
                }
                return { success: true, isDeactivated: false };
            }
            else {
                return { success: false, isDeactivated: false };
            }
        }
        catch (error) {
            logger_1.logger.error("Failed to relay media group to recipient", {
                recipientId: recipient.id,
                error,
            });
            return { success: false, isDeactivated: false };
        }
    }, (batchNum, totalBatches) => {
        // Log progress for large relays
        if (totalBatches > 5) {
            logger_1.logger.info(`[MEDIA_GROUP] Progress: batch ${batchNum}/${totalBatches} completed for media group ${mediaGroupId}`);
        }
    }, relayOrchestrator_1.PARALLEL_BATCHES), 180000, // 3 minute timeout
    `Media group relay to recipients timed out for ${mediaGroupId}`);
    // OPTIMISTIC CACHE + WRITE-BEHIND PERSISTENCE:
    // 1. Write to Redis cache in batch (shared across all processes - instant availability)
    // 2. Enqueue async job for PostgreSQL persistence (write-behind pattern)
    if (allMappings.length > 0) {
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
        logger_1.logger.info(`[MEDIA_GROUP] Cached ${mappingsToCache.length} mappings to Redis, enqueued for DB persistence`);
    }
    // Separate deactivated users from actual failures
    const deactivatedRelays = (0, deactivatedUserHandler_1.countDeactivatedRelays)(relayResults);
    // Only count non-deactivated failures as actual failures
    // Note: Most "failures" are temporary network/API issues that don't need user notification
    failedRelays = relayResults.filter((r) => r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)).length;
    // Remove deactivated users from database
    await (0, deactivatedUserHandler_1.removeDeactivatedUsers)(deactivatedUserTelegramIds);
    const duration = Date.now() - startTime;
    logger_1.logger.info(`[MEDIA_GROUP] Completed relay to ${recipients.length} recipients in ${duration}ms (${failedRelays} failed, ${deactivatedRelays} deactivated) for media group ${mediaGroupId}`);
    // Delete status message if it wasn't already deleted after sender relay
    if (statusMessageId) {
        try {
            await telegram.deleteMessage(chatId, statusMessageId);
        }
        catch (e) {
            // Ignore deletion errors
        }
    }
    // NOTE: Sender relay already completed before recipient relay (sender-first pattern)
    // Only notify about significant failures (more than 5% of recipients)
    // Most failures are temporary network/API issues that resolve themselves
    // Deactivated users are automatically removed and don't count
    const activeRecipientCount = recipients.length - deactivatedRelays;
    const failureRate = activeRecipientCount > 0 ? failedRelays / activeRecipientCount : 0;
    if (failedRelays > 0 && (failedRelays >= 10 || failureRate > 0.05)) {
        await (0, rateLimit_1.sendMessageRateLimited)(telegram, chatId, `⚠️ <b>Some Delivery Issues</b>\n\nYour message was sent to ${recipients.length - failedRelays - deactivatedRelays}/${activeRecipientCount} active recipients. ${failedRelays} delivery(ies) had issues (likely temporary). This has been logged for review.`, { parse_mode: "HTML" });
    }
}
