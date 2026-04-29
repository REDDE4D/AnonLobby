"use strict";
/**
 * Backup Invite Processor
 * Sends one-time backup group invite to users reaching configured reputation threshold
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processBackupInviteOperation = processBackupInviteOperation;
const botClient_1 = require("../shared/botClient");
const logger_1 = require("../../utils/logger");
const auditLog_1 = require("../../utils/auditLog");
const rateLimit_1 = require("../../bot/services/rateLimit");
const backupInviteService_1 = require("../../bot/services/backupInviteService");
/**
 * Process backup invite operation
 * Generates invite link, sends message, pins it, marks as sent
 */
async function processBackupInviteOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    try {
        // Double-check user hasn't received invite (race condition guard)
        const shouldSend = await (0, backupInviteService_1.shouldSendBackupInvite)(data.userId);
        if (!shouldSend) {
            logger_1.logger.info(`User ${data.userAlias} already received backup invite (race condition)`);
            return;
        }
        // Generate invite link
        const inviteLink = await (0, backupInviteService_1.generateBackupInviteLink)(telegram);
        const expireTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
        // Format message
        const message = `🎉 <b>Congratulations on reaching Silver rank!</b>\n\n` +
            `You've earned access to our <b>exclusive backup group</b>!\n\n` +
            `This is a one-time invite link that expires in 24 hours:\n` +
            `${inviteLink}\n\n` +
            `<b>What is the backup group?</b>\n` +
            `A secure alternative chat in case the main lobby has issues. All Silver+ ranked members have access.\n\n` +
            `<b>Note:</b> This link can only be used once and expires on ${expireTime.toLocaleString()}.`;
        // Send message to user
        const sentMessage = await (0, rateLimit_1.sendMessageRateLimited)(telegram, data.userTelegramId, message, { parse_mode: "HTML" });
        // Try to pin the message (non-critical)
        try {
            await telegram.pinChatMessage(data.userTelegramId, sentMessage.message_id, {
                disable_notification: true,
            });
        }
        catch (pinError) {
            logger_1.logger.warn(`Could not pin backup invite for user ${data.userAlias}`, { pinError });
        }
        // Mark as sent in database (idempotent)
        await (0, backupInviteService_1.markBackupInviteSent)(data.userId);
        // Send admin notification
        await (0, auditLog_1.auditAdminAction)("System", "Backup Invite Sent", `User: ${data.userAlias}\nReputation: ${data.userReputation}\nExpires: ${expireTime.toLocaleString()}`);
        logger_1.logger.info(`Backup invite sent to ${data.userAlias} (rep: ${data.userReputation})`);
    }
    catch (error) {
        // Check if user blocked bot
        if (error?.response?.error_code === 403) {
            logger_1.logger.info(`User ${data.userAlias} blocked bot, marking invite as sent`);
            await (0, backupInviteService_1.markBackupInviteSent)(data.userId);
            return;
        }
        // Check if invite generation failed
        if (error?.message?.includes("BACKUP_GROUP_CHAT_ID")) {
            logger_1.logger.error(`Backup group not configured or inaccessible`, { error });
            await (0, auditLog_1.auditAdminAction)("System", "Backup Invite Error", `Failed to send invite to ${data.userAlias}: ${error.message}`);
            throw error; // Retry via BullMQ
        }
        // Other errors
        logger_1.logger.error(`Failed to send backup invite to ${data.userAlias}`, { error });
        throw error; // Retry via BullMQ
    }
}
