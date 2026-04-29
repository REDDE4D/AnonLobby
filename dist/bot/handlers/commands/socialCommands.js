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
exports.socialCommands = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../services/user");
const config_1 = require("../../../utils/config");
const settingsManager_1 = require("../../../utils/settingsManager");
const logger_1 = require("../../../utils/logger");
const blockService_1 = require("../../services/blockService");
const rateLimit_1 = require("../../services/rateLimit");
const telegram_1 = require("../../../utils/telegram");
const recipientFilter_1 = require("../../services/user/recipientFilter");
const rankService_1 = require("../../services/rankService");
const topicService = __importStar(require("../../services/topicService"));
const roleService_1 = require("../../services/roleService");
const rateLimit_2 = require("../../services/rateLimit");
exports.socialCommands = new grammy_1.Composer();
/**
 * /block command
 */
exports.socialCommands.command("block", async (ctx) => {
    const user = ctx.dbUser;
    // Rate limit check
    const rateLimitCheck = (0, rateLimit_1.checkCommandRateLimit)(user.id, "block");
    if (!rateLimitCheck.allowed) {
        await ctx.reply(`⚠️ ${rateLimitCheck.reason}`);
        return;
    }
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    const message = ctx.message;
    const args = message.text.split(" ").slice(1);
    // Check if this is a reply to a message
    let targetAlias = null;
    if (args.length === 0) {
        // Try to get alias from reply
        if ("reply_to_message" in message && message.reply_to_message) {
            const replyMsg = message.reply_to_message;
            const { getOriginalMessageId } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/messageMapper")));
            // Retry with backoff to handle race conditions with async mapping persistence
            const retryDelays = [200, 500, 1000];
            let dbMessageId;
            for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
                dbMessageId = await getOriginalMessageId(user.telegram_id, replyMsg.message_id, user.id);
                if (dbMessageId)
                    break;
                if (attempt < retryDelays.length) {
                    await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
                }
            }
            if (dbMessageId) {
                const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../services/mediaService")));
                const originalMessage = await getMessageById(dbMessageId);
                if (originalMessage) {
                    const sender = await (0, user_1.getUserById)(originalMessage.sender_user_id);
                    targetAlias = sender?.alias || null;
                }
            }
        }
    }
    else {
        targetAlias = args.join(" ");
    }
    if (!targetAlias) {
        await ctx.reply("❓ <b>Block/Unblock User</b>\n\n" +
            "Usage: `/block <alias>` or reply to a message with `/block`\n\n" +
            "This will toggle blocking for the specified user.", { parse_mode: "HTML" });
        return;
    }
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        // Generic error message to prevent user enumeration
        // Don't show suggestions to regular users (security concern)
        await ctx.reply(`❌ User not found. Please check the alias and try again.`, { parse_mode: "HTML" });
        return;
    }
    if (targetUser.id === user.id) {
        await ctx.reply("❌ You cannot block yourself.");
        return;
    }
    const nowBlocked = await (0, blockService_1.toggleBlock)(user.id, targetUser.id);
    // Invalidate the blocked user's recipient cache (their recipient list changed)
    (0, recipientFilter_1.invalidateRecipientCacheForBlockedUser)(targetUser.id);
    if (nowBlocked) {
        await ctx.reply(`🚷 You have blocked ${(0, telegram_1.escapeHtml)(targetAlias)}. You will no longer see their messages.`);
    }
    else {
        await ctx.reply(`✅ You have unblocked ${(0, telegram_1.escapeHtml)(targetAlias)}.`);
    }
});
/**
 * /flag command - flag inappropriate content
 */
exports.socialCommands.command("flag", async (ctx) => {
    const user = ctx.dbUser;
    // Rate limit check
    const rateLimitCheck = (0, rateLimit_1.checkCommandRateLimit)(user.id, "flag");
    if (!rateLimitCheck.allowed) {
        await ctx.reply(`⚠️ ${rateLimitCheck.reason}`);
        return;
    }
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    // Check if user is replying to a message
    const message = ctx.message;
    if (!("reply_to_message" in message) || !message.reply_to_message) {
        await ctx.reply("❓ <b>How to Flag Content</b>\n\n" +
            "Reply to a message you want to flag, then use:\n\n" +
            "<code>/flag [optional reason]</code>\n\n" +
            "Example:\n" +
            "1. Reply to the message\n" +
            "2. Type: <code>/flag spam</code>", { parse_mode: "HTML" });
        return;
    }
    const replyMsg = message.reply_to_message;
    // Get the database message ID from the mapping
    const { getOriginalMessageId } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/messageMapper")));
    // Retry with backoff to handle race conditions with async mapping persistence
    const retryDelays = [200, 500, 1000];
    let dbMessageId;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        dbMessageId = await getOriginalMessageId(user.telegram_id, replyMsg.message_id, user.id);
        if (dbMessageId)
            break;
        if (attempt < retryDelays.length) {
            await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
        }
    }
    if (!dbMessageId) {
        // Try to get more specific error information
        const { query } = await Promise.resolve().then(() => __importStar(require("../../../db")));
        // Check if there's ANY message with this telegram message ID (regardless of recipient)
        const result = await query(`SELECT m.created_at
       FROM messages m
       JOIN relayed_messages rm ON m.id = rm.message_id
       WHERE rm.telegram_message_id = $1
       LIMIT 1`, [replyMsg.message_id]);
        if (result.rows.length === 0) {
            // Message not found at all - not from lobby
            await ctx.reply("❌ <b>Cannot Flag Message</b>\n\n" +
                "This message is not from the lobby or could not be found.", { parse_mode: "HTML" });
            return;
        }
        // Message exists, check if it's too old
        const messageAge = Date.now() - new Date(result.rows[0].created_at).getTime();
        const maxAge = 24 * 60 * 60 * 1000; // 24 hours
        if (messageAge > maxAge) {
            const hoursOld = Math.round(messageAge / (60 * 60 * 1000));
            await ctx.reply("❌ <b>Cannot Flag Message</b>\n\n" +
                `This message is ${hoursOld} hours old. Only messages from the past 24 hours can be flagged.\n\n` +
                `If you have serious concerns about older content, please contact an administrator.`, { parse_mode: "HTML" });
            return;
        }
        // Message exists and not too old, but mapping not found (shouldn't happen)
        await ctx.reply("❌ <b>Cannot Flag Message</b>\n\n" +
            "Could not identify this message. Please try again or contact an administrator.", { parse_mode: "HTML" });
        return;
    }
    // Extract reason from command (everything after "/flag ")
    const messageText = message.text;
    const reason = messageText.replace("/flag", "").trim();
    if (!reason) {
        await ctx.reply("❌ <b>Reason Required</b>\n\n" +
            "Please provide a reason for flagging this message.\n\n" +
            "<b>Usage:</b> <code>/flag [reason]</code>\n" +
            "<b>Example:</b> <code>/flag Spam content</code>", { parse_mode: "HTML" });
        return;
    }
    try {
        const { createFlag, hasUserFlaggedMessage } = await Promise.resolve().then(() => __importStar(require("../../services/flagService")));
        // Check if user already flagged this message
        const alreadyFlagged = await hasUserFlaggedMessage(user.id, dbMessageId);
        if (alreadyFlagged) {
            await ctx.reply("⚠️ You have already flagged this message.");
            return;
        }
        // Create the flag
        const flag = await createFlag(user.id, dbMessageId, reason);
        // Send flag notification (routed based on topics settings)
        const { sendFlagNotification } = await Promise.resolve().then(() => __importStar(require("../../services/flagNotificationService")));
        await sendFlagNotification(ctx.api, flag, dbMessageId, user.alias, reason);
        await ctx.reply("✅ <b>Content Flagged</b>\n\n" +
            "Thank you for reporting. Admins have been notified.", { parse_mode: "HTML" });
        logger_1.logger.info(`User ${user.id} (${user.alias}) flagged message ${dbMessageId}`);
    }
    catch (error) {
        logger_1.logger.error("Error flagging message", { error, userId: user.id });
        await ctx.reply("❌ An error occurred while flagging. Please try again.");
    }
});
/**
 * /invite (or /recommend) command - Recommend someone for an invite
 * Usage: /invite [optional reason]
 */
exports.socialCommands.command(["invite", "recommend"], async (ctx) => {
    const user = ctx.dbUser;
    // Rate limit check
    const rateLimitCheck = (0, rateLimit_1.checkCommandRateLimit)(user.id, "invite");
    if (!rateLimitCheck.allowed) {
        await ctx.reply(`⚠️ ${rateLimitCheck.reason}`);
        return;
    }
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    if (!user.is_approved) {
        await ctx.reply("❌ You must be an approved member to invite others.");
        return;
    }
    // Check if invite-only mode is enabled
    if (!settingsManager_1.settingsManager.getInviteOnlyEnabled()) {
        await ctx.reply(`ℹ️ <b>Invite-only mode is currently disabled.</b>\n\n` +
            `Anyone can join the lobby directly.`, { parse_mode: "HTML" });
        return;
    }
    const { createInvitation, canUserInvite, updateInvitationNotificationMessageId, } = await Promise.resolve().then(() => __importStar(require("../../services/invitationService")));
    // Check if user can invite (not banned, under limit)
    const canInviteResult = await canUserInvite(user.id);
    if (!canInviteResult.canInvite) {
        await ctx.reply(`❌ ${canInviteResult.reason}`, { parse_mode: "HTML" });
        return;
    }
    // Extract optional reason from message text
    const reason = ctx.message.text.split(" ").slice(1).join(" ").trim() || null;
    // Create invitation
    const result = await createInvitation(user.id, reason);
    if (!result.success || !result.invitation) {
        await ctx.reply(`❌ ${result.error || "Failed to create invitation."}`, {
            parse_mode: "HTML",
        });
        return;
    }
    const invitation = result.invitation;
    // Notify user
    await ctx.reply(`✅ <b>Invitation Request Submitted</b>\n\n` +
        `Your recommendation has been sent to the admin team for review.\n` +
        (reason ? `📝 Reason: ${(0, telegram_1.escapeHtml)(reason)}\n` : "") +
        `\nYou'll be notified once it's approved or rejected.\n\n` +
        `<i>Pending invitations: ${(canInviteResult.currentCount || 0) + 1}/${canInviteResult.maxAllowed}</i>`, { parse_mode: "HTML" });
    // Send notification to admin group
    if (config_1.config.adminGroupChatId) {
        try {
            const rankEmoji = (0, rankService_1.getRankEmoji)(user.reputation);
            const notificationText = `🎟 <b>New Invite Recommendation</b>\n\n` +
                `<b>From:</b> ${rankEmoji} ${(0, telegram_1.escapeHtml)(user.alias)}\n` +
                `<b>Reason:</b> <i>${(0, telegram_1.escapeHtml)(reason || "No reason provided")}</i>\n\n` +
                `<b>Pending invitations by this user:</b> ${(canInviteResult.currentCount || 0) + 1}/${canInviteResult.maxAllowed}\n` +
                `<b>Invite strikes:</b> ${canInviteResult.strikeCount || 0}/${canInviteResult.strikeThreshold}\n\n` +
                `<b>Invitation ID:</b> <code>#${invitation.id}</code>`;
            const keyboard = new grammy_1.InlineKeyboard()
                .text("✅ Approve Invite", `invite_approve:${invitation.id}`)
                .text("❌ Reject Invite", `invite_reject:${invitation.id}`);
            const sentMessage = await ctx.api.sendMessage(config_1.config.adminGroupChatId, notificationText, {
                parse_mode: "HTML",
                reply_markup: keyboard,
            });
            // Store notification message ID for later editing
            await updateInvitationNotificationMessageId(invitation.id, sentMessage.message_id);
        }
        catch (error) {
            logger_1.logger.error("Failed to send invite notification to admin group", {
                error,
                invitationId: invitation.id,
            });
        }
    }
    else {
        logger_1.logger.warn("Cannot send invite notification: adminGroupChatId is not configured", {
            invitationId: invitation.id,
        });
    }
    logger_1.logger.info(`User ${user.id} (${user.alias}) submitted invite recommendation`, {
        invitationId: invitation.id,
        reason,
    });
});
/**
 * /blocktopic command - Mute/unmute a topic
 * Must be used inside a topic thread
 */
exports.socialCommands.command("blocktopic", async (ctx) => {
    const user = ctx.dbUser;
    if (!settingsManager_1.settingsManager.getTopicsEnabled()) {
        await ctx.reply("Topics are not enabled.");
        return;
    }
    const msg = ctx.message;
    if (!msg.message_thread_id) {
        await ctx.reply("❓ <b>Mute/Unmute Topic</b>\n\n" +
            "Use this command inside a topic thread to mute or unmute it.\n" +
            "Muted topics won't relay messages to you.", { parse_mode: "HTML" });
        return;
    }
    const topic = await topicService.getTopicByThreadId(user.id, msg.message_thread_id);
    if (!topic) {
        await ctx.reply("❌ Could not identify this topic.", {
            message_thread_id: msg.message_thread_id,
        });
        return;
    }
    const isBlocked = await topicService.isTopicBlockedByUser(user.id, topic.id);
    if (isBlocked) {
        await topicService.unblockTopicForUser(user.id, topic.id);
        (0, recipientFilter_1.invalidateRecipientCacheForSender)(user.id);
        await ctx.reply(`✅ Unmuted topic: <b>${(0, telegram_1.escapeHtml)(topic.name)}</b>\n\nYou will receive messages from this topic again.`, {
            parse_mode: "HTML",
            message_thread_id: msg.message_thread_id,
        });
    }
    else {
        await topicService.blockTopicForUser(user.id, topic.id);
        (0, recipientFilter_1.invalidateRecipientCacheForSender)(user.id);
        await ctx.reply(`🔇 Muted topic: <b>${(0, telegram_1.escapeHtml)(topic.name)}</b>\n\nYou will no longer receive messages from this topic.\nUse /blocktopic again to unmute.`, {
            parse_mode: "HTML",
            message_thread_id: msg.message_thread_id,
        });
    }
    logger_1.logger.info(`User ${user.id} (${user.alias}) ${isBlocked ? "unmuted" : "muted"} topic "${topic.name}" (id=${topic.id})`);
});
/**
 * /resynctopics command
 * Creates only missing topic threads in the user's chat (does NOT delete existing ones)
 */
exports.socialCommands.command("resynctopics", async (ctx) => {
    const user = ctx.dbUser;
    if (!settingsManager_1.settingsManager.getTopicsEnabled()) {
        await ctx.reply("Topics are not enabled.");
        return;
    }
    const rateLimitCheck = (0, rateLimit_1.checkCommandRateLimit)(user.id, "resynctopics");
    if (!rateLimitCheck.allowed) {
        await ctx.reply(`⚠️ ${rateLimitCheck.reason}`);
        return;
    }
    const statusMsg = await ctx.reply("🔄 <b>Resyncing topics...</b>\n\nThis may take a moment.", { parse_mode: "HTML" });
    try {
        // Determine if user has mod/admin access for admin-only topics
        const isAdmin = (0, roleService_1.hasAnyPermission)(user, ["manage_topics", "manage_settings"]);
        // Only create missing topics — existing mappings are preserved
        const result = await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isAdmin, user.is_whitelisted);
        const summary = `✅ <b>Topics Resynced</b>\n\n` +
            `Created: ${result.created}\n` +
            `Already existed: ${result.skipped}\n` +
            (result.failed > 0 ? `Failed: ${result.failed}\n` : "");
        try {
            await ctx.api.editMessageText(ctx.chat.id, statusMsg.message_id, summary, { parse_mode: "HTML" });
        }
        catch {
            await (0, rateLimit_2.sendMessageRateLimited)(ctx.api, ctx.chat.id, summary, { parse_mode: "HTML" });
        }
        logger_1.logger.info(`[TOPIC_RESYNC] User ${user.id} (${user.alias}) resynced topics: created=${result.created}, skipped=${result.skipped}, failed=${result.failed}`);
    }
    catch (error) {
        logger_1.logger.error(`[TOPIC_RESYNC] Failed for user ${user.id}`, { error });
        try {
            await ctx.api.editMessageText(ctx.chat.id, statusMsg.message_id, "❌ Failed to resync topics. Please try again later.", { parse_mode: "HTML" });
        }
        catch {
            await ctx.reply("❌ Failed to resync topics. Please try again later.");
        }
    }
});
