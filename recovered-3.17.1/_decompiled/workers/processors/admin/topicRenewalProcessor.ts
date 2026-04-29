// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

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
import * as botClient from "../../shared/botClient";
import * as logger from "../../../utils/logger";
import * as db from "../../../db";
import * as topicService from "../../../bot/services/topicService";
import * as time from "../../../utils/time";
import * as auditLog from "../../../utils/auditLog";
/** Delay between topic creation API calls (ms) */
const RENEWAL_DELAY_MS = 200;
/** Progress reporting interval (users processed) */
const PROGRESS_REPORT_BATCH = 50;
/**
 * Process renewTopicLinkages operation
 * Ensures all active approved users have complete topic thread mappings
 */
async function processRenewTopicLinkagesOperation(job) {
    const telegram = botClient.getWorkerBotClient();
    // Get all eligible topics
    const allTopics = await topicService.getAllTopics();
    if (allTopics.length === 0) {
        logger.logger.info("[TOPIC_RENEWAL] No topics defined, skipping");
        return;
    }
    // Get all active, approved users with role hierarchy
    const users = await db.queryMany(`SELECT u.id, u.telegram_id, u.alias, u.role_id, r.hierarchy_level, u.is_whitelisted
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.is_approved = TRUE
       AND u.is_archived = FALSE
     ORDER BY u.id ASC`);
    logger.logger.info(`[TOPIC_RENEWAL] Starting renewal: ${allTopics.length} topics, ${users.length} users`);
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
                await time.delay(RENEWAL_DELAY_MS);
            }
            catch (error) {
                totalFailed++;
                const errMsg = error instanceof Error ? error.message : String(error);
                // Fatal: forum topics not supported — abort entire renewal
                if (errMsg.includes("Bot API 9.4") || errMsg.includes("not a supergroup forum")) {
                    abortReason = errMsg;
                    logger.logger.error(`[TOPIC_RENEWAL] Aborting: ${errMsg}`);
                    break;
                }
                // Don't log expected per-user errors
                if (!errMsg.includes("bot was blocked") &&
                    !errMsg.includes("user is deactivated") &&
                    !errMsg.includes("chat not found") &&
                    !errMsg.includes("FORBIDDEN")) {
                    logger.logger.warn(`[TOPIC_RENEWAL] Failed to create topic "${topic.name}" for user ${user.id}: ${errMsg}`);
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
            logger.logger.info(`[TOPIC_RENEWAL] Progress: ${processed}/${users.length} users ` +
                `(${totalCreated} created, ${totalSkipped} skipped, ${totalFailed} failed)`);
        }
    }
    // Log final summary
    const summary = abortReason
        ? `Topic renewal aborted: ${abortReason}`
        : `Topic renewal completed: ${totalCreated} created, ${totalSkipped} skipped, ${totalFailed} failed across ${users.length} users`;
    logger.logger.info(`[TOPIC_RENEWAL] ${summary}`);
    // Log to audit log for admin visibility
    await auditLog.logScheduledJob("Topic Linkage Renewal", abortReason ? "failed" : "completed", summary).catch(() => { });
}