"use strict";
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
exports.cleanupApprovalMedia = cleanupApprovalMedia;
const logger_1 = require("../../../../utils/logger");
const telegram_1 = require("../../../../utils/telegram");
const helpers_1 = require("../shared/helpers");
async function cleanupApprovalMedia(ctx, approvalId) {
    // Get admin group chat ID from config
    const { config } = await Promise.resolve().then(() => __importStar(require("../../../../utils/config")));
    if (!config.adminGroupChatId) {
        logger_1.logger.warn(`[CLEANUP] Admin group not configured, skipping cleanup for approval ${approvalId}`);
        return;
    }
    const chatId = parseInt(config.adminGroupChatId, 10);
    // Track successfully deleted messages for database cleanup
    const successfullyDeleted = [];
    let totalDeleted = 0;
    let totalFailed = 0;
    // NOTE: We do NOT delete the approval notification message (with approve/reject buttons)
    // This is kept in the topic as an audit trail of the approval/rejection decision
    // Delete ONLY the preview media messages (header + media group shown when clicking "View Media")
    let previewMessageIds = helpers_1.approvalMediaMessages.get(approvalId);
    logger_1.logger.info(`[CLEANUP DEBUG] Starting cleanup for approval ${approvalId}. ` +
        `Cache lookup result: ${previewMessageIds ? `${previewMessageIds.length} messages found` : 'NO MESSAGES FOUND IN CACHE'}`);
    // If cache is empty, try to get messages from database (fallback for bot restarts or cache evictions)
    if (!previewMessageIds || previewMessageIds.length === 0) {
        logger_1.logger.info(`[CLEANUP] Cache empty, falling back to database lookup for approval ${approvalId}...`);
        // Always query by approval_id column across ALL topics (most reliable method)
        // This works regardless of whether messages were saved with approvalTopicId, threadId, or topic_id=0
        const { query } = await Promise.resolve().then(() => __importStar(require("../../../../db/index")));
        const result = await query(`SELECT message_id FROM topic_messages
       WHERE chat_id = $1 AND approval_id = $2
       ORDER BY created_at ASC`, [chatId, approvalId]);
        previewMessageIds = result.rows.map((row) => row.message_id);
        logger_1.logger.info(`[CLEANUP] Database lookup by approvalId returned ${previewMessageIds.length} messages. ` +
            (previewMessageIds.length > 0 ? `Message IDs: [${previewMessageIds.join(', ')}]` : 'View Media was never clicked.'));
    }
    if (previewMessageIds && previewMessageIds.length > 0) {
        logger_1.logger.info(`[CLEANUP] Attempting to delete ${previewMessageIds.length} preview media messages for approval ${approvalId}. ` +
            `Message IDs: [${previewMessageIds.join(', ')}]`);
        for (const messageId of previewMessageIds) {
            try {
                logger_1.logger.debug(`[CLEANUP] Deleting message ${messageId} from chat ${chatId}...`);
                await ctx.api.deleteMessage(chatId, messageId);
                successfullyDeleted.push(messageId);
                totalDeleted++;
                logger_1.logger.info(`[CLEANUP] ✅ Successfully deleted preview media message ${messageId} from approval ${approvalId}`);
            }
            catch (error) {
                // Message already deleted is not a failure - it's acceptable
                if ((0, telegram_1.shouldIgnoreMessageDeleteError)(error)) {
                    logger_1.logger.debug(`[CLEANUP] Message ${messageId} already deleted (acceptable)`, { messageId, chatId, approvalId });
                    continue; // Don't increment totalFailed for this case
                }
                // Other errors are critical failures
                const errorCode = error?.response?.error_code;
                const errorDescription = error?.response?.description || '';
                totalFailed++;
                logger_1.logger.warn(`[CLEANUP] ❌ Failed to delete preview message ${messageId} from chat ${chatId}`, {
                    error: error instanceof Error ? error.message : String(error),
                    errorCode,
                    errorDescription,
                    messageId,
                    chatId,
                    approvalId,
                });
            }
        }
        // Remove from cache after attempting deletion
        helpers_1.approvalMediaMessages.delete(approvalId);
        logger_1.logger.info(`[CLEANUP] Removed approval ${approvalId} from approvalMediaMessages cache. ` +
            `Deletion results: ${totalDeleted} succeeded, ${totalFailed} failed`);
    }
    // Remove from topic_messages table if using approval topic
    if (config.approvalTopicId && successfullyDeleted.length > 0) {
        try {
            logger_1.logger.debug(`[CLEANUP] Deleting ${successfullyDeleted.length} messages from topic_messages table...`);
            const { deleteTopicMessages } = await Promise.resolve().then(() => __importStar(require("../../../../db/index")));
            await deleteTopicMessages(chatId, config.approvalTopicId, successfullyDeleted);
            logger_1.logger.info(`[CLEANUP] ✅ Deleted ${successfullyDeleted.length} messages from topic_messages database table`);
        }
        catch (error) {
            logger_1.logger.error("[CLEANUP] ❌ Failed to delete topic messages from database", {
                error,
                approvalId,
                count: successfullyDeleted.length,
            });
        }
    }
    if (totalDeleted > 0) {
        logger_1.logger.info(`[CLEANUP] ✅ Cleanup complete for approval ${approvalId}: ${totalDeleted} messages deleted, ${totalFailed} failed`);
    }
    else if (previewMessageIds && previewMessageIds.length > 0) {
        logger_1.logger.error(`[CLEANUP] ❌ CRITICAL: Cleanup for approval ${approvalId} found ${previewMessageIds.length} messages but failed to delete ANY of them!`, {
            approvalId,
            chatId,
            messageCount: previewMessageIds.length,
            messageIds: previewMessageIds,
        });
    }
    else {
        logger_1.logger.info(`[CLEANUP] No messages to cleanup for approval ${approvalId}. ` +
            `This likely means "View Media" was never clicked, which is normal.`);
    }
}
