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
exports.rejectFlow = void 0;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const approvalService_1 = require("../../../services/approvalService");
const user_1 = require("../../../services/user");
const helpers_1 = require("../shared/helpers");
const utilities_1 = require("../shared/utilities");
const helpers_2 = require("./helpers");
const events_1 = require("../../../../events");
const removalService_1 = require("../../../services/removalService");
const settingsManager_1 = require("../../../../utils/settingsManager");
const notificationRouting_1 = require("../../../../utils/notificationRouting");
exports.rejectFlow = new grammy_1.Composer();
/**
 * Handle reject user callback - prompts for reason
 * Format: reject:approvalId
 */
exports.rejectFlow.callbackQuery(/^reject:(\d+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    // Authorization check: mods and admins can reject users
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized rejection attempt", {
            userId: user.id,
            role: user.role,
            approvalId,
        });
        return;
    }
    logger_1.logger.debug(`Reject callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`);
    try {
        // Get approval record
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            logger_1.logger.warn(`Approval ${approvalId} not found`);
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Approval request not found");
            return;
        }
        if (approval.status !== "pending") {
            logger_1.logger.warn(`Approval ${approvalId} already ${approval.status}`);
            await (0, helpers_1.safeAnswerCallback)(ctx, `Already ${approval.status}`);
            return;
        }
        // Get user
        const targetUser = await (0, user_1.getUserById)(approval.user_id);
        if (!targetUser) {
            logger_1.logger.warn(`User ${approval.user_id} not found for approval ${approvalId}`);
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        const alias = targetUser.alias || "Unknown";
        // Update the original approval message to show it's being processed
        const callbackMessage = ctx.callbackQuery?.message;
        const originalText = callbackMessage && "text" in callbackMessage ? callbackMessage.text : "";
        if (callbackMessage && "message_id" in callbackMessage) {
            try {
                await (0, helpers_1.safeEditMessageText)(ctx, originalText +
                    `\n\n⏳ <b>Rejection in progress...</b>\n` +
                    `Awaiting reason from @${ctx.from?.username || ctx.from?.id}`, { parse_mode: "HTML" });
            }
            catch (e) {
                logger_1.logger.warn("Failed to update approval message during rejection", {
                    error: e instanceof Error ? e.message : e,
                    approvalId,
                });
            }
        }
        // Get predefined rejection reasons
        const { getActiveRejectionReasons } = await Promise.resolve().then(() => __importStar(require("../../../services/rejectionReasonService")));
        const predefinedReasons = await getActiveRejectionReasons();
        // Build dynamic keyboard with preset reasons
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        const keyboard = new InlineKeyboard();
        // Add buttons for predefined reasons (max 10)
        for (const reason of predefinedReasons) {
            keyboard
                .text((0, telegram_1.escapeHtml)(reason.reason_text), `reject_preset:${approvalId}:${reason.id}`)
                .row();
        }
        // Add custom reason, no reason, and cancel buttons
        keyboard
            .text("✏️ Custom Reason", `reject_custom:${approvalId}`)
            .row()
            .text("No Reason", `reject_confirm:${approvalId}:none`).style("danger")
            .text("❌ Cancel", `reject_cancel:${approvalId}`);
        await (0, helpers_1.safeAnswerCallback)(ctx);
        const promptMsg = await ctx.reply(`❌ <b>Reject User: ${(0, telegram_1.escapeHtml)(alias)}</b>\n\n` +
            `Select a rejection reason:`, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        // Store pending action in a temporary map for text input handling
        (0, utilities_1.storePendingRejectionAction)(user.telegram_id, {
            approvalId,
            userAlias: alias,
            userId: targetUser.id,
            promptMessageId: promptMsg.message_id, // Store message ID so we can delete it later
        });
        logger_1.logger.info(`Stored pending rejection for user ${user.telegram_id}, approval ${approvalId}`);
        return;
    }
    catch (error) {
        logger_1.logger.error("Error in reject callback", {
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
            approvalId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error rejecting user");
    }
});
/**
 * Handle preset rejection reason selection
 * Format: reject_preset:approvalId:reasonId
 */
exports.rejectFlow.callbackQuery(/^reject_preset:(\d+):(\d+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const reasonId = parseInt(ctx.match[2]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized");
        return;
    }
    try {
        // Get the rejection reason from database
        const { getRejectionReasonById } = await Promise.resolve().then(() => __importStar(require("../../../services/rejectionReasonService")));
        const rejectionReason = await getRejectionReasonById(reasonId);
        if (!rejectionReason) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Rejection reason not found");
            logger_1.logger.warn("Rejection reason not found", { reasonId, approvalId });
            return;
        }
        const reason = rejectionReason.reason_text;
        // Get approval record
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Approval request not found");
            return;
        }
        if (approval.status !== "pending") {
            await (0, helpers_1.safeAnswerCallback)(ctx, `Already ${approval.status}`);
            return;
        }
        // Update approval status with optimistic locking FIRST (race condition protection)
        // This must be done before getting the user to handle cases where the user
        // was deleted by another admin action (e.g., block flow)
        const updatedApproval = await (0, approvalService_1.updateApprovalStatus)(approvalId, "rejected", user.id);
        if (!updatedApproval) {
            logger_1.logger.warn(`Approval ${approvalId} was already processed (race condition detected)`);
            await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ Already processed by another admin");
            return;
        }
        // Get user AFTER locking the approval
        const targetUser = await (0, user_1.getUserById)(approval.user_id);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        logger_1.logger.info(`Processing preset rejection for user ${targetUser.id} (${targetUser.alias}) with reason: ${reason}`);
        // Track usage statistics
        const { trackRejectionReasonUsage } = await Promise.resolve().then(() => __importStar(require("../../../services/rejectionReasonService")));
        await trackRejectionReasonUsage(reasonId, reason, user.telegram_id, approvalId, targetUser.id, false // is_custom = false
        );
        // Log audit
        const adminAlias = ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
        await (0, auditLog_1.auditApprovalAction)(adminAlias, targetUser.id, "rejected", targetUser.alias || undefined, targetUser.telegram_id);
        // Reset user state BEFORE deletion to prevent stuck limbo state
        // If deletion fails, the user will be in a proper re-approval state instead of
        // a broken state where they see both "rejected" and "account not yet approved"
        const { query: resetQuery } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
        try {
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
        // Cleanup media messages BEFORE deleting user
        await (0, helpers_2.cleanupApprovalMedia)(ctx, approvalId);
        // Soft-delete user's initial media so they don't appear in future approval attempts
        try {
            const { softDeleteUserInitialMedia } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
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
            await ctx.api.sendMessage(targetUser.telegram_id, `❌ <b>Application Rejected</b>\n\n` +
                `Reason: ${reason}\n\n` +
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
        // Create removal record BEFORE deleting user (persists by telegram_id for future returns)
        const cooldownMinutes = settingsManager_1.settingsManager.getRejectionCooldownMinutes();
        try {
            await (0, removalService_1.createUserRemoval)(targetUser.telegram_id, 'rejected', reason, targetUser.alias, targetUser.id, cooldownMinutes, ctx.from?.id || null, adminAlias);
            logger_1.logger.debug(`Created removal record for rejected user ${targetUser.id}`);
        }
        catch (e) {
            logger_1.logger.error("Failed to create removal record", {
                userId: targetUser.id,
                error: e instanceof Error ? e.message : e,
            });
        }
        // Delete user from database
        const { deleteUser } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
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
        // Update the original approval notification message
        if (approval.notification_message_id) {
            try {
                const { config } = await Promise.resolve().then(() => __importStar(require("../../../../utils/config")));
                if (config.adminGroupChatId) {
                    const chatId = parseInt(config.adminGroupChatId, 10);
                    await ctx.api.editMessageText(chatId, approval.notification_message_id, rejectedText, { parse_mode: "HTML" });
                }
            }
            catch (e) {
                logger_1.logger.error("Failed to update original approval notification message", {
                    error: e instanceof Error ? e.message : e,
                });
            }
        }
        // Update approval notification in all staff private topics
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "approval", approvalId, rejectedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff approval notifications", { error: err });
        });
        // Delete the reason prompt message
        const callbackMessage = ctx.callbackQuery?.message;
        if (callbackMessage &&
            "message_id" in callbackMessage &&
            "chat" in callbackMessage) {
            try {
                await ctx.api.deleteMessage(callbackMessage.chat.id, callbackMessage.message_id);
            }
            catch (e) {
                logger_1.logger.debug("Failed to delete reason prompt message", { error: e });
            }
        }
        // Clear pending action
        (0, utilities_1.clearPendingRejectionAction)(user.telegram_id);
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User rejected");
        logger_1.logger.info(`Successfully rejected user ${targetUser.id} with preset reason ${reasonId}`);
        // Emit dashboard event for real-time updates
        (0, events_1.emitApprovalProcessed)("rejected", approvalId, targetUser.id, targetUser.alias || "Unknown", adminAlias, (0, events_1.telegramSource)(user.id, user.alias || "Unknown"), reason).catch((error) => {
            logger_1.logger.error("Failed to emit rejection event", { error });
        });
    }
    catch (error) {
        logger_1.logger.error("Error in preset rejection callback", {
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
            approvalId,
            reasonId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error rejecting user");
    }
});
/**
 * Handle custom rejection reason trigger
 * Format: reject_custom:approvalId
 */
exports.rejectFlow.callbackQuery(/^reject_custom:(\d+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized");
        return;
    }
    try {
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Approval request not found");
            return;
        }
        if (approval.status !== "pending") {
            await (0, helpers_1.safeAnswerCallback)(ctx, `Already ${approval.status}`);
            return;
        }
        const targetUser = await (0, user_1.getUserById)(approval.user_id);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        const alias = targetUser.alias || "Unknown";
        // Update message to show custom reason prompt
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await (0, helpers_1.safeEditMessageText)(ctx, `✏️ <b>Custom Rejection Reason</b>\n\n` +
            `👤 User: ${(0, telegram_1.escapeHtml)(alias)}\n\n` +
            `Please type your custom rejection reason in this chat.`, {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
                .text("❌ Cancel", `reject_cancel:${approvalId}`),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Type custom reason");
        logger_1.logger.info(`Custom rejection triggered for approval ${approvalId} by user ${user.telegram_id}`);
        // Pending action already stored, text handler will catch input
    }
    catch (error) {
        logger_1.logger.error("Error in custom rejection callback", {
            error: error instanceof Error ? error.message : error,
            approvalId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
/**
 * Handle reject confirmation with reason
 * Format: reject_confirm:approvalId:reason
 */
exports.rejectFlow.callbackQuery(/^reject_confirm:(\d+):(.+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const reasonParam = ctx.match[2];
    const reason = reasonParam === "none" ? "No reason provided" : reasonParam;
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized");
        return;
    }
    try {
        // Get approval record
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Approval request not found");
            return;
        }
        if (approval.status !== "pending") {
            await (0, helpers_1.safeAnswerCallback)(ctx, `Already ${approval.status}`);
            return;
        }
        // Update approval status with optimistic locking FIRST (race condition protection)
        // This must be done before getting the user to handle cases where the user
        // was deleted by another admin action (e.g., block flow)
        const updatedApproval = await (0, approvalService_1.updateApprovalStatus)(approvalId, "rejected", user.id);
        if (!updatedApproval) {
            // Approval was already processed by another admin (race condition)
            logger_1.logger.warn(`Approval ${approvalId} was already processed (race condition detected)`);
            await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ Already processed by another admin");
            return;
        }
        logger_1.logger.debug(`Updated approval ${approvalId} status to rejected`);
        // Get user AFTER locking the approval
        const targetUser = await (0, user_1.getUserById)(approval.user_id);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        logger_1.logger.info(`Processing rejection for user ${targetUser.id} (${targetUser.alias}) with reason: ${reason}`);
        // Log audit
        const adminAlias = ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
        await (0, auditLog_1.auditApprovalAction)(adminAlias, targetUser.id, "rejected", targetUser.alias || undefined, targetUser.telegram_id);
        // Reset user state BEFORE deletion to prevent stuck limbo state
        // If deletion fails, the user will be in a proper re-approval state instead of
        // a broken state where they see both "rejected" and "account not yet approved"
        const { query: resetQuery } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
        try {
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
        // Cleanup media messages BEFORE deleting user
        // IMPORTANT: Must cleanup BEFORE user deletion to prevent cascade delete of topic_messages
        // (deleting user → cascades to pending_approvals → cascades to topic_messages)
        await (0, helpers_2.cleanupApprovalMedia)(ctx, approvalId);
        // Soft-delete user's initial media so they don't appear in future approval attempts
        try {
            const { softDeleteUserInitialMedia } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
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
            await ctx.api.sendMessage(targetUser.telegram_id, `❌ <b>Application Rejected</b>\n\n` +
                `Reason: ${reason}\n\n` +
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
        // Create removal record BEFORE deleting user (persists by telegram_id for future returns)
        const cooldownMinutes = settingsManager_1.settingsManager.getRejectionCooldownMinutes();
        try {
            await (0, removalService_1.createUserRemoval)(targetUser.telegram_id, 'rejected', reason, targetUser.alias, targetUser.id, cooldownMinutes, ctx.from?.id || null, adminAlias);
            logger_1.logger.debug(`Created removal record for rejected user ${targetUser.id}`);
        }
        catch (e) {
            logger_1.logger.error("Failed to create removal record", {
                userId: targetUser.id,
                error: e instanceof Error ? e.message : e,
            });
        }
        // Delete user from database (AFTER cleanup to prevent cascade delete)
        const { deleteUser } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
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
        if (approval.notification_message_id) {
            try {
                const { config } = await Promise.resolve().then(() => __importStar(require("../../../../utils/config")));
                if (config.adminGroupChatId) {
                    const chatId = parseInt(config.adminGroupChatId, 10);
                    await ctx.api.editMessageText(chatId, approval.notification_message_id, rejectedText, { parse_mode: "HTML" });
                }
            }
            catch (e) {
                logger_1.logger.error("Failed to update original approval notification message", {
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
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "approval", approvalId, rejectedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff approval notifications", { error: err });
        });
        // Delete the "reason prompt" message where the button was clicked (in admin's private chat)
        const callbackMessage = ctx.callbackQuery?.message;
        if (callbackMessage &&
            "message_id" in callbackMessage &&
            "chat" in callbackMessage) {
            try {
                await ctx.api.deleteMessage(callbackMessage.chat.id, callbackMessage.message_id);
                logger_1.logger.debug(`Successfully deleted reason prompt message`);
            }
            catch (e) {
                logger_1.logger.error("Failed to delete reason prompt message", {
                    error: e instanceof Error ? e.message : e,
                });
            }
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User rejected");
        logger_1.logger.info(`❌ User ${targetUser.id} (${targetUser.alias}) rejected by ${ctx.from?.username || ctx.from?.id} with reason: ${reason}`);
        // Clear pending action
        (0, utilities_1.clearPendingRejectionAction)(user.telegram_id);
        // Emit dashboard event for real-time updates
        (0, events_1.emitApprovalProcessed)("rejected", approvalId, targetUser.id, targetUser.alias || "Unknown", ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`, (0, events_1.telegramSource)(user.id, user.alias || "Unknown"), reason).catch((error) => {
            logger_1.logger.error("Failed to emit rejection event", { error });
        });
    }
    catch (error) {
        logger_1.logger.error("Error in reject confirmation callback", {
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
            approvalId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error rejecting user");
    }
});
/**
 * Handle reject cancellation
 */
exports.rejectFlow.callbackQuery(/^reject_cancel:(\d+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    // Authorization check
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized");
        return;
    }
    try {
        // Get the approval to restore the original message
        const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
        if (!approval) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Approval request not found");
            await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Rejection Cancelled</b>\n\nApproval not found.`, {
                parse_mode: "HTML",
            });
            (0, utilities_1.clearPendingRejectionAction)(user.telegram_id);
            return;
        }
        // Get target user info to restore the original message
        const targetUser = await (0, user_1.getUserById)(approval.user_id);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Rejection Cancelled</b>\n\nUser not found.`, {
                parse_mode: "HTML",
            });
            (0, utilities_1.clearPendingRejectionAction)(user.telegram_id);
            return;
        }
        // Restore the original approval notification message (remove "Rejection in progress..." text)
        if (approval.notification_message_id) {
            try {
                const { config } = await Promise.resolve().then(() => __importStar(require("../../../../utils/config")));
                if (config.adminGroupChatId) {
                    const chatId = parseInt(config.adminGroupChatId, 10);
                    const messageIds = JSON.parse(approval.message_ids);
                    await ctx.api.editMessageText(chatId, approval.notification_message_id, `🔔 <b>New Approval Request</b>\n\n` +
                        `👤 Alias: ${(0, telegram_1.escapeHtml)(targetUser.alias || "Not set")}\n` +
                        `🆔 User ID: ${targetUser.id}\n` +
                        `📱 Telegram ID: ${targetUser.telegram_id}\n` +
                        `📊 Media Count: ${messageIds.length}\n` +
                        `⏰ Submitted: ${new Date(approval.created_at).toLocaleString()}`, { parse_mode: "HTML" });
                    logger_1.logger.debug(`Restored original approval notification message ${approval.notification_message_id}`);
                }
            }
            catch (e) {
                logger_1.logger.error("Failed to restore original approval notification message", {
                    error: e instanceof Error ? e.message : e,
                    messageId: approval.notification_message_id,
                    approvalId: approval.id,
                });
            }
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Rejection cancelled");
        // Restore the prompt message with buttons
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Rejection Cancelled</b>\n\nNo action taken.`, {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
                .text("✅ Approve", `approve:${approvalId}`).style("success")
                .text("❌ Reject", `reject:${approvalId}`).style("danger")
                .text("🚫 Block", `block:${approvalId}`).style("danger")
                .text("👁️ View Media", `viewmedia:${targetUser.id}:${approvalId}`),
        });
        // Clear pending action
        (0, utilities_1.clearPendingRejectionAction)(user.telegram_id);
    }
    catch (error) {
        logger_1.logger.error("Error in reject cancellation callback", {
            error: error instanceof Error ? error.message : error,
            approvalId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error cancelling rejection");
    }
});
