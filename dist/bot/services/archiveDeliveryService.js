"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getArchiveMessagesForPurchase = getArchiveMessagesForPurchase;
exports.deliverArchiveFiles = deliverArchiveFiles;
const logger_1 = require("../../utils/logger");
const db_1 = require("../../db");
const mediaService_1 = require("./mediaService");
const time_1 = require("../../utils/time");
/**
 * Archive Delivery Service - Shared logic for delivering archive files
 * Used by both payment flow and voucher redemption flow
 */
// Timing constants (same as original implementation)
const MEDIA_GROUP_BATCH_DELAY_MS = 500;
const INDIVIDUAL_MEDIA_DELAY_MS = 300;
/**
 * Get archive messages with optional timestamp and category filters
 *
 * @param timestampFilter - Only include messages created after this timestamp (for incremental purchases)
 * @param categoryFilter - Only include messages of this type (for category purchases)
 * @returns Array of message records
 */
async function getArchiveMessagesForPurchase(timestampFilter, categoryFilter) {
    let sql = `
    SELECT m.*
    FROM messages m
    JOIN files f ON m.file_id = f.id
    WHERE m.file_id IS NOT NULL
      AND m.type != 'text'
      AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
  `;
    const params = [];
    if (timestampFilter) {
        params.push(timestampFilter);
        sql += ` AND m.created_at > $${params.length}`;
    }
    if (categoryFilter) {
        params.push(categoryFilter);
        sql += ` AND m.type = $${params.length}`;
    }
    sql += ` ORDER BY m.created_at DESC`;
    return (0, db_1.queryMany)(sql, params);
}
/**
 * Deliver archive files to user
 *
 * Sends files in batches with rate limiting:
 * - Groupable media (photo/video/document): batches of 10 with 500ms delays
 * - Non-groupable media (audio/voice/animation/video_note/sticker): individual with 300ms delays
 *
 * @param ctx - Telegraf context
 * @param messages - Array of message records to deliver
 * @returns Object with success and failed counts
 */
async function deliverArchiveFiles(ctx, messages) {
    let successCount = 0;
    let failedCount = 0;
    // Group messages by type
    const mediaGroupTypes = ["photo", "video", "document"];
    const groupableMessages = messages.filter((m) => mediaGroupTypes.includes(m.type));
    const otherMessages = messages.filter((m) => !mediaGroupTypes.includes(m.type));
    // Send groupable media in batches of 10
    for (let i = 0; i < groupableMessages.length; i += 10) {
        const batch = groupableMessages.slice(i, i + 10);
        try {
            const mediaGroup = [];
            for (const message of batch) {
                const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
                if (!fileData || !fileData.file_id) {
                    failedCount++;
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
                await (0, time_1.delay)(MEDIA_GROUP_BATCH_DELAY_MS);
            }
        }
        catch (error) {
            logger_1.logger.error("Failed to send media group batch", { error });
            failedCount += batch.length;
        }
    }
    // Send non-groupable media individually
    for (const message of otherMessages) {
        const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
        if (!fileData || !fileData.file_id) {
            failedCount++;
            continue;
        }
        const fileId = fileData.file_id;
        try {
            const caption = message.caption || undefined;
            const mediaOptions = { caption };
            switch (message.type) {
                case "audio":
                    await ctx.api.sendAudio(ctx.chat.id, fileId, mediaOptions);
                    break;
                case "voice":
                    await ctx.api.sendVoice(ctx.chat.id, fileId, mediaOptions);
                    break;
                case "animation":
                    await ctx.api.sendAnimation(ctx.chat.id, fileId, mediaOptions);
                    break;
                case "video_note":
                    await ctx.api.sendVideoNote(ctx.chat.id, fileId, {});
                    break;
                case "sticker":
                    await ctx.api.sendSticker(ctx.chat.id, fileId, {});
                    break;
            }
            successCount++;
            await (0, time_1.delay)(INDIVIDUAL_MEDIA_DELAY_MS);
        }
        catch (error) {
            logger_1.logger.error(`Failed to send ${message.type} file`, { error });
            failedCount++;
        }
    }
    return { successCount, failedCount };
}
