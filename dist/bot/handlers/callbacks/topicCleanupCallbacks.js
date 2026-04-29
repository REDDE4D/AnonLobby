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
exports.topicCleanupCallbacks = void 0;
const grammy_1 = require("grammy");
const config_1 = require("../../../utils/config");
const logger_1 = require("../../../utils/logger");
const time_1 = require("../../../utils/time");
const helpers_1 = require("./shared/helpers");
const constants_1 = require("./shared/constants");
exports.topicCleanupCallbacks = new grammy_1.Composer();
/**
 * Confirm clear bot log topic (queued)
 */
exports.topicCleanupCallbacks.callbackQuery("confirm_clear_botlog", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only", true);
        return;
    }
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "clearTopic",
            data: {
                topicId: config_1.config.botLogTopicId,
                topicType: "botlog",
            },
            createdAt: Date.now(),
        });
        if (result.success) {
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Clear Bot Log - Job Queued</b>\n\n` +
                `Your request has been queued for processing.\n\n` +
                `Job ID: <code>${result.jobId}</code>\n\n` +
                `The bot log topic will be cleared shortly.`, { parse_mode: "HTML" });
            await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Job queued");
            logger_1.logger.info(`Admin ${user.alias} queued clear bot log`, {
                jobId: result.jobId,
            });
        }
        else {
            throw new Error(result.error || "Failed to enqueue job");
        }
    }
    catch (error) {
        logger_1.logger.error("Error enqueueing clear bot log job", {
            error,
            userId: user.id,
        });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ An error occurred while queueing the operation.", { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error occurred");
    }
});
/**
 * Confirm clear approvals topic
 */
exports.topicCleanupCallbacks.callbackQuery("confirm_clear_approvals", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only", true);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔄 Clearing approvals topic...", {
        parse_mode: "HTML",
    });
    try {
        const deletedCount = await clearTopicMessages(ctx, config_1.config.approvalTopicId);
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Approvals Topic Cleared</b>\n\n` +
            `Successfully deleted ${deletedCount} message(s) from the approvals topic.`, { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Approvals cleared");
        logger_1.logger.info(`Admin ${user.id} (${user.alias}) cleared approvals topic`, {
            deletedCount,
        });
    }
    catch (error) {
        logger_1.logger.error("Error clearing approvals topic", { error, userId: user.id });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ An error occurred while clearing the approvals topic.\n" +
            "Some messages may have been deleted.", { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error occurred");
    }
});
/**
 * Confirm clear audit log topic
 */
exports.topicCleanupCallbacks.callbackQuery("confirm_clear_audit", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only", true);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔄 Clearing audit log topic...", {
        parse_mode: "HTML",
    });
    try {
        const deletedCount = await clearTopicMessages(ctx, config_1.config.auditLogTopicId);
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Audit Log Cleared</b>\n\n` +
            `Successfully deleted ${deletedCount} message(s) from the audit log topic.`, { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Audit log cleared");
        logger_1.logger.info(`Admin ${user.id} (${user.alias}) cleared audit log topic`, {
            deletedCount,
        });
    }
    catch (error) {
        logger_1.logger.error("Error clearing audit log topic", { error, userId: user.id });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ An error occurred while clearing the audit log topic.\n" +
            "Some messages may have been deleted.", { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error occurred");
    }
});
/**
 * Confirm clear flag topic
 */
exports.topicCleanupCallbacks.callbackQuery("confirm_clear_flag", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only", true);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔄 Clearing flag topic...", {
        parse_mode: "HTML",
    });
    try {
        const deletedCount = await clearTopicMessages(ctx, config_1.config.flagTopicId);
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Flag Topic Cleared</b>\n\n` +
            `Successfully deleted ${deletedCount} message(s) from the flag topic.`, { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Flags cleared");
        logger_1.logger.info(`Admin ${user.id} (${user.alias}) cleared flag topic`, {
            deletedCount,
        });
    }
    catch (error) {
        logger_1.logger.error("Error clearing flag topic", { error, userId: user.id });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ An error occurred while clearing the flag topic.\n" +
            "Some messages may have been deleted.", { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error occurred");
    }
});
/**
 * Helper function to clear all messages in a topic
 * Uses database to track which messages belong to the topic
 * Can only delete messages less than 48 hours old
 */
async function clearTopicMessages(ctx, topicId) {
    if (!config_1.config.adminGroupChatId) {
        logger_1.logger.warn("Admin group not configured, cannot clear topic messages");
        return 0;
    }
    const chatId = parseInt(config_1.config.adminGroupChatId, 10);
    let totalDeleted = 0;
    try {
        // Get chat to verify it's a forum
        const chat = await ctx.api.getChat(chatId);
        if (!("is_forum" in chat) || !chat.is_forum) {
            throw new Error("Admin group is not a forum/supergroup with topics");
        }
        // Import database functions
        const { getTopicMessages, deleteTopicMessages } = await Promise.resolve().then(() => __importStar(require("../../../db/index")));
        // Get all message IDs from the database that are < 48 hours old
        const messageIds = await getTopicMessages(chatId, topicId);
        if (messageIds.length === 0) {
            logger_1.logger.info("No messages found in topic or all messages are too old", {
                topicId,
            });
            return 0;
        }
        logger_1.logger.info(`Found ${messageIds.length} messages in topic to attempt deletion`, { topicId });
        // Send a status message
        const statusMsg = await ctx.api.sendMessage(chatId, `🧹 Deleting ${messageIds.length} messages from topic...\n\nNote: Only messages less than 48 hours old can be deleted.`, { message_thread_id: topicId });
        const successfullyDeleted = [];
        const failedToDelete = [];
        // Attempt to delete each message
        for (const messageId of messageIds) {
            try {
                await ctx.api.deleteMessage(chatId, messageId);
                successfullyDeleted.push(messageId);
                totalDeleted++;
                // Small delay every 10 deletions to avoid rate limiting
                if (totalDeleted % 10 === 0) {
                    await (0, time_1.delay)(constants_1.DELETION_BATCH_DELAY_MS);
                }
                // Progress update every 50 successful deletions
                if (totalDeleted % 50 === 0) {
                    try {
                        await ctx.api.editMessageText(chatId, statusMsg.message_id, `🧹 Deleted ${totalDeleted}/${messageIds.length} messages...`);
                    }
                    catch {
                        // Ignore edit errors
                    }
                }
            }
            catch (error) {
                // Message deletion failed - could be too old, already deleted, or no permission
                failedToDelete.push(messageId);
            }
            // Small delay every 20 attempts to avoid rate limiting
            if ((successfullyDeleted.length + failedToDelete.length) % 20 === 0) {
                await (0, time_1.delay)(50);
            }
        }
        // Delete the status message
        await ctx.api.deleteMessage(chatId, statusMsg.message_id);
        // Remove successfully deleted messages from the database
        if (successfullyDeleted.length > 0) {
            await deleteTopicMessages(chatId, topicId, successfullyDeleted);
        }
        logger_1.logger.info(`Cleared topic ${topicId}: deleted ${totalDeleted} messages, failed ${failedToDelete.length}`, {
            totalAttempted: messageIds.length,
            successful: totalDeleted,
            failed: failedToDelete.length,
        });
        return totalDeleted;
    }
    catch (error) {
        logger_1.logger.error("Error clearing topic messages", { error, topicId });
        throw error;
    }
}
