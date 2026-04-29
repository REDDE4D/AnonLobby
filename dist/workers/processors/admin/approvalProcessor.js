"use strict";
/**
 * Approval Processor
 * Recreates approval notifications for all pending approvals
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processRecreateApprovalsOperation = processRecreateApprovalsOperation;
const botClient_1 = require("../../shared/botClient");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const telegram_1 = require("../../../utils/telegram");
const config_1 = require("../../../utils/config");
const rateLimit_1 = require("../../../bot/services/rateLimit");
const approvalService_1 = require("../../../bot/services/approvalService");
const user_1 = require("../../../bot/services/user");
const db_1 = require("../../../db");
const notificationFormatting_1 = require("../../../utils/notificationFormatting");
const settingsManager_1 = require("../../../utils/settingsManager");
const notificationRouting_1 = require("../../../utils/notificationRouting");
/**
 * Process recreate approvals operation
 * Recreates approval notifications for all pending approvals
 */
async function processRecreateApprovalsOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    try {
        const pendingApprovals = await (0, approvalService_1.getAllPendingApprovals)();
        if (pendingApprovals.length === 0) {
            await telegram.sendMessage(data.adminChatId, "✅ No pending approval requests found.", { parse_mode: "HTML" });
            return;
        }
        await telegram.sendMessage(data.adminChatId, `🔄 <b>Recreating Approval Notifications</b>\n\n` +
            `Found ${pendingApprovals.length} pending approval${pendingApprovals.length > 1 ? "s" : ""}.\n\n` +
            `<i>Sending approval notifications to admin group...</i>`, { parse_mode: "HTML" });
        let successCount = 0;
        let failedCount = 0;
        const failedApprovals = [];
        for (const approval of pendingApprovals) {
            try {
                const approvalUser = await (0, user_1.getUserById)(approval.user_id);
                if (!approvalUser) {
                    logger_1.logger.warn(`User ${approval.user_id} not found for approval ${approval.id}`);
                    failedCount++;
                    failedApprovals.push(`Approval #${approval.id} (User #${approval.user_id})`);
                    continue;
                }
                const messageIds = JSON.parse(approval.message_ids);
                const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
                const notificationMessage = `${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.APPROVAL_REQUEST.emoji, notificationFormatting_1.NotificationTypes.APPROVAL_REQUEST.title)}\n\n` +
                    `${notificationFormatting_1.FieldEmojis.user} <b>User:</b> ${approvalUser.alias || "Not set"} <code>(ID: ${approvalUser.id})</code>\n` +
                    `${notificationFormatting_1.FieldEmojis.alias} <b>Telegram ID:</b> <code>${approvalUser.telegram_id}</code>\n` +
                    `${notificationFormatting_1.FieldEmojis.statistics} <b>Media submitted:</b> ${messageIds.length} items\n` +
                    `${notificationFormatting_1.FieldEmojis.timestamp} <b>Submitted:</b> ${timestamp}\n` +
                    `<b>Approval ID:</b> <code>#${approval.id}</code>\n\n` +
                    `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.review, 'Review submissions and approve or reject below.')}\n\n` +
                    `⚠️ <i>Recreated by worker</i>`;
                const keyboard = (0, telegram_1.createApprovalKeyboard)(approvalUser.id, approval.id.toString());
                // Determine routing: admin_group (default), private_topics, or both
                const approvalRouting = settingsManager_1.settingsManager.getTopicsEnabled()
                    ? settingsManager_1.settingsManager.getTopicsApprovalRouting()
                    : "admin_group";
                let sent = false;
                // Send to admin group unless routing is private_topics only
                if (approvalRouting === "admin_group" || approvalRouting === "both") {
                    const adminGroupChatId = data.data?.adminGroupChatId || config_1.config.adminGroupChatId;
                    if (adminGroupChatId) {
                        try {
                            const sendOptions = {
                                parse_mode: "HTML",
                                reply_markup: keyboard,
                            };
                            if (config_1.config.approvalTopicId) {
                                sendOptions.message_thread_id = config_1.config.approvalTopicId;
                            }
                            const targetAdminGroupId = Number(adminGroupChatId);
                            const result = await (0, rateLimit_1.sendMessageRateLimited)(telegram, targetAdminGroupId, notificationMessage, sendOptions);
                            await (0, approvalService_1.updateApprovalNotificationMessageId)(approval.id, result.message_id);
                            // Track in topic messages
                            if (config_1.config.approvalTopicId && config_1.config.adminGroupChatId) {
                                await (0, db_1.saveTopicMessage)(result.message_id, Number(config_1.config.adminGroupChatId), config_1.config.approvalTopicId, "approval");
                            }
                            sent = true;
                        }
                        catch (adminGroupError) {
                            logger_1.logger.error(`Failed to send approval #${approval.id} to admin group`, {
                                error: adminGroupError instanceof Error ? adminGroupError.message : adminGroupError,
                            });
                        }
                    }
                    else {
                        logger_1.logger.warn(`Cannot send approval notification to admin group - adminGroupChatId not configured`);
                    }
                }
                // Send to admin private chats if routing includes private_topics
                if (approvalRouting === "private_topics" || approvalRouting === "both") {
                    await (0, notificationRouting_1.sendNotificationToStaffPrivateChats)(telegram, notificationMessage, { notificationType: "approval", reply_markup: keyboard, trackingEntityId: approval.id });
                    sent = true;
                }
                if (!sent) {
                    logger_1.logger.warn(`Approval #${approval.id} not sent anywhere - routing=${approvalRouting}, no admin group configured`);
                    failedCount++;
                    failedApprovals.push(`Approval #${approval.id} (no valid routing target)`);
                    continue;
                }
                successCount++;
                logger_1.logger.info(`Recreated approval notification for approval ${approval.id} (user: ${approvalUser.alias})`);
            }
            catch (error) {
                logger_1.logger.error("Error recreating approval notification", {
                    approvalId: approval.id,
                    error: error instanceof Error ? error.message : error,
                });
                failedCount++;
                failedApprovals.push(`Approval #${approval.id}`);
            }
        }
        let message = `✅ <b>Approval Notifications Recreated</b>\n\n`;
        message += `✅ Successfully recreated: ${successCount}\n`;
        if (failedCount > 0) {
            message += `❌ Failed: ${failedCount}\n\n`;
            if (failedApprovals.length > 0) {
                message += `<b>Failed approvals:</b>\n`;
                failedApprovals.forEach((approval) => {
                    message += `• ${(0, telegram_1.escapeHtml)(approval)}\n`;
                });
            }
        }
        await telegram.sendMessage(data.adminChatId, message, {
            parse_mode: "HTML",
        });
        await (0, auditLog_1.auditAdminAction)(data.adminAlias, "Recreated Approval Notifications", `Recreated ${successCount} approval notification${successCount !== 1 ? "s" : ""}`);
        logger_1.logger.info(`Recreated ${successCount} approval notifications by admin ${data.adminAlias}`);
    }
    catch (error) {
        logger_1.logger.error("Error in recreateApprovals operation", { error });
        try {
            await telegram.sendMessage(data.adminChatId, "❌ An error occurred while recreating approvals.", { parse_mode: "HTML" });
        }
        catch (sendError) {
            logger_1.logger.error("Failed to send error message to admin", { sendError });
        }
        throw error;
    }
}
