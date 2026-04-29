"use strict";
/**
 * Notification Routing for Admin Private Topics
 *
 * When topics are enabled and routing is set to "private_topics" or "both",
 * notifications (audit, flag, approval) are sent to each admin/mod
 * user's private chat, routed to the correct forum topic thread.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendNotificationToStaffPrivateChats = sendNotificationToStaffPrivateChats;
exports.editNotificationInStaffPrivateChats = editNotificationInStaffPrivateChats;
const logger_1 = require("./logger");
const db_1 = require("../db");
const topicService_1 = require("../bot/services/topicService");
/**
 * Get all staff users (mod+) who should receive private notifications
 * Uses hierarchy_level >= 50 to include mods and admins
 */
async function getStaffUsers() {
    return (0, db_1.queryMany)(`SELECT u.*, r.hierarchy_level FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE r.hierarchy_level >= 50
       AND u.is_banned = FALSE
       AND u.alias IS NOT NULL
     ORDER BY r.hierarchy_level DESC`);
}
/**
 * Resolve the lobby topic for a notification type.
 * If it doesn't exist yet, seed the standard notification topics on-demand.
 */
async function resolveNotificationTopic(notificationType) {
    let topic = await (0, topicService_1.getTopicByNotificationType)(notificationType);
    if (topic)
        return topic;
    // Topics not seeded yet — try to seed now (handles first-run / upgrade case)
    logger_1.logger.info(`[NOTIFY] No lobby topic found for notification type "${notificationType}", attempting auto-seed...`);
    try {
        const seeded = await (0, topicService_1.seedNotificationTopics)();
        if (seeded.length > 0) {
            logger_1.logger.info(`[NOTIFY] Auto-seeded ${seeded.length} notification topics: ${seeded.map((t) => t.name).join(", ")}`);
        }
        else {
            logger_1.logger.info(`[NOTIFY] seedNotificationTopics returned 0 new topics (may already exist)`);
        }
        topic = await (0, topicService_1.getTopicByNotificationType)(notificationType);
        if (!topic) {
            logger_1.logger.warn(`[NOTIFY] Notification topic for type "${notificationType}" still not found after seeding`);
        }
    }
    catch (err) {
        logger_1.logger.error("[NOTIFY] Failed to auto-seed notification topics", {
            error: err.message,
            stack: err.stack,
        });
    }
    return topic ?? null;
}
/**
 * Send a notification to all staff users' private chats
 *
 * Used when notification routing is set to "private_topics" or "both".
 * When a notificationType is provided (e.g., "flag", "approval", "audit"),
 * the message is sent to the corresponding forum topic thread in each
 * user's chat. If no thread exists yet, it's created on the fly.
 *
 * @param api - Grammy API instance
 * @param message - HTML-formatted message text
 * @param options - Optional keyboard, parse mode, and notification type
 */
async function sendNotificationToStaffPrivateChats(api, message, options) {
    try {
        const staffUsers = await getStaffUsers();
        if (staffUsers.length === 0) {
            logger_1.logger.debug("[NOTIFY] No staff users found for private notification");
            return;
        }
        // Look up (or auto-seed) the lobby topic for this notification type
        const lobbyTopic = options?.notificationType
            ? await resolveNotificationTopic(options.notificationType)
            : null;
        if (options?.notificationType && !lobbyTopic) {
            logger_1.logger.warn(`[NOTIFY] Could not resolve lobby topic for type "${options.notificationType}" — sending without topic thread`);
        }
        let sentCount = 0;
        let failCount = 0;
        let topicCreatedCount = 0;
        const sentMessages = [];
        for (const user of staffUsers) {
            try {
                let threadId;
                // Resolve the thread ID for this user's chat
                if (lobbyTopic) {
                    const existing = await (0, topicService_1.getThreadIdForUser)(user.id, lobbyTopic.id);
                    if (existing) {
                        threadId = existing;
                    }
                    else {
                        // Create the topic thread on the fly
                        const created = await (0, topicService_1.createTopicInUserChat)(api, user.telegram_id, user.id, lobbyTopic);
                        if (created) {
                            threadId = created;
                            topicCreatedCount++;
                        }
                        else {
                            logger_1.logger.warn(`[NOTIFY] Failed to create topic "${lobbyTopic.name}" in chat for user ${user.id} (returned null)`);
                        }
                    }
                }
                const result = await api.sendMessage(user.telegram_id, message, {
                    parse_mode: options?.parse_mode ?? "HTML",
                    ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
                    ...(threadId ? { message_thread_id: threadId } : {}),
                });
                sentCount++;
                // Track sent message for later editing
                if (options?.trackingEntityId !== undefined) {
                    sentMessages.push({
                        telegramId: user.telegram_id,
                        messageId: result.message_id,
                        threadId,
                    });
                }
            }
            catch (error) {
                failCount++;
                const errorCode = error?.error_code;
                const description = error?.description ?? error?.message ?? "unknown";
                // Log all errors except expected ones (bot blocked / user deactivated)
                if (errorCode === 403) {
                    // Expected: user blocked bot or deactivated — skip silently
                }
                else {
                    logger_1.logger.warn(`[NOTIFY] Failed to send private notification to staff user ${user.id}`, { errorCode, description });
                }
            }
        }
        // Store sent message IDs in DB for later editing
        if (options?.trackingEntityId !== undefined && options?.notificationType && sentMessages.length > 0) {
            try {
                const values = sentMessages.map((_m, i) => `($${i * 5 + 1}, $${i * 5 + 2}, $${i * 5 + 3}, $${i * 5 + 4}, $${i * 5 + 5})`);
                const params = sentMessages.flatMap((m) => [
                    options.notificationType,
                    options.trackingEntityId,
                    m.telegramId,
                    m.messageId,
                    m.threadId ?? null,
                ]);
                await (0, db_1.query)(`INSERT INTO staff_notification_messages (notification_type, entity_id, telegram_id, message_id, thread_id)
           VALUES ${values.join(", ")}`, params);
                logger_1.logger.debug(`[NOTIFY] Stored ${sentMessages.length} staff notification message IDs for ${options.notificationType} #${options.trackingEntityId}`);
            }
            catch (err) {
                logger_1.logger.error("[NOTIFY] Failed to store staff notification message IDs", {
                    error: err.message,
                    notificationType: options.notificationType,
                    entityId: options.trackingEntityId,
                });
            }
        }
        logger_1.logger.info(`[NOTIFY] Private staff notifications: ${sentCount} sent, ${failCount} failed` +
            (lobbyTopic
                ? ` (topic: ${lobbyTopic.name}, threads created: ${topicCreatedCount})`
                : " (no topic thread)"));
    }
    catch (error) {
        logger_1.logger.error("[NOTIFY] Error sending staff private notifications", {
            error,
        });
    }
}
/**
 * Edit a notification message in all staff members' private chat topics.
 *
 * Looks up stored message IDs from the staff_notification_messages table
 * and edits each one with the new text. Used when an approval or flag
 * is resolved to update the notification in every staff member's chat.
 *
 * @param api - Grammy API instance
 * @param notificationType - "approval" or "flag"
 * @param entityId - The approval_id or flag_id
 * @param newText - The updated HTML message text
 */
async function editNotificationInStaffPrivateChats(api, notificationType, entityId, newText) {
    try {
        const result = await (0, db_1.query)(`SELECT telegram_id, message_id, thread_id FROM staff_notification_messages
       WHERE notification_type = $1 AND entity_id = $2`, [notificationType, entityId]);
        if (result.rows.length === 0) {
            logger_1.logger.debug(`[NOTIFY] No staff notification messages found for ${notificationType} #${entityId}`);
            return;
        }
        let editCount = 0;
        let failCount = 0;
        for (const row of result.rows) {
            try {
                await api.editMessageText(row.telegram_id, row.message_id, newText, { parse_mode: "HTML" });
                editCount++;
            }
            catch (error) {
                failCount++;
                const errorCode = error?.error_code;
                const description = error?.description ?? error?.message ?? "unknown";
                // 400 "message is not modified" is acceptable (already edited)
                // 403 user blocked bot is expected
                if (errorCode === 400 && description?.includes("message is not modified")) {
                    // Already has the same text — not a real failure
                    editCount++;
                }
                else if (errorCode === 403) {
                    // User blocked bot — skip silently
                }
                else {
                    logger_1.logger.warn(`[NOTIFY] Failed to edit staff notification message for ${notificationType} #${entityId}`, { telegramId: row.telegram_id, messageId: row.message_id, errorCode, description });
                }
            }
        }
        // Clean up stored records after editing
        await (0, db_1.query)(`DELETE FROM staff_notification_messages WHERE notification_type = $1 AND entity_id = $2`, [notificationType, entityId]).catch((err) => {
            logger_1.logger.error("[NOTIFY] Failed to cleanup staff notification message records", {
                error: err.message,
                notificationType,
                entityId,
            });
        });
        logger_1.logger.info(`[NOTIFY] Edited staff notifications for ${notificationType} #${entityId}: ${editCount} edited, ${failCount} failed`);
    }
    catch (error) {
        logger_1.logger.error("[NOTIFY] Error editing staff private notifications", {
            error,
            notificationType,
            entityId,
        });
    }
}
