"use strict";
/**
 * Maintenance Service
 *
 * Handles maintenance mode operations including:
 * - Starting/ending maintenance mode
 * - Broadcasting notifications to all users
 * - Updating notification messages with remaining time
 * - Extending/reducing maintenance duration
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
exports.setMaintenanceTelegramInstance = setMaintenanceTelegramInstance;
exports.startMaintenance = startMaintenance;
exports.endMaintenance = endMaintenance;
exports.notifyAllUsers = notifyAllUsers;
exports.updateMaintenanceMessages = updateMaintenanceMessages;
exports.extendMaintenance = extendMaintenance;
exports.reduceMaintenance = reduceMaintenance;
exports.updateMaintenanceReason = updateMaintenanceReason;
exports.getMaintenanceStatus = getMaintenanceStatus;
const db_1 = require("../../db");
const settingsService_1 = require("./settingsService");
const settingsManager_1 = require("../../utils/settingsManager");
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const time_1 = require("../../utils/time");
// Constants
const NOTIFICATION_BATCH_SIZE = 50;
const NOTIFICATION_BATCH_DELAY_MS = 100;
// Store Telegram instance for notifications
let telegramInstance = null;
/**
 * Set the Telegram instance for sending notifications
 */
function setMaintenanceTelegramInstance(telegram) {
    telegramInstance = telegram;
}
/**
 * Format maintenance message for users
 */
function formatMaintenanceMessage(reason, endTime, isUpdate = false) {
    let message = "🛠️ <b>Maintenance Mode Active</b>\n\n";
    message += `${reason || "System maintenance in progress."}\n\n`;
    if (endTime) {
        const remaining = Math.max(0, endTime.getTime() - Date.now());
        const minutes = Math.ceil(remaining / 60000);
        if (minutes > 0) {
            if (minutes >= 60) {
                const hours = Math.floor(minutes / 60);
                const mins = minutes % 60;
                message += `⏱️ Expected duration: ${hours}h ${mins}m\n`;
            }
            else {
                message += `⏱️ Expected duration: ${minutes} minute${minutes !== 1 ? "s" : ""}\n`;
            }
            message += `🕐 Expected end: ${endTime.toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
                hour12: true,
            })}`;
        }
        else {
            message += "⏱️ Maintenance ending soon...";
        }
    }
    else {
        message += "⏱️ Duration: Indefinite";
    }
    message += "\n\n<i>Please try again later.</i>";
    if (isUpdate) {
        message += `\n\n<i>Last updated: ${new Date().toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
        })}</i>`;
    }
    return message;
}
/**
 * Start maintenance mode
 *
 * @param reason - Reason displayed to users
 * @param durationMinutes - Duration in minutes (0 for indefinite)
 * @param adminTelegramId - Telegram ID of admin starting maintenance
 * @param adminAlias - Alias of admin starting maintenance
 * @returns Notification statistics
 */
async function startMaintenance(reason, durationMinutes, adminTelegramId, adminAlias) {
    // Calculate end time
    const endTime = durationMinutes > 0
        ? new Date(Date.now() + durationMinutes * 60000).toISOString()
        : null;
    // Update settings
    await (0, settingsService_1.updateSetting)("maintenance_mode", true, adminTelegramId);
    await (0, settingsService_1.updateSetting)("maintenance_reason", reason, adminTelegramId);
    await (0, settingsService_1.updateSetting)("maintenance_end_time", endTime, adminTelegramId);
    await (0, settingsService_1.updateSetting)("maintenance_message_ids", [], adminTelegramId);
    // Refresh settings cache
    await settingsManager_1.settingsManager.refresh();
    // Log audit event
    const durationStr = durationMinutes > 0 ? `${durationMinutes} minutes` : "indefinite";
    await (0, auditLog_1.auditAdminAction)(adminAlias, "🛠️ Maintenance Mode Started", `Reason: ${reason}\nDuration: ${durationStr}`);
    // Notify all users
    const stats = await notifyAllUsers();
    logger_1.logger.info(`[Maintenance] Started by ${adminAlias}. Duration: ${durationStr}. Notified: ${stats.sent}/${stats.sent + stats.failed} users`);
    return stats;
}
/**
 * End maintenance mode
 *
 * @param adminTelegramId - Telegram ID of admin ending maintenance
 * @param adminAlias - Alias of admin ending maintenance (or "System" for auto-end)
 * @returns Number of users notified
 */
async function endMaintenance(adminTelegramId, adminAlias) {
    // Update settings
    await (0, settingsService_1.updateSetting)("maintenance_mode", false, adminTelegramId);
    await (0, settingsService_1.updateSetting)("maintenance_end_time", null, adminTelegramId);
    await (0, settingsService_1.updateSetting)("maintenance_message_ids", [], adminTelegramId);
    // Refresh settings cache
    await settingsManager_1.settingsManager.refresh();
    // Log audit event
    await (0, auditLog_1.auditAdminAction)(adminAlias, "✅ Maintenance Mode Ended", "Bot is back to normal operation");
    // Send "back online" message to all users
    const notifiedCount = await notifyMaintenanceEnded();
    logger_1.logger.info(`[Maintenance] Ended by ${adminAlias}. Notified ${notifiedCount} users`);
    return notifiedCount;
}
/**
 * Notify all active users about maintenance mode starting
 *
 * @returns Notification statistics
 */
async function notifyAllUsers() {
    if (!telegramInstance) {
        logger_1.logger.error("[Maintenance] Telegram instance not set, cannot notify users");
        return { sent: 0, failed: 0 };
    }
    // Get all active users
    const users = await (0, db_1.queryMany)(`SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL AND is_archived = FALSE`);
    const reason = settingsManager_1.settingsManager.getMaintenanceReason();
    const endTime = settingsManager_1.settingsManager.getMaintenanceEndTime();
    const message = formatMaintenanceMessage(reason, endTime);
    const messageIds = [];
    let sent = 0;
    let failed = 0;
    // Process users in batches
    for (let i = 0; i < users.length; i += NOTIFICATION_BATCH_SIZE) {
        const batch = users.slice(i, i + NOTIFICATION_BATCH_SIZE);
        await Promise.all(batch.map(async (user) => {
            try {
                const sentMsg = await telegramInstance.sendMessage(user.telegram_id, message, { parse_mode: "HTML" });
                messageIds.push({
                    userId: user.id,
                    messageId: sentMsg.message_id,
                });
                sent++;
            }
            catch (error) {
                // User may have blocked bot, account deleted, etc.
                logger_1.logger.debug(`[Maintenance] Failed to notify user ${user.id}`, {
                    error,
                });
                failed++;
            }
        }));
        // Delay between batches to avoid rate limiting
        if (i + NOTIFICATION_BATCH_SIZE < users.length) {
            await (0, time_1.delay)(NOTIFICATION_BATCH_DELAY_MS);
        }
    }
    // Store message IDs for later updates
    // We need to use a direct query since updateSetting requires adminTelegramId
    // and we're storing this for system use
    const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
    await query(`UPDATE bot_settings SET value = $1::jsonb WHERE key = 'maintenance_message_ids'`, [JSON.stringify(messageIds)]);
    // Refresh to pick up the new message IDs
    await settingsManager_1.settingsManager.refresh();
    logger_1.logger.info(`[Maintenance] Notified ${sent} users, ${failed} failed. Stored ${messageIds.length} message IDs for updates`);
    return { sent, failed };
}
/**
 * Update all maintenance notification messages with current time remaining
 *
 * @returns Number of messages successfully updated
 */
async function updateMaintenanceMessages() {
    if (!telegramInstance) {
        logger_1.logger.error("[Maintenance] Telegram instance not set, cannot update messages");
        return 0;
    }
    const messageIds = settingsManager_1.settingsManager.getMaintenanceMessageIds();
    if (messageIds.length === 0) {
        logger_1.logger.debug("[Maintenance] No message IDs to update");
        return 0;
    }
    const reason = settingsManager_1.settingsManager.getMaintenanceReason();
    const endTime = settingsManager_1.settingsManager.getMaintenanceEndTime();
    const message = formatMaintenanceMessage(reason, endTime, true);
    // Get user telegram IDs for editing messages
    const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../db")));
    const userIds = messageIds.map((m) => m.userId);
    const users = await queryMany(`SELECT id, telegram_id FROM users WHERE id = ANY($1)`, [userIds]);
    const userTelegramIdMap = new Map();
    for (const user of users) {
        userTelegramIdMap.set(user.id, user.telegram_id);
    }
    const validMessageIds = [];
    let updated = 0;
    // Process updates in batches
    for (let i = 0; i < messageIds.length; i += NOTIFICATION_BATCH_SIZE) {
        const batch = messageIds.slice(i, i + NOTIFICATION_BATCH_SIZE);
        await Promise.all(batch.map(async (item) => {
            const telegramId = userTelegramIdMap.get(item.userId);
            if (!telegramId) {
                logger_1.logger.debug(`[Maintenance] User ${item.userId} not found, removing from tracking`);
                return;
            }
            try {
                await telegramInstance.editMessageText(telegramId, item.messageId, message, {
                    parse_mode: "HTML",
                });
                validMessageIds.push(item);
                updated++;
            }
            catch (error) {
                // Check if message was deleted or content unchanged
                const errorDesc = error?.response?.description || "";
                if (errorDesc.includes("message is not modified") ||
                    errorDesc.includes("message to edit not found") ||
                    errorDesc.includes("chat not found") ||
                    errorDesc.includes("bot was blocked")) {
                    // Remove from tracking but don't log as error
                    logger_1.logger.debug(`[Maintenance] Message update skipped for user ${item.userId}: ${errorDesc}`);
                }
                else {
                    logger_1.logger.warn(`[Maintenance] Failed to update message for user ${item.userId}`, { error });
                }
            }
        }));
        // Delay between batches
        if (i + NOTIFICATION_BATCH_SIZE < messageIds.length) {
            await (0, time_1.delay)(NOTIFICATION_BATCH_DELAY_MS);
        }
    }
    // Update stored message IDs (remove invalid ones)
    if (validMessageIds.length !== messageIds.length) {
        const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
        await query(`UPDATE bot_settings SET value = $1::jsonb WHERE key = 'maintenance_message_ids'`, [JSON.stringify(validMessageIds)]);
        await settingsManager_1.settingsManager.refresh();
    }
    logger_1.logger.info(`[Maintenance] Updated ${updated}/${messageIds.length} notification messages`);
    return updated;
}
/**
 * Notify all users that maintenance has ended
 *
 * @returns Number of users notified
 */
async function notifyMaintenanceEnded() {
    if (!telegramInstance) {
        logger_1.logger.error("[Maintenance] Telegram instance not set, cannot notify users");
        return 0;
    }
    // Get all active users
    const users = await (0, db_1.queryMany)(`SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL AND is_archived = FALSE`);
    const message = "✅ <b>Maintenance Complete</b>\n\n" +
        "The bot is back online and fully operational.\n\n" +
        "Thank you for your patience!";
    let notified = 0;
    // Process users in batches
    for (let i = 0; i < users.length; i += NOTIFICATION_BATCH_SIZE) {
        const batch = users.slice(i, i + NOTIFICATION_BATCH_SIZE);
        await Promise.all(batch.map(async (user) => {
            try {
                await telegramInstance.sendMessage(user.telegram_id, message, {
                    parse_mode: "HTML",
                });
                notified++;
            }
            catch (error) {
                // User may have blocked bot, etc.
                logger_1.logger.debug(`[Maintenance] Failed to notify user ${user.id} of maintenance end`, { error });
            }
        }));
        // Delay between batches
        if (i + NOTIFICATION_BATCH_SIZE < users.length) {
            await (0, time_1.delay)(NOTIFICATION_BATCH_DELAY_MS);
        }
    }
    return notified;
}
/**
 * Extend maintenance duration
 *
 * @param minutesToAdd - Minutes to add to current end time
 * @param adminTelegramId - Telegram ID of admin extending
 * @param adminAlias - Alias of admin extending
 */
async function extendMaintenance(minutesToAdd, adminTelegramId, adminAlias) {
    const currentEndTime = settingsManager_1.settingsManager.getMaintenanceEndTime();
    let newEndTime;
    if (currentEndTime) {
        newEndTime = new Date(currentEndTime.getTime() + minutesToAdd * 60000);
    }
    else {
        // If currently indefinite, set end time from now
        newEndTime = new Date(Date.now() + minutesToAdd * 60000);
    }
    await (0, settingsService_1.updateSetting)("maintenance_end_time", newEndTime.toISOString(), adminTelegramId);
    await settingsManager_1.settingsManager.refresh();
    await (0, auditLog_1.auditAdminAction)(adminAlias, "🛠️ Maintenance Extended", `Added ${minutesToAdd} minutes. New end time: ${newEndTime.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
    })}`);
    // Update all notification messages
    await updateMaintenanceMessages();
    logger_1.logger.info(`[Maintenance] Extended by ${minutesToAdd} minutes by ${adminAlias}`);
}
/**
 * Reduce maintenance duration
 *
 * @param minutesToSubtract - Minutes to subtract from current end time
 * @param adminTelegramId - Telegram ID of admin reducing
 * @param adminAlias - Alias of admin reducing
 * @returns true if maintenance should auto-end (new end time in past)
 */
async function reduceMaintenance(minutesToSubtract, adminTelegramId, adminAlias) {
    const currentEndTime = settingsManager_1.settingsManager.getMaintenanceEndTime();
    if (!currentEndTime) {
        // Can't reduce indefinite maintenance
        logger_1.logger.warn("[Maintenance] Cannot reduce indefinite maintenance duration");
        return false;
    }
    const newEndTime = new Date(currentEndTime.getTime() - minutesToSubtract * 60000);
    // Check if new end time is in the past
    if (newEndTime.getTime() <= Date.now()) {
        logger_1.logger.info("[Maintenance] Reduced end time is in the past, will auto-end");
        return true;
    }
    await (0, settingsService_1.updateSetting)("maintenance_end_time", newEndTime.toISOString(), adminTelegramId);
    await settingsManager_1.settingsManager.refresh();
    await (0, auditLog_1.auditAdminAction)(adminAlias, "🛠️ Maintenance Reduced", `Reduced by ${minutesToSubtract} minutes. New end time: ${newEndTime.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
    })}`);
    // Update all notification messages
    await updateMaintenanceMessages();
    logger_1.logger.info(`[Maintenance] Reduced by ${minutesToSubtract} minutes by ${adminAlias}`);
    return false;
}
/**
 * Update maintenance reason
 *
 * @param reason - New reason to display
 * @param adminTelegramId - Telegram ID of admin updating
 * @param adminAlias - Alias of admin updating
 */
async function updateMaintenanceReason(reason, adminTelegramId, adminAlias) {
    await (0, settingsService_1.updateSetting)("maintenance_reason", reason, adminTelegramId);
    await settingsManager_1.settingsManager.refresh();
    await (0, auditLog_1.auditAdminAction)(adminAlias, "🛠️ Maintenance Reason Updated", `New reason: ${reason}`);
    // Update all notification messages
    await updateMaintenanceMessages();
    logger_1.logger.info(`[Maintenance] Reason updated by ${adminAlias}: ${reason}`);
}
/**
 * Get current maintenance status
 */
function getMaintenanceStatus() {
    return {
        isActive: settingsManager_1.settingsManager.getMaintenanceMode(),
        reason: settingsManager_1.settingsManager.getMaintenanceReason(),
        endTime: settingsManager_1.settingsManager.getMaintenanceEndTime(),
        messageCount: settingsManager_1.settingsManager.getMaintenanceMessageIds().length,
    };
}
