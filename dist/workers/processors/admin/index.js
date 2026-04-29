"use strict";
/**
 * Admin Operations Job Processor
 *
 * Main router for admin operation jobs enqueued by the main bot.
 * This allows long-running admin operations to run in the background
 * without blocking the main bot process.
 *
 * Supported operations:
 * - checkBlocked: Check for blocked/deleted/deactivated users
 * - announce: Send announcement to all active users
 * - recreateApprovals: Recreate approval notifications
 * - clearTopic: Clear all messages from a topic
 * - lobbyNotification: Send notification to all active users
 * - deleteMessage: Delete/replace a message from all recipients
 * - sendPoll: Send a poll to all active users
 * - repostPoll: Repost an existing poll with current votes
 * - syncTopics: Create lobby topics in all users' private chats
 * - syncTopicForUser: Create lobby topics for a specific user
 * - closeTopicInChats: Close a topic in all users' private chats
 * - reopenTopicInChats: Reopen a topic in all users' private chats
 * - renewTopicLinkages: Periodic renewal of topic thread mappings for all users
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processAdminOpsJob = processAdminOpsJob;
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const checkBlockedProcessor_1 = require("./checkBlockedProcessor");
const announceProcessor_1 = require("./announceProcessor");
const approvalProcessor_1 = require("./approvalProcessor");
const topicProcessor_1 = require("./topicProcessor");
const messageProcessor_1 = require("./messageProcessor");
const pollProcessor_1 = require("./pollProcessor");
const lobbyTopicSyncProcessor_1 = require("./lobbyTopicSyncProcessor");
const topicRenewalProcessor_1 = require("./topicRenewalProcessor");
/**
 * Process an admin operation job
 *
 * @param job - BullMQ job containing AdminOpsJobData
 */
async function processAdminOpsJob(job) {
    const data = job.data;
    logger_1.logger.info(`[WORKER] Processing admin ops job ${job.id} for admin ${data.adminAlias}, operation: ${data.operation}`);
    try {
        switch (data.operation) {
            case "checkBlocked":
                await (0, checkBlockedProcessor_1.processCheckBlockedOperation)(job);
                break;
            case "announce":
                await (0, announceProcessor_1.processAnnounceOperation)(job);
                break;
            case "recreateApprovals":
                await (0, approvalProcessor_1.processRecreateApprovalsOperation)(job);
                break;
            case "clearTopic":
                await (0, topicProcessor_1.processClearTopicOperation)(job);
                break;
            case "lobbyNotification":
                await (0, messageProcessor_1.processLobbyNotificationOperation)(job);
                break;
            case "deleteMessage":
                await (0, messageProcessor_1.processDeleteMessageOperation)(job);
                break;
            case "sendPoll":
                await (0, pollProcessor_1.processSendPollOperation)(job);
                break;
            case "repostPoll":
                await (0, pollProcessor_1.processRepostPollOperation)(job);
                break;
            case "syncTopics":
                await (0, lobbyTopicSyncProcessor_1.processSyncTopicsOperation)(job);
                break;
            case "syncTopicForUser":
                await (0, lobbyTopicSyncProcessor_1.processSyncTopicForUserOperation)(job);
                break;
            case "closeTopicInChats":
                await (0, lobbyTopicSyncProcessor_1.processCloseTopicInChatsOperation)(job);
                break;
            case "reopenTopicInChats":
                await (0, lobbyTopicSyncProcessor_1.processReopenTopicInChatsOperation)(job);
                break;
            case "renewTopicLinkages":
                await (0, topicRenewalProcessor_1.processRenewTopicLinkagesOperation)(job);
                break;
            default:
                throw new Error(`Unknown admin operation: ${data.operation}`);
        }
        logger_1.logger.info(`[WORKER] Successfully completed admin ops job ${job.id} for admin ${data.adminAlias}`);
    }
    catch (error) {
        (0, logger_1.logError)(error, {
            jobId: job.id,
            adminUserId: data.adminUserId,
            operation: data.operation,
        });
        // Log critical error to bot log topic for admin visibility
        await (0, auditLog_1.logCriticalError)(`Worker failed to process admin operation ${data.operation} from admin ${data.adminAlias}`, {
            jobId: job.id,
            adminUserId: data.adminUserId,
            adminAlias: data.adminAlias,
            operation: data.operation,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
        }).catch((logErr) => {
            logger_1.logger.error("[WORKER] Failed to log admin ops error to botlog", {
                logErr,
            });
        });
        // Re-throw to trigger BullMQ retry
        throw error;
    }
}
