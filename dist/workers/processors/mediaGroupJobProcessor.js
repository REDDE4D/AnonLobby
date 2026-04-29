"use strict";
/**
 * Media Group Job Processor
 *
 * Processes media group (album) relay jobs enqueued by the main bot.
 * Handles relay of multiple media items sent together as an album.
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
exports.processMediaGroupJob = processMediaGroupJob;
const bullmq_1 = require("bullmq");
const db_1 = require("../../db");
const botClient_1 = require("../shared/botClient");
const user_1 = require("../../bot/services/user");
const rankService_1 = require("../../bot/services/rankService");
const mediaService_1 = require("../../bot/services/mediaService");
const messageMapper_1 = require("../../bot/middleware/relay/messageMapper");
const index_1 = require("../../bot/middleware/relay/mediaHandler/index");
const relayOrchestrator_1 = require("../../bot/middleware/relay/relayOrchestrator");
const deactivatedUserHandler_1 = require("../../bot/middleware/relay/deactivatedUserHandler");
const blockedUsersCache_1 = require("../../utils/blockedUsersCache");
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const redisLock_1 = require("../../utils/redisLock");
const dedupKey_1 = require("../../bot/middleware/relay/dedupKey");
const settingsManager_1 = require("../../utils/settingsManager");
const roleService_1 = require("../../bot/services/roleService");
const topicService = __importStar(require("../../bot/services/topicService"));
/**
 * Process a media group relay job
 *
 * @param job - BullMQ job containing MediaGroupRelayJobData
 */
async function processMediaGroupJob(job, token) {
    const data = job.data;
    logger_1.logger.info(`[WORKER] Processing media group relay job ${job.id} for user ${data.userId}, media group ${data.mediaGroupId}, dedupKey: ${data.dedupKey} (${data.messageIds.length} items)`);
    // Check maintenance mode - pause job processing until maintenance ends
    // Jobs are delayed, not canceled, so they will resume after maintenance
    const maintenanceMode = settingsManager_1.settingsManager.getMaintenanceMode();
    if (maintenanceMode) {
        logger_1.logger.info(`[WORKER] Maintenance mode active, delaying media group job ${job.id} for 2 minutes`);
        // Re-queue job with 2-minute delay so it will be retried after maintenance
        // IMPORTANT: Must pass token and throw DelayedError so BullMQ knows the job
        // was intentionally delayed (otherwise it conflicts with internal lifecycle)
        await job.moveToDelayed(Date.now() + 120000, token);
        throw new bullmq_1.DelayedError();
    }
    // Get dedup key and lock key from job data
    const dedupKey = data.dedupKey;
    const lockKey = (0, dedupKey_1.formatLockKey)(dedupKey);
    const workerId = job.id;
    // Track if we acquired the lock (for cleanup in finally block)
    let lockAcquired = false;
    try {
        // Get user from database
        const user = await (0, user_1.getUserById)(data.userId);
        if (!user) {
            throw new Error(`User ${data.userId} not found in database`);
        }
        // Get all messages in the media group from database
        const messages = await Promise.all(data.messageIds.map((id) => (0, mediaService_1.getMessageById)(id)));
        // Filter out any null messages
        const validMessages = messages.filter((msg) => msg !== null);
        if (validMessages.length === 0) {
            throw new Error(`No valid messages found for media group ${data.mediaGroupId}`);
        }
        // LAYER 3: REDIS DISTRIBUTED LOCK
        // Acquire distributed lock (atomic, sub-millisecond latency)
        // This prevents race conditions across multiple workers
        lockAcquired = await (0, redisLock_1.acquireRedisLock)(lockKey, 900, workerId);
        if (!lockAcquired) {
            logger_1.logger.info(`[WORKER] Skipping media group - lock held by another worker: ${dedupKey} (job: ${job.id})`);
            return; // Another worker processing, skip gracefully
        }
        logger_1.logger.info(`[WORKER] Acquired Redis lock for media group: ${dedupKey} (worker: ${workerId}, ttl: 900s)`);
        // RESUME-AWARE DEDUP: load every recipient that already has a mapping for any
        // of these messages so a retried job re-delivers ONLY to the users who didn't
        // get the album the first time. The previous all-or-nothing skip caused the
        // opposite failure mode (duplicate delivery to all 1000+ users) when relays
        // were interrupted before the final batch DB write. We now persist mappings
        // per batch (see onBatchResolved below) so this set is always accurate.
        const alreadyDeliveredResult = await (0, db_1.query)(`SELECT DISTINCT recipient_user_id FROM relayed_messages WHERE message_id = ANY($1)`, [data.messageIds]);
        const alreadyDeliveredUserIds = new Set(alreadyDeliveredResult.rows.map((r) => Number(r.recipient_user_id)));
        const senderAlreadyDelivered = alreadyDeliveredUserIds.has(data.userId);
        if (alreadyDeliveredUserIds.size > 0) {
            logger_1.logger.info(`[WORKER] Media group ${data.mediaGroupId} resuming: ${alreadyDeliveredUserIds.size} users already delivered (sender included: ${senderAlreadyDelivered})`);
        }
        if (validMessages.length !== data.messageIds.length) {
            logger_1.logger.warn(`[WORKER] Some messages missing for media group ${data.mediaGroupId}: ` +
                `expected ${data.messageIds.length}, got ${validMessages.length}`);
        }
        // Get Telegram API client
        const telegram = (0, botClient_1.getWorkerBotClient)();
        // Get recipients (applies current block list; topic filtering if applicable)
        let recipients = await (0, user_1.getRecipientsForRelay)(data.userId, data.topicId ?? undefined);
        // Drop recipients that already received this album on a previous attempt
        if (alreadyDeliveredUserIds.size > 0 && recipients.length > 0) {
            const beforeCount = recipients.length;
            recipients = recipients.filter((r) => !alreadyDeliveredUserIds.has(r.id));
            const skipped = beforeCount - recipients.length;
            if (skipped > 0) {
                logger_1.logger.info(`[WORKER] Media group ${data.mediaGroupId} retry: skipping ${skipped} already-delivered recipients (${beforeCount} → ${recipients.length})`);
            }
        }
        // Pre-fetch recipient thread IDs for topic-scoped relay (fetch-only, no lazy creation)
        let recipientThreadMap;
        if (data.topicId && settingsManager_1.settingsManager.getTopicsEnabled()) {
            recipientThreadMap = await topicService.getThreadIdsForRecipients(recipients.map((r) => r.id), data.topicId);
        }
        // Filter out users who are already marked as blocked in Redis cache
        // This prevents race conditions where multiple concurrent jobs try to send to blocked users
        if (recipients.length > 0) {
            const blockedUserIds = await (0, blockedUsersCache_1.getBlockedUsersFromList)(recipients.map((r) => r.telegram_id));
            if (blockedUserIds.size > 0) {
                const originalCount = recipients.length;
                recipients = recipients.filter((r) => !blockedUserIds.has(r.telegram_id));
                logger_1.logger.info(`[WORKER] Filtered ${blockedUserIds.size} blocked users from media group recipient list ` +
                    `(${originalCount} → ${recipients.length})`);
            }
        }
        if (recipients.length === 0) {
            logger_1.logger.info(`[WORKER] No recipients for user ${data.userId} (everyone blocked or no active users)`);
            return;
        }
        // Calculate rank emoji from reputation
        const rankEmoji = (0, rankService_1.getRankEmoji)(data.senderReputation);
        logger_1.logger.info(`[WORKER] Relaying media group to ${recipients.length} recipients for user ${data.userId}`);
        // Get reply info from first message (if any)
        let repliedToAlias = undefined;
        let originalReplyDbMessageId = undefined;
        const firstMsg = validMessages[0];
        if (firstMsg && firstMsg.reply_to_message_id) {
            originalReplyDbMessageId = firstMsg.reply_to_message_id;
            const originalMessage = await (0, mediaService_1.getMessageById)(originalReplyDbMessageId);
            if (originalMessage) {
                const originalSender = await (0, user_1.getUserById)(originalMessage.sender_user_id);
                if (originalSender) {
                    repliedToAlias = originalSender.alias || undefined;
                }
            }
        }
        // Batch fetch reply message IDs for all recipients
        let replyMessageIdMap = new Map();
        if (originalReplyDbMessageId) {
            replyMessageIdMap = await (0, messageMapper_1.getRelayedMessageIdsBatch)(originalReplyDbMessageId, recipients.map((r) => r.id));
            const missingCount = recipients.length - replyMessageIdMap.size;
            if (missingCount > 0) {
                logger_1.logger.warn(`[WORKER] ${missingCount}/${recipients.length} recipients missing reply message ID for media group`);
            }
        }
        // Reconstruct Telegram message objects from database
        const reconstructedMessages = validMessages.map((dbMsg) => reconstructMessageFromDb(dbMsg));
        // Get message type from first message
        const messageType = validMessages[0].type;
        // ===== SENDER-FIRST RELAY =====
        // Relay to sender BEFORE recipients for instant feedback. Skipped on retry if
        // the sender's mapping already exists in the DB — otherwise the sender ends
        // up with a duplicate copy of the album every time the job retries.
        if (senderAlreadyDelivered) {
            logger_1.logger.info(`[WORKER] Skipping sender-first relay for media group ${data.mediaGroupId}: sender mapping already in DB (retry)`);
        }
        if (!senderAlreadyDelivered)
            try {
                const senderUser = await (0, user_1.getUserById)(data.userId);
                if (senderUser) {
                    if (reconstructedMessages.length > 0) {
                        // Look up (or lazily create) sender's thread ID for topic-scoped relay
                        const senderThreadId = data.topicId
                            ? await topicService.ensureThreadIdForRecipient(telegram, data.chatId, data.userId, data.topicId)
                            : undefined;
                        const senderProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, data.senderIsWhitelisted, data.senderRoleId);
                        let senderRelayResult = await (0, index_1.relayMediaGroupToRecipient)({ api: telegram, chat: { id: data.chatId } }, senderUser.telegram_id, reconstructedMessages, messageType, (0, rankService_1.getRankEmoji)(data.senderReputation), data.senderAlias, 1, repliedToAlias, undefined, // no reply message ID for simplicity (same as original)
                        undefined, data.senderRoleId, data.senderReputation, data.messageIds, senderProtectContent, senderThreadId ?? undefined);
                        // Self-healing: if sender's topic thread was deleted, recreate and retry once
                        if (senderRelayResult.isThreadNotFound && data.topicId && senderThreadId) {
                            const topic = await topicService.getTopicById(data.topicId);
                            if (topic) {
                                await topicService.deleteThreadMapping(data.userId, data.topicId);
                                const newThreadId = await topicService.createTopicInUserChat(telegram, senderUser.telegram_id, data.userId, topic);
                                if (newThreadId) {
                                    logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for sender ${data.userId} (worker media group), new thread_id=${newThreadId}`);
                                    senderRelayResult = await (0, index_1.relayMediaGroupToRecipient)({ api: telegram, chat: { id: data.chatId } }, senderUser.telegram_id, reconstructedMessages, messageType, (0, rankService_1.getRankEmoji)(data.senderReputation), data.senderAlias, 1, repliedToAlias, undefined, undefined, data.senderRoleId, data.senderReputation, data.messageIds, senderProtectContent, newThreadId);
                                }
                            }
                        }
                        const senderMessages = senderRelayResult.message;
                        if (senderMessages &&
                            Array.isArray(senderMessages) &&
                            senderMessages.length > 0) {
                            const senderMappings = [];
                            for (let i = 0; i < senderMessages.length && i < data.messageIds.length; i++) {
                                if (senderMessages[i]?.message_id) {
                                    senderMappings.push({
                                        recipientTelegramId: senderUser.telegram_id,
                                        relayedMessageId: senderMessages[i].message_id,
                                        originalMessageDbId: data.messageIds[i],
                                        recipientUserId: senderUser.id,
                                    });
                                }
                            }
                            if (senderMappings.length > 0) {
                                await (0, messageMapper_1.addMappingsToCacheBatch)(senderMappings);
                                await (0, messageMapper_1.storeMessageMappingBatch)(senderMappings);
                            }
                        }
                    }
                }
            }
            catch (senderRelayError) {
                // Log but don't fail - recipient relay should still proceed
                logger_1.logger.error("[WORKER] Failed to relay media group to sender (sender-first)", { userId: data.userId, mediaGroupId: data.mediaGroupId, senderRelayError });
            }
        // Track deactivated users
        const deactivatedUserTelegramIds = [];
        // Relay to all recipients using batched processing
        const relayResults = await (0, relayOrchestrator_1.processBatched)(recipients, relayOrchestrator_1.RELAY_BATCH_SIZE, async (recipient) => {
            try {
                // Use pre-fetched reply message ID
                const recipientReplyToMessageId = originalReplyDbMessageId
                    ? replyMessageIdMap.get(recipient.id)
                    : undefined;
                // Create minimal context for relay function
                const minimalCtx = {
                    api: telegram,
                    chat: { id: data.chatId },
                    dbUser: user, // Required by relay functions
                };
                // Look up recipient's thread ID for topic-scoped relay
                const recipientThreadId = recipientThreadMap?.get(recipient.id);
                const recipientProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
                // Clickable alias link for recipients with view_user_info permission
                const identityLinkEnabled = settingsManager_1.settingsManager.getOrDefault("relay_identity_link_enabled", false);
                const recipientSenderTelegramId = identityLinkEnabled && roleService_1.roleCache.hasPermission(recipient.role_id, "view_user_info")
                    ? data.chatId : undefined;
                let relayResult = await (0, index_1.relayMediaGroupToRecipient)(minimalCtx, recipient.telegram_id, reconstructedMessages, messageType, rankEmoji, data.senderAlias || "Unknown", 1, // album number (simplified)
                repliedToAlias, recipientReplyToMessageId, undefined, // use default retries
                data.senderRoleId, data.senderReputation, data.messageIds, // Pass message IDs for rating buttons
                recipientProtectContent, recipientThreadId, recipientSenderTelegramId);
                // Check if user is deactivated/blocked
                if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
                    // Mark as blocked in Redis IMMEDIATELY so other concurrent jobs skip this user
                    await (0, deactivatedUserHandler_1.markUserAsBlockedImmediate)(relayResult.recipientTelegramId);
                    deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
                    return { success: false, isDeactivated: true, mappings: [] };
                }
                // Self-healing: if recipient's topic thread was deleted, recreate and retry once
                if (relayResult.isThreadNotFound && data.topicId && recipientThreadId) {
                    const topic = await topicService.getTopicById(data.topicId);
                    if (topic) {
                        await topicService.deleteThreadMapping(recipient.id, data.topicId);
                        const newThreadId = await topicService.createTopicInUserChat(telegram, recipient.telegram_id, recipient.id, topic);
                        if (newThreadId) {
                            logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for recipient ${recipient.id} (worker media group), new thread_id=${newThreadId}`);
                            relayResult = await (0, index_1.relayMediaGroupToRecipient)(minimalCtx, recipient.telegram_id, reconstructedMessages, messageType, rankEmoji, data.senderAlias || "Unknown", 1, repliedToAlias, recipientReplyToMessageId, undefined, data.senderRoleId, data.senderReputation, data.messageIds, recipientProtectContent, newThreadId, recipientSenderTelegramId);
                        }
                    }
                }
                // relayMediaGroupToRecipient returns an ARRAY of messages
                const relayedMessages = relayResult.message;
                // Return mappings for all messages in the group
                // Telegram sends media groups as separate messages with sequential IDs
                if (relayedMessages && Array.isArray(relayedMessages) && relayedMessages.length > 0) {
                    const mappings = [];
                    // Map each relayed message to its corresponding database message
                    for (let i = 0; i < relayedMessages.length && i < data.messageIds.length; i++) {
                        if (relayedMessages[i] && relayedMessages[i].message_id) {
                            mappings.push({
                                recipientTelegramId: recipient.telegram_id,
                                relayedMessageId: relayedMessages[i].message_id,
                                originalMessageDbId: data.messageIds[i],
                                recipientUserId: recipient.id,
                            });
                        }
                    }
                    if (mappings.length > 0) {
                        // Cache mappings IMMEDIATELY so mod commands work right away
                        await (0, messageMapper_1.addMappingsToCacheBatch)(mappings);
                        return {
                            success: true,
                            isDeactivated: false,
                            mappings,
                        };
                    }
                }
                // If we got here, relay failed or returned invalid data
                logger_1.logger.error("[WORKER] Failed to relay media group to recipient", {
                    senderId: data.userId,
                    senderAlias: data.senderAlias,
                    recipientId: recipient.id,
                    recipientTelegramId: recipient.telegram_id,
                    relayedMessages: relayedMessages,
                    isArray: Array.isArray(relayedMessages),
                    length: Array.isArray(relayedMessages) ? relayedMessages.length : 0,
                });
                return { success: false, isDeactivated: false, mappings: [] };
            }
            catch (error) {
                logger_1.logger.error("[WORKER] Failed to relay media group to recipient", {
                    senderId: data.userId,
                    recipientId: recipient.id,
                    error,
                });
                return { success: false, isDeactivated: false, mappings: [] };
            }
        }, (batchNum, totalBatches) => {
            // Log progress for large relays
            if (totalBatches > 5) {
                logger_1.logger.info(`[WORKER] Media group progress: batch ${batchNum}/${totalBatches} completed for user ${data.userId}`);
            }
        }, relayOrchestrator_1.PARALLEL_BATCHES, 
        // Check if any message in the group was deleted mid-relay (admin used /delete)
        async () => {
            const firstMsg = await (0, mediaService_1.getMessageById)(data.messageIds[0]);
            if (firstMsg?.is_deleted) {
                logger_1.logger.info(`[WORKER] Media group ${data.mediaGroupId} was deleted mid-relay, stopping remaining batches`);
                return true;
            }
            return false;
        }, 
        // Persist this batch's mappings to DB before moving on. If the worker dies
        // or BullMQ retries the job, the resume-aware dedup at the top of this
        // function reads these rows and skips the recipients we already covered.
        async (batchResults) => {
            const batchMappings = [];
            for (const result of batchResults) {
                if (result.status === "fulfilled" && result.value.mappings.length > 0) {
                    batchMappings.push(...result.value.mappings);
                }
            }
            if (batchMappings.length > 0) {
                await (0, messageMapper_1.storeMessageMappingBatch)(batchMappings);
            }
        });
        // Mappings are persisted progressively per batch (see onBatchResolved above),
        // so the final DB write is no longer needed.
        // Remove deactivated users
        await (0, deactivatedUserHandler_1.removeDeactivatedUsers)(deactivatedUserTelegramIds);
        const successfulRelays = relayResults.filter((r) => r.status === "fulfilled" && r.value.success).length;
        const deactivatedRelays = (0, deactivatedUserHandler_1.countDeactivatedRelays)(relayResults);
        const failedRelays = relayResults.filter((r) => r.status === "rejected" ||
            (r.status === "fulfilled" &&
                !r.value.success &&
                !r.value.isDeactivated)).length;
        logger_1.logger.info(`[WORKER] Completed media group relay: ${successfulRelays}/${recipients.length} recipients ` +
            `(${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${data.userId}`);
        // NOTE: Sender relay already completed before recipient relay (sender-first pattern)
    }
    catch (error) {
        (0, logger_1.logError)(error, {
            jobId: job.id,
            userId: data.userId,
            mediaGroupId: data.mediaGroupId,
            dedupKey,
        });
        // Log critical error to bot log topic
        await (0, auditLog_1.logCriticalError)(`Worker failed to relay media group from user ${data.userId} (${data.senderAlias})`, {
            jobId: job.id,
            userId: data.userId,
            userAlias: data.senderAlias,
            mediaGroupId: data.mediaGroupId,
            dedupKey,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
        }).catch((logErr) => {
            logger_1.logger.error("[WORKER] Failed to log media group relay error to botlog", {
                logErr,
            });
        });
        // Re-throw to trigger BullMQ retry
        throw error;
    }
    finally {
        // CRITICAL: Always release lock, even on error
        // This prevents deadlocks if worker crashes or job fails
        if (lockAcquired) {
            await (0, redisLock_1.releaseRedisLock)(lockKey, workerId);
            logger_1.logger.debug(`[WORKER] Released Redis lock for media group: ${dedupKey} (worker: ${workerId})`);
        }
    }
}
/**
 * Reconstruct a Telegram message object from database data
 */
function reconstructMessageFromDb(dbMessage) {
    const fileData = dbMessage.file_data;
    const messageType = dbMessage.type;
    const baseMessage = {
        message_id: dbMessage.original_message_id,
        date: Math.floor(new Date(dbMessage.created_at).getTime() / 1000),
        chat: { id: 0, type: "private" },
        caption: dbMessage.caption,
    };
    // Add media-specific fields
    switch (messageType) {
        case "photo":
            return {
                ...baseMessage,
                photo: fileData ? [fileData] : [],
            };
        case "video":
            return {
                ...baseMessage,
                video: fileData || {},
            };
        case "document":
            return {
                ...baseMessage,
                document: fileData || {},
            };
        default:
            logger_1.logger.warn(`[WORKER] Unknown message type in media group: ${messageType}`);
            return baseMessage;
    }
}
