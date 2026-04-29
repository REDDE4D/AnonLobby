"use strict";
/**
 * Admin Media Management Commands
 * /blockmedia - Block media globally by replying to it
 * /unblockmedia - Unblock media by file_unique_id
 * /listblockedmedia - Show all currently blocked media
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.mediaManagementHandler = void 0;
const grammy_1 = require("grammy");
const shared_1 = require("../shared");
const logger_1 = require("../../../../utils/logger");
const auditLog_1 = require("../../../../utils/auditLog");
const blockedMediaService_1 = require("../../../services/blockedMediaService");
const messageMapper_1 = require("../../../middleware/relay/messageMapper");
const mediaService_1 = require("../../../services/mediaService");
const fileService_1 = require("../../../services/fileService");
const user_1 = require("../../../services/user");
exports.mediaManagementHandler = new grammy_1.Composer();
/**
 * /blockmedia - Block media globally
 * Usage: Reply to media with /blockmedia [reason]
 */
exports.mediaManagementHandler.command("blockmedia", async (ctx) => {
    try {
        // Check admin permission
        if (!(0, shared_1.isAdmin)(ctx)) {
            await ctx.reply("❌ This command is only available to admins.");
            return;
        }
        const user = ctx.dbUser;
        // Check if replying to a message
        const replyMsg = ctx.message && "reply_to_message" in ctx.message
            ? ctx.message.reply_to_message
            : undefined;
        if (!replyMsg) {
            await ctx.reply("❓ <b>Block Media</b>\n\n" +
                "Reply to a media message with:\n" +
                "<code>/blockmedia [reason]</code>\n\n" +
                "This will permanently block this specific file globally. " +
                "No user will be able to send it again.", { parse_mode: "HTML" });
            return;
        }
        // Get original message ID with retry for race conditions with async mapping persistence
        const retryDelays = [200, 500, 1000];
        let dbMessageId;
        for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
            dbMessageId = await (0, messageMapper_1.getOriginalMessageId)(user.telegram_id, replyMsg.message_id, user.id);
            if (dbMessageId)
                break;
            if (attempt < retryDelays.length) {
                logger_1.logger.debug(`[BLOCKMEDIA] Lookup retry ${attempt + 1}/${retryDelays.length}, waiting ${retryDelays[attempt]}ms...`);
                await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
            }
        }
        if (!dbMessageId) {
            await ctx.reply("❌ Cannot identify this message (too old or not from lobby).");
            return;
        }
        // Get message and extract file_unique_id
        const message = await (0, mediaService_1.getMessageById)(dbMessageId);
        if (!message) {
            await ctx.reply("❌ Message not found in database.");
            return;
        }
        // Check if message has media
        if (message.type === "text") {
            await ctx.reply("❌ This message doesn't contain media. Only media files can be blocked.");
            return;
        }
        // Extract file_unique_id
        let fileUniqueId = null;
        if (message.file_id) {
            const file = await (0, fileService_1.getFileById)(message.file_id);
            fileUniqueId = file?.file_unique_id || null;
        }
        else if (message.file_data?.file_unique_id) {
            fileUniqueId = message.file_data.file_unique_id;
        }
        if (!fileUniqueId) {
            await ctx.reply("❌ Cannot extract file information from this message.");
            return;
        }
        // Check if already blocked
        const alreadyBlocked = await (0, blockedMediaService_1.isMediaBlocked)(fileUniqueId);
        if (alreadyBlocked) {
            await ctx.reply("⚠️ <b>Already Blocked</b>\n\n" +
                `This media is already blocked.\n` +
                `<b>Reason:</b> ${alreadyBlocked.reason || "No reason provided"}`, { parse_mode: "HTML" });
            return;
        }
        // Extract reason from command
        const fullText = ctx.message?.text || "";
        const reason = fullText.replace("/blockmedia", "").trim() || "No reason provided";
        // Block the media
        await (0, blockedMediaService_1.blockMedia)(fileUniqueId, user.id, reason);
        // Get sender info for feedback
        const sender = await (0, user_1.getUserById)(message.sender_user_id);
        await ctx.reply(`✅ <b>Media Blocked Globally</b>\n\n` +
            `<b>Type:</b> ${message.type}\n` +
            `<b>Original sender:</b> ${sender?.alias || "Unknown"}\n` +
            `<b>Reason:</b> ${reason}\n\n` +
            `This file will be rejected if anyone attempts to send it again.`, { parse_mode: "HTML" });
        // Audit log
        await (0, auditLog_1.auditModAction)(user.alias, sender?.alias || "Unknown", "Media Blocked Globally", `${reason} (type: ${message.type}, file_id: ${fileUniqueId.substring(0, 12)}...)`);
    }
    catch (error) {
        logger_1.logger.error("Error in /blockmedia command", { error });
        await ctx.reply("❌ An error occurred while blocking this media. Please check logs.");
    }
});
/**
 * /unblockmedia - Unblock media globally
 * Usage: /unblockmedia <file_unique_id>
 */
exports.mediaManagementHandler.command("unblockmedia", async (ctx) => {
    try {
        // Check admin permission
        if (!(0, shared_1.isAdmin)(ctx)) {
            await ctx.reply("❌ This command is only available to admins.");
            return;
        }
        const user = ctx.dbUser;
        // Extract file_unique_id from command
        const fullText = ctx.message?.text || "";
        const fileUniqueId = fullText.replace("/unblockmedia", "").trim();
        if (!fileUniqueId) {
            await ctx.reply("❓ <b>Unblock Media</b>\n\n" +
                "Usage: <code>/unblockmedia &lt;file_unique_id&gt;</code>\n\n" +
                "You can find the file_unique_id in the block notification or audit log.", { parse_mode: "HTML" });
            return;
        }
        // Check if media is blocked
        const blockedRecord = await (0, blockedMediaService_1.isMediaBlocked)(fileUniqueId);
        if (!blockedRecord) {
            await ctx.reply("❌ This media is not currently blocked.");
            return;
        }
        // Unblock the media
        const wasUnblocked = await (0, blockedMediaService_1.unblockMedia)(fileUniqueId, user.id);
        if (wasUnblocked) {
            await ctx.reply(`✅ <b>Media Unblocked</b>\n\n` +
                `File ID: <code>${fileUniqueId.substring(0, 12)}...</code>\n\n` +
                `Users can now send this media again.`, { parse_mode: "HTML" });
            // Audit log
            await (0, auditLog_1.auditModAction)(user.alias, "System", "Media Unblocked Globally", `file_id: ${fileUniqueId.substring(0, 12)}...`);
        }
        else {
            await ctx.reply("❌ Failed to unblock media. It may have already been unblocked.");
        }
    }
    catch (error) {
        logger_1.logger.error("Error in /unblockmedia command", { error });
        await ctx.reply("❌ An error occurred while unblocking this media. Please check logs.");
    }
});
/**
 * /listblockedmedia - Show all currently blocked media
 */
exports.mediaManagementHandler.command("listblockedmedia", async (ctx) => {
    try {
        if (!(0, shared_1.isAdmin)(ctx)) {
            await ctx.reply("❌ This command is only available to admins.");
            return;
        }
        const blockedList = await (0, blockedMediaService_1.getBlockedMedia)();
        if (blockedList.length === 0) {
            await ctx.reply("✅ No media is currently blocked.");
            return;
        }
        const list = blockedList
            .map((item, index) => {
            const shortId = item.file_unique_id.substring(0, 12);
            const date = new Date(item.blocked_at).toLocaleDateString();
            return `${index + 1}. <code>${shortId}...</code> - ${item.reason || "No reason"} (${date})`;
        })
            .join("\n");
        await ctx.reply(`🚫 <b>Blocked Media</b> (${blockedList.length} total)\n\n${list}\n\n` +
            `Use <code>/unblockmedia &lt;file_id&gt;</code> to unblock.`, { parse_mode: "HTML" });
    }
    catch (error) {
        logger_1.logger.error("Error in /listblockedmedia command", { error });
        await ctx.reply("❌ An error occurred while fetching blocked media. Please check logs.");
    }
});
