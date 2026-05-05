"use strict";
/**
 * Single Message Processor Module
 *
 * Handles processing and relaying of single messages (text or single media items)
 * including reply chain tracking and batch relay operations.
 *
 * Delegates to:
 * - `userProgressTracker.ts` for batching rapid media upload progress messages
 * - `replyResolver.ts` for resolving reply chains with retry-based mapping lookup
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
exports.handleSingleMessage = handleSingleMessage;
const mediaService_1 = require("../../services/mediaService");
const dedupKey_1 = require("./dedupKey");
const user_1 = require("../../services/user");
const rankService_1 = require("../../services/rankService");
const rateLimit_1 = require("../../services/rateLimit");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const settingsManager_1 = require("../../../utils/settingsManager");
const roleService_1 = require("../../services/roleService");
const messageMapper_1 = require("./messageMapper");
const queue_1 = require("../../../queue");
const quotaManager_1 = require("./quotaManager");
const approvalFlow_1 = require("./approvalFlow");
const index_1 = require("./mediaHandler/index");
const relayOrchestrator_1 = require("./relayOrchestrator");
const deactivatedUserHandler_1 = require("./deactivatedUserHandler");
const blockedUsersCache_1 = require("../../../utils/blockedUsersCache");
const config_1 = require("../../../utils/config");
const queue_2 = require("../../../queue");
const topicService = __importStar(require("../../services/topicService"));
const userProgressTracker_1 = require("./userProgressTracker");
const replyResolver_1 = require("./replyResolver");
const chainParticipantsService_1 = require("../../services/chainParticipantsService");
const conversationBoost_1 = require("./conversationBoost");
/**
 * Handle single message (text or single media, including media group items)
 */
async function handleSingleMessage(ctx, msg, messageType) {
    const user = ctx.dbUser;
    logger_1.logger.info(`[HANDLE_SINGLE] START: user=${user.id}, type=${messageType}, initial_count=${user.initial_media_count}`);
    try {
        // Resolve reply chain (retry-based mapping lookup with quoted fallback)
        const replyResolution = await (0, replyResolver_1.resolveReplyChain)(msg, user.id, user.telegram_id);
        const { replyToMessageId, repliedToAlias, quotedMessagePrefix } = replyResolution;
        // Resolve sender's topic (if topics are enabled and message has a thread ID)
        let lobbyTopicId = null;
        if (settingsManager_1.settingsManager.getTopicsEnabled() && msg.message_thread_id) {
            const topic = await topicService.getTopicByThreadId(user.id, msg.message_thread_id);
            if (topic) {
                // Reject messages to closed topics
                if (topic.is_closed) {
                    await ctx.reply("This topic is currently closed.", {
                        message_thread_id: msg.message_thread_id,
                    });
                    return;
                }
                lobbyTopicId = topic.id;
            }
        }
        // Block messages sent to "All" / General thread when topics are synced for this user
        if (settingsManager_1.settingsManager.getTopicsEnabled() && !msg.message_thread_id) {
            const hasSyncedTopics = await topicService.userHasTopicMappings(user.id);
            if (hasSyncedTopics) {
                await ctx.reply("Please send your message in a specific topic, not the General thread.\n\n" +
                    "If you don't see any topics, contact an admin to resync your topics.");
                return;
            }
        }
        // Reject when thread_id was provided but didn't match any known topic
        if (settingsManager_1.settingsManager.getTopicsEnabled() && msg.message_thread_id && !lobbyTopicId) {
            const hasSyncedTopics = await topicService.userHasTopicMappings(user.id);
            if (hasSyncedTopics) {
                await ctx.reply("This topic is not recognized. It may have been removed.\n" +
                    "Please use one of the active topics.", { message_thread_id: msg.message_thread_id });
                return;
            }
        }
        // Store message in DB with file data and reply info
        const fileData = (0, mediaService_1.extractFileData)(msg);
        const caption = ("caption" in msg && msg.caption) ||
            ("text" in msg && msg.text) ||
            undefined;
        const dbMessage = await (0, mediaService_1.storeMessage)(user.id, msg.message_id, messageType, caption, undefined, replyToMessageId, repliedToAlias, fileData, lobbyTopicId);
        logger_1.logger.debug(`Stored message ${dbMessage.id} for user ${user.id}`);
        // Generate deduplication key (hybrid: file-level for media, message-level for text)
        // This key is used for Redis locking and BullMQ job ID to prevent duplicate processing
        const dedupKey = (0, dedupKey_1.generateDedupKey)(user.id, dbMessage.id, messageType, fileData?.file_unique_id);
        logger_1.logger.info(`[RELAY] Generated dedup key: ${dedupKey} (type: ${messageType}, userId: ${user.id})`);
        // Delete original message immediately after storing to prevent duplicates
        // We have all the data we need (file_id, caption, etc.) stored in the database
        const { deleteMessageWithRetry } = await Promise.resolve().then(() => __importStar(require("../../../utils/telegram")));
        const deleteResult = await deleteMessageWithRetry(ctx.api, ctx.chat.id, msg.message_id);
        if (deleteResult.success) {
            logger_1.logger.debug(`Deleted original message ${msg.message_id} from user ${user.id} (early delete)`);
        }
        else {
            logger_1.logger.warn(`Could not delete message ${msg.message_id} early: ${deleteResult.isPermanent ? "permanent error" : "temporary error"}`, { error: deleteResult.error });
        }
        // Send immediate confirmation or update existing progress tracker
        let confirmationMessageId;
        let existingTracker = userProgressTracker_1.userProgressTrackers.get(user.id);
        if (messageType !== "text") {
            // For media: check if we have an active progress tracker (within 3s window)
            const now = Date.now();
            const hasActiveTracker = existingTracker &&
                now - existingTracker.lastUpdateTime < userProgressTracker_1.SINGLE_MEDIA_BATCH_WINDOW_MS;
            if (hasActiveTracker) {
                // Reuse existing progress message
                existingTracker.itemCount++;
                existingTracker.lastUpdateTime = now;
                confirmationMessageId = existingTracker.progressMessageId;
                // Update the progress message
                try {
                    await ctx.api.editMessageText(ctx.chat.id, confirmationMessageId, `📤 Uploading ${existingTracker.itemCount} media items...`);
                }
                catch (e) {
                    logger_1.logger.warn(`Failed to update progress message: ${e}`);
                    // If edit fails, send new message
                    try {
                        const confirmMsg = await ctx.api.sendMessage(ctx.chat.id, "📤 Uploading media...");
                        confirmationMessageId = confirmMsg.message_id;
                    }
                    catch (e2) {
                        logger_1.logger.warn(`Failed to send new progress message: ${e2}`);
                    }
                }
                // Clear and reset timeout
                clearTimeout(existingTracker.timeout);
                existingTracker.timeout = setTimeout(() => {
                    // Timeout fired - finalize the message
                    (0, userProgressTracker_1.finalizeUserProgress)(user.id, ctx.chat.id, ctx.api);
                }, userProgressTracker_1.SINGLE_MEDIA_BATCH_WINDOW_MS);
                logger_1.logger.debug(`[USER_PROGRESS] Updated progress for user ${user.id}: ${existingTracker.itemCount} items`);
            }
            else {
                // No active tracker - create new progress message
                try {
                    const confirmMsg = await ctx.api.sendMessage(ctx.chat.id, "📤 Uploading media...");
                    confirmationMessageId = confirmMsg.message_id;
                    // Clear any stale tracker
                    if (existingTracker) {
                        clearTimeout(existingTracker.timeout);
                    }
                    // Create new tracker
                    const tracker = {
                        progressMessageId: confirmMsg.message_id,
                        itemCount: 1,
                        lastUpdateTime: now,
                        jobIds: [],
                        timeout: setTimeout(() => {
                            (0, userProgressTracker_1.finalizeUserProgress)(user.id, ctx.chat.id, ctx.api);
                        }, userProgressTracker_1.SINGLE_MEDIA_BATCH_WINDOW_MS),
                    };
                    userProgressTracker_1.userProgressTrackers.set(user.id, tracker);
                    logger_1.logger.debug(`[USER_PROGRESS] Created new progress tracker for user ${user.id}`);
                }
                catch (e) {
                    logger_1.logger.warn(`Failed to send media upload confirmation: ${e}`);
                }
            }
        }
        else {
            // For text: brief checkmark that auto-deletes
            try {
                const confirmMsg = await ctx.api.sendMessage(ctx.chat.id, "✓");
                setTimeout(async () => {
                    try {
                        await ctx.api.deleteMessage(ctx.chat.id, confirmMsg.message_id);
                    }
                    catch (e) {
                        // Ignore deletion errors
                    }
                }, 2000);
            }
            catch (e) {
                logger_1.logger.warn(`Failed to send text confirmation: ${e}`);
            }
        }
        // Update quotas and check for approval
        const currentInitialCount = user.initial_media_count;
        const quotaResult = await (0, quotaManager_1.updateUserQuota)(ctx, user.id, messageType, currentInitialCount);
        // Handle initial quota collection for media
        if (!quotaResult.shouldContinue) {
            // Message already deleted early, no need to delete again
            if (quotaResult.rejectionReason) {
                // Media type was rejected during initial collection
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, quotaResult.rejectionReason, { parse_mode: "HTML" });
                return;
            }
            else if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
                await (0, approvalFlow_1.sendApprovalRequest)(ctx, user, quotaResult.allInitialMediaIds);
                return;
            }
            else if (quotaResult.newCount !== undefined) {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `📸 Media ${quotaResult.newCount}/${settingsManager_1.settingsManager.getInitialMediaRequirement()} collected.\n` +
                    `Send ${settingsManager_1.settingsManager.getInitialMediaRequirement() -
                        quotaResult.newCount} more to complete initial requirement.`, { parse_mode: "HTML" });
                return;
            }
        }
        // Check if user can send text messages (non-media only)
        if (messageType === "text" && !(0, quotaManager_1.canSendTextMessage)(ctx)) {
            logger_1.logger.debug(`User ${user.id} tried to send text before completing initial quota`);
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `⚠️ <b>Initial Requirement Not Met</b>\n\n` +
                `You need to send ${settingsManager_1.settingsManager.getInitialMediaRequirement()} media items (photos, videos, etc.) before you can send text messages.\n` +
                `Current progress: ${user.initial_media_count}/${settingsManager_1.settingsManager.getInitialMediaRequirement()}`, { parse_mode: "HTML" });
            return;
        }
        // Check if user has permission to send messages
        const permissionError = await (0, quotaManager_1.checkUserMessagePermission)(user.id);
        if (permissionError) {
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, permissionError.message, {
                parse_mode: "HTML",
                ...(permissionError.replyMarkup && { reply_markup: permissionError.replyMarkup }),
            });
            return;
        }
        // FEATURE FLAG: Queue-based relay (if enabled)
        if (config_1.config.queueEnabled) {
            logger_1.logger.info(`[QUEUE] Enqueueing relay job for user ${user.id}, message ${dbMessage.id}`);
            try {
                // Extract file data for media messages
                const fileData = messageType !== "text" ? (0, mediaService_1.extractFileData)(msg) || undefined : undefined;
                // Enqueue relay job
                const enqueueResult = await (0, queue_2.enqueueRelayJob)({
                    userId: user.id,
                    chatId: ctx.chat.id,
                    dbMessageId: dbMessage.id,
                    messageType,
                    caption: messageType === "text" ? msg.text : msg.caption,
                    fileData,
                    replyToMessageId,
                    repliedToAlias,
                    quotedMessagePrefix,
                    senderAlias: user.alias,
                    dedupKey, // NEW: Add dedup key for Redis locking and job ID
                    senderRoleId: user.role_id,
                    senderIsWhitelisted: user.is_whitelisted,
                    senderReputation: user.reputation,
                    effectId: msg.effect_id || undefined,
                    showCaptionAboveMedia: msg.show_caption_above_media || undefined,
                    topicId: lobbyTopicId,
                    createdAt: Date.now(),
                });
                if (!enqueueResult.success) {
                    // Rate limit exceeded
                    if (enqueueResult.rateLimit && !enqueueResult.rateLimit.allowed) {
                        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `⚠️ <b>Slow Down</b>\n\n${enqueueResult.rateLimit.reason}`, { parse_mode: "HTML" });
                        return;
                    }
                    // Other enqueue error
                    throw new Error(enqueueResult.error || "Failed to enqueue relay job");
                }
                logger_1.logger.info(`[QUEUE] Successfully enqueued job ${enqueueResult.jobId} for user ${user.id}`);
                // Add job ID to tracker for batch display
                if (confirmationMessageId && messageType !== "text") {
                    const tracker = userProgressTracker_1.userProgressTrackers.get(user.id);
                    if (tracker && enqueueResult.jobId) {
                        tracker.jobIds.push(enqueueResult.jobId);
                        logger_1.logger.debug(`[USER_PROGRESS] Added job ${enqueueResult.jobId} to tracker for user ${user.id}`);
                    }
                }
                // Done - relay will happen in background via worker
                // The timeout will finalize the progress message when no more items arrive
                return;
            }
            catch (error) {
                logger_1.logger.error(`[QUEUE] Failed to enqueue relay job for user ${user.id}:`, error);
                // Fall back to direct relay on queue failure
                logger_1.logger.warn(`[QUEUE] Falling back to direct relay for user ${user.id} due to queue error`);
                // Continue to legacy relay logic below
            }
        }
        // LEGACY: Direct relay (if queue disabled or queue failed)
        // In legacy mode, finalize progress immediately since relay is synchronous
        if (confirmationMessageId && messageType !== "text") {
            const tracker = userProgressTracker_1.userProgressTrackers.get(user.id);
            if (tracker) {
                // Finalize immediately for legacy relay
                clearTimeout(tracker.timeout);
                await (0, userProgressTracker_1.finalizeUserProgress)(user.id, ctx.chat.id, ctx.api);
            }
            else {
                // Fallback if no tracker exists
                try {
                    await ctx.api.editMessageText(ctx.chat.id, confirmationMessageId, "✅ Media received - PROCESSING please wait");
                }
                catch (error) {
                    logger_1.logger.debug("Failed to update confirmation for legacy relay", {
                        error,
                    });
                }
            }
        }
        // Get recipients (topic filtering applied inside when lobbyTopicId is set)
        let recipients = await (0, user_1.getRecipientsForRelay)(user.id, lobbyTopicId ?? undefined);
        // Conversation boost: if this is a reply, pull other recent participants
        // in the chain to the front of their role tier. Pure post-cache reorder —
        // the recipient cache from getRecipientsForRelay is preserved.
        if (replyToMessageId) {
            try {
                const chainRootId = await (0, chainParticipantsService_1.getChainRootForMessage)(replyToMessageId);
                if (chainRootId !== null) {
                    const participants = await (0, chainParticipantsService_1.getChainParticipants)(chainRootId, user.id);
                    if (participants.size > 0) {
                        recipients = (0, conversationBoost_1.reorderForConversation)(recipients, participants);
                        logger_1.logger.debug(`[RELAY] Conversation boost applied: chain_root=${chainRootId}, ` +
                            `participants=${participants.size}, sender=${user.id}`);
                    }
                }
            }
            catch (err) {
                // Boost is best-effort — never fail the relay because of it.
                logger_1.logger.warn('[RELAY] Conversation boost failed; continuing with normal order', {
                    error: err,
                    replyToMessageId,
                    userId: user.id,
                });
            }
        }
        // Pre-fetch recipient thread IDs for topic-scoped relay (fetch-only, no lazy creation)
        // Missing mappings are handled by skipping those recipients — background sync fills gaps
        let recipientThreadMap;
        if (lobbyTopicId && settingsManager_1.settingsManager.getTopicsEnabled()) {
            recipientThreadMap = await topicService.getThreadIdsForRecipients(recipients.map((r) => r.id), lobbyTopicId);
        }
        // Filter out users who are already marked as blocked in Redis cache
        // This prevents race conditions where multiple concurrent operations try to send to blocked users
        if (recipients.length > 0) {
            const blockedUserIds = await (0, blockedUsersCache_1.getBlockedUsersFromList)(recipients.map((r) => r.telegram_id));
            if (blockedUserIds.size > 0) {
                const originalCount = recipients.length;
                recipients = recipients.filter((r) => !blockedUserIds.has(r.telegram_id));
                logger_1.logger.info(`[RELAY] Filtered ${blockedUserIds.size} blocked users from recipient list ` +
                    `(${originalCount} → ${recipients.length})`);
            }
        }
        const rankEmoji = (0, rankService_1.getRankEmoji)(user.reputation);
        // For very large audiences, send immediate acknowledgment
        let statusMessageId = undefined;
        if (recipients.length > 200) {
            try {
                const statusMsg = await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `📤 <b>Sending to ${recipients.length} users...</b>\n\nThis may take a moment.`, { parse_mode: "HTML" });
                if (statusMsg && "message_id" in statusMsg) {
                    statusMessageId = statusMsg.message_id;
                }
            }
            catch (e) {
                // Ignore if acknowledgment fails
            }
        }
        // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
        let replyMessageIdMap = new Map();
        if (replyToMessageId) {
            replyMessageIdMap = await (0, messageMapper_1.getRelayedMessageIdsBatch)(replyToMessageId, recipients.map((r) => r.id));
            const missingCount = recipients.length - replyMessageIdMap.size;
            if (missingCount > 0) {
                logger_1.logger.warn(`[RELAY] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
                    `they may not have received the original message (user ${user.id} replying to message ${replyToMessageId})`);
            }
            else {
                logger_1.logger.debug(`[RELAY] Batch fetched ${replyMessageIdMap.size} reply message IDs for ${recipients.length} recipients`);
            }
        }
        // ===== SENDER-FIRST RELAY =====
        // Relay to sender BEFORE recipients for instant feedback
        try {
            let senderReplyToMessageId = undefined;
            let senderQuotedPrefix = undefined;
            if (replyToMessageId) {
                const relayedMsgId = await (0, messageMapper_1.getRelayedMessageId)(replyToMessageId, user.id);
                if (relayedMsgId) {
                    senderReplyToMessageId = relayedMsgId;
                }
                else if (quotedMessagePrefix) {
                    senderQuotedPrefix = quotedMessagePrefix;
                    logger_1.logger.debug(`[RELAY] Sender ${user.id} missing reply message ID for original message ${replyToMessageId} - using quoted fallback`);
                }
            }
            // Look up (or lazily create) sender's thread ID for topic-scoped relay
            const senderThreadId = lobbyTopicId
                ? await topicService.ensureThreadIdForRecipient(ctx.api, user.telegram_id, user.id, lobbyTopicId)
                : undefined;
            const senderProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, user.is_whitelisted, user.role_id);
            let senderMsg = await (0, index_1.relaySenderSingleMessage)({
                ctx,
                msg: msg,
                messageType,
                rankEmoji,
                alias: user.alias,
                replyToAlias: repliedToAlias,
                replyToMessageId: senderReplyToMessageId,
                roleId: user.role_id,
                isWhitelisted: user.is_whitelisted,
                quotedMessagePrefix: senderQuotedPrefix,
                reputation: user.reputation,
                messageId: dbMessage.id,
                protectContent: senderProtectContent,
                messageThreadId: senderThreadId ?? undefined,
            });
            // Self-healing: if sender's topic thread was deleted, recreate and retry once
            if (senderMsg?.isThreadNotFound && lobbyTopicId && senderThreadId) {
                const topic = await topicService.getTopicById(lobbyTopicId);
                if (topic) {
                    await topicService.deleteThreadMapping(user.id, lobbyTopicId);
                    const newThreadId = await topicService.createTopicInUserChat(ctx.api, user.telegram_id, user.id, topic);
                    if (newThreadId) {
                        logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for sender ${user.id}, new thread_id=${newThreadId}`);
                        senderMsg = await (0, index_1.relaySenderSingleMessage)({
                            ctx, msg: msg, messageType, rankEmoji, alias: user.alias,
                            replyToAlias: repliedToAlias, replyToMessageId: senderReplyToMessageId,
                            roleId: user.role_id, isWhitelisted: user.is_whitelisted,
                            quotedMessagePrefix: senderQuotedPrefix, reputation: user.reputation,
                            messageId: dbMessage.id, protectContent: senderProtectContent,
                            messageThreadId: newThreadId,
                        });
                    }
                }
            }
            if (senderMsg && senderMsg.message && senderMsg.message.message_id) {
                await (0, messageMapper_1.addMappingToCache)(user.telegram_id, senderMsg.message.message_id, dbMessage.id);
                await (0, messageMapper_1.storeMessageMapping)(user.telegram_id, senderMsg.message.message_id, dbMessage.id, user.id);
            }
            // Delete status message now that sender has their relayed message
            if (statusMessageId) {
                try {
                    await ctx.api.deleteMessage(ctx.chat.id, statusMessageId);
                    statusMessageId = undefined; // Prevent double-deletion later
                }
                catch (e) {
                    // Ignore deletion errors
                }
            }
        }
        catch (senderRelayError) {
            // Log but don't fail - recipient relay should still proceed
            logger_1.logger.error("Failed to relay message to sender (sender-first)", {
                userId: user.id,
                error: senderRelayError,
            });
        }
        // Relay to all recipients using batched processing for scalability
        logger_1.logger.info(`[RELAY] Starting relay to ${recipients.length} recipients for user ${user.id}`);
        // Track deactivated users for removal
        const deactivatedUserTelegramIds = [];
        const relayResults = await (0, relayOrchestrator_1.processBatched)(recipients, relayOrchestrator_1.RELAY_BATCH_SIZE, async (recipient) => {
            try {
                // Use pre-fetched reply message ID from batch query
                const recipientReplyToMessageId = replyToMessageId
                    ? replyMessageIdMap.get(recipient.id)
                    : undefined;
                // If recipient doesn't have the original message, use quoted fallback
                // This happens when:
                // 1. Recipient blocked the original sender (never received the message)
                // 2. Partial relay failure (mapping not stored for this recipient)
                // 3. Recipient joined after the original message was sent
                let quotedPrefixForRecipient = undefined;
                if (replyToMessageId && !recipientReplyToMessageId && quotedMessagePrefix) {
                    quotedPrefixForRecipient = quotedMessagePrefix;
                    logger_1.logger.debug(`[RELAY] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${replyToMessageId} - using quoted fallback`);
                }
                else if (replyToMessageId && !recipientReplyToMessageId) {
                    logger_1.logger.debug(`[RELAY] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${replyToMessageId}`);
                }
                logger_1.logger.debug("[RATING] About to relay message to recipient", {
                    messageId: dbMessage.id,
                    recipientId: recipient.id,
                    recipientTelegramId: recipient.telegram_id,
                    messageType,
                });
                // Look up recipient's thread ID for topic-scoped relay
                const recipientThreadId = recipientThreadMap?.get(recipient.id);
                // Skip recipients whose topic thread creation failed — don't send to General
                // Self-healing: next relay or background renewal will fill the missing mapping
                if (lobbyTopicId && recipientThreadMap && recipientThreadId === undefined) {
                    logger_1.logger.warn(`[RELAY] Skipping recipient ${recipient.id} (${recipient.alias}) for topic ${lobbyTopicId}: no thread mapping available`);
                    return { success: false, isDeactivated: false, mapping: null };
                }
                const recipientProtectContent = settingsManager_1.settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
                // Clickable alias link for recipients with view_user_info permission
                const identityLinkEnabled = settingsManager_1.settingsManager.getOrDefault("relay_identity_link_enabled", false);
                const recipientSenderTelegramId = identityLinkEnabled && roleService_1.roleCache.hasPermission(recipient.role_id, "view_user_info")
                    ? user.telegram_id : undefined;
                let relayResult = await (0, index_1.relaySingleMessageToRecipient)({
                    ctx,
                    recipientTelegramId: recipient.telegram_id,
                    msg: msg,
                    messageType,
                    rankEmoji,
                    alias: user.alias,
                    replyToAlias: repliedToAlias,
                    replyToMessageId: recipientReplyToMessageId,
                    roleId: user.role_id,
                    isWhitelisted: user.is_whitelisted,
                    quotedMessagePrefix: quotedPrefixForRecipient,
                    reputation: user.reputation,
                    messageId: dbMessage.id,
                    protectContent: recipientProtectContent,
                    messageThreadId: recipientThreadId,
                    senderTelegramId: recipientSenderTelegramId,
                });
                // Check if user is deactivated/blocked
                if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
                    // Mark as blocked in Redis IMMEDIATELY so other concurrent operations skip this user
                    await (0, deactivatedUserHandler_1.markUserAsBlockedImmediate)(relayResult.recipientTelegramId);
                    deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
                    return { success: false, isDeactivated: true, mapping: null };
                }
                // Self-healing: if recipient's topic thread was deleted, recreate and retry once
                if (relayResult.isThreadNotFound && lobbyTopicId && recipientThreadId) {
                    const topic = await topicService.getTopicById(lobbyTopicId);
                    if (topic) {
                        await topicService.deleteThreadMapping(recipient.id, lobbyTopicId);
                        const newThreadId = await topicService.createTopicInUserChat(ctx.api, recipient.telegram_id, recipient.id, topic);
                        if (newThreadId) {
                            logger_1.logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for recipient ${recipient.id}, new thread_id=${newThreadId}`);
                            relayResult = await (0, index_1.relaySingleMessageToRecipient)({
                                ctx, recipientTelegramId: recipient.telegram_id, msg: msg,
                                messageType, rankEmoji, alias: user.alias, replyToAlias: repliedToAlias,
                                replyToMessageId: recipientReplyToMessageId, roleId: user.role_id,
                                isWhitelisted: user.is_whitelisted, quotedMessagePrefix: quotedPrefixForRecipient,
                                reputation: user.reputation, messageId: dbMessage.id,
                                protectContent: recipientProtectContent, messageThreadId: newThreadId,
                                senderTelegramId: recipientSenderTelegramId,
                            });
                        }
                    }
                }
                const relayedMsg = relayResult.message;
                // Return mapping data for batch insert (don't store yet)
                if (relayedMsg && relayedMsg.message_id) {
                    return {
                        success: true,
                        isDeactivated: false,
                        mapping: {
                            recipientTelegramId: recipient.telegram_id,
                            relayedMessageId: relayedMsg.message_id,
                            originalMessageDbId: dbMessage.id,
                            recipientUserId: recipient.id,
                        },
                    };
                }
                else {
                    // Track failed relay for user notification
                    logger_1.logger.error("Failed to relay message to recipient", {
                        senderId: user.id,
                        senderAlias: user.alias,
                        recipientId: recipient.id,
                        recipientTelegramId: recipient.telegram_id,
                        messageType,
                    });
                    return { success: false, isDeactivated: false, mapping: null };
                }
            }
            catch (error) {
                logger_1.logger.error("Failed to relay message to recipient", {
                    senderId: user.id,
                    recipientId: recipient.id,
                    error,
                });
                return { success: false, isDeactivated: false, mapping: null };
            }
        }, (batchNum, totalBatches) => {
            // Log progress for large relays
            if (totalBatches > 5) {
                logger_1.logger.info(`[RELAY] Progress: batch ${batchNum}/${totalBatches} completed for user ${user.id}`);
            }
        }, relayOrchestrator_1.PARALLEL_BATCHES);
        // OPTIMISTIC CACHE + WRITE-BEHIND PERSISTENCE:
        // 1. Collect all successful mappings
        // 2. Write to Redis cache in batch (shared across all processes - instant availability)
        // 3. Enqueue async job for PostgreSQL persistence (write-behind pattern)
        const mappingsToCache = [];
        const mappingsToPersist = [];
        for (const result of relayResults) {
            if (result.status === "fulfilled" && result.value.mapping !== null) {
                const mapping = result.value.mapping;
                // Collect for Redis cache
                mappingsToCache.push({
                    recipientTelegramId: mapping.recipientTelegramId,
                    relayedMessageId: mapping.relayedMessageId,
                    originalMessageDbId: mapping.originalMessageDbId,
                });
                // Collect for PostgreSQL persistence
                mappingsToPersist.push({
                    messageId: mapping.originalMessageDbId,
                    recipientUserId: mapping.recipientUserId,
                    telegramMessageId: mapping.relayedMessageId,
                });
            }
        }
        // Batch write to Redis cache (fast, shared across all processes)
        if (mappingsToCache.length > 0) {
            await (0, messageMapper_1.addMappingsToCacheBatch)(mappingsToCache);
        }
        // Enqueue async job for PostgreSQL persistence (write-behind pattern)
        if (mappingsToPersist.length > 0) {
            await (0, queue_1.enqueueMessageMappingPersistJob)({
                mappings: mappingsToPersist,
                createdAt: Date.now(),
            });
        }
        logger_1.logger.info(`[RELAY] Cached ${mappingsToCache.length} mappings to Redis, enqueued ${mappingsToPersist.length} for DB persistence`);
        // Remove deactivated users from database
        await (0, deactivatedUserHandler_1.removeDeactivatedUsers)(deactivatedUserTelegramIds);
        const successfulRelays = relayResults.filter((r) => r.status === "fulfilled" && r.value.success).length;
        // Count deactivated users separately
        const deactivatedRelays = (0, deactivatedUserHandler_1.countDeactivatedRelays)(relayResults);
        // Only count non-deactivated failures as actual failures
        const failedRelays = relayResults.filter((r) => r.status === "rejected" ||
            (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)).length;
        logger_1.logger.info(`[RELAY] Completed relay: ${successfulRelays}/${recipients.length} recipients (${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${user.id}`);
        // Delete status message if it wasn't already deleted after sender relay
        if (statusMessageId) {
            try {
                await ctx.api.deleteMessage(ctx.chat.id, statusMessageId);
            }
            catch (e) {
                // Ignore deletion errors
            }
        }
        // Only notify about significant failures (more than 5% of recipients)
        // Most failures are temporary network/API issues that resolve themselves
        // Deactivated users are automatically removed and don't count
        const activeRecipientCount = recipients.length - deactivatedRelays;
        const failureRate = activeRecipientCount > 0 ? failedRelays / activeRecipientCount : 0;
        if (failedRelays > 0 && (failedRelays >= 10 || failureRate > 0.05)) {
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `⚠️ <b>Some Delivery Issues</b>\n\nYour message was sent to ${recipients.length - failedRelays - deactivatedRelays}/${activeRecipientCount} active recipients. ${failedRelays} delivery(ies) had issues (likely temporary). This has been logged for review.`, { parse_mode: "HTML" });
            }
            catch (error) {
                logger_1.logger.error("Failed to notify user about relay failures", {
                    userId: user.id,
                    error,
                });
            }
        }
        // NOTE: Sender relay already completed before recipient relay (sender-first pattern)
    }
    catch (error) {
        (0, logger_1.logError)(error, { userId: user.id });
        // Log critical error to bot log topic for admin visibility
        await (0, auditLog_1.logCriticalError)(`Failed to relay message from user ${user.id} (${user.alias})`, {
            userId: user.id,
            userAlias: user.alias,
            messageType,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
        }).catch((logErr) => {
            logger_1.logger.error("Failed to log relay error to botlog", { logErr });
        });
        // Notify user that relay failed
        try {
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `❌ <b>Message Relay Failed</b>\n\n` +
                `There was an error processing your message. This has been logged for review.\n\n` +
                `Please try again in a moment.`, { parse_mode: "HTML" });
        }
        catch (notifyError) {
            logger_1.logger.error("Failed to notify user about relay error", { notifyError });
        }
    }
}
