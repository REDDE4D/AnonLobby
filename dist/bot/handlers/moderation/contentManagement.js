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
exports.contentManagementHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../services/user");
const telegram_1 = require("../../../utils/telegram");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const shared_1 = require("./shared");
const roleService_1 = require("../../services/roleService");
const grammy_2 = require("grammy");
const db_1 = require("../../../db");
exports.contentManagementHandler = new grammy_1.Composer();
/**
 * /flags command - View open content flags (mod only)
 */
exports.contentManagementHandler.command("flags", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    try {
        const { getOpenFlags } = await Promise.resolve().then(() => __importStar(require("../../services/flagService")));
        const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../services/mediaService")));
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../services/user")));
        const flags = await getOpenFlags();
        if (flags.length === 0) {
            await ctx.reply("✅ No open flags!");
            return;
        }
        let message = `🚩 <b>Open Flags</b> (${flags.length} total)\n\n`;
        for (const flag of flags.slice(0, 10)) {
            // Limit to 10 most recent
            const dbMessage = await getMessageById(flag.message_id);
            const flagger = await getUserById(flag.flagged_by_user_id);
            if (dbMessage) {
                const sender = await getUserById(dbMessage.sender_user_id);
                message +=
                    `━━━━━━━━━━━━━━━━━━━━\n` +
                        `<b>Flag #${flag.id}</b>\n` +
                        `📝 Reason: ${(0, telegram_1.escapeHtml)(flag.reason || "No reason")}\n` +
                        `👤 Flagged by: ${(0, telegram_1.escapeHtml)(flagger?.alias || "Unknown")}\n` +
                        `📤 From: ${(0, telegram_1.escapeHtml)(sender?.alias || "Unknown")}\n` +
                        `📊 Type: ${dbMessage.type}\n` +
                        `📅 ${new Date(flag.created_at).toLocaleDateString()}\n\n`;
            }
            else {
                message +=
                    `━━━━━━━━━━━━━━━━━━━━\n` +
                        `<b>Flag #${flag.id}</b>\n` +
                        `❌ Message not found\n\n`;
            }
        }
        if (flags.length > 10) {
            message += `\n... and ${flags.length - 10} more flags`;
        }
        await ctx.reply(message, { parse_mode: "HTML" });
    }
    catch (error) {
        logger_1.logger.error("Error retrieving flags", { error });
        await ctx.reply("❌ An error occurred while retrieving flags.");
    }
});
/**
 * /delete command - Delete a message from the lobby (admin only)
 */
exports.contentManagementHandler.command("delete", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    let senderAlias = "Unknown";
    let reason = "Unknown";
    // Check if user is replying to a message
    const replyMsg = ctx.message && "reply_to_message" in ctx.message ? ctx.message.reply_to_message : undefined;
    if (!replyMsg) {
        await ctx.reply("❓ <b>Delete Message</b>\n\n" +
            "Reply to a message you want to delete, then use:\n\n" +
            "<code>/delete [optional reason]</code>\n\n" +
            "This will:\n" +
            "• Mark the message as deleted in the database\n" +
            "• Attempt to delete it from all users' chats\n\n" +
            "Note: Messages older than 48 hours cannot be deleted from Telegram.", { parse_mode: "HTML" });
        return;
    }
    // Get the database message ID from the mapping
    const { getOriginalMessageId } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/messageMapper")));
    // getOriginalMessageId now queries database as fallback
    logger_1.logger.info(`[DELETE] Looking up message mapping: adminTelegramId=${user.telegram_id}, adminUserId=${user.id}, replyMessageId=${replyMsg.message_id}, adminAlias=${user.alias}`);
    // Exponential backoff retry for race condition with async mapping persistence
    // Delays: 200ms, 500ms, 1000ms, 2000ms, 5000ms (total ~8.7s max wait)
    const retryDelays = [200, 500, 1000, 2000, 5000];
    let dbMessageId;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        dbMessageId = await getOriginalMessageId(user.telegram_id, replyMsg.message_id, user.id);
        if (dbMessageId) {
            if (attempt > 0) {
                logger_1.logger.info(`[DELETE] Found after ${attempt} retries`);
            }
            break;
        }
        if (attempt < retryDelays.length) {
            logger_1.logger.info(`[DELETE] Lookup failed (attempt ${attempt + 1}), waiting ${retryDelays[attempt]}ms...`);
            await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
        }
    }
    if (!dbMessageId) {
        logger_1.logger.warn(`[DELETE] Message mapping NOT FOUND after ${retryDelays.length} retries: adminTelegramId=${user.telegram_id}, adminUserId=${user.id}, replyMessageId=${replyMsg.message_id}`);
        await ctx.reply("❌ <b>Cannot Delete This Message</b>\n\n" +
            "This may happen if:\n" +
            "• The message is too old (mappings expire after some time)\n" +
            "• The message was not sent through the lobby\n" +
            "• The bot was restarted and lost cached mappings\n\n" +
            "Only recent lobby messages can be deleted.", { parse_mode: "HTML" });
        return;
    }
    logger_1.logger.info("Found message mapping for delete", {
        dbMessageId,
        adminUserId: user.id
    });
    try {
        const { deleteMessage, getMessageById, getMessagesByMediaGroup, deleteMediaGroup } = await Promise.resolve().then(() => __importStar(require("../../services/mediaService")));
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../services/user")));
        const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../db")));
        // Get the message details
        const message = await getMessageById(dbMessageId);
        if (!message) {
            await ctx.reply("❌ Message not found in database.");
            return;
        }
        // Get all message IDs to delete (including media group if applicable)
        let messageIdsToDelete = [];
        if (message.media_group_id) {
            const groupMessages = await getMessagesByMediaGroup(message.media_group_id);
            messageIdsToDelete = groupMessages.map((m) => m.id);
        }
        else {
            messageIdsToDelete = [dbMessageId];
        }
        // Get all relayed messages for deletion
        const relayedMessages = await queryMany(`SELECT rm.recipient_user_id, u.telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = ANY($1)`, [messageIdsToDelete]);
        // Mark messages as deleted in database
        let deletedCount = 0;
        if (message.media_group_id) {
            deletedCount = await deleteMediaGroup(message.media_group_id, user.id);
        }
        else {
            const success = await deleteMessage(dbMessageId, user.id);
            deletedCount = success ? 1 : 0;
        }
        // Cancel any pending relay jobs for this message
        // (active jobs will stop via inter-batch deletion check)
        try {
            const { cancelRelayJobsForMessage } = await Promise.resolve().then(() => __importStar(require("../../../queue")));
            for (const msgId of messageIdsToDelete) {
                await cancelRelayJobsForMessage(msgId);
            }
        }
        catch (error) {
            logger_1.logger.error("Failed to cancel relay jobs for deleted message", { error });
        }
        // Invalidate caches to prevent stale data
        try {
            // Clear recipient cache to ensure fresh user list for any pending relays
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
            invalidateRecipientCache();
            // Clear message mapping cache for deleted messages
            const { invalidateMessageMappings } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/messageMapper")));
            await invalidateMessageMappings(messageIdsToDelete);
            logger_1.logger.info(`Invalidated caches for ${messageIdsToDelete.length} deleted message(s)`);
        }
        catch (error) {
            // Log but don't fail deletion if cache invalidation fails
            logger_1.logger.error("Failed to invalidate caches after deletion", { error });
        }
        if (deletedCount === 0) {
            await ctx.reply("❌ Failed to mark message as deleted.");
            return;
        }
        // Get sender info
        const sender = await getUserById(message.sender_user_id);
        senderAlias = sender?.alias || "Unknown";
        // Extract reason from command
        const messageText = ctx.message.text || "";
        reason = messageText.replace("/delete", "").trim() || "Deleted by admin";
        // Send initial status message (will be edited by worker with results)
        const statusMsg = await ctx.reply(`🔄 <b>Message Deletion in Progress...</b>\n\n` +
            `📤 From: ${senderAlias}\n` +
            `📊 Type: ${message.type}\n` +
            `🗑️ Attempting to delete from ${relayedMessages.length} recipient chat(s)\n` +
            `📝 Reason: ${reason}\n\n` +
            `⏳ <i>Please wait... This message will update with results when complete.</i>`, { parse_mode: "HTML" });
        // Enqueue the deletion job (worker will handle deleting from all chats and updating status message)
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            statusMessageId: statusMsg.message_id,
            operation: "deleteMessage",
            data: {
                messageDbId: dbMessageId,
                messageDbIds: messageIdsToDelete,
                senderTelegramId: sender.telegram_id,
                senderAlias: senderAlias,
                reason: reason,
            },
            createdAt: Date.now(),
        });
        if (!result.success) {
            // Update status message to show error
            await ctx.api.editMessageText(ctx.chat.id, statusMsg.message_id, `❌ <b>Failed to Queue Deletion</b>\n\n${result.error || "Unknown error"}`, { parse_mode: "HTML" });
            throw new Error(result.error || "Failed to enqueue deletion job");
        }
        // Log the action
        await (0, auditLog_1.auditModAction)(user.alias, senderAlias, "Message Deleted", `${reason} (${deletedCount} message${deletedCount > 1 ? "s" : ""})`);
        logger_1.logger.info(`Admin ${user.id} (${user.alias}) deleted message(s) ${dbMessageId} from ${senderAlias}`, { reason, deletedCount });
    }
    catch (error) {
        logger_1.logger.error("Error deleting message", { error, userId: user.id });
        await (0, auditLog_1.logCriticalError)(`Failed to delete message from ${senderAlias}`, {
            admin: user.alias,
            senderAlias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred while deleting the message.");
    }
});
/**
 * /purge command - Delete multiple messages in a range (admin only)
 *
 * Workflow:
 * 1. Admin sends /purge to enter purge mode
 * 2. Admin replies "start" to the oldest message they want to delete
 * 3. Admin replies "end" to the newest message they want to delete
 * 4. Bot shows confirmation with message count
 * 5. Admin confirms -> all messages in range are deleted from all recipients
 */
exports.contentManagementHandler.command("purge", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getPurgeSession, storePurgeSession, } = await Promise.resolve().then(() => __importStar(require("../callbacks/shared/utilities")));
        // Check if user already has an active session
        const existingSession = getPurgeSession(user.telegram_id);
        if (existingSession) {
            await ctx.reply("⚠️ <b>Purge Session Already Active</b>\n\n" +
                "You already have an active purge session.\n\n" +
                "• Reply <code>start</code> to the oldest message to delete\n" +
                "• Reply <code>end</code> to the newest message to delete\n\n" +
                "Use /cancel_purge to cancel the current session.", { parse_mode: "HTML" });
            return;
        }
        // Create new purge session
        storePurgeSession(user.telegram_id, {
            adminUserId: user.id,
            adminTelegramId: user.telegram_id,
            startedAt: Date.now(),
        });
        await ctx.reply("🗑️ <b>Purge Mode Activated</b>\n\n" +
            "To delete a range of messages:\n\n" +
            "1️⃣ Reply to the <b>oldest</b> message you want to delete with the word <code>start</code>\n\n" +
            "2️⃣ Reply to the <b>newest</b> message you want to delete with the word <code>end</code>\n\n" +
            "All messages between start and end (inclusive) will be deleted from all recipients.\n\n" +
            "⏰ Session expires in 10 minutes.\n" +
            "Use /cancel_purge to abort.", { parse_mode: "HTML" });
        logger_1.logger.info(`Admin ${user.alias} (${user.id}) started purge session`);
    }
    catch (error) {
        logger_1.logger.error("Error starting purge session", { error, userId: user.id });
        await ctx.reply("❌ An error occurred while starting purge mode.");
    }
});
/**
 * /cancel_purge command - Cancel an active purge session
 */
exports.contentManagementHandler.command("cancel_purge", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getPurgeSession, clearPurgeSession } = await Promise.resolve().then(() => __importStar(require("../callbacks/shared/utilities")));
        const existingSession = getPurgeSession(user.telegram_id);
        if (!existingSession) {
            await ctx.reply("ℹ️ No active purge session to cancel.");
            return;
        }
        clearPurgeSession(user.telegram_id);
        await ctx.reply("✅ Purge session cancelled.");
        logger_1.logger.info(`Admin ${user.alias} (${user.id}) cancelled purge session`);
    }
    catch (error) {
        logger_1.logger.error("Error cancelling purge session", { error, userId: user.id });
        await ctx.reply("❌ An error occurred while cancelling purge mode.");
    }
});
/**
 * /msglink command - Generate a message link for a specific user (admin only)
 */
exports.contentManagementHandler.command("msglink", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    // Check if user is replying to a message
    const replyMsg = ctx.message && "reply_to_message" in ctx.message ? ctx.message.reply_to_message : undefined;
    if (!replyMsg) {
        await ctx.reply("❓ <b>Generate Message Link</b>\n\n" +
            "Reply to a message and use:\n\n" +
            "<code>/msglink &lt;user alias&gt;</code>\n\n" +
            "This will generate a deep link to that specific message for the specified user.\n\n" +
            "Example:\n" +
            "1. Reply to a message\n" +
            "2. Type: <code>/msglink JohnDoe</code>\n" +
            "3. Share the link with JohnDoe", { parse_mode: "HTML" });
        return;
    }
    // Get target user alias from command
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❌ Please specify the user alias.\n\n" +
            "Usage: <code>/msglink &lt;user alias&gt;</code>", { parse_mode: "HTML" });
        return;
    }
    const targetAlias = parts.slice(1).join(" ");
    // Get target user
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    // Get the database message ID from the mapping
    const { getOriginalMessageId } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/messageMapper")));
    // getOriginalMessageId now queries database as fallback
    const dbMessageId = await getOriginalMessageId(user.telegram_id, replyMsg.message_id, user.id);
    if (!dbMessageId) {
        await ctx.reply("❌ Cannot find this message (too old or not from lobby).");
        return;
    }
    try {
        // Get the relayed message ID for the target user
        const { getRelayedMessageId } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/messageMapper")));
        const relayedMessageId = await getRelayedMessageId(dbMessageId, targetUser.id);
        if (!relayedMessageId) {
            await ctx.reply(`❌ This message was not relayed to ${(0, telegram_1.escapeHtml)(targetAlias)} (they may have been blocked or the message was deleted).`);
            return;
        }
        // Get message info
        const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../services/mediaService")));
        const message = await getMessageById(dbMessageId);
        if (!message) {
            await ctx.reply("❌ Message not found in database.");
            return;
        }
        const sender = await (0, user_1.getUserById)(message.sender_user_id);
        const senderAlias = sender?.alias || "Unknown";
        // Create a deep link with encoded parameters
        // Format: base64(messageId:userId)
        const linkData = `${dbMessageId}:${targetUser.id}`;
        const encodedData = Buffer.from(linkData).toString("base64url");
        const botUsername = (await ctx.api.getMe()).username;
        const deepLink = `https://t.me/${botUsername}?start=msg_${encodedData}`;
        await ctx.reply(`🔗 <b>Message Link Generated</b>\n\n` +
            `👤 For user: ${(0, telegram_1.escapeHtml)(targetAlias)}\n` +
            `📤 From: ${(0, telegram_1.escapeHtml)(senderAlias)}\n` +
            `📊 Type: ${message.type}\n` +
            `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n\n` +
            `<b>Deep Link:</b>\n` +
            `<code>${deepLink}</code>\n\n` +
            `<b>How to use:</b>\n` +
            `Send this link to ${(0, telegram_1.escapeHtml)(targetAlias)}. When they click it, the bot will forward/quote the message to them.\n\n` +
            `<i>💡 Tip: The link only works for the specific user and will show the message in context.</i>`, { parse_mode: "HTML" });
        await (0, auditLog_1.auditAdminAction)(user.alias, `Message Link Generated`, `For ${targetAlias}, Message ID: ${dbMessageId}, Link: ${deepLink}`);
        logger_1.logger.info(`Admin ${user.alias} generated message link for ${targetAlias}`, {
            dbMessageId,
            relayedMessageId,
            targetUserId: targetUser.id,
            deepLink,
        });
    }
    catch (error) {
        logger_1.logger.error("Error generating message link", { error, userId: user.id });
        await (0, auditLog_1.logCriticalError)(`Failed to generate message link for ${targetAlias}`, {
            admin: user.alias,
            targetAlias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred while generating the message link.");
    }
});
/**
 * /purge_user command - Delete N most recent messages from a specific user (admin only)
 *
 * Usage:
 *   /purge_user <alias> <count>
 *   /purge_user <count>  (when replying to a user's message)
 *
 * Shows confirmation with type breakdown before executing.
 */
exports.contentManagementHandler.command("purge_user", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getPurgeUserSession, storePurgeUserSession, } = await Promise.resolve().then(() => __importStar(require("../callbacks/shared/utilities")));
        // Check for existing session
        const existingSession = getPurgeUserSession(user.telegram_id);
        if (existingSession) {
            await ctx.reply("⚠️ <b>Purge User Session Already Active</b>\n\n" +
                `You already have an active purge session targeting <b>${(0, telegram_1.escapeHtml)(existingSession.targetAlias)}</b>.\n\n` +
                "Use /cancel_purge_user to cancel the current session.", { parse_mode: "HTML" });
            return;
        }
        const messageText = ctx.message.text || "";
        const parts = messageText.split(/\s+/).slice(1); // Remove /purge_user
        let targetAlias = null;
        let count;
        let purgeAll = false;
        // Check if replying to a message
        const replyResult = await (0, shared_1.getAliasFromReply)(ctx);
        if (replyResult.alias) {
            // Reply mode: /purge_user <count|all>
            targetAlias = replyResult.alias;
            if (parts.length === 0) {
                await ctx.reply("❓ <b>Purge User Messages</b>\n\n" +
                    "Usage when replying to a message:\n" +
                    "<code>/purge_user &lt;count|all&gt;</code>\n\n" +
                    "Examples:\n" +
                    "<code>/purge_user 50</code>\n" +
                    "<code>/purge_user all</code>", { parse_mode: "HTML" });
                return;
            }
            if (parts[0].toLowerCase() === "all") {
                purgeAll = true;
            }
            else {
                count = parseInt(parts[0], 10);
            }
        }
        else if (replyResult.errorMessage && parts.length === 1 && (/^\d+$/.test(parts[0]) || parts[0].toLowerCase() === "all")) {
            // Replying but couldn't resolve — show error
            await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
            return;
        }
        else {
            // Non-reply mode: /purge_user <alias> <count|all>
            if (parts.length < 2) {
                await ctx.reply("❓ <b>Purge User Messages</b>\n\n" +
                    "Delete messages from a specific user.\n\n" +
                    "<b>Usage:</b>\n" +
                    "<code>/purge_user &lt;alias&gt; &lt;count|all&gt;</code>\n" +
                    "<code>/purge_user &lt;count|all&gt;</code> (reply to a message)\n\n" +
                    "<b>Examples:</b>\n" +
                    "<code>/purge_user JohnDoe 50</code>\n" +
                    "<code>/purge_user JohnDoe all</code>\n" +
                    "<code>/purge_user 100</code> (replying to a user's message)\n\n" +
                    "Maximum: 500 messages per purge (or use <code>all</code> for no limit).", { parse_mode: "HTML" });
                return;
            }
            // Use extractAliasAndArgs for greedy alias matching
            const { alias, remainingArgs, searchedAlias } = await (0, shared_1.extractAliasAndArgs)(parts);
            if (!alias) {
                const suggestions = await (0, user_1.findSimilarAliases)(searchedAlias || parts.join(" "));
                let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(searchedAlias || parts.join(" "))}" not found.`;
                if (suggestions.length > 0) {
                    message += "\n\n<b>Did you mean:</b>\n";
                    suggestions.forEach((s) => {
                        message += `• ${(0, telegram_1.escapeHtml)(s)}\n`;
                    });
                }
                message += "\n<i>Usage: <code>/purge_user &lt;alias&gt; &lt;count|all&gt;</code></i>";
                await ctx.reply(message, { parse_mode: "HTML" });
                return;
            }
            targetAlias = alias;
            if (remainingArgs.length === 0) {
                await ctx.reply(`❌ Missing message count.\n\n` +
                    `Usage: <code>/purge_user ${(0, telegram_1.escapeHtml)(alias)} &lt;count|all&gt;</code>`, { parse_mode: "HTML" });
                return;
            }
            if (remainingArgs[0].toLowerCase() === "all") {
                purgeAll = true;
            }
            else {
                count = parseInt(remainingArgs[0], 10);
            }
        }
        // Validate count (skip validation when purging all)
        if (!purgeAll) {
            if (!count || isNaN(count) || count < 1) {
                await ctx.reply("❌ Count must be a positive number (1–500), or use <code>all</code>.", { parse_mode: "HTML" });
                return;
            }
            if (count > 500) {
                await ctx.reply("❌ Maximum purge count is 500 messages. Use <code>all</code> for no limit.", { parse_mode: "HTML" });
                return;
            }
        }
        // Resolve target user
        const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
        if (!targetUser) {
            const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
            let message = `❌ User "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
            if (suggestions.length > 0) {
                message += "\n\n<b>Did you mean:</b>\n";
                suggestions.forEach((s) => {
                    message += `• ${(0, telegram_1.escapeHtml)(s)}\n`;
                });
            }
            await ctx.reply(message, { parse_mode: "HTML" });
            return;
        }
        // Block purging users with equal or higher authority
        if (!(0, roleService_1.canModerate)(user, targetUser)) {
            await ctx.reply("❌ You cannot moderate users with equal or higher authority.");
            return;
        }
        // Query messages from target (all or N most recent)
        const messages = await (0, db_1.queryMany)(purgeAll
            ? `SELECT id, type, media_group_id, created_at FROM messages
           WHERE sender_user_id = $1
             AND (is_deleted IS NULL OR is_deleted = FALSE)
           ORDER BY created_at DESC`
            : `SELECT id, type, media_group_id, created_at FROM messages
           WHERE sender_user_id = $1
             AND (is_deleted IS NULL OR is_deleted = FALSE)
           ORDER BY created_at DESC
           LIMIT $2`, purgeAll ? [targetUser.id] : [targetUser.id, count]);
        if (messages.length === 0) {
            await ctx.reply(`ℹ️ No non-deleted messages found for <b>${(0, telegram_1.escapeHtml)(targetAlias)}</b>.`, { parse_mode: "HTML" });
            return;
        }
        const initialCount = messages.length;
        // Expand media groups
        const mediaGroupIds = new Set(messages
            .filter((m) => m.media_group_id)
            .map((m) => m.media_group_id));
        const allMessageIds = new Set(messages.map((m) => m.id));
        const allMessages = [...messages];
        if (mediaGroupIds.size > 0) {
            const expandedMessages = await (0, db_1.queryMany)(`SELECT id, type, media_group_id, created_at FROM messages
         WHERE media_group_id = ANY($1)
           AND (is_deleted IS NULL OR is_deleted = FALSE)`, [Array.from(mediaGroupIds)]);
            for (const m of expandedMessages) {
                if (!allMessageIds.has(m.id)) {
                    allMessageIds.add(m.id);
                    allMessages.push(m);
                }
            }
        }
        // Compute type breakdown
        const typeBreakdown = {};
        for (const m of allMessages) {
            typeBreakdown[m.type] = (typeBreakdown[m.type] || 0) + 1;
        }
        // Compute time range
        const timestamps = allMessages.map((m) => new Date(m.created_at).getTime());
        const oldestMessageAt = new Date(Math.min(...timestamps));
        const newestMessageAt = new Date(Math.max(...timestamps));
        // Calculate time span
        const timeSpanMs = newestMessageAt.getTime() - oldestMessageAt.getTime();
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
        const typeEmoji = {
            text: "💬",
            photo: "📷",
            video: "🎬",
            document: "📁",
            audio: "🎵",
            voice: "🎤",
            animation: "🎞️",
            sticker: "🏷️",
            video_note: "⭕",
        };
        const breakdownStr = Object.entries(typeBreakdown)
            .sort(([, a], [, b]) => b - a)
            .map(([type, c]) => `  ${typeEmoji[type] || "📦"} ${type}: ${c}`)
            .join("\n");
        const expansionWarning = allMessages.length > initialCount
            ? `\n\n⚠️ Media groups expanded count from ${initialCount} → ${allMessages.length}`
            : "";
        // Store session
        storePurgeUserSession(user.telegram_id, {
            adminUserId: user.id,
            adminTelegramId: user.telegram_id,
            targetUserId: targetUser.id,
            targetTelegramId: targetUser.telegram_id,
            targetAlias: targetAlias,
            requestedCount: purgeAll ? allMessages.length : count,
            messageIds: Array.from(allMessageIds),
            expandedFromCount: initialCount,
            typeBreakdown,
            oldestMessageAt,
            newestMessageAt,
            startedAt: Date.now(),
        });
        // Show confirmation
        const statusMsg = await ctx.reply(`⚠️ <b>Confirm User Purge${purgeAll ? " (ALL)" : ""}</b>\n\n` +
            `👤 <b>Target:</b> ${(0, telegram_1.escapeHtml)(targetAlias)}\n` +
            `📊 <b>Messages to delete:</b> ${allMessages.length}${purgeAll ? " (all)" : ""}\n` +
            breakdownStr + "\n\n" +
            `📅 <b>Oldest:</b> ${oldestMessageAt.toLocaleString()}\n` +
            `📅 <b>Newest:</b> ${newestMessageAt.toLocaleString()}\n` +
            `⏱️ <b>Time span:</b> ${timeSpanStr}` +
            expansionWarning + "\n\n" +
            (purgeAll
                ? "Messages &lt;48h will be <b>deleted</b>, messages &gt;48h will be <b>replaced</b> with a placeholder.\n"
                : "") +
            "This will remove these messages from <b>ALL</b> recipients.\n" +
            "<b>This action cannot be undone.</b>", {
            parse_mode: "HTML",
            reply_markup: new grammy_2.InlineKeyboard()
                .text("✅ Confirm Purge", `purge_user:confirm:${user.telegram_id}`)
                .text("❌ Cancel", `purge_user:cancel:${user.telegram_id}`),
        });
        // Store status message ID
        const { getPurgeUserSession: getSession, storePurgeUserSession: storeSession } = await Promise.resolve().then(() => __importStar(require("../callbacks/shared/utilities")));
        const currentSession = getSession(user.telegram_id);
        if (currentSession) {
            storeSession(user.telegram_id, {
                ...currentSession,
                statusMessageId: statusMsg.message_id,
            });
        }
        logger_1.logger.info(`Admin ${user.alias} (${user.id}) initiated user purge: ${allMessages.length} messages from ${targetAlias}${purgeAll ? " (all)" : ""}`, {
            targetUserId: targetUser.id,
            requestedCount: purgeAll ? "all" : count,
            actualCount: allMessages.length,
            initialCount,
        });
    }
    catch (error) {
        logger_1.logger.error("Error starting purge_user command", { error, userId: user.id });
        await ctx.reply("❌ An error occurred. Please try again.");
    }
});
/**
 * /cancel_purge_user command - Cancel an active purge user session
 */
exports.contentManagementHandler.command("cancel_purge_user", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getPurgeUserSession, clearPurgeUserSession } = await Promise.resolve().then(() => __importStar(require("../callbacks/shared/utilities")));
        const existingSession = getPurgeUserSession(user.telegram_id);
        if (!existingSession) {
            await ctx.reply("ℹ️ No active purge user session to cancel.");
            return;
        }
        clearPurgeUserSession(user.telegram_id);
        await ctx.reply("✅ Purge user session cancelled.");
        logger_1.logger.info(`Admin ${user.alias} (${user.id}) cancelled purge user session`);
    }
    catch (error) {
        logger_1.logger.error("Error cancelling purge user session", { error, userId: user.id });
        await ctx.reply("❌ An error occurred while cancelling.");
    }
});
