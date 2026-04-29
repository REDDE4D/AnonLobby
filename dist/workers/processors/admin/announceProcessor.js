"use strict";
/**
 * Announce Processor
 * Sends an announcement message to all active users
 *
 * Uses direct Telegram API calls with simple delays instead of the shared
 * rate limiter queue, which can be saturated by relay traffic and cause
 * announcements to fail with 429 errors.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processAnnounceOperation = processAnnounceOperation;
const botClient_1 = require("../../shared/botClient");
const user_1 = require("../../../bot/services/user");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const progressBar_1 = require("../../../utils/progressBar");
const config_1 = require("../../../utils/config");
const notificationFormatting_1 = require("../../../utils/notificationFormatting");
/**
 * Sanitize user-provided HTML for Telegram's parse_mode: HTML.
 * Preserves allowed Telegram tags (b, i, u, s, code, pre, a) and escapes
 * everything else so stray angle brackets don't cause parse errors.
 *
 * Handles both `<invalid>` (closed tags) and `<16` (unclosed angle brackets).
 */
function sanitizeTelegramHtml(text) {
    const ALLOWED_OPEN = /^<(\/?(b|i|u|s|strong|em|code|pre|a|tg-spoiler|tg-emoji|blockquote)\b[^>]*)>/i;
    let result = "";
    let i = 0;
    while (i < text.length) {
        if (text[i] === "<") {
            const rest = text.substring(i);
            const tagMatch = rest.match(ALLOWED_OPEN);
            if (tagMatch) {
                // Allowed tag — keep it verbatim
                result += tagMatch[0];
                i += tagMatch[0].length;
            }
            else {
                // Not an allowed tag — escape the <
                result += "&lt;";
                i++;
            }
        }
        else {
            result += text[i];
            i++;
        }
    }
    return result;
}
const SEND_DELAY_MS = 50;
const BATCH_PAUSE_MS = 500;
const BATCH_SIZE = 25;
/**
 * Process announce operation
 * Sends an announcement message to all active users
 */
async function processAnnounceOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    if (!data.data?.announcement) {
        throw new Error("Announcement message is required");
    }
    const announcement = data.data.announcement;
    try {
        // Get all active users
        const users = await (0, user_1.getAllUsers)();
        const activeUsers = users.filter((u) => u.alias && !u.is_banned);
        let sentCount = 0;
        let failCount = 0;
        let pinnedCount = 0;
        // Send initial status message (skip if no valid admin chat, e.g. cross-bot dashboard call)
        let statusMsg = null;
        if (data.adminChatId) {
            try {
                statusMsg = await telegram.sendMessage(data.adminChatId, "📢 <b>Sending Announcement...</b>\n\n" +
                    "This may take a moment. Please wait...", { parse_mode: "HTML" });
            }
            catch (error) {
                logger_1.logger.warn("Could not send status message to admin", { adminChatId: data.adminChatId, error });
            }
        }
        // Create formatted announcement (sanitize user text to prevent invalid HTML tags)
        const timestamp = (0, notificationFormatting_1.formatTimestamp)(new Date());
        const safeAnnouncement = sanitizeTelegramHtml(announcement);
        const formattedAnnouncement = `${(0, notificationFormatting_1.formatNotificationHeader)(notificationFormatting_1.NotificationTypes.ANNOUNCEMENT.emoji, notificationFormatting_1.NotificationTypes.ANNOUNCEMENT.title)}\n\n` +
            `${notificationFormatting_1.FieldEmojis.announcement_from} <b>From:</b> ${config_1.config.lobbyName}\n\n` +
            `${safeAnnouncement}\n\n` +
            `${notificationFormatting_1.FieldEmojis.timestamp} <b>Time:</b> ${timestamp}\n\n` +
            `${(0, notificationFormatting_1.formatFooter)(notificationFormatting_1.FieldEmojis.pinned, 'This message has been pinned for your attention.')}`;
        let lastUpdate = 0;
        const startTime = Date.now();
        let consecutiveInBatch = 0;
        for (const u of activeUsers) {
            try {
                // Send directly to bypass the shared relay rate limiter
                const sentMessage = await telegram.sendMessage(u.telegram_id, formattedAnnouncement, { parse_mode: "HTML" });
                sentCount++;
                // Update progress
                if (statusMsg && (0, progressBar_1.shouldUpdateProgress)(sentCount + failCount, activeUsers.length, lastUpdate)) {
                    lastUpdate = sentCount + failCount;
                    try {
                        const progressBar = (0, progressBar_1.createProgressBar)(sentCount + failCount, activeUsers.length, 20, true, startTime);
                        await telegram.editMessageText(data.adminChatId, statusMsg.message_id, `📢 <b>Sending Announcement...</b>\n\n` +
                            `${progressBar}\n\n` +
                            `📊 <b>Statistics:</b>\n` +
                            `  ✓ Sent: ${sentCount}\n` +
                            `  📌 Pinned: ${pinnedCount}\n` +
                            `  ✗ Failed: ${failCount}`, { parse_mode: "HTML" });
                    }
                    catch (error) {
                        // Ignore edit errors
                    }
                }
                // Try to pin
                try {
                    await telegram.pinChatMessage(u.telegram_id, sentMessage.message_id, {
                        disable_notification: true,
                    });
                    pinnedCount++;
                }
                catch (pinError) {
                    logger_1.logger.debug(`Could not pin message for user ${u.id}`, { pinError });
                }
            }
            catch (error) {
                const err = error;
                const errorCode = err?.error_code || err?.response?.error_code;
                // Handle rate limiting: wait and retry once
                if (errorCode === 429) {
                    const retryAfter = err?.parameters?.retry_after || err?.response?.parameters?.retry_after || 5;
                    logger_1.logger.warn(`Rate limited during announcement, waiting ${retryAfter}s`, { userId: u.id });
                    await new Promise((r) => setTimeout(r, retryAfter * 1000));
                    // Retry once
                    try {
                        const sentMessage = await telegram.sendMessage(u.telegram_id, formattedAnnouncement, { parse_mode: "HTML" });
                        sentCount++;
                        try {
                            await telegram.pinChatMessage(u.telegram_id, sentMessage.message_id, {
                                disable_notification: true,
                            });
                            pinnedCount++;
                        }
                        catch {
                            // Ignore pin errors
                        }
                        consecutiveInBatch = 0;
                        continue;
                    }
                    catch {
                        // Retry failed too
                    }
                }
                // 403 = blocked by user, not a real failure
                if (errorCode === 403) {
                    sentCount++; // Count as delivered (user blocked, expected)
                    consecutiveInBatch++;
                }
                else {
                    failCount++;
                    if (failCount <= 3) {
                        logger_1.logger.warn(`Failed to send announcement to user ${u.id}`, {
                            error: err?.message || err,
                            errorCode,
                            errorDescription: err?.description || err?.response?.description,
                        });
                    }
                    consecutiveInBatch++;
                }
            }
            // Pacing: small delay between sends, longer pause every batch
            consecutiveInBatch++;
            if (consecutiveInBatch >= BATCH_SIZE) {
                await new Promise((r) => setTimeout(r, BATCH_PAUSE_MS));
                consecutiveInBatch = 0;
            }
            else {
                await new Promise((r) => setTimeout(r, SEND_DELAY_MS));
            }
        }
        // Update status with final results
        if (statusMsg) {
            try {
                await telegram.editMessageText(data.adminChatId, statusMsg.message_id, `✅ <b>Announcement Delivered!</b>\n\n` +
                    `📊 <b>Statistics:</b>\n` +
                    `  • Total active users: ${activeUsers.length}\n` +
                    `  • Successfully sent: ${sentCount}\n` +
                    `  • Pinned in chats: ${pinnedCount}\n` +
                    `  • Failed: ${failCount}`, { parse_mode: "HTML" });
            }
            catch (error) {
                // Ignore edit errors
            }
        }
        await (0, auditLog_1.auditAdminAction)(data.adminAlias, "Announcement Sent", announcement.substring(0, 100) + (announcement.length > 100 ? "..." : ""));
        logger_1.logger.info(`Announcement sent by admin ${data.adminAlias}`, {
            sentCount,
            pinnedCount,
            failCount,
            activeUsers: activeUsers.length,
        });
    }
    catch (error) {
        logger_1.logger.error("Error sending announcement", { error });
        // Send error message to admin
        if (data.adminChatId) {
            try {
                await telegram.sendMessage(data.adminChatId, "❌ An error occurred while sending the announcement.", { parse_mode: "HTML" });
            }
            catch (sendError) {
                logger_1.logger.error("Failed to send error message to admin", { sendError });
            }
        }
        throw error;
    }
}
