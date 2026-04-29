"use strict";
/**
 * Main Relay Middleware Module
 *
 * Orchestrates the message relay system by coordinating between
 * all specialized modules (message mapping, quota management, approval flow, etc.)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.relayMiddleware = void 0;
exports.clearAllRelayState = clearAllRelayState;
const mediaService_1 = require("../../services/mediaService");
const rateLimit_1 = require("../../services/rateLimit");
const contentValidationService_1 = require("../../services/contentValidationService");
const logger_1 = require("../../../utils/logger");
const config_1 = require("../../../utils/config");
const time_1 = require("../../../utils/time");
const settingsManager_1 = require("../../../utils/settingsManager");
const roleService_1 = require("../../services/roleService");
const federationService_1 = require("../../services/federationService");
const telegram_1 = require("../../../utils/telegram");
// Import modular components
const relayOrchestrator_1 = require("./relayOrchestrator");
const linkFilter_1 = require("./linkFilter");
const usernameFilter_1 = require("./usernameFilter");
const mediaGroup_1 = require("./mediaGroup");
const singleMessageProcessor_1 = require("./singleMessageProcessor");
const duplicateDetector_1 = require("./duplicateDetector");
const duplicateDetector_2 = require("./duplicateDetector");
const quotaService_1 = require("../../services/quotaService");
const senderThrottle_1 = require("./senderThrottle");
/** Human-readable labels for restriction error messages */
const MEDIA_TYPE_LABELS = {
    photo: "Photos",
    video: "Videos",
    audio: "Audio/Music",
    voice: "Voice messages",
    video_note: "Video notes",
    document: "Documents/Files",
    sticker: "Stickers",
    animation: "GIFs",
};
/**
 * Main relay middleware - handles all incoming messages and relays them to the lobby
 *
 * CRITICAL: This middleware is positioned LAST in the chain to ensure commands and callbacks
 * are ALWAYS prioritized over message relaying. This keeps the bot responsive to admin commands
 * even during high message volume.
 *
 * Middleware chain order (src/bot/index.ts):
 * 1. privateOnlyMiddleware
 * 2. authMiddleware
 * 3. checkBannedMiddleware
 * 4. commandsHandler          <- Commands processed here (terminal, don't call next())
 * 5. moderationHandler        <- Moderation commands processed here (terminal)
 * 6. callbacksHandler         <- Button callbacks processed here (terminal)
 * 7. settingsTextHandler      <- Settings text input processed here
 * 8. moderationTextHandler    <- Moderation text input processed here
 * 9. requireAliasMiddleware
 * 10. relayMiddleware         <- Only reached if no earlier handler matched
 *
 * CRITICAL: Wrapped with configurable timeout to prevent exceeding Telegraf's handler timeout.
 * This prevents "Promise timed out" errors when relaying to many users.
 */
const relayMiddleware = async (ctx, next) => {
    // Skip if not authenticated or no alias set
    if (!ctx.dbUser || !ctx.dbUser.alias) {
        return next();
    }
    // PRIORITY #1: Skip all non-message updates (ensures callbacks/commands stay responsive)
    // This includes: callback_query, inline_query, chosen_inline_result, edited_message, etc.
    if (!ctx.message) {
        return next();
    }
    // PRIORITY #2: Skip messages from group chats (admin/mod group messages should not be relayed)
    // This includes admin group forum topic messages
    if (ctx.chat?.type !== "private") {
        return next();
    }
    // Safe to capture here: the guard above ensures ctx.chat is a private chat
    const chatId = ctx.chat.id;
    const msg = ctx.message;
    // PRIORITY #3: Skip commands (redundant safety check - commands are already handled upstream)
    if ("text" in msg && msg.text && msg.text.startsWith("/")) {
        return next();
    }
    // PRIORITY #4: Federation assignment check — ensure user belongs to this bot.
    // Without this, users who exist on multiple federated bots (e.g., from before
    // federation was set up) can submit media and trigger approval requests on the
    // wrong bot. Uses knownUserIds cache so the dashboard HTTP call only happens
    // once per user per bot instance lifetime.
    if ((0, federationService_1.isInFederation)() && !(0, federationService_1.isKnownUser)(ctx.dbUser.telegram_id)) {
        try {
            const assignment = await (0, federationService_1.checkUserAssignment)(ctx.dbUser.telegram_id);
            const myBotId = settingsManager_1.settingsManager.getDashboardBotId();
            if (assignment.status === "assigned" &&
                assignment.assignedBotId &&
                assignment.assignedBotId !== myBotId &&
                assignment.botUsername) {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, `🔀 <b>Wrong Bot</b>\n\n` +
                    `You are assigned to a different lobby instance.\n\n` +
                    `Please use @${(0, telegram_1.escapeHtml)(assignment.botUsername)} instead.`, { parse_mode: "HTML" });
                return;
            }
            if (assignment.status === "banned") {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, `🚫 <b>Access Denied</b>\n\nYou have been banned from this lobby network.`, { parse_mode: "HTML" });
                return;
            }
            // User is assigned to this bot — cache it
            (0, federationService_1.addKnownUser)(ctx.dbUser.telegram_id);
        }
        catch (error) {
            // Fail open but do NOT cache — recheck next message
            logger_1.logger.warn("[Federation] Relay federation check failed, allowing message", { error });
        }
    }
    // Create unique message identifier
    const messageKey = `${ctx.dbUser.telegram_id}:${msg.message_id}`;
    // Check if we're already processing this exact message (duplicate protection)
    if (relayOrchestrator_1.processingMessages.has(messageKey)) {
        logger_1.logger.warn(`[RELAY] Already processing message ${messageKey}, skipping duplicate`);
        return;
    }
    // Enforce size limit to prevent memory exhaustion (force cleanup oldest 10% if at capacity)
    (0, relayOrchestrator_1.enforceProcessingMessagesLimit)();
    // Mark message as being processed with timestamp
    relayOrchestrator_1.processingMessages.set(messageKey, Date.now());
    try {
        // Wrap the entire relay process with timeout protection
        // Self-hosted Bot API: 7 minutes (needs to download/upload media)
        // Official API: 3.5 minutes (uses file_id, faster)
        const timeoutMs = config_1.config.messageRelayTimeoutMs;
        await (0, time_1.withTimeout)(relayMessageWithHandling(ctx, msg), timeoutMs, `Message relay timed out after ${timeoutMs / 1000} seconds for user ${ctx.dbUser.id}`);
    }
    catch (error) {
        if (error instanceof time_1.TimeoutError) {
            // Handle timeout specifically
            logger_1.logger.error(`[RELAY] Message processing timeout for user ${ctx.dbUser.id}`, {
                error: error.message,
                userId: ctx.dbUser.id,
                username: ctx.dbUser.username,
                messageType: (0, mediaService_1.getMessageType)(ctx),
            });
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠️ <b>Processing Timeout</b>\n\n" +
                    "Your message took too long to process due to high server load. " +
                    "It may have been partially delivered. Please contact support if you continue experiencing issues.", { parse_mode: "HTML" });
            }
            catch (replyError) {
                logger_1.logger.error("Failed to send timeout notification", {
                    error: replyError,
                });
            }
        }
        else {
            // Handle other errors
            (0, logger_1.logError)(error, { userId: ctx.dbUser.id });
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠ An error occurred while processing your message.");
            }
            catch (replyError) {
                logger_1.logger.error("Failed to send error notification", {
                    error: replyError,
                });
            }
        }
    }
    finally {
        // Always clean up processing flag
        relayOrchestrator_1.processingMessages.delete(messageKey);
    }
    // Note: We don't call next() here because relay middleware is terminal
    // The message has been fully handled at this point
};
exports.relayMiddleware = relayMiddleware;
/**
 * Internal relay message handling (separated for timeout wrapping)
 */
async function relayMessageWithHandling(ctx, msg) {
    const messageType = (0, mediaService_1.getMessageType)(ctx);
    if (!messageType) {
        return;
    }
    const userId = ctx.dbUser.id;
    // Safe: this function is only called from relayMiddleware which guards for private chat
    const chatId = ctx.chat.id;
    // Check maintenance mode - block all messages for regular users
    // Roles with bypass_maintenance can bypass maintenance mode
    const maintenanceMode = settingsManager_1.settingsManager.getMaintenanceMode();
    if (maintenanceMode) {
        const isBypassAllowed = (0, roleService_1.getUserRole)(ctx.dbUser)?.bypass_maintenance ?? false;
        if (!isBypassAllowed) {
            const reason = settingsManager_1.settingsManager.getMaintenanceReason();
            const endTime = settingsManager_1.settingsManager.getMaintenanceEndTime();
            let message = '🛠️ <b>Maintenance Mode Active</b>\n\n';
            message += `${reason || 'System maintenance in progress.'}\n\n`;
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
                        message += `⏱️ Expected duration: ${minutes} minute${minutes !== 1 ? 's' : ''}\n`;
                    }
                    message += `🕐 Expected end: ${endTime.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`;
                }
                else {
                    message += `⏱️ Maintenance ending soon...`;
                }
            }
            else {
                message += '⏱️ Duration: Indefinite';
            }
            message += '\n\n<i>Please try again later.</i>';
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, message, { parse_mode: 'HTML' });
            return;
        }
        // Privileged role bypass - log for audit
        const roleName = (0, roleService_1.getUserRole)(ctx.dbUser)?.name ?? ctx.dbUser.role;
        logger_1.logger.info(`[Maintenance] ${roleName} ${ctx.dbUser.alias} bypassed maintenance mode`);
    }
    // Check global content restrictions
    const canBypass = ((0, roleService_1.getUserRole)(ctx.dbUser)?.bypass_content_restrictions ?? false) ||
        ctx.dbUser.is_whitelisted;
    if (!canBypass) {
        if (settingsManager_1.settingsManager.getMessagesRestricted() && messageType === "text") {
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "🔒 <b>Messages Restricted</b>\n\n" +
                "Text messages are currently restricted by administrators. " +
                "Only whitelisted users can send messages at this time.", { parse_mode: "HTML" });
            return;
        }
        if (messageType !== "text" && settingsManager_1.settingsManager.isMediaTypeRestricted(messageType)) {
            const label = MEDIA_TYPE_LABELS[messageType] || "This media type";
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, `🔒 <b>${label} Restricted</b>\n\n` +
                `${label} ${label === "This media type" ? "is" : "are"} currently restricted by administrators. ` +
                "Only whitelisted users can send this type of content at this time.", { parse_mode: "HTML" });
            return;
        }
    }
    // Log incoming message details for debugging
    const hasReplyToMessage = "reply_to_message" in msg && !!msg.reply_to_message;
    logger_1.logger.info(`[RELAY] Incoming message: user=${userId}, type=${messageType}, ` +
        `hasMediaGroupId=${"media_group_id" in msg}, ` +
        `mediaGroupId=${msg.media_group_id || "none"}, ` +
        `messageId=${msg.message_id}, ` +
        `hasReplyTo=${hasReplyToMessage}${hasReplyToMessage ? `, replyToMsgId=${msg.reply_to_message.message_id}` : ""}`);
    // Check if sender should be throttled (has pending messages in queue)
    // Skip throttling for media groups - they have their own buffering logic
    const isMediaGroup = "media_group_id" in msg && msg.media_group_id;
    if (!isMediaGroup && (0, senderThrottle_1.shouldThrottleSender)(userId)) {
        logger_1.logger.info(`[RELAY] Sender ${userId} is being throttled, queuing message`);
        // Queue this message for later processing
        const queued = (0, senderThrottle_1.queueSenderMessage)(ctx, msg, messageType);
        if (!queued) {
            // Queue is full - notify user
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠️ <b>Too Many Messages</b>\n\n" +
                "You're sending messages too quickly. Please slow down and try again.", { parse_mode: "HTML" });
            return;
        }
        // Provide immediate feedback - message is queued
        const stats = (0, senderThrottle_1.getSenderQueueStats)(userId);
        if (stats && stats.queueLength > 0) {
            try {
                const feedbackMsg = await ctx.api.sendMessage(chatId, `📬 <b>Message Queued</b>\n\n` +
                    `Position in queue: ${stats.queueLength}\n` +
                    `Estimated relay time: ${Math.round(stats.queueLength * 0.5)} seconds`, { parse_mode: "HTML" });
                // Delete feedback after 10 seconds (increased from 3s for better visibility)
                setTimeout(async () => {
                    try {
                        await ctx.api.deleteMessage(chatId, feedbackMsg.message_id);
                    }
                    catch (e) {
                        // Ignore deletion errors
                    }
                }, 10000);
            }
            catch (e) {
                logger_1.logger.warn("Failed to send queue feedback", { error: e });
            }
        }
        // Start processing the queue (will process this and any other queued messages)
        // This runs in the background - don't await
        (0, senderThrottle_1.processSenderQueue)(userId, singleMessageProcessor_1.handleSingleMessage).catch((error) => {
            logger_1.logger.error(`[SENDER_THROTTLE] Error processing queue for user ${userId}`, { error });
        });
        return;
    }
    // Check for links in message text or caption
    const messageText = ("text" in msg && msg.text) || ("caption" in msg && msg.caption) || "";
    if ((0, linkFilter_1.containsLinks)(messageText) && !(0, linkFilter_1.canPostLinks)(ctx.dbUser)) {
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠️ <b>Links Not Allowed</b>\n\n" +
            "Only moderators and administrators can post links in the lobby.\n" +
            "Please remove any URLs from your message.", { parse_mode: "HTML" });
        return;
    }
    // Check for usernames in message text or caption (if blocking enabled)
    if (settingsManager_1.settingsManager.getUsernameBlockingEnabled()) {
        const messageText = ("text" in msg && msg.text) || ("caption" in msg && msg.caption) || "";
        const messageEntities = ("entities" in msg && msg.entities) ||
            ("caption_entities" in msg && msg.caption_entities) ||
            undefined;
        if ((0, usernameFilter_1.containsUsernames)(messageText, messageEntities) &&
            !(0, usernameFilter_1.canPostUsernames)(ctx.dbUser)) {
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠️ <b>Usernames Not Allowed</b>\n\n" +
                "Only moderators and administrators can post Telegram usernames (@username) in the lobby.\n" +
                "Please remove any usernames from your message.", { parse_mode: "HTML" });
            return;
        }
    }
    // Reject messages forwarded from the bot itself
    if ((0, duplicateDetector_1.isForwardedFromBot)(ctx, msg)) {
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠️ <b>Forwarded Message Rejected</b>\n\n" +
            "You cannot forward messages from this bot back to the lobby.", { parse_mode: "HTML" });
        return;
    }
    // Check if media is globally blocked by admin
    const isBlocked = await (0, duplicateDetector_2.checkForBlockedMedia)(msg, messageType);
    if (isBlocked) {
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "❌ This media has been blocked by moderators.", { parse_mode: "HTML" });
        logger_1.logger.info("User attempted to send blocked media", {
            userId: ctx.dbUser.id,
            alias: ctx.dbUser.alias,
            messageType,
        });
        return;
    }
    // Check for duplicate media (only for media types, not text)
    const isDuplicate = await (0, duplicateDetector_2.checkForDuplicateMedia)(ctx.dbUser.id, msg, messageType);
    if (isDuplicate) {
        const windowMinutes = settingsManager_1.settingsManager.getDuplicateDetectionWindowMinutes();
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠️ <b>Duplicate Media Detected</b>\n\n" +
            `You already sent this exact media within the last ${windowMinutes} minute${windowMinutes !== 1 ? 's' : ''}.\n` +
            "Please wait before sending it again.", { parse_mode: "HTML" });
        return;
    }
    // Check if re-applying user is trying to re-submit previously rejected media
    if (!(0, quotaService_1.hasMetInitialQuota)(ctx.dbUser)) {
        const wasPreviouslyRejected = await (0, duplicateDetector_2.checkForPreviouslyRejectedMedia)(ctx.dbUser.id, msg, messageType);
        if (wasPreviouslyRejected) {
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, "⚠️ <b>Previously Submitted Media</b>\n\n" +
                "This media was part of a previous rejected application.\n" +
                "Please submit different photos or videos.", { parse_mode: "HTML" });
            return;
        }
    }
    // Validate message content (spam detection, length limits, file validation)
    const validationResult = (0, contentValidationService_1.validateMessage)(msg);
    if (!validationResult.isValid) {
        logger_1.logger.warn("Message failed content validation", {
            userId: ctx.dbUser.id,
            alias: ctx.dbUser.alias,
            reason: validationResult.reason,
            severity: validationResult.severity,
        });
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, `⚠️ <b>Message Rejected</b>\n\n${validationResult.reason}\n\n` +
            "Please modify your message and try again.", { parse_mode: "HTML" });
        return;
    }
    // Check for media groups (albums)
    if ("media_group_id" in msg && msg.media_group_id) {
        logger_1.logger.info(`[RELAY] Media group item detected: mediaGroupId=${msg.media_group_id}, user=${ctx.dbUser.id}, type=${messageType}`);
        // Media groups are buffered and rate limit is checked when the group is processed
        await (0, mediaGroup_1.handleMediaGroupItem)(ctx, msg, messageType, msg.media_group_id);
        return;
    }
    else {
        logger_1.logger.info(`[RELAY] Single message (no media_group_id): user=${ctx.dbUser.id}, type=${messageType}`);
    }
    // Check user-level rate limiting (anti-spam) for single messages
    const rateLimitCheck = (0, rateLimit_1.checkUserRateLimit)(ctx.dbUser.id);
    if (!rateLimitCheck.allowed) {
        let message = `⚠️ <b>Rate Limit Exceeded</b>\n\n${rateLimitCheck.reason}`;
        // Add block expiry information if auto-blocked
        if (rateLimitCheck.autoBlocked && rateLimitCheck.blockExpiresAt) {
            const timeRemaining = rateLimitCheck.blockExpiresAt.getTime() - Date.now();
            const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));
            message += `\n\n<i>Your messages will automatically be unblocked in ${minutesRemaining} minute${minutesRemaining !== 1 ? "s" : ""}.</i>`;
        }
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, chatId, message, {
            parse_mode: "HTML",
        });
        return;
    }
    // Handle single message (text or single media)
    await (0, singleMessageProcessor_1.handleSingleMessage)(ctx, msg, messageType);
}
/**
 * Clear all relay state (for emergency recovery)
 * Clears processing message tracking and media group buffers
 */
function clearAllRelayState() {
    relayOrchestrator_1.processingMessages.clear();
    (0, mediaGroup_1.clearMediaGroupState)();
    logger_1.logger.info("[RELAY] All relay state cleared (processingMessages, processingMediaGroups, mediaGroupBuffers)");
}
