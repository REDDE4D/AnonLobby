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
exports.approveFlow = void 0;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const approvalService_1 = require("../../../services/approvalService");
const user_1 = require("../../../services/user");
const helpers_1 = require("../shared/helpers");
const mediaRelay_1 = require("../shared/mediaRelay");
const helpers_2 = require("./helpers");
const events_1 = require("../../../../events");
const notificationRouting_1 = require("../../../../utils/notificationRouting");
exports.approveFlow = new grammy_1.Composer();
/**
 * Handle approve user callback
 * Format: approve:approvalId
 */
exports.approveFlow.callbackQuery(/^approve:(\d+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    // Authorization check: mods and admins can approve users
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized approval attempt", {
            userId: user.id,
            role: user.role,
            approvalId,
        });
        return;
    }
    logger_1.logger.debug(`Approve callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`);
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
        // Update approval status with optimistic locking FIRST (race condition protection)
        // This must be done before the capacity check to handle cases where the user
        // was deleted by another admin action (e.g., reject or block flow)
        const updatedApproval = await (0, approvalService_1.updateApprovalStatus)(approvalId, "approved", ctx.dbUser.id);
        if (!updatedApproval) {
            // Approval was already processed by another admin (race condition)
            logger_1.logger.warn(`Approval ${approvalId} was already processed (race condition detected)`);
            await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ Already processed by another admin");
            return;
        }
        logger_1.logger.debug(`Updated approval ${approvalId} status to approved`);
        // Atomically check lobby capacity AND set is_approved flag
        // This prevents race conditions where multiple concurrent approvals exceed capacity
        const approvalResult = await (0, approvalService_1.approveUserWithCapacityCheck)(approval.user_id);
        if (!approvalResult.success) {
            if (approvalResult.reason === "capacity_full") {
                // Capacity full - revert approval status back to pending
                const { query } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
                await query(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [approvalId]);
                logger_1.logger.info(`Reverted approval ${approvalId} to pending - lobby at capacity`);
                await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Lobby is full (${approvalResult.activeCount}/${approvalResult.maxLobbySize})`);
                await (0, helpers_1.safeEditMessageText)(ctx, `⚠️ <b>Cannot Approve</b>\n\n` +
                    `Lobby is full (${approvalResult.activeCount}/${approvalResult.maxLobbySize} users).\n` +
                    `Cannot approve new members until space is available.\n\n` +
                    `<i>This approval will remain pending.</i>`, { parse_mode: "HTML" });
                // Emit failure event to dashboard
                (0, events_1.emitApprovalProcessed)("failed", approvalId, approval.user_id, "Unknown", ctx.dbUser?.alias || "Admin", (0, events_1.telegramSource)(ctx.dbUser.id, ctx.dbUser.alias || "Unknown")).catch((error) => {
                    logger_1.logger.error("Failed to emit approval failure event", { error });
                });
                return;
            }
            // already_approved - verify the user is actually approved before continuing
            logger_1.logger.debug(`User ${approval.user_id} reported as already approved - verifying`);
        }
        else {
            logger_1.logger.info(`[APPROVAL] Set is_approved=TRUE for user ${approval.user_id}`);
        }
        // Get user AFTER attempting to set is_approved
        const user = await (0, user_1.getUserById)(approval.user_id);
        if (!user) {
            logger_1.logger.warn(`User ${approval.user_id} not found for approval ${approvalId}`);
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        // CRITICAL: Verify the user actually has is_approved = TRUE
        // This catches cases where the approval silently failed
        if (!user.is_approved) {
            logger_1.logger.error(`[APPROVAL] CRITICAL: User ${user.id} (${user.alias}) does not have is_approved=TRUE after approval! ` +
                `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`);
            // Revert the approval status since the user isn't actually approved
            const { query } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
            await query(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [approvalId]);
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error: Approval failed to complete");
            await (0, helpers_1.safeEditMessageText)(ctx, `⚠️ <b>Approval Error</b>\n\n` +
                `Failed to complete approval for user ${user.id}.\n` +
                `The user's is_approved flag was not set correctly.\n\n` +
                `<i>This approval has been reverted to pending. Please try again or check logs.</i>`, { parse_mode: "HTML" });
            // Emit failure event to dashboard
            (0, events_1.emitApprovalProcessed)("failed", approvalId, user.id, user.alias || "Unknown", ctx.dbUser?.alias || "Admin", (0, events_1.telegramSource)(ctx.dbUser.id, ctx.dbUser.alias || "Unknown")).catch((error) => {
                logger_1.logger.error("Failed to emit approval failure event", { error });
            });
            return;
        }
        logger_1.logger.info(`Processing approval for user ${user.id} (${user.alias}) - is_approved verified`);
        // Invalidate recipient cache so the newly approved user can participate in relay immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        invalidateRecipientCache();
        logger_1.logger.debug(`Invalidated recipient cache after approving user ${user.id}`);
        // Log audit
        const adminAlias = ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
        await (0, auditLog_1.auditApprovalAction)(adminAlias, user.id, "approved", user.alias || undefined, user.telegram_id);
        // Update the message IMMEDIATELY (before relaying media)
        try {
            logger_1.logger.debug(`Editing approval message, chat=${ctx.chat?.id}, message=${ctx.callbackQuery?.message?.message_id}`);
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Approved</b>\n\n` +
                `👤 User: ${(0, telegram_1.escapeHtml)(user.alias || "Not set")}\n` +
                `🆔 User ID: ${user.id}\n` +
                `📱 Telegram ID: ${user.telegram_id}\n\n` +
                `Approved by: @${ctx.from?.username || ctx.from?.id}\n\n` +
                `<i>Relaying initial media to lobby...</i>`, { parse_mode: "HTML" });
            logger_1.logger.debug(`Successfully edited approval message`);
        }
        catch (e) {
            logger_1.logger.error("Failed to edit approval message", {
                error: e instanceof Error ? e.message : e,
                errorType: e instanceof Error ? e.constructor.name : typeof e,
                chatId: ctx.chat?.id,
                messageId: ctx.callbackQuery?.message?.message_id,
            });
        }
        // Update approval notification in all staff private topics
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "approval", approvalId, `✅ <b>Approved</b>\n\n` +
            `👤 User: ${(0, telegram_1.escapeHtml)(user.alias || "Not set")}\n` +
            `🆔 User ID: ${user.id}\n` +
            `📱 Telegram ID: ${user.telegram_id}\n\n` +
            `Approved by: @${ctx.from?.username || ctx.from?.id}`).catch((err) => {
            logger_1.logger.error("Failed to edit staff approval notifications", { error: err });
        });
        // Answer callback IMMEDIATELY
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ User approved");
        logger_1.logger.info(`✅ User ${user.id} (${user.alias}) approved by ${ctx.from?.username || ctx.from?.id}`);
        // Emit dashboard event for real-time updates
        (0, events_1.emitApprovalProcessed)("approved", approvalId, user.id, user.alias || "Unknown", adminAlias, (0, events_1.telegramSource)(ctx.dbUser.id, ctx.dbUser.alias || "Unknown")).catch((error) => {
            logger_1.logger.error("Failed to emit approval event", { error });
        });
        // Cleanup media messages
        await (0, helpers_2.cleanupApprovalMedia)(ctx, approvalId);
        // Notify user and relay media ASYNCHRONOUSLY (don't block the callback response)
        // This allows the next approval to be processed immediately
        (async () => {
            try {
                // Send welcome message with rules
                await (0, mediaRelay_1.sendApprovalWelcomeMessage)(ctx.api, user.telegram_id);
                // Sync lobby topics for the newly approved user (if topics enabled)
                // Retry up to 3 times with backoff to handle transient failures
                const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                if (settingsManager.getTopicsEnabled()) {
                    const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                    const { roleCache } = await Promise.resolve().then(() => __importStar(require("../../../services/roleService")));
                    const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
                    const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
                    let topicSyncSuccess = false;
                    for (let attempt = 1; attempt <= 3; attempt++) {
                        try {
                            await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff, user.is_whitelisted ?? false);
                            logger_1.logger.info(`Synced lobby topics for approved user ${user.id}`);
                            topicSyncSuccess = true;
                            break;
                        }
                        catch (topicError) {
                            logger_1.logger.error(`Failed to sync topics for approved user (attempt ${attempt}/3)`, {
                                userId: user.id,
                                error: topicError instanceof Error ? topicError.message : topicError,
                            });
                            if (attempt < 3) {
                                await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
                            }
                        }
                    }
                    if (!topicSyncSuccess) {
                        await (0, auditLog_1.auditAdminAction)(adminAlias, `Topic Sync Failed`, `Failed to sync lobby topics for approved user ${user.alias || user.id} after 3 attempts. Topics may need manual resync.`);
                    }
                }
                // Relay user's initial media to the lobby
                const { getMessagesByIds } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
                const { getRecipientsForRelay } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
                const { getRankEmoji } = await Promise.resolve().then(() => __importStar(require("../../../services/rankService")));
                const messageIds = JSON.parse(approval.message_ids);
                const messages = await getMessagesByIds(messageIds);
                if (messages.length > 0) {
                    const recipients = await getRecipientsForRelay(user.id);
                    const rankEmoji = getRankEmoji(user.reputation);
                    // Determine default topic for initial media relay
                    let defaultTopicId = null;
                    if (settingsManager.getTopicsEnabled()) {
                        defaultTopicId = settingsManager.getDefaultRelayTopicId();
                        if (!defaultTopicId) {
                            const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                            const topics = await topicService.getAllTopics();
                            const defaultTopic = topics.find((t) => !t.is_admin_only && !t.is_closed);
                            defaultTopicId = defaultTopic?.id ?? null;
                        }
                    }
                    await (0, mediaRelay_1.relayInitialMediaToLobby)(ctx.api, messages, user, recipients, rankEmoji, defaultTopicId);
                }
            }
            catch (error) {
                logger_1.logger.error("Failed to relay initial media for approved user", {
                    userId: user.id,
                    error: error instanceof Error ? error.message : error,
                });
            }
        })().catch((error) => {
            logger_1.logger.error("Uncaught error in async media relay", {
                error: error instanceof Error ? error.message : error,
                stack: error instanceof Error ? error.stack : undefined,
            });
        });
    }
    catch (error) {
        logger_1.logger.error("Error in approve callback", {
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
            approvalId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error approving user");
    }
});
