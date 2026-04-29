"use strict";
/**
 * Relay Job Processor
 *
 * Processes relay jobs enqueued by the main bot.
 * This module contains the extracted relay logic that was previously
 * executed directly in singleMessageProcessor.ts.
 *
 * Key differences from main bot:
 * - No BotContext (ctx) - worker creates minimal context
 * - Message reconstructed from database instead of Telegram update
 * - All validation already done by main bot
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
exports.processRelayJob = processRelayJob;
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
const crosspostService_1 = require("../../bot/services/crosspostService");
const blockedMediaService_1 = require("../../bot/services/blockedMediaService");
/**
 * Process a relay job
 *
 * @param job - BullMQ job containing RelayJobData
 */
async function processRelayJob(job, token) {
    const data = job.data;
    logger_1.logger.info(`[WORKER] Processing relay job ${job.id} for user ${data.userId}, message ${data.dbMessageId}, dedupKey: ${data.dedupKey}, attempt ${job.attemptsMade + 1}/${job.opts.attempts}`);
    // Log job metadata for debugging
    logger_1.logger.debug(`[WORKER] Job metadata: timestamp=${job.timestamp}, processedOn=${job.processedOn}, finishedOn=${job.finishedOn}`);
    // Check maintenance mode - pause job processing until maintenance ends
    // Jobs are delayed, not canceled, so they will resume after maintenance
    const maintenanceMode = settingsManager_1.settingsManager.getMaintenanceMode();
    if (maintenanceMode) {
        logger_1.logger.info(`[WORKER] Maintenance mode active, delaying job ${job.id} for 2 minutes`);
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
        // Get user from database (for logging/error handling)
        const user = await (0, user_1.getUserById)(data.userId);
        if (!user) {
            throw new Error(`User ${data.userId} not found in database`);
        }
        // Check if user is banned (prevents relay if user was banned after job was enqueued)
        if (user.is_banned) {
            logger_1.logger.info(`[WORKER] User ${data.userId} (${user.alias}) is banned, skipping relay job ${job.id}`);
            return;
        }
        // Check if user is approved (prevents relay if user somehow got a job enqueued without approval)
        if (!user.is_approved) {
            logger_1.logger.info(`[WORKER] User ${data.userId} (${user.alias}) is not approved, skipping relay job ${job.id}`);
            return;
        }
        // Get message from database
        const dbMessage = await (0, mediaService_1.getMessageById)(data.dbMessageId);
        if (!dbMessage) {
            throw new Error(`Message ${data.dbMessageId} not found in database`);
        }
        // Check if message is marked as deleted (prevents relay of deleted messages)
        if (dbMessage.is_deleted) {
            logger_1.logger.info(`[WORKER] Message ${data.dbMessageId} is marked as deleted, skipping relay job ${job.id}`);
            return; // Job succeeds but doesn't relay
        }
        // Crosspost detection check (only for opted-in bots with checked media types)
        if ((0, crosspostService_1.isCrosspostEnabled)() && dbMessage.type && (0, crosspostService_1.isCheckedType)(dbMessage.type)) {
            const fileData = await (0, mediaService_1.getFileDataForMessage)(dbMessage);
            const fileUniqueId = fileData?.file_unique_id;
            if (fileUniqueId) {
                const crosspostResult = await (0, crosspostService_1.checkCrosspost)(fileUniqueId, dbMessage.type, user.telegram_id);
                if (!crosspostResult.safe) {
                    logger_1.logger.warn(`[WORKER] Crosspost detected for file ${fileUniqueId} by user ${user.alias} (${user.telegram_id}) - ` +
                        `matched on ${crosspostResult.matchedBots?.length ?? 0} other bot(s), skipping relay`);
                    try {
                        await (0, blockedMediaService_1.blockMedia)(fileUniqueId, user.id, "Crosspost detected - auto-blocked");
                    }
                    catch (blockError) {
                        logger_1.logger.error("[WORKER] Failed to block crossposted media locally", { blockError, fileUniqueId });
                    }
                    return; // Skip relay
                }
            }
        }
        // LAYER 3: REDIS DISTRIBUTED LOCK
        // Acquire distributed lock (atomic, sub-millisecond latency)
        // This prevents race conditions across multiple workers
        lockAcquired = await (0, redisLock_1.acquireRedisLock)(lockKey, 900, workerId);
        if (!lockAcquired) {
            logger_1.logger.info(`[WORKER] Skipping - lock held by another worker: ${dedupKey} (job: ${job.id})`);
            return; // Another worker processing, skip gracefully
        }
        logger_1.logger.info(`[WORKER] Acquired Redis lock: ${dedupKey} (worker: ${workerId}, ttl: 900s)`);
        // RESUME-AWARE DEDUP: load every recipient that already has a mapping for
        // this message so a retried job re-delivers ONLY to the users who didn't
        // get it the first time. The previous all-or-nothing skip caused duplicates
        // to all users when relays were interrupted before the final DB write — we
        // now persist mappings per batch (see onBatchResolved below).
        const alreadyDeliveredResult = await (0, db_1.query)(`SELECT DISTINCT recipient_user_id FROM relayed_messages WHERE message_id = $1`, [data.dbMessageId]);
        const alreadyDeliveredUserIds = new Set(alreadyDeliveredResult.rows.map((r) => Number(r.recipient_user_id)));
        const senderAlreadyDelivered = alreadyDeliveredUserIds.has(data.userId);
        if (alreadyDeliveredUserIds.size > 0) {
            logger_1.logger.info(`[WORKER] Message ${data.dbMessageId} resuming: ${alreadyDeliveredUserIds.size} users already delivered (sender included: ${senderAlreadyDelivered})`);
        }
        // Get Telegram API client
        const telegram = (0, botClient_1.getWorkerBotClient)();
        // Get recipients (applies current block list, not stale; topic filtering if applicable)
        let recipients = await (0, user_1.getRecipientsForRelay)(data.userId, data.topicId ?? undefined);
        // Drop recipients that already received this message on a previous attempt
        if (alreadyDeliveredUserIds.size > 0 && recipients.length > 0) {
            const beforeCount = recipients.length;
            recipients = recipients.filter((r) => !alreadyDeliveredUserIds.has(r.id));
            const skipped = beforeCount - recipients.length;
            if (skipped > 0) {
                logger_1.logger.info(`[WORKER] Message ${data.dbMessageId} retry: skipping ${skipped} already-delivered recipients (${beforeCount} → ${recipients.length})`);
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
                logger_1.logger.info(`[WORKER] Filtered ${blockedUserIds.size} blocked users from recipient list ` +
                    `(${originalCount} → ${recipients.length})`);
            }
        }
        // Update job progress (fire-and-forget to prevent Redis blips from aborting relay)
        job.updateProgress({
            stage: 'recipients_loaded',
            recipientCount: recipients.length,
            progress: 10,
        }).catch((err) => {
            logger_1.logger.warn('[WORKER] Failed to update job progress (recipients_loaded)', { err: err.message });
        });
        if (recipients.length === 0) {
            logger_1.logger.info(`[WORKER] No recipients for user ${data.userId} (everyone blocked or no active users)`);
            return;
        }
        // Calculate rank emoji from reputation
        const rankEmoji = (0, rankService_1.getRankEmoji)(data.senderReputation);
        logger_1.logger.info(`[WORKER] Relaying to ${recipients.length} recipients for user ${data.userId}`);
        // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
        let replyMessageIdMap = new Map();
        if (data.replyToMessageId) {
            replyMessageIdMap = await (0, messageMapper_1.getRelayedMessageIdsBatch)(data.replyToMessageId, recipients.map((r) => r.id));
            const missingCount = recipients.length - replyMessageIdMap.size;
            if (missingCount > 0) {
                logger_1.logger.warn(`[WORKER] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
                    `they may not have received the original message (user ${data.userId} replying to message ${data.replyToMessageId})`);
            }
        }
        // Update progress before starting relay (fire-and-forget)
        job.updateProgress({
            stage: 'starting_relay',
            recipientCount: recipients.length,
            progress: 20,
        }).catch((err) => {
            logger_1.logger.warn('[WORKER] Failed to update job progress (starting_relay)', { err: err.message });
        });
        // Get file data - prefer from job data, fallback to database
        let fileData = data.fileData;
        if (!fileData && data.messageType !== "text") {
            // Fetch from files table if not in job data
            fileData = (await (0, mediaService_1.getFileDataForMessage)(dbMessage)) || undefined;
        }
        // Reconstruct message object from database file_data
        // The worker doesn't have the original Telegram update, so we create a minimal message object
        const reconstructedMessage = reconstructMessageFromDb(dbMessage, data.messageType, data.caption, fileData, data.effectId, data.showCaptionAboveMedia);
        // ===== SENDER-FIRST RELAY =====
        // Relay to sender BEFORE recipients for instant feedback. Skipped on retry
        // when the sender's mapping already exists in the DB so retries don't
        // re-deliver a duplicate copy to the sender.
        if (senderAlreadyDelivered) {
            logger_1.logger.info(`[WORKER] Skipping sender-first relay for message ${data.dbMessageId}: sender mapping already in DB (retry)`);
        }
        if (!senderAlreadyDelivered)
            try {
                const minimalCtxForSender = {
                    api: telegram,
                    chat: { id: data.chatId },
                    dbUser: user,
                };
                let senderReplyToMessageId = undefined;
                let senderQuotedPrefix = undefined;
                if (data.replyToMessageId) {
                    const relayedMsgId = await (0, messageMapper_1.getRelayedMessageIdsBatch)(data.replyToMessageId, [data.userId]);
                    const senderMsgId = relayedMsgId.get(data.userId);
                    if (senderMsgId) {
                        senderReplyToMessageId = senderMsgId;
                    }
                    else if (data.quotedMessagePrefix) {
                        senderQuotedPrefix = data.quotedMessagePrefix;
                    }
                }
                // Look up (or lazily create) sender's thread ID for topic-scoped relay
                const senderThreadId = data.topicId
                    ? await topicService.ensureThreadIdForRecipient(telegram, data.chatId, data.userId, data.topicId)
                    : undefined;
                const senderProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, data.senderIsWhitelisted, data.senderRoleId);
                let senderMsg = await (0, index_1.relaySenderSingleMessage)({
                    ctx: minimalCtxForSender,
                    msg: reconstructedMessage,
                    messageType: data.messageType,
                    rankEmoji,
                    alias: data.senderAlias,
                    replyToAlias: data.repliedToAlias,
                    replyToMessageId: senderReplyToMessageId,
                    roleId: data.senderRoleId,
                    isWhitelisted: data.senderIsWhitelisted,
                    quotedMessagePrefix: senderQuotedPrefix,
                    reputation: data.senderReputation,
                    messageId: data.dbMessageId,
                    protectContent: senderProtectContent,
                    messageThreadId: senderThreadId ?? undefined,
                });
                // Self-healing: if sender's topic thread was deleted, recreate and retry once
                if (senderMsg?.isThreadNotFound && data.topicId && senderThreadId) {
                    const topic = await topicService.getTopicById(data.topicId);
                    if (topic) {
                        await topicService.deleteThreadMapping(data.userId, data.topicId);
                        const newThreadId = await topicService.createTopicInUserChat(telegram, data.chatId, data.userId, topic);
                        if (newThreadId) {
                            logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for sender ${data.userId} (worker), new thread_id=${newThreadId}`);
                            senderMsg = await (0, index_1.relaySenderSingleMessage)({
                                ctx: minimalCtxForSender, msg: reconstructedMessage,
                                messageType: data.messageType, rankEmoji, alias: data.senderAlias,
                                replyToAlias: data.repliedToAlias, replyToMessageId: senderReplyToMessageId,
                                roleId: data.senderRoleId, isWhitelisted: data.senderIsWhitelisted,
                                quotedMessagePrefix: senderQuotedPrefix, reputation: data.senderReputation,
                                messageId: data.dbMessageId, protectContent: senderProtectContent,
                                messageThreadId: newThreadId,
                            });
                        }
                    }
                }
                if (senderMsg && senderMsg.message && senderMsg.message.message_id) {
                    await (0, messageMapper_1.addMappingToCache)(data.chatId, senderMsg.message.message_id, data.dbMessageId);
                    await (0, messageMapper_1.storeMessageMapping)(data.chatId, senderMsg.message.message_id, data.dbMessageId, data.userId);
                }
            }
            catch (senderRelayError) {
                // Log but don't fail - recipient relay should still proceed
                logger_1.logger.error("[WORKER] Failed to relay message to sender (sender-first)", {
                    userId: data.userId,
                    error: senderRelayError,
                });
            }
        // Track deactivated users for removal
        const deactivatedUserTelegramIds = [];
        // Track completed batches for progress updates
        let completedBatches = 0;
        // Relay to all recipients using batched processing
        const relayResults = await (0, relayOrchestrator_1.processBatched)(recipients, relayOrchestrator_1.RELAY_BATCH_SIZE, async (recipient) => {
            try {
                // Use pre-fetched reply message ID from batch query
                const recipientReplyToMessageId = data.replyToMessageId
                    ? replyMessageIdMap.get(recipient.id)
                    : undefined;
                // If recipient doesn't have the original message, use quoted fallback
                let quotedPrefixForRecipient = undefined;
                if (data.replyToMessageId &&
                    !recipientReplyToMessageId &&
                    data.quotedMessagePrefix) {
                    quotedPrefixForRecipient = data.quotedMessagePrefix;
                }
                // Create minimal context for relay function
                const minimalCtx = {
                    api: telegram,
                    chat: { id: data.chatId },
                };
                // Look up recipient's thread ID for topic-scoped relay
                const recipientThreadId = recipientThreadMap?.get(recipient.id);
                const recipientProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
                // Clickable alias link for recipients with view_user_info permission
                const identityLinkEnabled = settingsManager_1.settingsManager.getOrDefault("relay_identity_link_enabled", false);
                const recipientSenderTelegramId = identityLinkEnabled && roleService_1.roleCache.hasPermission(recipient.role_id, "view_user_info")
                    ? data.chatId : undefined;
                let relayResult = await (0, index_1.relaySingleMessageToRecipient)({
                    ctx: minimalCtx,
                    recipientTelegramId: recipient.telegram_id,
                    msg: reconstructedMessage,
                    messageType: data.messageType,
                    rankEmoji,
                    alias: data.senderAlias,
                    replyToAlias: data.repliedToAlias,
                    replyToMessageId: recipientReplyToMessageId,
                    roleId: data.senderRoleId,
                    isWhitelisted: data.senderIsWhitelisted,
                    quotedMessagePrefix: quotedPrefixForRecipient,
                    reputation: data.senderReputation,
                    messageId: data.dbMessageId,
                    protectContent: recipientProtectContent,
                    messageThreadId: recipientThreadId,
                    senderTelegramId: recipientSenderTelegramId,
                });
                // Check if user is deactivated/blocked
                if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
                    // Mark as blocked in Redis IMMEDIATELY so other concurrent jobs skip this user
                    await (0, deactivatedUserHandler_1.markUserAsBlockedImmediate)(relayResult.recipientTelegramId);
                    deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
                    return { success: false, isDeactivated: true, mapping: null };
                }
                // Self-healing: if recipient's topic thread was deleted, recreate and retry once
                if (relayResult.isThreadNotFound && data.topicId && recipientThreadId) {
                    const topic = await topicService.getTopicById(data.topicId);
                    if (topic) {
                        await topicService.deleteThreadMapping(recipient.id, data.topicId);
                        const newThreadId = await topicService.createTopicInUserChat(telegram, recipient.telegram_id, recipient.id, topic);
                        if (newThreadId) {
                            logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for recipient ${recipient.id} (worker), new thread_id=${newThreadId}`);
                            relayResult = await (0, index_1.relaySingleMessageToRecipient)({
                                ctx: minimalCtx, recipientTelegramId: recipient.telegram_id,
                                msg: reconstructedMessage, messageType: data.messageType,
                                rankEmoji, alias: data.senderAlias, replyToAlias: data.repliedToAlias,
                                replyToMessageId: recipientReplyToMessageId, roleId: data.senderRoleId,
                                isWhitelisted: data.senderIsWhitelisted, quotedMessagePrefix: quotedPrefixForRecipient,
                                reputation: data.senderReputation, messageId: data.dbMessageId,
                                protectContent: recipientProtectContent, messageThreadId: newThreadId,
                                senderTelegramId: recipientSenderTelegramId,
                            });
                        }
                    }
                }
                const relayedMsg = relayResult.message;
                // Cache mapping IMMEDIATELY so mod commands work right away
                // (don't wait for all batches to complete)
                if (relayedMsg && relayedMsg.message_id) {
                    await (0, messageMapper_1.addMappingToCache)(recipient.telegram_id, relayedMsg.message_id, data.dbMessageId);
                    return {
                        success: true,
                        isDeactivated: false,
                        mapping: {
                            recipientTelegramId: recipient.telegram_id,
                            relayedMessageId: relayedMsg.message_id,
                            originalMessageDbId: data.dbMessageId,
                            recipientUserId: recipient.id,
                        },
                    };
                }
                else {
                    logger_1.logger.error("[WORKER] Failed to relay message to recipient", {
                        senderId: data.userId,
                        senderAlias: data.senderAlias,
                        recipientId: recipient.id,
                        recipientTelegramId: recipient.telegram_id,
                        messageType: data.messageType,
                    });
                    return { success: false, isDeactivated: false, mapping: null };
                }
            }
            catch (error) {
                logger_1.logger.error("[WORKER] Failed to relay message to recipient", {
                    senderId: data.userId,
                    recipientId: recipient.id,
                    error,
                });
                return { success: false, isDeactivated: false, mapping: null };
            }
        }, (batchNum, totalBatches) => {
            completedBatches++;
            // Update job progress to prevent stalling during long relay operations
            // Progress goes from 20% (start) to 80% (relay complete)
            const relayProgress = 20 + Math.floor((completedBatches / totalBatches) * 60);
            // Fire-and-forget progress update (non-blocking to avoid slowing down relay)
            job.updateProgress({
                stage: 'relaying',
                completedBatches,
                totalBatches,
                progress: relayProgress,
            }).catch((err) => {
                logger_1.logger.error('[WORKER] Failed to update job progress', { err });
            });
            // Log progress for large relays
            if (totalBatches > 5) {
                logger_1.logger.info(`[WORKER] Progress: batch ${batchNum}/${totalBatches} completed for user ${data.userId} (${relayProgress}%)`);
            }
        }, relayOrchestrator_1.PARALLEL_BATCHES, 
        // Check if message was deleted mid-relay (admin used /delete)
        async () => {
            const msg = await (0, mediaService_1.getMessageById)(data.dbMessageId);
            if (msg?.is_deleted) {
                logger_1.logger.info(`[WORKER] Message ${data.dbMessageId} was deleted mid-relay, stopping remaining batches`);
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
                if (result.status === "fulfilled" && result.value.mapping !== null) {
                    batchMappings.push(result.value.mapping);
                }
            }
            if (batchMappings.length > 0) {
                await (0, messageMapper_1.storeMessageMappingBatch)(batchMappings);
            }
        });
        // Mappings are persisted progressively per batch (see onBatchResolved above),
        // so the final DB write is no longer needed.
        // Update progress after storing mappings (fire-and-forget)
        job.updateProgress({
            stage: 'mappings_stored',
            progress: 85,
        }).catch((err) => {
            logger_1.logger.warn('[WORKER] Failed to update job progress (mappings_stored)', { err: err.message });
        });
        // Remove deactivated users from database
        await (0, deactivatedUserHandler_1.removeDeactivatedUsers)(deactivatedUserTelegramIds);
        const successfulRelays = relayResults.filter((r) => r.status === "fulfilled" && r.value.success).length;
        // Count deactivated users separately
        const deactivatedRelays = (0, deactivatedUserHandler_1.countDeactivatedRelays)(relayResults);
        // Only count non-deactivated failures as actual failures
        const failedRelays = relayResults.filter((r) => r.status === "rejected" ||
            (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)).length;
        logger_1.logger.info(`[WORKER] Completed relay: ${successfulRelays}/${recipients.length} recipients ` +
            `(${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${data.userId}`);
        // NOTE: Sender relay already completed before recipient relay (sender-first pattern)
        // Final progress update before completion (fire-and-forget)
        job.updateProgress({
            stage: 'completed',
            progress: 100,
        }).catch((err) => {
            logger_1.logger.warn('[WORKER] Failed to update job progress (completed)', { err: err.message });
        });
        logger_1.logger.info(`[WORKER] Successfully completed relay job ${job.id} for user ${data.userId} (dedupKey: ${dedupKey})`);
    }
    catch (error) {
        (0, logger_1.logError)(error, {
            jobId: job.id,
            userId: data.userId,
            dbMessageId: data.dbMessageId,
            dedupKey,
        });
        // Log critical error to bot log topic for admin visibility
        await (0, auditLog_1.logCriticalError)(`Worker failed to relay message from user ${data.userId} (${data.senderAlias})`, {
            jobId: job.id,
            userId: data.userId,
            userAlias: data.senderAlias,
            messageType: data.messageType,
            dedupKey,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
        }).catch((logErr) => {
            logger_1.logger.error("[WORKER] Failed to log relay error to botlog", { logErr });
        });
        // Re-throw to trigger BullMQ retry
        throw error;
    }
    finally {
        // CRITICAL: Always release lock, even on error
        // This prevents deadlocks if worker crashes or job fails
        if (lockAcquired) {
            await (0, redisLock_1.releaseRedisLock)(lockKey, workerId);
            logger_1.logger.debug(`[WORKER] Released Redis lock: ${dedupKey} (worker: ${workerId})`);
        }
    }
}
/**
 * Reconstruct a Telegram message object from database data
 *
 * The worker doesn't have access to the original Telegram update,
 * so we create a minimal message object from the stored data.
 *
 * @param dbMessage - Database message record
 * @param messageType - Message type
 * @param caption - Message caption or text
 * @param fileData - File metadata (for media messages)
 * @returns Minimal message object compatible with relay functions
 */
function reconstructMessageFromDb(dbMessage, messageType, caption, fileData, effectId, showCaptionAboveMedia) {
    const baseMessage = {
        message_id: dbMessage.original_message_id,
        date: Math.floor(new Date(dbMessage.created_at).getTime() / 1000),
        chat: { id: 0, type: "private" }, // Placeholder, not used in relay
        ...(effectId && { effect_id: effectId }),
    };
    // Text message
    if (messageType === "text") {
        return {
            ...baseMessage,
            text: caption || "",
        };
    }
    // Media message - reconstruct from file_data
    const mediaMessage = {
        ...baseMessage,
        caption,
        ...(showCaptionAboveMedia && { show_caption_above_media: true }),
    };
    // Add media-specific fields based on type
    switch (messageType) {
        case "photo":
            return {
                ...mediaMessage,
                photo: fileData ? [fileData] : [],
            };
        case "video":
            return {
                ...mediaMessage,
                video: fileData || {},
            };
        case "document":
            return {
                ...mediaMessage,
                document: fileData || {},
            };
        case "audio":
            return {
                ...mediaMessage,
                audio: fileData || {},
            };
        case "voice":
            return {
                ...mediaMessage,
                voice: fileData || {},
            };
        case "animation":
            return {
                ...mediaMessage,
                animation: fileData || {},
            };
        case "sticker":
            return {
                ...mediaMessage,
                sticker: fileData || {},
            };
        case "video_note":
            return {
                ...mediaMessage,
                video_note: fileData || {},
            };
        default:
            logger_1.logger.warn(`[WORKER] Unknown message type: ${messageType}`);
            return mediaMessage;
    }
}
