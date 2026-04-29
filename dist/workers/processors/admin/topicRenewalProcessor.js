"use strict";
/**
 * Topic Linkage Renewal Processor
 *
 * Periodic background job that ensures all active, approved users
 * have complete topic thread mappings. Only creates missing mappings —
 * validation of existing mappings is handled by self-healing during relay.
 *
 * Runs as a BullMQ admin operation to leverage rate limiting
 * and background processing.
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
exports.processRenewTopicLinkagesOperation = processRenewTopicLinkagesOperation;
const botClient_1 = require("../../shared/botClient");
const logger_1 = require("../../../utils/logger");
const db_1 = require("../../../db");
const topicService = __importStar(require("../../../bot/services/topicService"));
const time_1 = require("../../../utils/time");
const auditLog_1 = require("../../../utils/auditLog");
/** Delay between topic creation API calls (ms) */
const RENEWAL_DELAY_MS = 200;
/** Progress reporting interval (users processed) */
const PROGRESS_REPORT_BATCH = 50;
/**
 * Process renewTopicLinkages operation
 * Ensures all active approved users have complete topic thread mappings
 */
async function processRenewTopicLinkagesOperation(job) {
    const telegram = (0, botClient_1.getWorkerBotClient)();
    // Get all eligible topics
    const allTopics = await topicService.getAllTopics();
    if (allTopics.length === 0) {
        logger_1.logger.info("[TOPIC_RENEWAL] No topics defined, skipping");
        return;
    }
    // Get all active, approved users with role hierarchy
    const users = await (0, db_1.queryMany)(`SELECT u.id, u.telegram_id, u.alias, u.role_id, r.hierarchy_level, u.is_whitelisted
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_approved = TRUE
       AND u.is_archived = FALSE
     ORDER BY u.id ASC`);
    logger_1.logger.info(`[TOPIC_RENEWAL] Starting renewal: ${allTopics.length} topics, ${users.length} users`);
    let totalCreated = 0;
    let totalSkipped = 0;
    let totalFailed = 0;
    let processed = 0;
    let abortReason = null;
    for (const user of users) {
        if (abortReason)
            break;
        // Get user's current thread mappings (cached)
        const existingMappings = await topicService.getThreadMappingsForUser(user.id);
        for (const topic of allTopics) {
            // Skip admin-only topics unless user qualifies (mod+ or whitelisted when allowed)
            if (topic.is_admin_only && user.hierarchy_level < 50 && !(topic.allow_whitelisted && user.is_whitelisted)) {
                totalSkipped++;
                continue;
            }
            // Skip if mapping already exists
            if (existingMappings.has(topic.id)) {
                totalSkipped++;
                continue;
            }
            // Create the missing topic in user's chat
            try {
                const threadId = await topicService.createTopicInUserChat(telegram, user.telegram_id, user.id, topic);
                if (threadId !== null) {
                    totalCreated++;
                }
                else {
                    totalFailed++;
                }
                // Rate limit
                await (0, time_1.delay)(RENEWAL_DELAY_MS);
            }
            catch (error) {
                totalFailed++;
                const errMsg = error instanceof Error ? error.message : String(error);
                // Fatal: forum topics not supported — abort entire renewal
                if (errMsg.includes("Bot API 9.4") || errMsg.includes("not a supergroup forum")) {
                    abortReason = errMsg;
                    logger_1.logger.error(`[TOPIC_RENEWAL] Aborting: ${errMsg}`);
                    break;
                }
                // Don't log expected per-user errors
                if (!errMsg.includes("bot was blocked") &&
                    !errMsg.includes("user is deactivated") &&
                    !errMsg.includes("chat not found") &&
                    !errMsg.includes("FORBIDDEN")) {
                    logger_1.logger.warn(`[TOPIC_RENEWAL] Failed to create topic "${topic.name}" for user ${user.id}: ${errMsg}`);
                }
            }
        }
        processed++;
        // Report progress periodically
        if (processed % PROGRESS_REPORT_BATCH === 0) {
            const progress = Math.floor((processed / users.length) * 100);
            await job
                .updateProgress({
                stage: "renewing",
                processed,
                total: users.length,
                created: totalCreated,
                skipped: totalSkipped,
                failed: totalFailed,
                progress,
            })
                .catch(() => { });
            logger_1.logger.info(`[TOPIC_RENEWAL] Progress: ${processed}/${users.length} users ` +
                `(${totalCreated} created, ${totalSkipped} skipped, ${totalFailed} failed)`);
        }
    }
    // Log final summary
    const summary = abortReason
        ? `Topic renewal aborted: ${abortReason}`
        : `Topic renewal completed: ${totalCreated} created, ${totalSkipped} skipped, ${totalFailed} failed across ${users.length} users`;
    logger_1.logger.info(`[TOPIC_RENEWAL] ${summary}`);
    // Log to audit log for admin visibility
    await (0, auditLog_1.logScheduledJob)("Topic Linkage Renewal", abortReason ? "failed" : "completed", summary).catch(() => { });
}
