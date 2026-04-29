"use strict";
/**
 * Flag View Actions
 * Handles viewing and dismissing flagged content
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
exports.flagViewActions = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const telegram_1 = require("../../../../utils/telegram");
const config_1 = require("../../../../utils/config");
const mediaService_1 = require("../../../services/mediaService");
const helpers_1 = require("../shared/helpers");
const notificationRouting_1 = require("../../../../utils/notificationRouting");
exports.flagViewActions = new grammy_1.Composer();
/**
 * Handle view flag callback - displays the flagged content to moderators
 */
exports.flagViewActions.callbackQuery(/^view_flag:(\d+)$/, async (ctx) => {
    const flagId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (user.role !== "admin" && user.role !== "mod") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin/Mod only");
        return;
    }
    try {
        const { getFlagById } = await Promise.resolve().then(() => __importStar(require("../../../services/flagService")));
        const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        const flag = await getFlagById(flagId);
        if (!flag) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Flag not found");
            return;
        }
        const message = await getMessageById(flag.message_id);
        if (!message) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Flagged message not found");
            return;
        }
        const sender = await getUserById(message.sender_user_id);
        const flagger = await getUserById(flag.flagged_by_user_id);
        // Build header with flag details
        let header = `📋 <b>Flagged Content</b>\n\n`;
        header += `<b>Flag ID:</b> #${flag.id}\n`;
        header += `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flagger?.alias || "Unknown")}\n`;
        header += `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(sender?.alias || "Unknown")}\n`;
        header += `<b>Type:</b> ${message.type}\n`;
        header += `<b>Date:</b> ${new Date(message.created_at).toLocaleString()}\n`;
        header += `<b>Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}`;
        const sendOptions = { parse_mode: "HTML" };
        const callbackMessage = ctx.callbackQuery?.message;
        if (callbackMessage && "message_thread_id" in callbackMessage) {
            sendOptions.message_thread_id = callbackMessage.message_thread_id;
        }
        // If it's a text message, send as text
        if (message.type === "text") {
            const fullMessage = header + `\n\n<b>Message:</b>\n${message.caption || "No text"}`;
            await ctx.api.sendMessage(ctx.chat.id, fullMessage, sendOptions);
            await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Content displayed");
            return;
        }
        // For media messages, send the actual media file
        const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
        if (fileData) {
            const fileId = fileData.file_id;
            if (!fileId) {
                await ctx.api.sendMessage(ctx.chat.id, header + `\n\n<i>Media file not available</i>`, sendOptions);
                await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ Media file not found");
                return;
            }
            // Add caption to the media
            const caption = header +
                (message.caption ? `\n\n<b>Caption:</b>\n${message.caption}` : "");
            const mediaOptions = { caption, parse_mode: "HTML" };
            if (callbackMessage && "message_thread_id" in callbackMessage) {
                mediaOptions.message_thread_id = callbackMessage.message_thread_id;
            }
            // Send the appropriate media type
            try {
                let sentMessage;
                switch (message.type) {
                    case "photo":
                        sentMessage = await ctx.api.sendPhoto(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "video":
                        sentMessage = await ctx.api.sendVideo(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "document":
                        sentMessage = await ctx.api.sendDocument(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "audio":
                        sentMessage = await ctx.api.sendAudio(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "voice":
                        sentMessage = await ctx.api.sendVoice(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "animation":
                        sentMessage = await ctx.api.sendAnimation(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "video_note":
                        sentMessage = await ctx.api.sendVideoNote(ctx.chat.id, fileId, mediaOptions);
                        break;
                    default:
                        sentMessage = await ctx.api.sendMessage(ctx.chat.id, header + `\n\n<i>Unsupported media type: ${message.type}</i>`, sendOptions);
                }
                // Store the preview message ID for later cleanup
                if (sentMessage) {
                    const existingMessages = helpers_1.flagPreviewMessages.get(flagId) || [];
                    existingMessages.push(sentMessage.message_id);
                    helpers_1.flagPreviewMessages.set(flagId, existingMessages);
                }
                await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Content displayed");
            }
            catch (error) {
                logger_1.logger.error("Failed to send media file", {
                    error,
                    messageType: message.type,
                });
                await ctx.api.sendMessage(ctx.chat.id, header + `\n\n<i>Failed to load media file</i>`, sendOptions);
                await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ Failed to load media");
            }
        }
        else {
            // No file data available
            await ctx.api.sendMessage(ctx.chat.id, header + `\n\n<i>No media file data available</i>`, sendOptions);
            await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ No media data");
        }
    }
    catch (error) {
        logger_1.logger.error("Error viewing flag content", { error, flagId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error viewing content");
    }
});
/**
 * Handle dismiss flag callback
 */
exports.flagViewActions.callbackQuery(/^dismiss_flag:(\d+)$/, async (ctx) => {
    const flagId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (user.role !== "admin" && user.role !== "mod") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin/Mod only");
        return;
    }
    try {
        const { updateFlagStatus, getFlagById } = await Promise.resolve().then(() => __importStar(require("../../../services/flagService")));
        const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        // Get flag details for the updated message
        const flag = await getFlagById(flagId);
        if (!flag) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Flag not found");
            return;
        }
        const message = await getMessageById(flag.message_id);
        const sender = message ? await getUserById(message.sender_user_id) : null;
        const flagger = await getUserById(flag.flagged_by_user_id);
        await updateFlagStatus(flagId, "dismissed");
        const dismissedText = `✅ <b>Flag Dismissed</b>\n\n` +
            `<b>Flag ID:</b> #${flag.id}\n` +
            `<b>Flagged by:</b> ${(0, telegram_1.escapeHtml)(flagger?.alias || "Unknown")}\n` +
            `<b>Sender:</b> ${(0, telegram_1.escapeHtml)(sender?.alias || "Unknown")}\n` +
            `<b>Reason:</b> ${(0, telegram_1.escapeHtml)(flag.reason || "No reason provided")}\n\n` +
            `<b>Action:</b> Dismissed\n` +
            `<b>Dismissed by:</b> @${ctx.from?.username || ctx.from?.id}\n` +
            `<b>Date:</b> ${new Date().toLocaleString()}`;
        // Delete preview message if it exists
        const chatId = config_1.config.adminGroupChatId ? parseInt(config_1.config.adminGroupChatId, 10) : null;
        if (chatId) {
            await (0, helpers_1.deleteFlagPreviewMessage)(ctx.api, chatId, flagId);
            // Update the notification message instead of deleting it
            const callbackMessage = ctx.callbackQuery?.message;
            if (callbackMessage && "message_id" in callbackMessage) {
                try {
                    await ctx.api.editMessageText(chatId, callbackMessage.message_id, dismissedText, { parse_mode: "HTML" });
                    logger_1.logger.info(`Updated flag notification message ${callbackMessage.message_id} for flag ${flagId}`);
                }
                catch (error) {
                    logger_1.logger.warn(`Could not update flag notification message: ${error instanceof Error ? error.message : error}`);
                }
            }
        }
        // Update flag notification in all staff private topics
        (0, notificationRouting_1.editNotificationInStaffPrivateChats)(ctx.api, "flag", flagId, dismissedText).catch((err) => {
            logger_1.logger.error("Failed to edit staff flag notifications", { error: err });
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Flag dismissed");
        logger_1.logger.info(`Flag ${flagId} dismissed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error dismissing flag", { error, flagId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error dismissing flag");
    }
});
