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
exports.handlePendingRejection = handlePendingRejection;
exports.handleRejectionReasonEdit = handleRejectionReasonEdit;
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
const rateLimit_1 = require("../../services/rateLimit");
const utilities_1 = require("../callbacks/shared/utilities");
const user_1 = require("../../services/user");
const config_1 = require("../../../utils/config");
const notificationRouting_1 = require("../../../utils/notificationRouting");
/**
 * Handle pending rejection with custom reason
 */
async function handlePendingRejection(ctx, moderator) {
    const pendingRejection = (0, utilities_1.getPendingRejectionAction)(moderator.telegram_id);
    if (!pendingRejection) {
        return;
    }
    // User provided a reason for the rejection
    const messageText = ctx.message && 'text' in ctx.message ? (ctx.message.text ?? '') : '';
    const reason = messageText.trim();
    if (reason.length === 0) {
        await ctx.reply("❌ Reason cannot be empty. Please provide a valid reason or click 'No Reason'.");
        return;
    }
    if (reason.length > 500) {
        await ctx.reply("❌ Reason is too long. Please keep it under 500 characters.");
        return;
    }
    try {
        const { updateApprovalStatus, getPendingApproval } = await Promise.resolve().then(() => __importStar(require("../../services/approvalService")));
        const { deleteUser } = await Promise.resolve().then(() => __importStar(require("../../services/user")));
        const { auditApprovalAction } = await Promise.resolve().then(() => __importStar(require("../../../utils/auditLog")));
        // Get approval record
        const approval = await getPendingApproval(pendingRejection.approvalId);
        if (!approval) {
            await ctx.reply("❌ Approval request not found.");
            (0, utilities_1.clearPendingRejectionAction)(moderator.telegram_id);
            return;
        }
        if (approval.status !== "pending") {
            await ctx.reply(`❌ Approval already ${approval.status}.`);
            (0, utilities_1.clearPendingRejectionAction)(moderator.telegram_id);
            return;
        }
        // Get user
        const targetUser = await (0, user_1.getUserById)(pendingRejection.userId);
        if (!targetUser) {
            await ctx.reply("❌ User not found.");
            (0, utilities_1.clearPendingRejectionAction)(moderator.telegram_id);
            return;
        }
        logger_1.logger.info(`Processing rejection for user ${targetUser.id} (${targetUser.alias}) with reason: ${reason}`);
        // Update approval status with optimistic locking (race condition protection)
        const updatedApproval = await updateApprovalStatus(pendingRejection.approvalId, "rejected", moderator.id);
        if (!updatedApproval) {
            await ctx.reply("⚠️ Approval was already processed by another admin.");
            (0, utilities_1.clearPendingRejectionAction)(moderator.telegram_id);
            return;
        }
        // Log audit
        const adminAlias = moderator.alias || ctx.from?.username || `User ${ctx.from?.id}`;
        await auditApprovalAction(adminAlias, targetUser.id, "rejected", targetUser.alias || undefined, targetUser.telegram_id);
        // Reset user state BEFORE deletion to prevent stuck limbo state
        // If deletion fails, the user will be in a proper re-approval state instead of
        // a broken state where they see both "rejected" and "account not yet approved"
        try {
            const { query: resetQuery } = await Promise.resolve().then(() => __importStar(require("../../../db")));
            await resetQuery(`UPDATE users SET initial_media_count = 0, is_approved = FALSE,
         needs_reapproval = TRUE, has_submitted_intro = FALSE, intro_submitted_at = NULL,
         initial_window_expires_at = NULL
         WHERE id = $1`, [targetUser.id]);
            logger_1.logger.debug(`Reset state for rejected user ${targetUser.id}`);
        }
        catch (e) {
            logger_1.logger.error("Failed to reset user state during rejection", {
                userId: targetUser.id,
                error: e instanceof Error ? e.message : e,
            });
        }
        // Cleanup approval preview media BEFORE deleting user
        // IMPORTANT: Must cleanup BEFORE user deletion to prevent cascade delete of topic_messages
        // (deleting user → cascades to pending_approvals → cascades to topic_messages)
        // Only deletes the header + media group shown when clicking "View Media"
        const { approvalMediaMessages } = await Promise.resolve().then(() => __importStar(require("../callbacks/shared/helpers")));
        let previewMessageIds = approvalMediaMessages.get(pendingRejection.approvalId);
        logger_1.logger.info(`[CLEANUP DEBUG] Starting cleanup for approval ${pendingRejection.approvalId} (custom reason reject). ` +
            `Cache lookup result: ${previewMessageIds ? `${previewMessageIds.length} messages found` : 'NO MESSAGES FOUND IN CACHE'}`);
        // If cache is empty, try to get messages from database (fallback for bot restarts or cache evictions)
        if ((!previewMessageIds || previewMessageIds.length === 0) && config_1.config.adminGroupChatId) {
            logger_1.logger.info(`[CLEANUP] Cache empty, falling back to database lookup for approval ${pendingRejection.approvalId}...`);
            const chatId = parseInt(config_1.config.adminGroupChatId);
            // Always query by approval_id column across ALL topics (most reliable method)
            // This works regardless of whether messages were saved with approvalTopicId, threadId, or topic_id=0
            const { query } = await Promise.resolve().then(() => __importStar(require("../../../db/index")));
            const result = await query(`SELECT message_id FROM topic_messages
         WHERE chat_id = $1 AND approval_id = $2
         ORDER BY created_at ASC`, [chatId, pendingRejection.approvalId]);
            previewMessageIds = result.rows.map((row) => row.message_id);
            logger_1.logger.info(`[CLEANUP] Database lookup by approvalId returned ${previewMessageIds.length} messages. ` +
                (previewMessageIds.length > 0 ? `Message IDs: [${previewMessageIds.join(', ')}]` : 'View Media was never clicked.'));
        }
        if (previewMessageIds && previewMessageIds.length > 0 && config_1.config.adminGroupChatId) {
            const chatId = parseInt(config_1.config.adminGroupChatId);
            const successfullyDeleted = [];
            let totalFailed = 0;
            logger_1.logger.info(`[CLEANUP] Attempting to delete ${previewMessageIds.length} preview media messages for approval ${pendingRejection.approvalId}. ` +
                `Message IDs: [${previewMessageIds.join(', ')}]`);
            for (const messageId of previewMessageIds) {
                try {
                    await ctx.api.deleteMessage(chatId, messageId);
                    successfullyDeleted.push(messageId);
                    logger_1.logger.info(`[CLEANUP] ✅ Deleted preview message ${messageId} for rejection`);
                }
                catch (error) {
                    totalFailed++;
                    logger_1.logger.warn(`[CLEANUP] ❌ Failed to delete preview message ${messageId}`, {
                        error: error instanceof Error ? error.message : String(error),
                        errorCode: error?.response?.error_code,
                        messageId,
                        chatId,
                        approvalId: pendingRejection.approvalId,
                    });
                }
            }
            approvalMediaMessages.delete(pendingRejection.approvalId);
            logger_1.logger.info(`[CLEANUP] Removed approval ${pendingRejection.approvalId} from cache. ` +
                `Deletion results: ${successfullyDeleted.length} succeeded, ${totalFailed} failed`);
            // Remove from topic_messages table if using approval topic
            if (config_1.config.approvalTopicId && successfullyDeleted.length > 0) {
                try {
                    const { deleteTopicMessages } = await Promise.resolve().then(() => __importStar(require("../../../db/index")));
                    await deleteTopicMessages(chatId, config_1.config.approvalTopicId, successfullyDeleted);
                    logger_1.logger.info(`[CLEANUP] ✅ Deleted ${successfullyDeleted.length} messages from topic_messages table`);
                }
                catch (error) {
                    logger_1.logger.error("[CLEANUP] ❌ Failed to delete topic messages from database", {
                        error,
                        approvalId: pendingRejection.approvalId,
                    });
                }
            }
            logger_1.logger.info(`[CLEANUP] ✅ Cleaned up ${successfullyDeleted.length} preview messages for rejected approval ${pendingRejection.approvalId}`);
        }
        else {
            logger_1.logger.warn(`[CLEANUP] ⚠️ No preview messages found in cache for approval ${pendingRejection.approvalId}. ` +
                `This could mean: (1) "View Media" was never clicked, (2) cache entry was evicted, or (3) already cleaned up`);
        }
        // Soft-delete user's initial media so they don't appear in future approval attempts
        try {
            const { softDeleteUserInitialMedia } = await Promise.resolve().then(() => __importStar(require("../../services/mediaService")));
            const deletedCount = await softDeleteUserInitialMedia(targetUser.id);
            if (deletedCount > 0) {
                logger_1.logger.info(`Soft-deleted ${deletedCount} initial media messages for rejected user ${targetUser.id}`);
            }
        }
        catch (e) {
            logger_1.logger.error("Failed to soft-delete initial media for rejected user", {
                userId: targetUser.id,
                error: e instanceof Error ? e.message : e,
            });
        }
        // Notify user before deletion
        try {
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `❌ <b>Application Rejected</b>\n\n` +
                `Reason: ${(0, telegram_1.escapeHtml)(reason)}\n\n` +
                `Your initial media submissions were rejected.\n` +
                `You can rejoin and try again by sending /start.`, { parse_mode: "HTML" });
            logger_1.logger.debug(`Notified user ${targetUser.id} of rejection`);
        }
        catch (e) {
            logger_1.logger.error("Failed to notify rejected user", {
                userId: targetUser.id,
                error: e instanceof Error ? e.message : e,
            });
        }
        // Track custom rejection reason usage
        try {
            const { trackRejectionReasonUsage } = await Promise.resolve().then(() => __importStar(require("../../services/rejectionReasonService")));
            await trackRejectionReasonUsage(null, // reason_id = null for custom reasons
            reason, moderator.telegram_id, pendingRejection.approvalId, targetUser.id, true // is_custom = true
            );
            logger_1.logger.debug("Tracked custom rejection reason usage", {
                approvalId: pendingRejection.approvalId,
                reason,
            });
        }
        catch (e) {
            // Non-fatal error - log but continue
            logger_1.logger.warn("Failed to track rejection reason usage", {
                error: e instanceof Error ? e.message : e,
            });
        }
        // Delete user from database (AFTER cleanup to prevent cascade delete)
        try {
            await deleteUser(targetUser.id);
            logger_1.logger.info(`Deleted rejected user ${targetUser.alias} (ID: ${targetUser.id})`);
        }
        catch (e) {
            logger_1.logger.error("Failed to delete rejected user", {
                userId: targetUser.id,
                error: e instanceof Error ? e.message : e,
            });
        }
        // Build the resolved notification text for reuse
        const rejectedText = `❌ <b>Rejected</b>\n\n` +
            `👤 User: ${(0, telegram_1.escapeHtml)(targetUser.alias || "Not set")}\n` +
            `🆔 User ID: ${targetUser.id}\n` +
            `📱 Telegram ID: ${targetUser.telegram_id}\n` +
            `📝 Reason: ${(0, telegram_1.escapeHtml)(reason)}\n\n` +
            `Rejected by: @${ctx.from?.username || ctx.from?.id}`;
        // Update the original approval notification message in the admin group
        if (approval.notification_message_id && config_1.config.adminGroupChatId) {
            try {
                const chatId = parseInt(config_1.config.adminGroupChatId);
                await ctx.api.editMessageText(chatId, approval.notification_message_id, rejectedText, { parse_mode: "HTML" });
                logger_1.logger.debug(`Successfully updated approval notification message ${approval.notification_message_id}`);
            }
            catch (e) {
                logger_1.logger.error("Failed to update approval notification message", {
                    error: e instanceof Error ? e.message : e,
                    errorType: e instanceof Error ? e.constructor.name : typeof e,
                    messageId: approval.notification_message_id,
                    approvalId: approval.id,
                });
            }
        }
        else {
            logger_1.logger.warn(`No notification_message_id found for approval ${approval.id}, cannot update original message`);
        }
        // Update approval notification in all staff private topics
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "approval", pendingRejection.approvalId, rejectedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff approval notifications", { error: err });
        });
        // Delete the user's text message (the reason they typed)
        try {
            await ctx.deleteMessage();
        }
        catch (e) {
            logger_1.logger.debug("Could not delete moderator's reason message", { error: e });
        }
        // Delete the prompt message if we have its ID
        const promptMsgId = pendingRejection.promptMessageId;
        if (promptMsgId) {
            try {
                await ctx.api.deleteMessage(ctx.chat.id, promptMsgId);
            }
            catch (e) {
                logger_1.logger.debug("Could not delete rejection prompt message", { error: e });
            }
        }
        logger_1.logger.info(`❌ User ${targetUser.id} (${targetUser.alias}) rejected by ${ctx.from?.username || ctx.from?.id} with reason: ${reason}`);
        // Clear pending action
        (0, utilities_1.clearPendingRejectionAction)(moderator.telegram_id);
    }
    catch (error) {
        logger_1.logger.error("Error processing rejection from text input", {
            error,
            approvalId: pendingRejection.approvalId,
            moderatorId: moderator.id,
        });
        await ctx.reply("❌ An error occurred while processing the rejection.");
        (0, utilities_1.clearPendingRejectionAction)(moderator.telegram_id);
    }
}
/**
 * Handle rejection reason edit session text input
 */
async function handleRejectionReasonEdit(ctx, user, session) {
    // Type guard to ensure we have a text message
    if (!ctx.message || !("text" in ctx.message) || !ctx.message.text) {
        await ctx.reply("❌ Please send a text message.");
        return;
    }
    const reasonText = ctx.message.text.trim();
    if (!reasonText) {
        await ctx.reply("❌ Please provide a reason text.");
        return;
    }
    // Validate length
    if (reasonText.length < 3 || reasonText.length > 200) {
        await ctx.reply("❌ Rejection reason must be 3-200 characters.\n\n" +
            `Your text: ${reasonText.length} characters`);
        return;
    }
    const { clearRejectionReasonEditSession, } = await Promise.resolve().then(() => __importStar(require("../callbacks/admin/rejectionReasonsMenu")));
    const { createRejectionReason, updateRejectionReason, getAllRejectionReasons, getActiveReasonCount, } = await Promise.resolve().then(() => __importStar(require("../../services/rejectionReasonService")));
    try {
        if (session.action === "add") {
            // Create new rejection reason
            const newReason = await createRejectionReason(reasonText, user.telegram_id);
            if (!newReason) {
                await ctx.reply("❌ Failed to create rejection reason.\n\n" +
                    "Possible causes:\n" +
                    "• Active limit reached (10 max)\n" +
                    "• Invalid text length\n" +
                    "• Database error");
                return;
            }
            await ctx.reply(`✅ <b>Rejection Reason Created</b>\n\n` +
                `Text: ${(0, telegram_1.escapeHtml)(newReason.reason_text)}\n` +
                `Status: Active`, { parse_mode: "HTML" });
            logger_1.logger.info("Created rejection reason", {
                id: newReason.id,
                text: reasonText,
                createdBy: user.telegram_id,
            });
        }
        else if (session.action === "edit" && session.reasonId) {
            // Update existing rejection reason
            const updatedReason = await updateRejectionReason(session.reasonId, reasonText);
            if (!updatedReason) {
                await ctx.reply("❌ Failed to update rejection reason.");
                return;
            }
            await ctx.reply(`✅ <b>Rejection Reason Updated</b>\n\n` +
                `New text: ${(0, telegram_1.escapeHtml)(updatedReason.reason_text)}`, { parse_mode: "HTML" });
            logger_1.logger.info("Updated rejection reason", {
                id: updatedReason.id,
                text: reasonText,
                updatedBy: user.telegram_id,
            });
        }
        // Delete the moderator's text message
        try {
            await ctx.deleteMessage();
        }
        catch (e) {
            logger_1.logger.debug("Could not delete moderator's text message", { error: e });
        }
        // Clear the session
        clearRejectionReasonEditSession(user.telegram_id);
        // Show updated rejection reasons menu
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        const reasons = await getAllRejectionReasons();
        const activeCount = await getActiveReasonCount();
        let message = `📝 <b>Rejection Reasons</b>\n\n`;
        message += `Active: ${activeCount}/10\n\n`;
        if (reasons.length === 0) {
            message += `<i>No rejection reasons configured.</i>\n\n`;
        }
        else {
            message += `<b>Configured Reasons:</b>\n`;
            for (const reason of reasons) {
                const status = reason.is_active ? "✅" : "❌";
                message += `${status} ${(0, telegram_1.escapeHtml)(reason.reason_text)}\n`;
            }
            message += `\n`;
        }
        const keyboard = new InlineKeyboard();
        if (activeCount < 10) {
            keyboard.text("➕ Add New Reason", "rejection_reasons:add").row();
        }
        if (reasons.length > 0) {
            keyboard
                .text("✏️ Manage Reasons", "rejection_reasons:manage")
                .text("📊 View Statistics", "rejection_reasons:stats")
                .row();
        }
        keyboard.text("🔙 Back", "admin_menu");
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error handling rejection reason edit", {
            error: error instanceof Error ? error.message : error,
            action: session.action,
            reasonId: session.reasonId,
        });
        await ctx.reply("❌ Error saving rejection reason. Please try again.");
    }
}
