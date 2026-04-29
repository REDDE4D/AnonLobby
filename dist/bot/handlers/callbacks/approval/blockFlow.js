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
exports.blockFlow = void 0;
exports.executeApprovalBlock = executeApprovalBlock;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const approvalService_1 = require("../../../services/approvalService");
const user_1 = require("../../../services/user");
const helpers_1 = require("../shared/helpers");
const helpers_2 = require("./helpers");
const events_1 = require("../../../../events");
const notificationRouting_1 = require("../../../../utils/notificationRouting");
exports.blockFlow = new grammy_1.Composer();
/**
 * Handle block user callback - permanently bans user
 * Format: block_approval:approvalId
 */
exports.blockFlow.callbackQuery(/^block_approval:(\d+)$/, async (ctx) => {
    const approvalId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    // Authorization check: mods and admins can block users
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "⛔ Unauthorized: moderator access required");
        logger_1.logger.warn("Unauthorized block attempt", {
            userId: user.id,
            role: user.role,
            approvalId,
        });
        return;
    }
    logger_1.logger.debug(`Block callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`);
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
        // Start a block reason session - ask moderator to provide a reason
        helpers_1.blockReasonSessionsMap.set(ctx.from.id, { approvalId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "🚫 Please type a reason for blocking", true);
        await ctx.api.sendMessage(ctx.from.id, `🚫 <b>Block User</b>\n\n` +
            `Please type your reason for blocking this user (approval #${approvalId}).\n\n` +
            `Type <code>/cancel</code> to cancel.`, { parse_mode: "HTML" });
        logger_1.logger.info(`Block reason session started for approval ${approvalId}`, {
            moderatorId: ctx.from.id,
        });
    }
    catch (error) {
        logger_1.logger.error("Error in block callback", {
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
            approvalId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error blocking user");
    }
});
/**
 * Execute the block after reason is provided
 * Called from the text input session handler
 */
async function executeApprovalBlock(ctx, moderator, approvalId, reason) {
    const approval = await (0, approvalService_1.getPendingApproval)(approvalId);
    if (!approval) {
        await ctx.reply("❌ Approval request not found or already processed.");
        return;
    }
    if (approval.status !== "pending") {
        await ctx.reply(`⚠️ Approval already ${approval.status}.`);
        return;
    }
    // Update approval status with optimistic locking
    const updatedApproval = await (0, approvalService_1.updateApprovalStatus)(approvalId, "rejected", moderator.id);
    if (!updatedApproval) {
        await ctx.reply("⚠️ Already processed by another admin.");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(approval.user_id);
    if (!targetUser) {
        await ctx.reply("❌ User not found.");
        return;
    }
    // Ban the user
    const { executeBan } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationService")));
    const ban = await executeBan(targetUser.id, reason, moderator.id);
    const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../services/evidenceService")));
    await captureEvidence({ banId: ban.id });
    // Log audit
    const adminAlias = moderator.alias || `User ${moderator.telegram_id}`;
    await (0, auditLog_1.auditApprovalAction)(adminAlias, targetUser.id, "rejected", targetUser.alias || undefined, targetUser.telegram_id);
    // Cleanup media messages
    await (0, helpers_2.cleanupApprovalMedia)(ctx, approvalId);
    // Notify user
    try {
        await ctx.api.sendMessage(targetUser.telegram_id, `🚫 <b>You Have Been Blocked</b>\n\n` +
            `Your application was rejected and you have been permanently blocked from this lobby.\n\n` +
            `<b>Reason:</b> ${(0, telegram_1.escapeHtml)(reason)}\n\n` +
            `If you believe this was a mistake, please contact an administrator.`, { parse_mode: "HTML" });
    }
    catch (e) {
        logger_1.logger.error("Failed to notify blocked user", {
            userId: targetUser.id,
            error: e instanceof Error ? e.message : e,
        });
    }
    // Build the resolved notification text
    const blockedText = `🚫 <b>Blocked</b>\n\n` +
        `👤 User: ${(0, telegram_1.escapeHtml)(targetUser.alias || "Not set")}\n` +
        `🆔 User ID: ${targetUser.id}\n` +
        `📱 Telegram ID: ${targetUser.telegram_id}\n` +
        `🚫 Status: Permanently Banned\n` +
        `📝 Reason: ${(0, telegram_1.escapeHtml)(reason)}\n\n` +
        `Blocked by: ${(0, telegram_1.escapeHtml)(adminAlias)}`;
    // Update the original approval notification message
    if (approval.notification_message_id) {
        try {
            const { config } = await Promise.resolve().then(() => __importStar(require("../../../../utils/config")));
            if (config.adminGroupChatId) {
                const chatId = parseInt(config.adminGroupChatId, 10);
                await ctx.api.editMessageText(chatId, approval.notification_message_id, blockedText, { parse_mode: "HTML" });
            }
        }
        catch (e) {
            logger_1.logger.error("Failed to update original approval notification message", {
                error: e instanceof Error ? e.message : e,
            });
        }
    }
    // Update approval notification in all staff private topics
    (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "approval", approvalId, blockedText).catch((err) => {
        logger_1.logger.error("Failed to edit staff approval notifications", { error: err });
    });
    await ctx.reply(`🚫 <b>User Blocked</b>\n\n` +
        `User: ${(0, telegram_1.escapeHtml)(targetUser.alias || "Not set")}\n` +
        `Reason: ${(0, telegram_1.escapeHtml)(reason)}`, { parse_mode: "HTML" });
    logger_1.logger.info(`🚫 User ${targetUser.id} (${targetUser.alias}) blocked by ${adminAlias} with reason: ${reason}`);
    // Emit dashboard event
    (0, events_1.emitApprovalProcessed)("blocked", approvalId, targetUser.id, targetUser.alias || "Unknown", adminAlias, (0, events_1.telegramSource)(moderator.id, moderator.alias || "Unknown"), reason).catch((error) => {
        logger_1.logger.error("Failed to emit block event", { error });
    });
}
