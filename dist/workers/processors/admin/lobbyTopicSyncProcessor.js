"use strict";
/**
 * Lobby Topic Sync Processor
 *
 * Handles background creation/deletion of native Telegram forum topics
 * in users' private bot chats. Rate-limited to avoid Telegram API limits.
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
exports.processSyncTopicsOperation = processSyncTopicsOperation;
exports.processSyncTopicForUserOperation = processSyncTopicForUserOperation;
exports.processCloseTopicInChatsOperation = processCloseTopicInChatsOperation;
exports.processReopenTopicInChatsOperation = processReopenTopicInChatsOperation;
const botClient_1 = require("../../shared/botClient");
const logger_1 = require("../../../utils/logger");
const db_1 = require("../../../db");
const topicService = __importStar(require("../../../bot/services/topicService"));
const time_1 = require("../../../utils/time");
/** Delay between topic creation calls to avoid Telegram rate limits */
const TOPIC_CREATION_DELAY_MS = 200;
/** Batch size for progress reporting */
const PROGRESS_REPORT_BATCH = 50;
/**
 * Process syncTopics operation
 * Creates all eligible topics for all active approved users
 */
async function processSyncTopicsOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    const topicIds = data.data?.topicIds;
    // Get topics to sync
    const allTopics = await topicService.getAllTopics();
    const topicsToSync = topicIds
        ? allTopics.filter((t) => topicIds.includes(t.id))
        : allTopics;
    if (topicsToSync.length === 0) {
        logger_1.logger.info("[TOPIC_SYNC] No topics to sync");
        try {
            await telegram.sendMessage(data.adminChatId, "ℹ️ No topics found to sync.", { parse_mode: "HTML" });
        }
        catch (e) {
            // Ignore notification failure
        }
        return;
    }
    // Get all active approved users with hierarchy_level from roles JOIN
    const users = await (0, db_1.queryMany)(`SELECT u.id, u.telegram_id, u.alias, u.role_id, r.hierarchy_level, u.is_whitelisted
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_approved = TRUE
     ORDER BY u.id ASC`);
    logger_1.logger.info(`[TOPIC_SYNC] Starting sync of ${topicsToSync.length} topics for ${users.length} users`);
    let created = 0;
    let skipped = 0;
    let failed = 0;
    let processed = 0;
    let abortReason = null;
    for (const user of users) {
        if (abortReason)
            break;
        for (const topic of topicsToSync) {
            try {
                // Check if admin-only topic and user doesn't qualify (mod+ or whitelisted when allowed)
                if (topic.is_admin_only && user.hierarchy_level < 50 && !(topic.allow_whitelisted && user.is_whitelisted)) {
                    skipped++;
                    continue;
                }
                // Check if thread mapping already exists
                const existingThread = await topicService.getThreadIdForUser(user.id, topic.id);
                if (existingThread) {
                    skipped++;
                    continue;
                }
                // Create topic in user's chat — returns thread ID or null on failure
                const threadId = await topicService.createTopicInUserChat(telegram, user.telegram_id, user.id, topic);
                if (threadId !== null) {
                    created++;
                }
                else {
                    failed++;
                }
                // Rate limit
                await (0, time_1.delay)(TOPIC_CREATION_DELAY_MS);
            }
            catch (error) {
                failed++;
                const errMsg = error instanceof Error ? error.message : String(error);
                // Fatal error: forum topics not enabled on bot — abort entire sync
                if (errMsg.includes("Forum topics not enabled")) {
                    abortReason = errMsg;
                    logger_1.logger.error(`[TOPIC_SYNC] Aborting: ${errMsg}`);
                    break;
                }
                // Don't log every failure — user may have blocked bot
                if (!errMsg.includes("bot was blocked") &&
                    !errMsg.includes("user is deactivated") &&
                    !errMsg.includes("chat not found") &&
                    !errMsg.includes("FORBIDDEN")) {
                    logger_1.logger.warn(`[TOPIC_SYNC] Failed to create topic "${topic.name}" for user ${user.id}: ${errMsg}`);
                }
            }
        }
        processed++;
        // Report progress periodically
        if (processed % PROGRESS_REPORT_BATCH === 0) {
            const progress = Math.floor((processed / users.length) * 100);
            await job
                .updateProgress({
                stage: "syncing",
                processed,
                total: users.length,
                created,
                skipped,
                failed,
                progress,
            })
                .catch(() => { });
            logger_1.logger.info(`[TOPIC_SYNC] Progress: ${processed}/${users.length} users (${created} created, ${skipped} skipped, ${failed} failed)`);
        }
    }
    logger_1.logger.info(`[TOPIC_SYNC] Completed: ${created} created, ${skipped} skipped, ${failed} failed across ${users.length} users`);
    // Notify admin
    try {
        if (abortReason) {
            await telegram.sendMessage(data.adminChatId, `❌ <b>Topic Sync Failed</b>\n\n` +
                `The Bot API server does not support forum topics in private chats.\n` +
                `This feature requires <b>Bot API 9.4+</b> (released Feb 2026).\n\n` +
                `If using a self-hosted Bot API server, update it to the latest version.\n` +
                `If using the official API, ensure TELEGRAM_API_ROOT is not set to a stale proxy.`, { parse_mode: "HTML" });
        }
        else {
            await telegram.sendMessage(data.adminChatId, `✅ <b>Topic Sync Complete</b>\n\n` +
                `Topics synced: ${topicsToSync.map((t) => t.name).join(", ")}\n` +
                `Users processed: ${users.length}\n` +
                `Topics created: ${created}\n` +
                `Already existed: ${skipped}\n` +
                `Failed: ${failed}`, { parse_mode: "HTML" });
        }
    }
    catch (e) {
        // Ignore notification failure
    }
}
/**
 * Process syncTopicForUser operation
 * Creates all eligible topics for a specific user
 */
async function processSyncTopicForUserOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    const targetUserId = data.data?.targetUserId;
    const targetUserTelegramId = data.data?.targetUserTelegramId;
    if (!targetUserId || !targetUserTelegramId) {
        throw new Error("targetUserId and targetUserTelegramId are required");
    }
    const isAdmin = data.data?.targetUserIsAdmin ?? false;
    try {
        const allTopics = await topicService.getAllTopics();
        const eligibleTopics = allTopics.filter((t) => !t.is_admin_only || isAdmin);
        let created = 0;
        let skipped = 0;
        let failed = 0;
        for (const topic of eligibleTopics) {
            const existingThread = await topicService.getThreadIdForUser(targetUserId, topic.id);
            if (existingThread) {
                skipped++;
                continue;
            }
            try {
                const threadId = await topicService.createTopicInUserChat(telegram, targetUserTelegramId, targetUserId, topic);
                if (threadId !== null) {
                    created++;
                }
                else {
                    failed++;
                }
                await (0, time_1.delay)(TOPIC_CREATION_DELAY_MS);
            }
            catch (error) {
                failed++;
                logger_1.logger.warn(`[TOPIC_SYNC] Failed to create topic "${topic.name}" for user ${targetUserId}`, { error });
            }
        }
        logger_1.logger.info(`[TOPIC_SYNC] User ${targetUserId}: ${created} created, ${skipped} skipped, ${failed} failed`);
    }
    catch (error) {
        logger_1.logger.error(`[TOPIC_SYNC] Failed to sync topics for user ${targetUserId}`, { error });
        throw error;
    }
}
/**
 * Process closeTopicInChats operation
 * Closes a topic in all users' private chats via Telegram API
 */
async function processCloseTopicInChatsOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    const topicId = data.data?.topicId;
    if (!topicId) {
        throw new Error("topicId is required");
    }
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        logger_1.logger.warn(`[TOPIC_SYNC] Topic ${topicId} not found for close operation`);
        return;
    }
    // Get all users with thread mappings for this topic
    const mappings = await (0, db_1.queryMany)(`SELECT utt.user_id, utt.telegram_thread_id, u.telegram_id
     FROM user_topic_threads utt
     JOIN users u ON u.id = utt.user_id
     WHERE utt.lobby_topic_id = $1
       AND u.is_banned = FALSE`, [topicId]);
    logger_1.logger.info(`[TOPIC_SYNC] Closing topic "${topic.name}" in ${mappings.length} user chats`);
    let success = 0;
    let failed = 0;
    for (const mapping of mappings) {
        const result = await topicService.closeTopicInUserChat(telegram, mapping.telegram_id, mapping.telegram_thread_id);
        if (result)
            success++;
        else
            failed++;
        await (0, time_1.delay)(TOPIC_CREATION_DELAY_MS);
    }
    logger_1.logger.info(`[TOPIC_SYNC] Close topic "${topic.name}": ${success} succeeded, ${failed} failed`);
    try {
        await telegram.sendMessage(data.adminChatId, `✅ <b>Topic Closed in User Chats</b>\n\n` +
            `Topic: ${topic.name}\n` +
            `Closed: ${success}\n` +
            `Failed: ${failed}`, { parse_mode: "HTML" });
    }
    catch (e) {
        // Ignore notification failure
    }
}
/**
 * Process reopenTopicInChats operation
 * Reopens a topic in all users' private chats via Telegram API
 */
async function processReopenTopicInChatsOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    const topicId = data.data?.topicId;
    if (!topicId) {
        throw new Error("topicId is required");
    }
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        logger_1.logger.warn(`[TOPIC_SYNC] Topic ${topicId} not found for reopen operation`);
        return;
    }
    const mappings = await (0, db_1.queryMany)(`SELECT utt.user_id, utt.telegram_thread_id, u.telegram_id
     FROM user_topic_threads utt
     JOIN users u ON u.id = utt.user_id
     WHERE utt.lobby_topic_id = $1
       AND u.is_banned = FALSE`, [topicId]);
    logger_1.logger.info(`[TOPIC_SYNC] Reopening topic "${topic.name}" in ${mappings.length} user chats`);
    let success = 0;
    let failed = 0;
    for (const mapping of mappings) {
        const result = await topicService.reopenTopicInUserChat(telegram, mapping.telegram_id, mapping.telegram_thread_id);
        if (result)
            success++;
        else
            failed++;
        await (0, time_1.delay)(TOPIC_CREATION_DELAY_MS);
    }
    logger_1.logger.info(`[TOPIC_SYNC] Reopen topic "${topic.name}": ${success} succeeded, ${failed} failed`);
    try {
        await telegram.sendMessage(data.adminChatId, `✅ <b>Topic Reopened in User Chats</b>\n\n` +
            `Topic: ${topic.name}\n` +
            `Reopened: ${success}\n` +
            `Failed: ${failed}`, { parse_mode: "HTML" });
    }
    catch (e) {
        // Ignore notification failure
    }
}
