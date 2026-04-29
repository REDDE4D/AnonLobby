"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.flagPreviewMessages = exports.welcomeEditSessions = exports.memberSearchSessions = exports.approvalNotificationMessages = exports.approvalMediaMessages = exports.blockReasonSessionsMap = exports.flagReasonSessionsMap = exports.flagBanSessionsMap = exports.flagWarningSessionsMap = exports.ruleEditSessions = void 0;
exports.hasModerationPermission = hasModerationPermission;
exports.hasAdminPermission = hasAdminPermission;
exports.isOwnerPermission = isOwnerPermission;
exports.safeAnswerCallback = safeAnswerCallback;
exports.safeEditMessageText = safeEditMessageText;
exports.deleteFlagPreviewMessage = deleteFlagPreviewMessage;
const rateLimit_1 = require("../../../services/rateLimit");
const logger_1 = require("../../../../utils/logger");
const lruCache_1 = require("../../../../utils/lruCache");
const roleService_1 = require("../../../services/roleService");
/**
 * Check if user has moderation permissions
 * Delegates to the custom roles permission system
 */
function hasModerationPermission(user) {
    return (0, roleService_1.hasAnyPermission)(user, [
        "warn_users",
        "kick_users",
        "ban_users",
        "mute_users",
    ]);
}
/**
 * Check if user has admin permissions
 * Delegates to the custom roles permission system
 */
function hasAdminPermission(user) {
    return (0, roleService_1.hasPermission)(user, "manage_settings");
}
/**
 * Check if user is the bot owner (initial admin from config)
 */
function isOwnerPermission(user) {
    const { config } = require("../../../../utils/config");
    return ((0, roleService_1.hasPermission)(user, "manage_roles") &&
        config.initialAdminTelegramId &&
        user.telegram_id === config.initialAdminTelegramId);
}
/**
 * Safely answer a callback query, handling timeout errors gracefully
 * Telegram callback queries expire after a certain time, and attempting to answer
 * an expired query will throw a "query is too old" error
 */
async function safeAnswerCallback(ctx, text, showAlert = false) {
    try {
        await ctx.answerCallbackQuery({ text, show_alert: showAlert });
    }
    catch (error) {
        // Check if this is a "query is too old" error
        const errorMessage = error instanceof Error ? error.message : String(error);
        if (errorMessage.includes("query is too old") ||
            errorMessage.includes("query ID is invalid")) {
            logger_1.logger.debug("Callback query expired, skipping answer", {
                text,
                userId: ctx.from?.id,
            });
            return; // Silently ignore expired queries
        }
        // Re-throw other errors
        throw error;
    }
}
/**
 * Safely edit a message with rate limiting
 * Wrapper around editMessageTextRateLimited for callback contexts
 * This prevents 429 "Too Many Requests" errors during high admin activity
 */
async function safeEditMessageText(ctx, text, extra) {
    const chatId = ctx.chat?.id;
    const messageId = ctx.callbackQuery?.message?.message_id;
    if (!chatId || !messageId) {
        logger_1.logger.warn("Cannot edit message: missing chat ID or message ID", {
            userId: ctx.from?.id,
            hasChatId: !!chatId,
            hasMessageId: !!messageId,
        });
        return;
    }
    try {
        await (0, rateLimit_1.editMessageTextRateLimited)(ctx.api, chatId, messageId, text, extra);
    }
    catch (error) {
        logger_1.logger.error("Failed to edit message text", {
            error,
            userId: ctx.from?.id,
            chatId,
            messageId,
        });
        // Don't throw - this is a non-critical operation
    }
}
// Session storage for rule editing (icon selection + text input)
// Using LRU cache with 15-minute TTL to prevent memory leaks
exports.ruleEditSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
// Session storage for custom warning reasons from flags
// Using LRU cache with 15-minute TTL to prevent memory leaks
exports.flagWarningSessionsMap = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
// Session storage for custom ban reasons from flags
// Using LRU cache with 15-minute TTL to prevent memory leaks
exports.flagBanSessionsMap = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
// Session storage for flag reason input (user entering reason for flagging)
// Using LRU cache with 15-minute TTL to prevent memory leaks
exports.flagReasonSessionsMap = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
// Session storage for block reason input (moderator entering reason for blocking during approval)
// Using LRU cache with 15-minute TTL to prevent memory leaks
exports.blockReasonSessionsMap = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
// Storage for approval media message IDs (for cleanup after decision)
// Key: approvalId -> array of message IDs sent to admin group (preview media)
// Using LRU cache with 24-hour TTL
exports.approvalMediaMessages = new lruCache_1.LRUCache({
    maxSize: 5000,
    ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});
// Storage for approval notification message IDs (the message with approve/reject buttons)
// Key: approvalId -> message ID of the approval notification
// Using LRU cache with 24-hour TTL
exports.approvalNotificationMessages = new lruCache_1.LRUCache({
    maxSize: 5000,
    ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});
// Session storage for member search
// Using LRU cache with 15-minute TTL for search sessions
exports.memberSearchSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
// Session storage for welcome message editing
// Using LRU cache with 15-minute TTL
exports.welcomeEditSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
// Storage for flag preview message IDs (for cleanup after action)
// Key: flagId -> array of message IDs sent to admin group showing previews
// Using LRU cache with 24-hour TTL
exports.flagPreviewMessages = new lruCache_1.LRUCache({
    maxSize: 5000,
    ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});
// Start automatic cleanup for all session caches
exports.ruleEditSessions.startAutoCleanup();
exports.flagWarningSessionsMap.startAutoCleanup();
exports.flagBanSessionsMap.startAutoCleanup();
exports.flagReasonSessionsMap.startAutoCleanup();
exports.blockReasonSessionsMap.startAutoCleanup();
exports.approvalMediaMessages.startAutoCleanup();
exports.approvalNotificationMessages.startAutoCleanup();
exports.memberSearchSessions.startAutoCleanup();
exports.welcomeEditSessions.startAutoCleanup();
exports.flagPreviewMessages.startAutoCleanup();
/**
 * Delete flag preview messages after moderation action
 */
async function deleteFlagPreviewMessage(telegram, chatId, flagId) {
    const messageIds = exports.flagPreviewMessages.get(flagId);
    if (messageIds && messageIds.length > 0) {
        logger_1.logger.debug(`Cleaning up ${messageIds.length} preview message(s) for flag ${flagId}`);
        for (const messageId of messageIds) {
            try {
                await telegram.deleteMessage(chatId, messageId);
                logger_1.logger.debug(`Deleted flag preview message ${messageId} for flag ${flagId}`);
            }
            catch (error) {
                logger_1.logger.debug(`Could not delete flag preview message ${messageId} for flag ${flagId}: ${error instanceof Error ? error.message : error}`);
            }
        }
        exports.flagPreviewMessages.delete(flagId);
        logger_1.logger.info(`Cleaned up ${messageIds.length} preview message(s) for flag ${flagId}`);
    }
}
