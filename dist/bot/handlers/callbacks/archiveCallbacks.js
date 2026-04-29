"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.archiveCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const time_1 = require("../../../utils/time");
const helpers_1 = require("./shared/helpers");
const archiveService_1 = require("../../services/archiveService");
const mediaService_1 = require("../../services/mediaService");
// Timing constants for rate limiting
const MEDIA_GROUP_BATCH_DELAY_MS = 500; // Delay between media group batches
const INDIVIDUAL_MEDIA_DELAY_MS = 300; // Delay between individual media items
exports.archiveCallbacks = new grammy_1.Composer();
/**
 * Handle archive callback - send all files matching the filter
 * Pattern: archive:{mediaType}
 * Examples: archive:photo, archive:video, archive:document, archive:all
 */
exports.archiveCallbacks.callbackQuery(/^archive:(.+)$/, async (ctx) => {
    const mediaType = ctx.match[1]; // "photo", "video", "document", "all"
    logger_1.logger.info(`Archive callback triggered`, {
        mediaType,
        adminId: ctx.dbUser.id,
        adminAlias: ctx.dbUser.alias,
    });
    try {
        // Acknowledge the callback immediately
        await (0, helpers_1.safeAnswerCallback)(ctx, `🔄 Fetching ${mediaType === "all" ? "all media" : `${mediaType}s`}...`);
        // Fetch messages
        const messages = await (0, archiveService_1.getArchiveMessages)(mediaType === "all" ? undefined : mediaType);
        if (messages.length === 0) {
            await ctx.reply(`📁 <b>Archive Empty</b>\n\n` +
                `No ${mediaType === "all" ? "media files" : `${mediaType}s`} found in the archive.`, { parse_mode: "HTML" });
            return;
        }
        // Send header message
        await ctx.reply(`📁 <b>Archive Download</b>\n\n` +
            `📊 Total files: ${messages.length}\n` +
            `🎯 Filter: ${mediaType === "all" ? "All Media" : mediaType}\n\n` +
            `⬇️ <i>Sending files below...</i>`, { parse_mode: "HTML" });
        // Track successes and failures
        let successCount = 0;
        let failedCount = 0;
        const failedMediaTypes = [];
        // Group messages that can be sent as media groups
        const mediaGroupTypes = ["photo", "video", "document"];
        const groupableMessages = messages.filter((m) => mediaGroupTypes.includes(m.type));
        const otherMessages = messages.filter((m) => !mediaGroupTypes.includes(m.type));
        logger_1.logger.info(`Archive delivery breakdown`, {
            total: messages.length,
            groupable: groupableMessages.length,
            individual: otherMessages.length,
        });
        // Send groupable media in batches of 10 (Telegram's limit)
        for (let i = 0; i < groupableMessages.length; i += 10) {
            const batch = groupableMessages.slice(i, i + 10);
            if (batch.length === 0)
                continue;
            try {
                // Build media group
                const mediaGroup = [];
                for (const message of batch) {
                    const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
                    if (!fileData || !fileData.file_id) {
                        logger_1.logger.warn(`Message ${message.id} has no file data or file_id`);
                        failedCount++;
                        if (!failedMediaTypes.includes(message.type)) {
                            failedMediaTypes.push(message.type);
                        }
                        continue;
                    }
                    const fileId = fileData.file_id;
                    const caption = message.caption || undefined;
                    if (message.type === "photo") {
                        mediaGroup.push({
                            type: "photo",
                            media: fileId,
                            caption,
                            parse_mode: "HTML",
                        });
                    }
                    else if (message.type === "video") {
                        mediaGroup.push({
                            type: "video",
                            media: fileId,
                            caption,
                            parse_mode: "HTML",
                        });
                    }
                    else if (message.type === "document") {
                        mediaGroup.push({
                            type: "document",
                            media: fileId,
                            caption,
                            parse_mode: "HTML",
                        });
                    }
                }
                if (mediaGroup.length > 0) {
                    await ctx.api.sendMediaGroup(ctx.chat.id, mediaGroup);
                    successCount += mediaGroup.length;
                    logger_1.logger.debug(`Sent media group of ${mediaGroup.length} items`);
                    // Add delay between batches to prevent rate limiting
                    await (0, time_1.delay)(MEDIA_GROUP_BATCH_DELAY_MS);
                }
            }
            catch (error) {
                logger_1.logger.error(`Failed to send media group batch`, {
                    error: error instanceof Error ? error.message : error,
                    batchSize: batch.length,
                });
                // Track failed media items
                failedCount += batch.length;
                batch.forEach((m) => {
                    if (!failedMediaTypes.includes(m.type)) {
                        failedMediaTypes.push(m.type);
                    }
                });
            }
        }
        // Send non-groupable media individually (audio, voice, animation, video_note, sticker)
        for (const message of otherMessages) {
            const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
            if (!fileData || !fileData.file_id) {
                logger_1.logger.warn(`Message ${message.id} has no file data or file_id`);
                failedCount++;
                if (!failedMediaTypes.includes(message.type)) {
                    failedMediaTypes.push(message.type);
                }
                continue;
            }
            const fileId = fileData.file_id;
            try {
                const caption = message.caption || undefined;
                const mediaOptions = { caption };
                let sentMsg;
                switch (message.type) {
                    case "audio":
                        sentMsg = await ctx.api.sendAudio(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "voice":
                        sentMsg = await ctx.api.sendVoice(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "animation":
                        sentMsg = await ctx.api.sendAnimation(ctx.chat.id, fileId, mediaOptions);
                        break;
                    case "video_note":
                        sentMsg = await ctx.api.sendVideoNote(ctx.chat.id, fileId, {});
                        break;
                    case "sticker":
                        sentMsg = await ctx.api.sendSticker(ctx.chat.id, fileId, {});
                        break;
                    default:
                        logger_1.logger.warn(`Unknown message type: ${message.type}`);
                }
                if (sentMsg) {
                    successCount++;
                    logger_1.logger.debug(`Sent ${message.type} file for message ${message.id}`);
                    // Add delay between individual media items to prevent rate limiting
                    await (0, time_1.delay)(INDIVIDUAL_MEDIA_DELAY_MS);
                }
            }
            catch (error) {
                logger_1.logger.error(`Failed to send ${message.type} file`, {
                    error: error instanceof Error ? error.message : error,
                    messageId: message.id,
                });
                failedCount++;
                if (!failedMediaTypes.includes(message.type)) {
                    failedMediaTypes.push(message.type);
                }
            }
        }
        // Send summary message
        let summaryMsg = `✅ <b>Archive Download Complete</b>\n\n`;
        summaryMsg += `📊 <b>Results:</b>\n`;
        summaryMsg += `  • Successfully sent: ${successCount} file${successCount !== 1 ? "s" : ""}\n`;
        if (failedCount > 0) {
            summaryMsg += `  • Failed: ${failedCount} file${failedCount !== 1 ? "s" : ""}\n`;
            summaryMsg += `  • Failed types: ${failedMediaTypes.join(", ")}\n`;
        }
        summaryMsg += `\n<i>💡 Tip: Use filters to download specific media types</i>`;
        await ctx.reply(summaryMsg, { parse_mode: "HTML" });
        logger_1.logger.info(`Archive download completed`, {
            mediaType,
            total: messages.length,
            success: successCount,
            failed: failedCount,
            adminId: ctx.dbUser.id,
        });
    }
    catch (error) {
        logger_1.logger.error("Error in archive callback", {
            error,
            mediaType,
            adminId: ctx.dbUser.id,
        });
        await ctx.reply("❌ An error occurred while retrieving archive files. Check the logs for details.", { parse_mode: "HTML" });
    }
});
