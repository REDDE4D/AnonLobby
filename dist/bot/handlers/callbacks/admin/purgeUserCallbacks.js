"use strict";
/**
 * Purge User Callbacks
 * Handle confirmation and cancellation of user-targeted message purge operations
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
exports.purgeUserCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const auditLog_1 = require("../../../../utils/auditLog");
const db_1 = require("../../../../db");
const utilities_1 = require("../shared/utilities");
exports.purgeUserCallbacks = new grammy_1.Composer();
const TYPE_EMOJI = {
    text: "\u{1F4AC}",
    photo: "\u{1F4F7}",
    video: "\u{1F3AC}",
    document: "\u{1F4C1}",
    audio: "\u{1F3B5}",
    voice: "\u{1F3A4}",
    animation: "\u{1F39E}\uFE0F",
    sticker: "\u{1F3F7}\uFE0F",
    video_note: "\u{2B55}",
};
function formatTypeBreakdown(breakdown) {
    return Object.entries(breakdown)
        .sort(([, a], [, b]) => b - a)
        .map(([type, count]) => `  ${TYPE_EMOJI[type] || "\u{1F4E6}"} ${type}: ${count}`)
        .join("\n");
}
/**
 * Confirm purge user action
 * Callback: purge_user:confirm:{adminTelegramId}
 */
exports.purgeUserCallbacks.callbackQuery(/^purge_user:confirm:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const targetAdminTelegramId = ctx.match[1];
    if (String(user.telegram_id) !== targetAdminTelegramId) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "\u274C This action is not for you");
        return;
    }
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "\u274C Admin only");
        return;
    }
    const session = (0, utilities_1.getPurgeUserSession)(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeEditMessageText)(ctx, "\u274C <b>Purge Session Expired</b>\n\n" +
            "Your purge session has expired. Use /purge_user to start a new one.", { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    if (session.messageIds.length === 0) {
        await (0, helpers_1.safeEditMessageText)(ctx, "\u274C <b>Invalid Session</b>\n\n" +
            "No messages to delete. Use /purge_user to start a new session.", { parse_mode: "HTML" });
        (0, utilities_1.clearPurgeUserSession)(user.telegram_id);
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    try {
        await (0, helpers_1.safeEditMessageText)(ctx, "\u{1F504} <b>Purge in Progress...</b>\n\n" +
            `Deleting ${session.messageIds.length} messages from <b>${session.targetAlias}</b>.\n` +
            "Please wait...", { parse_mode: "HTML" });
        // Soft-delete all messages
        const deleteResult = await (0, db_1.query)(`UPDATE messages
       SET is_deleted = TRUE, deleted_at = NOW(), deleted_by_user_id = $1
       WHERE id = ANY($2) AND (is_deleted IS NULL OR is_deleted = FALSE)
       RETURNING id`, [user.id, session.messageIds]);
        const deletedCount = deleteResult.rowCount || 0;
        if (deletedCount === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, "\u274C <b>No Messages Deleted</b>\n\n" +
                "All messages were already deleted by another action.", { parse_mode: "HTML" });
            (0, utilities_1.clearPurgeUserSession)(user.telegram_id);
            await (0, helpers_1.safeAnswerCallback)(ctx);
            return;
        }
        // Invalidate caches
        try {
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
            invalidateRecipientCache();
            const { invalidateMessageMappings } = await Promise.resolve().then(() => __importStar(require("../../../middleware/relay/messageMapper")));
            await invalidateMessageMappings(session.messageIds);
            logger_1.logger.info(`Invalidated caches for ${session.messageIds.length} purged user messages`);
        }
        catch (error) {
            logger_1.logger.error("Failed to invalidate caches after user purge", { error });
        }
        // Queue the deletion job
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        const jobResult = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            statusMessageId: ctx.callbackQuery?.message?.message_id,
            operation: "deleteMessage",
            data: {
                messageDbIds: session.messageIds,
                senderTelegramId: session.targetTelegramId,
                senderAlias: session.targetAlias,
                reason: `User purge: ${deletedCount} messages by admin ${user.alias}`,
            },
            createdAt: Date.now(),
        });
        if (!jobResult.success) {
            logger_1.logger.error("Failed to enqueue user purge deletion job", { error: jobResult.error });
        }
        // Calculate time span
        const timeSpanMs = session.newestMessageAt.getTime() - session.oldestMessageAt.getTime();
        const timeSpanMinutes = Math.floor(timeSpanMs / 60000);
        const timeSpanHours = Math.floor(timeSpanMinutes / 60);
        const timeSpanDays = Math.floor(timeSpanHours / 24);
        let timeSpanStr = "";
        if (timeSpanDays > 0) {
            timeSpanStr = `${timeSpanDays} day(s)`;
        }
        else if (timeSpanHours > 0) {
            timeSpanStr = `${timeSpanHours} hour(s)`;
        }
        else {
            timeSpanStr = `${timeSpanMinutes} minute(s)`;
        }
        const expansionNote = session.messageIds.length > session.expandedFromCount
            ? `\n\u{26A0}\uFE0F Media groups expanded count from ${session.expandedFromCount} \u2192 ${session.messageIds.length}\n`
            : "";
        await (0, helpers_1.safeEditMessageText)(ctx, `\u2705 <b>User Purge Complete</b>\n\n` +
            `\u{1F464} <b>Target:</b> ${session.targetAlias}\n` +
            `\u{1F4CA} <b>Messages deleted:</b> ${deletedCount}\n` +
            formatTypeBreakdown(session.typeBreakdown) + "\n\n" +
            `\u{1F4C5} <b>Oldest:</b> ${session.oldestMessageAt.toLocaleString()}\n` +
            `\u{1F4C5} <b>Newest:</b> ${session.newestMessageAt.toLocaleString()}\n` +
            `\u{23F1}\uFE0F <b>Time span:</b> ${timeSpanStr}\n` +
            expansionNote + "\n" +
            "Messages have been marked as deleted.\n" +
            "They will be removed from all recipient chats in the background.", { parse_mode: "HTML" });
        await (0, auditLog_1.auditAdminAction)(user.alias, "User Purge", `Deleted ${deletedCount} messages from ${session.targetAlias}`);
        logger_1.logger.info(`Admin ${user.alias} (${user.id}) completed user purge: ${deletedCount} messages from ${session.targetAlias}`, {
            targetUserId: session.targetUserId,
            deletedCount,
            requestedCount: session.requestedCount,
        });
        (0, utilities_1.clearPurgeUserSession)(user.telegram_id);
        await (0, helpers_1.safeAnswerCallback)(ctx, `\u2705 Purged ${deletedCount} messages`);
    }
    catch (error) {
        logger_1.logger.error("Error executing user purge", { error, userId: user.id });
        await (0, helpers_1.safeEditMessageText)(ctx, "\u274C <b>Purge Failed</b>\n\n" +
            "An error occurred while purging messages.\n" +
            "Some messages may have been deleted.\n\n" +
            "Please check the logs for details.", { parse_mode: "HTML" });
        (0, utilities_1.clearPurgeUserSession)(user.telegram_id);
        await (0, helpers_1.safeAnswerCallback)(ctx, "\u274C Error occurred");
    }
});
/**
 * Cancel purge user action
 * Callback: purge_user:cancel:{adminTelegramId}
 */
exports.purgeUserCallbacks.callbackQuery(/^purge_user:cancel:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const targetAdminTelegramId = ctx.match[1];
    if (String(user.telegram_id) !== targetAdminTelegramId) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "\u274C This action is not for you");
        return;
    }
    (0, utilities_1.clearPurgeUserSession)(user.telegram_id);
    await (0, helpers_1.safeEditMessageText)(ctx, "\u274C <b>User Purge Cancelled</b>\n\n" +
        "No messages were deleted.", { parse_mode: "HTML" });
    logger_1.logger.info(`Admin ${user.alias} (${user.id}) cancelled user purge session`);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Purge cancelled");
});
