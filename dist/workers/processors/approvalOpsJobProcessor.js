"use strict";
/**
 * Approval Operations Job Processor
 *
 * Processes approval operation jobs enqueued by the main bot.
 * This allows approval notifications with Telegram info fetching
 * to run in the background without blocking the main bot process.
 *
 * Supported operations:
 * - sendApprovalNotification: Create approval record and send notification
 */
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
exports.processApprovalOpsJob = processApprovalOpsJob;
const botClient_1 = require("../shared/botClient");
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const telegram_1 = require("../../utils/telegram");
const config_1 = require("../../utils/config");
const notificationFormatting_1 = require("../../utils/notificationFormatting");
const settingsManager_1 = require("../../utils/settingsManager");
const notificationRouting_1 = require("../../utils/notificationRouting");
/**
 * Process an approval operation job
 *
 * @param job - BullMQ job containing ApprovalOpsJobData
 */
async function processApprovalOpsJob(job) {
    const data = job.data;
    logger_1.logger.info(`[WORKER] Processing approval ops job ${job.id} for user ${data.userAlias} (${data.userId}), operation: ${data.operation}`);
    try {
        switch (data.operation) {
            case "sendApprovalNotification":
                await processSendApprovalNotificationOperation(job);
                break;
            default:
                throw new Error(`Unknown approval operation: ${data.operation}`);
        }
        logger_1.logger.info(`[WORKER] Successfully completed approval ops job ${job.id} for user ${data.userAlias}`);
    }
    catch (error) {
        (0, logger_1.logError)(error, {
            jobId: job.id,
            userId: data.userId,
            operation: data.operation,
        });
        // Log critical error to bot log topic for admin visibility
        await (0, auditLog_1.logCriticalError)(`Worker failed to process approval operation ${data.operation} for user ${data.userAlias}`, {
            jobId: job.id,
            userId: data.userId,
            userAlias: data.userAlias,
            operation: data.operation,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
        }).catch((logErr) => {
            logger_1.logger.error("[WORKER] Failed to log approval ops error to botlog", {
                logErr,
            });
        });
        // Re-throw to trigger BullMQ retry
        throw error;
    }
}
/**
 * Process send approval notification operation
 * Fetches Telegram info, creates approval record, and sends notification
 */
async function processSendApprovalNotificationOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    try {
        logger_1.logger.info(`Processing approval notification for user ${data.userAlias} (${data.userId})`);
        // Fetch Telegram account info
        const { fetchTelegramAccountInfo } = await Promise.resolve().then(() => __importStar(require("../../bot/services/telegramInfoService")));
        const telegramInfo = await fetchTelegramAccountInfo(telegram, data.userTelegramId, new Date(data.userCreatedAt));
        logger_1.logger.debug(`Fetched Telegram info for user ${data.userId}`, {
            telegramInfo,
        });
        // Get introduction text if applicable
        let introText = data.introductionText;
        if (!introText && (data.approvalMode === "text" || data.approvalMode === "hybrid")) {
            const { getUserIntroduction } = await Promise.resolve().then(() => __importStar(require("../../bot/services/introductionService")));
            const intro = await getUserIntroduction(data.userId);
            introText = intro?.introduction_text;
        }
        // Create enhanced approval record
        const { createPendingApprovalEnhanced } = await Promise.resolve().then(() => __importStar(require("../../bot/services/approvalService")));
        const approval = await createPendingApprovalEnhanced({
            userId: data.userId,
            messageIds: data.messageIds || [],
            approvalMode: data.approvalMode,
            introductionText: introText,
            telegramAccountAgeDays: telegramInfo.accountAgeDays,
            telegramUsername: telegramInfo.username,
            telegramIsPremium: telegramInfo.isPremium,
            telegramLanguageCode: telegramInfo.languageCode,
        });
        // If approval already exists, skip notification
        if (!approval) {
            logger_1.logger.info(`Duplicate approval prevented for user ${data.userId} - skipping notification`);
            return;
        }
        logger_1.logger.info(`Created approval record #${approval.id} for user ${data.userId}`);
        // Build notification message
        const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
        let notificationMessage = `${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.APPROVAL_REQUEST.emoji, notificationFormatting_1.NotificationTypes.APPROVAL_REQUEST.title)}\n\n`;
        notificationMessage += `${notificationFormatting_1.FieldEmojis.user} <b>User:</b> ${(0, telegram_1.escapeHtml)(data.userAlias)} <code>(ID: ${data.userId})</code>\n`;
        notificationMessage += `${notificationFormatting_1.FieldEmojis.alias} <b>Telegram ID:</b> <code>${data.userTelegramId}</code>\n`;
        // Telegram account info section
        if (telegramInfo.username || telegramInfo.isPremium || telegramInfo.accountAgeDays !== undefined || telegramInfo.languageCode) {
            notificationMessage += `\n<b>Account Info:</b>\n`;
            const infoParts = [];
            if (telegramInfo.username) {
                infoParts.push(`@${telegramInfo.username}`);
            }
            if (telegramInfo.isPremium) {
                infoParts.push(`⭐ Premium`);
            }
            if (telegramInfo.accountAgeDays !== undefined) {
                infoParts.push(`~${telegramInfo.accountAgeDays} days old`);
            }
            if (telegramInfo.languageCode) {
                infoParts.push(`Lang: ${telegramInfo.languageCode}`);
            }
            notificationMessage += `${infoParts.join(" • ")}\n`;
        }
        // Mode badge
        const modeBadges = {
            media: "📸",
            text: "✍️",
            instant: "⚡",
            hybrid: "🔀",
        };
        const modeBadge = modeBadges[data.approvalMode] || "❓";
        notificationMessage += `\n<b>Mode:</b> ${modeBadge} ${data.approvalMode.charAt(0).toUpperCase() + data.approvalMode.slice(1)}`;
        // Add media count for media/hybrid modes
        if ((data.approvalMode === "media" || data.approvalMode === "hybrid") && data.messageIds && data.messageIds.length > 0) {
            notificationMessage += ` (${data.messageIds.length} media items)`;
        }
        notificationMessage += `\n${notificationFormatting_1.FieldEmojis.timestamp} <b>Submitted:</b> ${timestamp}\n`;
        notificationMessage += `<b>Approval ID:</b> <code>#${approval.id}</code>\n`;
        // Introduction preview for text/hybrid modes
        if (introText) {
            const previewLength = 200;
            const preview = introText.length > previewLength
                ? introText.substring(0, previewLength) + "..."
                : introText;
            notificationMessage += `\n<b>Introduction:</b>\n<i>${(0, telegram_1.escapeHtml)(preview)}</i>\n`;
        }
        notificationMessage += `\n${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.review, 'Review submissions and approve or reject below.')}`;
        // Create keyboard
        const { createApprovalKeyboard } = await Promise.resolve().then(() => __importStar(require("../../utils/telegram")));
        const keyboard = createApprovalKeyboard(data.userId, approval.id.toString());
        // Determine routing: admin_group (default), private_topics, or both
        const approvalRouting = settingsManager_1.settingsManager.getTopicsEnabled()
            ? settingsManager_1.settingsManager.getTopicsApprovalRouting()
            : "admin_group";
        // Send notification to admin group unless routing is private_topics only
        if (approvalRouting === "admin_group" || approvalRouting === "both") {
            if (config_1.config.adminGroupChatId) {
                const sendOptions = {
                    parse_mode: "HTML",
                    reply_markup: keyboard,
                };
                if (config_1.config.approvalTopicId) {
                    sendOptions.message_thread_id = config_1.config.approvalTopicId;
                }
                const result = await telegram.sendMessage(Number(config_1.config.adminGroupChatId), notificationMessage, sendOptions);
                // Update approval with notification message ID
                const { updateApprovalNotificationMessageId } = await Promise.resolve().then(() => __importStar(require("../../bot/services/approvalService")));
                await updateApprovalNotificationMessageId(approval.id, result.message_id);
                // Track in topic messages if applicable
                if (config_1.config.approvalTopicId) {
                    const { saveTopicMessage } = await Promise.resolve().then(() => __importStar(require("../../db")));
                    await saveTopicMessage(result.message_id, Number(config_1.config.adminGroupChatId), config_1.config.approvalTopicId, "approval");
                }
                logger_1.logger.info(`Sent approval notification for user ${data.userAlias} (approval #${approval.id})`);
            }
            else {
                logger_1.logger.warn(`Cannot send approval notification to admin group - adminGroupChatId not configured`);
            }
        }
        // Send to admin private chats if routing includes private_topics
        if (approvalRouting === "private_topics" || approvalRouting === "both") {
            (0, notificationRouting_1.sendNotificationToStaffPrivateChats)(telegram, notificationMessage, { notificationType: "approval", reply_markup: keyboard, trackingEntityId: approval.id }).catch((err) => {
                logger_1.logger.error("Failed to send approval notification to private chats", {
                    error: err,
                });
            });
        }
    }
    catch (error) {
        logger_1.logger.error("Error sending approval notification", {
            userId: data.userId,
            error: error instanceof Error ? error.message : error,
        });
        throw error;
    }
}
