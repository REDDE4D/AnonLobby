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
exports.bulkOperations = void 0;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const approvalService_1 = require("../../../services/approvalService");
const user_1 = require("../../../services/user");
const settingsManager_1 = require("../../../../utils/settingsManager");
const helpers_1 = require("../shared/helpers");
const utilities_1 = require("../shared/utilities");
const mediaRelay_1 = require("../shared/mediaRelay");
exports.bulkOperations = new grammy_1.Composer();
/**
 * Handle remove single approval callback
 * Format: remove_approval:approvalId
 */
exports.bulkOperations.callbackQuery(/^remove_approval:(\d+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    // Authorization check: mods and admins can remove approvals
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized removal attempt", {
            userId: user.id,
            role: user.role,
            approvalId,
        });
        return;
    }
    try {
        const { deletePendingApproval, getPendingApproval } = await Promise.resolve().then(() => __importStar(require("../../../services/approvalService")));
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        // Get approval before deleting
        const approval = await getPendingApproval(approvalId);
        if (!approval) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Approval request not found");
            return;
        }
        const approvalUser = await getUserById(approval.user_id);
        const userAlias = approvalUser?.alias || `User #${approval.user_id}`;
        // Delete the approval
        const deleted = await deletePendingApproval(approvalId);
        if (deleted) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Removed approval for ${userAlias}`);
            logger_1.logger.info(`Approval ${approvalId} removed by ${user.alias}`);
            // Update the message to remove the deleted approval from the list
            await ctx.answerCallbackQuery();
            // Refresh the list
            const { getAllPendingApprovals } = await Promise.resolve().then(() => __importStar(require("../../../services/approvalService")));
            const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
            const { escapeHtml } = await Promise.resolve().then(() => __importStar(require("../../../../utils/telegram")));
            const pendingApprovals = await getAllPendingApprovals();
            if (pendingApprovals.length === 0) {
                await (0, helpers_1.safeEditMessageText)(ctx, "✅ No pending approval requests found.", {
                    parse_mode: "HTML",
                    reply_markup: new InlineKeyboard()
                        .text("⬅️ Back", "admin_action:pending")
                        .text("❌ Close", "admin_action:close"),
                });
                return;
            }
            let message = `📋 <b>Pending Approval Requests</b>\n\n`;
            message += `Found ${pendingApprovals.length} pending approval${pendingApprovals.length > 1 ? "s" : ""}:\n\n`;
            const keyboard = new InlineKeyboard();
            for (const approval of pendingApprovals) {
                const aUser = await getUserById(approval.user_id);
                const aUserAlias = aUser?.alias || `User #${approval.user_id}`;
                const messageIds = JSON.parse(approval.message_ids);
                const timeAgo = (0, utilities_1.getTimeAgo)(approval.created_at);
                message += `• ${escapeHtml(aUserAlias)} - ${messageIds.length} media (${timeAgo})\n`;
                keyboard
                    .text(`🗑️ Remove ${aUserAlias}`, `remove_approval:${approval.id}`)
                    .row();
            }
            keyboard
                .text("✅ Accept All", "approve_all_approvals")
                .text("🗑️ Remove All", "remove_all_approvals")
                .row()
                .text("⭅️ Back", "admin_action:pending")
                .text("❌ Close", "admin_action:close");
            await (0, helpers_1.safeEditMessageText)(ctx, message, {
                parse_mode: "HTML",
                reply_markup: keyboard,
            });
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Failed to remove approval");
        }
    }
    catch (error) {
        logger_1.logger.error("Error removing approval", { error, approvalId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error removing approval");
    }
});
/**
 * Handle remove all approvals callback
 */
exports.bulkOperations.callbackQuery("remove_all_approvals", async (ctx) => {
    const user = ctx.dbUser;
    // Authorization check: mods and admins can remove all approvals
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized remove all attempt", {
            userId: user.id,
            role: user.role,
        });
        return;
    }
    try {
        const { getAllPendingApprovals, deletePendingApproval } = await Promise.resolve().then(() => __importStar(require("../../../services/approvalService")));
        const pendingApprovals = await getAllPendingApprovals();
        if (pendingApprovals.length === 0) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "✅ No pending approvals to remove");
            const { InlineKeyboard: IK1 } = await Promise.resolve().then(() => __importStar(require("grammy")));
            await (0, helpers_1.safeEditMessageText)(ctx, "✅ No pending approval requests found.", {
                parse_mode: "HTML",
                reply_markup: new IK1()
                    .text("⬅️ Back", "admin_action:pending")
                    .text("❌ Close", "admin_action:close"),
            });
            return;
        }
        let deletedCount = 0;
        for (const approval of pendingApprovals) {
            const deleted = await deletePendingApproval(approval.id);
            if (deleted) {
                deletedCount++;
            }
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Removed ${deletedCount} approval${deletedCount > 1 ? "s" : ""}`);
        logger_1.logger.info(`All ${deletedCount} pending approvals removed by ${user.alias}`);
        const { InlineKeyboard: IK2 } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>All Pending Approvals Removed</b>\n\n` +
            `${deletedCount} approval request${deletedCount > 1 ? "s" : ""} removed by @${ctx.from?.username || ctx.from?.id}`, {
            parse_mode: "HTML",
            reply_markup: new IK2()
                .text("⬅️ Back", "admin_action:pending")
                .text("❌ Close", "admin_action:close"),
        });
    }
    catch (error) {
        logger_1.logger.error("Error removing all approvals", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error removing approvals");
    }
});
/**
 * Handle approve all approvals callback
 */
exports.bulkOperations.callbackQuery("approve_all_approvals", async (ctx) => {
    const user = ctx.dbUser;
    // Authorization check: mods and admins can approve all approvals
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized approve all attempt", {
            userId: user.id,
            role: user.role,
        });
        return;
    }
    try {
        const { getAllPendingApprovals } = await Promise.resolve().then(() => __importStar(require("../../../services/approvalService")));
        const pendingApprovals = await getAllPendingApprovals();
        if (pendingApprovals.length === 0) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "✅ No pending approvals to accept");
            const { InlineKeyboard: IK3 } = await Promise.resolve().then(() => __importStar(require("grammy")));
            await (0, helpers_1.safeEditMessageText)(ctx, "✅ No pending approval requests found.", {
                parse_mode: "HTML",
                reply_markup: new IK3()
                    .text("⬅️ Back", "admin_action:pending")
                    .text("❌ Close", "admin_action:close"),
            });
            return;
        }
        // Check lobby capacity
        const activeCount = await (0, user_1.getActiveUserCount)();
        const maxLobbySize = settingsManager_1.settingsManager.getMaxLobbySize();
        // 0 means unlimited
        if (maxLobbySize > 0 && activeCount >= maxLobbySize) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Lobby is full (${activeCount}/${maxLobbySize})`);
            const { InlineKeyboard: IK4 } = await Promise.resolve().then(() => __importStar(require("grammy")));
            await (0, helpers_1.safeEditMessageText)(ctx, `⚠️ <b>Cannot Approve Users</b>\n\n` +
                `Lobby is full (${activeCount}/${maxLobbySize} users).\n` +
                `Cannot approve new members until space is available.\n\n` +
                `<b>${pendingApprovals.length}</b> approval${pendingApprovals.length > 1 ? "s" : ""} remain pending.`, {
                parse_mode: "HTML",
                reply_markup: new IK4()
                    .text("⬅️ Back", "admin_action:pending")
                    .text("❌ Close", "admin_action:close"),
            });
            return;
        }
        // Update message to show progress
        const { InlineKeyboard: IK5 } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await (0, helpers_1.safeEditMessageText)(ctx, `⏳ <b>Approving All Users...</b>\n\n` +
            `Processing ${pendingApprovals.length} approval${pendingApprovals.length > 1 ? "s" : ""}...\n\n` +
            `<i>This may take a moment.</i>`, { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "⏳ Processing...");
        let approvedCount = 0;
        let failedCount = 0;
        let skippedForCapacity = 0;
        const failedUsers = [];
        const totalCount = pendingApprovals.length;
        let processed = 0;
        // Helper function to create progress bar
        const createProgressBar = (current, total, length = 20) => {
            const percentage = (current / total) * 100;
            const filled = Math.round((percentage / 100) * length);
            const empty = length - filled;
            return "█".repeat(filled) + "░".repeat(empty) + ` ${Math.round(percentage)}%`;
        };
        // Process each approval
        for (const approval of pendingApprovals) {
            try {
                // Use the same logic as the individual approve callback
                const approvalUser = await (0, user_1.getUserById)(approval.user_id);
                if (!approvalUser) {
                    logger_1.logger.warn(`User ${approval.user_id} not found for approval ${approval.id}`);
                    failedCount++;
                    failedUsers.push(`User #${approval.user_id}`);
                    processed++;
                    continue;
                }
                // Update approval status with optimistic locking
                const updatedApproval = await (0, approvalService_1.updateApprovalStatus)(approval.id, "approved", user.id);
                if (!updatedApproval) {
                    // Already processed
                    logger_1.logger.warn(`Approval ${approval.id} was already processed (race condition)`);
                    processed++;
                    continue;
                }
                // Atomically check capacity AND set is_approved flag
                // This prevents race conditions where concurrent approvals exceed capacity
                const approvalResult = await (0, approvalService_1.approveUserWithCapacityCheck)(approval.user_id);
                if (!approvalResult.success) {
                    if (approvalResult.reason === "capacity_full") {
                        // Capacity full - revert approval status back to pending
                        const { query } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
                        await query(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [approval.id]);
                        // Skip remaining approvals due to capacity
                        skippedForCapacity = totalCount - processed;
                        logger_1.logger.info(`Bulk approve stopped at capacity: ${approvedCount} approved, ${skippedForCapacity} skipped`);
                        break;
                    }
                    // already_approved - verify it's actually true
                    logger_1.logger.debug(`User ${approval.user_id} reported as already approved - verifying`);
                }
                // CRITICAL: Re-fetch user and verify is_approved = TRUE
                // This catches cases where the approval silently failed
                const verifiedUser = await (0, user_1.getUserById)(approval.user_id);
                if (!verifiedUser?.is_approved) {
                    logger_1.logger.error(`[BULK-APPROVAL] CRITICAL: User ${approval.user_id} does not have is_approved=TRUE after approval! ` +
                        `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`);
                    // Revert the approval status
                    const { query } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
                    await query(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [approval.id]);
                    failedCount++;
                    failedUsers.push(approvalUser.alias || `User #${approval.user_id}`);
                    processed++;
                    continue;
                }
                // Log audit - use verifiedUser which has the updated is_approved state
                await (0, auditLog_1.auditApprovalAction)(user.alias, verifiedUser.id, "approved", verifiedUser.alias || undefined, verifiedUser.telegram_id);
                approvedCount++;
                processed++;
                // Update progress every 10 approvals
                if (processed % 10 === 0 || processed === totalCount) {
                    await (0, helpers_1.safeEditMessageText)(ctx, `⏳ <b>Approving All Users...</b>\n\n` +
                        `Progress: ${processed}/${totalCount} (${Math.round((processed / totalCount) * 100)}%)\n` +
                        `${createProgressBar(processed, totalCount, 20)}\n\n` +
                        `✅ Approved: ${approvedCount}\n` +
                        `❌ Failed: ${failedCount}`, { parse_mode: "HTML" }).catch(() => { }); // Ignore edit failures
                }
                // Notify user and relay media asynchronously (don't block)
                // Use verifiedUser which has confirmed is_approved = TRUE
                const approvedUser = verifiedUser;
                (async () => {
                    try {
                        // Send welcome message with rules
                        await (0, mediaRelay_1.sendApprovalWelcomeMessage)(ctx.api, approvedUser.telegram_id);
                        // Sync lobby topics for the newly approved user (if topics enabled)
                        const { settingsManager: sm } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                        if (sm.getTopicsEnabled()) {
                            try {
                                const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                                const { roleCache } = await Promise.resolve().then(() => __importStar(require("../../../services/roleService")));
                                const userRole = approvedUser.role_id ? roleCache.getById(approvedUser.role_id) : null;
                                const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
                                await topicService.syncAllTopicsForUser(ctx.api, approvedUser.telegram_id, approvedUser.id, isStaff, approvedUser.is_whitelisted ?? false);
                                logger_1.logger.info(`Synced lobby topics for bulk-approved user ${approvedUser.id}`);
                            }
                            catch (topicError) {
                                logger_1.logger.error("Failed to sync topics for bulk-approved user", {
                                    userId: approvedUser.id,
                                    error: topicError instanceof Error ? topicError.message : topicError,
                                });
                            }
                        }
                        // Relay user's initial media to the lobby
                        const { getMessagesByIds } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
                        const { getRecipientsForRelay } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
                        const { getRankEmoji } = await Promise.resolve().then(() => __importStar(require("../../../services/rankService")));
                        const messageIds = JSON.parse(approval.message_ids);
                        const messages = await getMessagesByIds(messageIds);
                        if (messages.length > 0) {
                            const recipients = await getRecipientsForRelay(approvedUser.id);
                            const rankEmoji = getRankEmoji(approvedUser.reputation);
                            // Determine default topic for initial media relay
                            let defaultTopicId = null;
                            const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                            if (settingsManager.getTopicsEnabled()) {
                                defaultTopicId = settingsManager.getDefaultRelayTopicId();
                                if (!defaultTopicId) {
                                    const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                                    const topics = await topicService.getAllTopics();
                                    const defaultTopic = topics.find((t) => !t.is_admin_only && !t.is_closed);
                                    defaultTopicId = defaultTopic?.id ?? null;
                                }
                            }
                            await (0, mediaRelay_1.relayInitialMediaToLobby)(ctx.api, messages, approvedUser, recipients, rankEmoji, defaultTopicId);
                        }
                    }
                    catch (error) {
                        logger_1.logger.error("Failed to relay initial media for approved user", {
                            userId: approvedUser.id,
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
                logger_1.logger.error("Error approving user in bulk approve", {
                    error: error instanceof Error ? error.message : error,
                    approvalId: approval.id,
                });
                failedCount++;
                processed++;
                const approvalUser = await (0, user_1.getUserById)(approval.user_id);
                failedUsers.push(approvalUser?.alias || `User #${approval.user_id}`);
            }
        }
        logger_1.logger.info(`Bulk approve completed: ${approvedCount} approved, ${failedCount} failed, ${skippedForCapacity} skipped (capacity) by ${user.alias}`);
        // Invalidate recipient cache so newly approved users can participate in relay immediately
        if (approvedCount > 0) {
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
            invalidateRecipientCache();
            logger_1.logger.debug(`Invalidated recipient cache after bulk approving ${approvedCount} users`);
        }
        // Build success message
        let message = `✅ <b>Bulk Approval Complete</b>\n\n`;
        message += `✅ Approved: ${approvedCount} user${approvedCount !== 1 ? "s" : ""}\n`;
        if (failedCount > 0) {
            message += `❌ Failed: ${failedCount} user${failedCount !== 1 ? "s" : ""}\n`;
            if (failedUsers.length > 0) {
                message += `<b>Failed users:</b>\n`;
                failedUsers.forEach((userAlias) => {
                    message += `• ${(0, telegram_1.escapeHtml)(userAlias)}\n`;
                });
            }
        }
        if (skippedForCapacity > 0) {
            message += `\n⚠️ <b>Skipped: ${skippedForCapacity}</b> (lobby at capacity)\n`;
            message += `<i>These approvals remain pending.</i>\n`;
        }
        message += `\nApproved by: @${ctx.from?.username || ctx.from?.id}`;
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new IK5()
                .text("⬅️ Back", "admin_action:pending")
                .text("❌ Close", "admin_action:close"),
        });
    }
    catch (error) {
        logger_1.logger.error("Error in approve all callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error approving users");
        const { InlineKeyboard: IK6 } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Bulk Approval Failed</b>\n\n` +
            `An error occurred while approving users.\n\n` +
            `Error: ${error instanceof Error ? error.message : "Unknown error"}`, {
            parse_mode: "HTML",
            reply_markup: new IK6()
                .text("⬅️ Back", "admin_action:pending")
                .text("❌ Close", "admin_action:close"),
        });
    }
});
