"use strict";
/**
 * Purge Callbacks
 * Handle confirmation and cancellation of bulk message purge operations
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
exports.purgeCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const auditLog_1 = require("../../../../utils/auditLog");
const db_1 = require("../../../../db");
const utilities_1 = require("../shared/utilities");
exports.purgeCallbacks = new grammy_1.Composer();
/**
 * Confirm purge action
 * Callback: purge:confirm:{adminTelegramId}
 */
exports.purgeCallbacks.callbackQuery(/^purge:confirm:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const targetAdminTelegramId = ctx.match[1];
    // Verify the callback is from the admin who started the purge
    // Use string comparison to avoid bigint/number type mismatch
    if (String(user.telegram_id) !== targetAdminTelegramId) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ This action is not for you");
        return;
    }
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const session = (0, utilities_1.getPurgeSession)(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Purge Session Expired</b>\n\n" +
            "Your purge session has expired. Use /purge to start a new session.", { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    if (!session.startMessageCreatedAt ||
        !session.endMessageCreatedAt) {
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Invalid Session</b>\n\n" +
            "Session data is incomplete. Use /purge to start a new session.", { parse_mode: "HTML" });
        (0, utilities_1.clearPurgeSession)(user.telegram_id);
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    try {
        // Update message to show progress
        await (0, helpers_1.safeEditMessageText)(ctx, "🔄 <b>Purge in Progress...</b>\n\n" +
            "Please wait while messages are being deleted.\n" +
            "This may take a moment.", { parse_mode: "HTML" });
        const startTime = session.startMessageCreatedAt;
        const endTime = session.endMessageCreatedAt;
        const startId = session.startMessageDbId;
        const endId = session.endMessageDbId;
        // Get all messages in range (including expanded media groups)
        // Use database timestamps directly via message IDs to avoid precision loss
        const messagesInRange = await (0, db_1.queryMany)(`SELECT id, media_group_id FROM messages
       WHERE created_at >= (SELECT created_at FROM messages WHERE id = $1)
         AND created_at <= (SELECT created_at FROM messages WHERE id = $2)
         AND (is_deleted IS NULL OR is_deleted = FALSE)`, [startId, endId]);
        // Get media group IDs for expansion
        const mediaGroupIds = new Set(messagesInRange
            .filter((m) => m.media_group_id)
            .map((m) => m.media_group_id));
        // Get all message IDs including expanded media groups
        let allMessageIds = new Set(messagesInRange.map((m) => m.id));
        if (mediaGroupIds.size > 0) {
            const expandedMessages = await (0, db_1.queryMany)(`SELECT id FROM messages
         WHERE media_group_id = ANY($1)
           AND (is_deleted IS NULL OR is_deleted = FALSE)`, [Array.from(mediaGroupIds)]);
            expandedMessages.forEach((m) => allMessageIds.add(m.id));
        }
        const messageIdsArray = Array.from(allMessageIds);
        if (messageIdsArray.length === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>No Messages Found</b>\n\n" +
                "No messages to delete in the selected range.\n" +
                "They may have already been deleted.", { parse_mode: "HTML" });
            (0, utilities_1.clearPurgeSession)(user.telegram_id);
            await (0, helpers_1.safeAnswerCallback)(ctx);
            return;
        }
        // Soft-delete all messages
        const deleteResult = await (0, db_1.query)(`UPDATE messages
       SET is_deleted = TRUE, deleted_at = NOW(), deleted_by_user_id = $1
       WHERE id = ANY($2) AND (is_deleted IS NULL OR is_deleted = FALSE)
       RETURNING id`, [user.id, messageIdsArray]);
        const deletedCount = deleteResult.rowCount || 0;
        if (deletedCount === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>No Messages Deleted</b>\n\n" +
                "All messages in the range were already deleted.", { parse_mode: "HTML" });
            (0, utilities_1.clearPurgeSession)(user.telegram_id);
            await (0, helpers_1.safeAnswerCallback)(ctx);
            return;
        }
        // Invalidate caches
        try {
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
            invalidateRecipientCache();
            const { invalidateMessageMappings } = await Promise.resolve().then(() => __importStar(require("../../../middleware/relay/messageMapper")));
            await invalidateMessageMappings(messageIdsArray);
            logger_1.logger.info(`Invalidated caches for ${messageIdsArray.length} purged messages`);
        }
        catch (error) {
            logger_1.logger.error("Failed to invalidate caches after purge", { error });
        }
        // Queue the deletion job (reuse existing deleteMessage operation)
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        const jobResult = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            statusMessageId: ctx.callbackQuery?.message?.message_id,
            operation: "deleteMessage",
            data: {
                messageDbIds: messageIdsArray,
                // senderTelegramId omitted for bulk purge - worker skips sender deletion
                senderAlias: "Multiple senders",
                reason: `Bulk purge: ${deletedCount} messages`,
            },
            createdAt: Date.now(),
        });
        if (!jobResult.success) {
            logger_1.logger.error("Failed to enqueue purge deletion job", { error: jobResult.error });
            // Continue anyway - messages are marked as deleted in DB
        }
        // Update status message
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Purge Complete</b>\n\n` +
            `📊 <b>Messages deleted:</b> ${deletedCount}\n` +
            `📅 <b>From:</b> ${startTime.toLocaleString()}\n` +
            `📅 <b>To:</b> ${endTime.toLocaleString()}\n\n` +
            `Messages have been marked as deleted.\n` +
            `They will be removed from all recipient chats in the background.`, { parse_mode: "HTML" });
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias, "Bulk Purge", `Deleted ${deletedCount} messages from ${startTime.toLocaleString()} to ${endTime.toLocaleString()}`);
        logger_1.logger.info(`Admin ${user.alias} (${user.id}) completed purge: ${deletedCount} messages deleted`, {
            startTime: startTime.toISOString(),
            endTime: endTime.toISOString(),
            deletedCount,
        });
        // Clear session
        (0, utilities_1.clearPurgeSession)(user.telegram_id);
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Purged ${deletedCount} messages`);
    }
    catch (error) {
        logger_1.logger.error("Error executing purge", { error, userId: user.id });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Purge Failed</b>\n\n" +
            "An error occurred while purging messages.\n" +
            "Some messages may have been deleted.\n\n" +
            "Please check the logs for details.", { parse_mode: "HTML" });
        (0, utilities_1.clearPurgeSession)(user.telegram_id);
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error occurred");
    }
});
/**
 * Cancel purge action
 * Callback: purge:cancel:{adminTelegramId}
 */
exports.purgeCallbacks.callbackQuery(/^purge:cancel:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const targetAdminTelegramId = ctx.match[1];
    // Verify the callback is from the admin who started the purge
    // Use string comparison to avoid bigint/number type mismatch
    if (String(user.telegram_id) !== targetAdminTelegramId) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ This action is not for you");
        return;
    }
    (0, utilities_1.clearPurgeSession)(user.telegram_id);
    await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Purge Cancelled</b>\n\n" +
        "No messages were deleted.", { parse_mode: "HTML" });
    logger_1.logger.info(`Admin ${user.alias} (${user.id}) cancelled purge session`);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Purge cancelled");
});
