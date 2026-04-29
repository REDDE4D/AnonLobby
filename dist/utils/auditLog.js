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
exports.setAuditBotInstance = setAuditBotInstance;
exports.sendAuditLog = sendAuditLog;
exports.auditUserAction = auditUserAction;
exports.auditModAction = auditModAction;
exports.auditAdminAction = auditAdminAction;
exports.auditSystemEvent = auditSystemEvent;
exports.auditApprovalAction = auditApprovalAction;
exports.sendBotLog = sendBotLog;
exports.logBotStartup = logBotStartup;
exports.logBotShutdown = logBotShutdown;
exports.logScheduledJob = logScheduledJob;
exports.logQuotaEnforcement = logQuotaEnforcement;
exports.logCriticalError = logCriticalError;
exports.sendPurchaseLog = sendPurchaseLog;
exports.logPurchaseInvoice = logPurchaseInvoice;
exports.logPurchaseComplete = logPurchaseComplete;
exports.logPurchaseFailure = logPurchaseFailure;
exports.logVoucherGenerated = logVoucherGenerated;
exports.logVoucherRedeemed = logVoucherRedeemed;
exports.logVoucherRevoked = logVoucherRevoked;
const config_1 = require("./config");
const logger_1 = require("./logger");
const settingsManager_1 = require("./settingsManager");
const notificationRouting_1 = require("./notificationRouting");
let botInstance = null;
/**
 * Get the project root directory (working directory)
 */
const projectRoot = process.cwd();
/**
 * Replace absolute paths with relative paths in a string
 */
function stripAbsolutePaths(str) {
    if (typeof str !== "string")
        return str;
    return str.replace(new RegExp(projectRoot, "g"), ".");
}
/**
 * Recursively strip absolute paths from an object
 */
function stripAbsolutePathsFromObject(obj) {
    const result = {};
    for (const [key, value] of Object.entries(obj)) {
        if (typeof value === "string") {
            result[key] = stripAbsolutePaths(value);
        }
        else if (value && typeof value === "object" && !Array.isArray(value)) {
            result[key] = stripAbsolutePathsFromObject(value);
        }
        else {
            result[key] = value;
        }
    }
    return result;
}
/**
 * Set the bot instance for audit logging
 */
function setAuditBotInstance(bot) {
    botInstance = bot;
}
/**
 * Send audit log to admin/mod channel
 */
async function sendAuditLog(message, context) {
    try {
        if (!botInstance) {
            logger_1.logger.warn("Audit log: Bot instance not set, logging to console only");
            logger_1.logger.info(`AUDIT: ${message}`, context);
            return;
        }
        const now = new Date();
        const timestamp = now.toISOString().replace("T", " ").substring(0, 19) + " UTC";
        let auditMessage = `🔍 <b>AUDIT LOG</b>\n` +
            `⏰ ${timestamp}\n\n` +
            message;
        if (context && Object.keys(context).length > 0) {
            auditMessage += `\n\n<b>📋 Details</b>`;
            for (const [key, value] of Object.entries(context)) {
                auditMessage += `\n• ${key}: <code>${value}</code>`;
            }
        }
        // Determine routing: admin_group (default), private_topics, or both
        const auditRouting = settingsManager_1.settingsManager.getTopicsEnabled()
            ? settingsManager_1.settingsManager.getTopicsAuditRouting()
            : "admin_group";
        // Send to admin group unless routing is private_topics only
        if (config_1.config.adminGroupChatId && (auditRouting === "admin_group" || auditRouting === "both")) {
            const sendOptions = { parse_mode: "HTML" };
            // If using a forum/topics group, specify the audit log topic ID
            if (config_1.config.auditLogTopicId) {
                sendOptions.message_thread_id = config_1.config.auditLogTopicId;
            }
            const sentMessage = await botInstance.api.sendMessage(config_1.config.adminGroupChatId, auditMessage, sendOptions);
            // Track the message for cleanup
            if (config_1.config.auditLogTopicId) {
                const { saveTopicMessage } = await Promise.resolve().then(() => __importStar(require("../db/index")));
                await saveTopicMessage(sentMessage.message_id, parseInt(config_1.config.adminGroupChatId, 10), config_1.config.auditLogTopicId, "audit");
            }
        }
        logger_1.logger.info(`AUDIT: ${message}`, context);
        // Send to admin private chats if routing includes private_topics
        if (auditRouting === "private_topics" || auditRouting === "both") {
            (0, notificationRouting_1.sendNotificationToStaffPrivateChats)(botInstance.api, auditMessage, { notificationType: "audit" }).catch((err) => {
                logger_1.logger.error("Failed to send audit log to private chats", {
                    error: err,
                });
            });
        }
    }
    catch (error) {
        logger_1.logger.error("Failed to send audit log", { error, message, context });
    }
}
/**
 * Log user action to audit channel
 */
async function auditUserAction(alias, userId, action, details) {
    const message = `👤 <b>USER ACTION</b>\n\n` +
        `<b>User:</b> ${alias} <code>(ID: ${userId})</code>\n` +
        `<b>Action:</b> ${action}` +
        (details ? `\n<b>Details:</b> <i>${details}</i>` : "");
    await sendAuditLog(message);
}
/**
 * Log moderation action to audit channel
 */
async function auditModAction(modAlias, targetAlias, action, reason, targetUserId) {
    const now = new Date();
    const timestamp = now.toISOString().replace("T", " ").substring(0, 19) + " UTC";
    // Determine action icon based on action type
    const actionIcons = {
        warn: "⚠️",
        warned: "⚠️",
        warning: "⚠️",
        kick: "👢",
        kicked: "👢",
        ban: "🔨",
        banned: "🔨",
        unban: "✅",
        unbanned: "✅",
        delete: "🗑️",
        deleted: "🗑️",
        mute: "🔇",
        muted: "🔇",
        unmute: "🔊",
        unmuted: "🔊",
    };
    const actionLower = action.toLowerCase();
    const actionIcon = Object.keys(actionIcons).find(key => actionLower.includes(key))
        ? actionIcons[Object.keys(actionIcons).find(key => actionLower.includes(key))]
        : "⚖️";
    const message = `${actionIcon} <b>MODERATION ACTION</b>\n\n` +
        `<b>👤 Target:</b> <code>${targetAlias}</code>` +
        `${targetUserId ? ` <code>(ID: ${targetUserId})</code>` : ""}\n` +
        `<b>🛡️ Moderator:</b> ${modAlias}\n` +
        `<b>⚖️ Action:</b> ${actionIcon} ${action.toUpperCase()}` +
        `${reason ? `\n<b>📝 Reason:</b> <i>${reason}</i>` : ""}\n` +
        `<b>⏰ Time:</b> ${timestamp}`;
    await sendAuditLog(message);
}
/**
 * Log admin action to audit channel
 */
async function auditAdminAction(adminAlias, action, details) {
    const message = `🔧 <b>ADMIN ACTION</b>\n\n` +
        `<b>Admin:</b> ${adminAlias}\n` +
        `<b>Action:</b> ${action}` +
        (details ? `\n<b>Details:</b> <i>${details}</i>` : "");
    await sendAuditLog(message);
}
/**
 * Log system event to audit channel
 */
async function auditSystemEvent(event, details) {
    const message = `⚙️ <b>SYSTEM EVENT</b>\n\n` +
        `<b>Event:</b> ${event}` +
        (details ? `\n<b>Details:</b> <i>${details}</i>` : "");
    await sendAuditLog(message);
}
/**
 * Log approval action to audit channel
 */
async function auditApprovalAction(adminAlias, userId, action, userAlias, userTelegramId) {
    const icon = action === "approved" ? "✅" : "❌";
    const actionText = action === "approved" ? "APPROVED" : "REJECTED";
    const now = new Date();
    const timestamp = now.toISOString().replace("T", " ").substring(0, 19) + " UTC";
    let message = `${icon} <b>USER ${actionText}</b>\n\n` +
        `<b>User:</b> ${userAlias || "Not set"} <code>(ID: ${userId})</code>\n` +
        `<b>Telegram ID:</b> <code>${userTelegramId || "Unknown"}</code>\n` +
        `<b>Admin:</b> ${adminAlias}\n` +
        `<b>Time:</b> ${timestamp}\n\n`;
    if (action === "approved") {
        message += `<i>✓ User can now participate in lobby</i>`;
    }
    else {
        message += `<i>✗ User remains blocked from lobby</i>`;
    }
    await sendAuditLog(message);
}
/**
 * Send operational bot log to admin group (bot log topic)
 * This is separate from audit logs - used for bot operations, cron jobs, stats, etc.
 */
async function sendBotLog(message, context) {
    try {
        if (!botInstance) {
            logger_1.logger.warn("Bot log: Bot instance not set, logging to console only");
            logger_1.logger.info(`BOT_LOG: ${message}`, context);
            return;
        }
        const now = new Date();
        const timestamp = now.toISOString().replace("T", " ").substring(0, 19) + " UTC";
        // Strip absolute paths from message
        const cleanedMessage = stripAbsolutePaths(message);
        let logMessage = `🤖 <b>BOT LOG</b>\n` +
            `⏰ ${timestamp}\n\n` +
            cleanedMessage;
        if (context && Object.keys(context).length > 0) {
            // Strip absolute paths from context
            const cleanedContext = stripAbsolutePathsFromObject(context);
            logMessage += `\n\n<b>📋 Details</b>`;
            for (const [key, value] of Object.entries(cleanedContext)) {
                logMessage += `\n• ${key}: <code>${value}</code>`;
            }
        }
        // Determine routing: admin_group (default), private_topics, or both
        const botlogRouting = settingsManager_1.settingsManager.getTopicsEnabled()
            ? settingsManager_1.settingsManager.getTopicsBotlogRouting()
            : "admin_group";
        // Send to admin group unless routing is private_topics only
        if (config_1.config.adminGroupChatId && config_1.config.botLogTopicId && (botlogRouting === "admin_group" || botlogRouting === "both")) {
            const sendOptions = {
                parse_mode: "HTML",
                message_thread_id: config_1.config.botLogTopicId,
            };
            const sentMessage = await botInstance.api.sendMessage(config_1.config.adminGroupChatId, logMessage, sendOptions);
            // Track the message for cleanup
            const { saveTopicMessage } = await Promise.resolve().then(() => __importStar(require("../db/index")));
            await saveTopicMessage(sentMessage.message_id, parseInt(config_1.config.adminGroupChatId, 10), config_1.config.botLogTopicId, "bot_log");
        }
        logger_1.logger.info(`BOT_LOG: ${message}`, context);
        // Send to staff private chats if routing includes private_topics
        if (botlogRouting === "private_topics" || botlogRouting === "both") {
            (0, notificationRouting_1.sendNotificationToStaffPrivateChats)(botInstance.api, logMessage, { notificationType: "botlog" }).catch((err) => {
                logger_1.logger.error("Failed to send bot log to private chats", {
                    error: err,
                });
            });
        }
    }
    catch (error) {
        logger_1.logger.error("Failed to send bot log", { error, message, context });
    }
}
/**
 * Log bot startup
 */
async function logBotStartup(version) {
    const message = `🚀 <b>BOT STARTED</b>\n\n` +
        `<b>Status:</b> ✅ Online and Ready\n` +
        (version ? `<b>Version:</b> <code>${version}</code>\n` : "") +
        `<b>Environment:</b> <code>${config_1.config.nodeEnv}</code>\n` +
        `<b>Lobby:</b> ${config_1.config.lobbyName}`;
    await sendBotLog(message);
}
/**
 * Log bot shutdown
 */
async function logBotShutdown(reason) {
    const message = `🔄 <b>BOT RESTARTING</b>\n\n` +
        `<b>Reason:</b> <i>${reason || "Normal shutdown"}</i>`;
    await sendBotLog(message);
}
/**
 * Log scheduled job execution
 */
async function logScheduledJob(jobName, status, details) {
    const icons = {
        started: "▶️",
        completed: "✅",
        failed: "❌",
    };
    const statusText = {
        started: "Started",
        completed: "Completed Successfully",
        failed: "Failed",
    };
    const message = `⏱️ <b>SCHEDULED JOB</b>\n\n` +
        `<b>Job:</b> ${jobName}\n` +
        `<b>Status:</b> ${icons[status]} ${statusText[status]}` +
        (details ? `\n<b>Details:</b> <i>${details}</i>` : "");
    await sendBotLog(message);
}
/**
 * Log quota enforcement results
 */
async function logQuotaEnforcement(deletedCount, weeklyFailures, initialFailures, incompleteCount) {
    let message = `⏰ <b>QUOTA ENFORCEMENT</b>\n\n` +
        `<b>Status:</b> ✅ Completed\n` +
        `<b>Users Removed:</b> ${deletedCount}`;
    // Add breakdown if there are any deletions
    if (deletedCount > 0) {
        message += `\n\n<b>📊 Breakdown:</b>`;
        if (weeklyFailures && weeklyFailures.length > 0) {
            message += `\n• <b>Weekly Quota Failures:</b> ${weeklyFailures.length}`;
            weeklyFailures.forEach((user) => {
                message += `\n  └ ${user.alias || 'Unknown'} <code>(ID: ${user.telegram_id})</code>`;
            });
        }
        if (initialFailures && initialFailures.length > 0) {
            message += `\n• <b>Initial Quota Failures:</b> ${initialFailures.length}`;
            initialFailures.forEach((user) => {
                message += `\n  └ ${user.alias || 'Unknown'} <code>(ID: ${user.telegram_id})</code>`;
            });
        }
        if (incompleteCount && incompleteCount > 0) {
            message += `\n• <b>Incomplete Users:</b> ${incompleteCount} (never started approval)`;
        }
    }
    else {
        message += `\n\n<i>No users removed - all active users met their quotas.</i>`;
    }
    await sendBotLog(message);
}
/**
 * Log critical errors to bot log topic
 */
async function logCriticalError(errorMessage, context) {
    // Strip absolute paths from error message
    const cleanedErrorMessage = stripAbsolutePaths(errorMessage);
    const message = `🚨 <b>CRITICAL ERROR</b>\n\n` +
        `<i>${cleanedErrorMessage}</i>`;
    await sendBotLog(message, context);
}
/**
 * Send purchase log to admin group (purchase topic)
 * Used for tracking archive purchases and transactions
 */
async function sendPurchaseLog(message, context) {
    try {
        if (!botInstance) {
            logger_1.logger.warn("Purchase log: Bot instance not set, logging to console only");
            logger_1.logger.info(`PURCHASE_LOG: ${message}`, context);
            return;
        }
        // Only send to Telegram if PURCHASE_TOPIC_ID is configured
        if (!config_1.config.purchaseTopicId) {
            logger_1.logger.debug("Purchase topic not configured, skipping Telegram notification");
            logger_1.logger.info(`PURCHASE_LOG: ${message}`, context);
            return;
        }
        const now = new Date();
        const timestamp = now.toISOString().replace("T", " ").substring(0, 19) + " UTC";
        let logMessage = `💰 <b>PURCHASE LOG</b>\n` +
            `⏰ ${timestamp}\n\n` +
            message;
        if (context && Object.keys(context).length > 0) {
            logMessage += `\n\n<b>📋 Details</b>`;
            for (const [key, value] of Object.entries(context)) {
                logMessage += `\n• ${key}: <code>${value}</code>`;
            }
        }
        const sendOptions = {
            parse_mode: "HTML",
            message_thread_id: config_1.config.purchaseTopicId,
        };
        if (config_1.config.adminGroupChatId) {
            const sentMessage = await botInstance.api.sendMessage(config_1.config.adminGroupChatId, logMessage, sendOptions);
            // Track the message for cleanup
            if (config_1.config.purchaseTopicId) {
                const { saveTopicMessage } = await Promise.resolve().then(() => __importStar(require("../db/index")));
                await saveTopicMessage(sentMessage.message_id, parseInt(config_1.config.adminGroupChatId, 10), config_1.config.purchaseTopicId, "purchase_log");
            }
        }
        logger_1.logger.info(`PURCHASE_LOG: ${message}`, context);
    }
    catch (error) {
        logger_1.logger.error("Failed to send purchase log", { error, message, context });
    }
}
/**
 * Log when an invoice is created and sent
 */
async function logPurchaseInvoice(userAlias, userId, purchaseType, totalStars, fileCounts) {
    let message = `📄 <b>INVOICE CREATED</b>\n\n` +
        `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
        `<b>Type:</b> ${purchaseType}\n` +
        `<b>Amount:</b> ${totalStars} ⭐`;
    if (fileCounts && Object.keys(fileCounts).length > 0) {
        message += `\n\n<b>📦 Files:</b>`;
        for (const [type, count] of Object.entries(fileCounts)) {
            message += `\n• ${type}: ${count}`;
        }
    }
    await sendPurchaseLog(message);
}
/**
 * Log when a payment is successfully completed
 */
async function logPurchaseComplete(userAlias, userId, purchaseType, totalStars, chargeId, filesDelivered, failedFiles) {
    const message = `✅ <b>PURCHASE COMPLETED</b>\n\n` +
        `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
        `<b>Type:</b> ${purchaseType}\n` +
        `<b>Amount:</b> ${totalStars} ⭐\n` +
        `<b>Charge ID:</b> <code>${chargeId}</code>\n\n` +
        `<b>📦 Delivery:</b>\n` +
        `• Successful: ${filesDelivered}\n` +
        `• Failed: ${failedFiles}`;
    await sendPurchaseLog(message);
}
/**
 * Log when a payment fails or is rejected
 */
async function logPurchaseFailure(userAlias, userId, purchaseType, reason) {
    const message = `❌ <b>PURCHASE FAILED</b>\n\n` +
        `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
        `<b>Type:</b> ${purchaseType}\n` +
        `<b>Reason:</b> <i>${reason}</i>`;
    await sendPurchaseLog(message);
}
/**
 * Log when vouchers are generated
 */
async function logVoucherGenerated(adminAlias, adminId, count, expiresInDays, codes) {
    let message = `🎟️ <b>VOUCHERS GENERATED</b>\n\n` +
        `<b>Admin:</b> ${adminAlias} <code>(ID: ${adminId})</code>\n` +
        `<b>Count:</b> ${count}\n` +
        `<b>Expires:</b> ${expiresInDays ? `${expiresInDays} day${expiresInDays > 1 ? "s" : ""}` : "Never"}\n\n` +
        `<b>Codes:</b>`;
    for (const code of codes) {
        message += `\n<code>${code}</code>`;
    }
    await sendPurchaseLog(message);
}
/**
 * Log when a voucher is redeemed
 */
async function logVoucherRedeemed(userAlias, userId, voucherCode, purchaseType, filesDelivered) {
    const message = `✅ <b>VOUCHER REDEEMED</b>\n\n` +
        `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
        `<b>Code:</b> <code>${voucherCode}</code>\n` +
        `<b>Type:</b> ${purchaseType}\n` +
        `<b>Files Delivered:</b> ${filesDelivered}`;
    await sendPurchaseLog(message);
}
/**
 * Log when a voucher is revoked
 */
async function logVoucherRevoked(adminAlias, adminId, voucherCode) {
    const message = `❌ <b>VOUCHER REVOKED</b>\n\n` +
        `<b>Admin:</b> ${adminAlias} <code>(ID: ${adminId})</code>\n` +
        `<b>Code:</b> <code>${voucherCode}</code>`;
    await sendPurchaseLog(message);
}
