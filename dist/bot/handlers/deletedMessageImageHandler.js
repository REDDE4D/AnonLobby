"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.deletedMessageImageHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../utils/logger");
const adminMenuCallbacks_1 = require("./callbacks/adminMenuCallbacks");
const settingsService_1 = require("../services/settingsService");
const settingsManager_1 = require("../../utils/settingsManager");
const auditLog_1 = require("../../utils/auditLog");
/**
 * Photo handler for deleted message image setting
 * This middleware intercepts photo messages when admin is editing the
 * deleted_message_image_file_id setting and stores the file_id
 */
exports.deletedMessageImageHandler = new grammy_1.Composer();
exports.deletedMessageImageHandler.on("message:photo", async (ctx, next) => {
    const user = ctx.dbUser;
    // User not loaded yet (e.g., new user or auth middleware didn't run)
    if (!user) {
        return next();
    }
    // Check if user has an active edit session for deleted message image
    const session = (0, adminMenuCallbacks_1.getSettingEditSession)(user.telegram_id);
    if (!session || session.key !== "deleted_message_image_file_id") {
        // Not editing this setting, pass to next handler
        return next();
    }
    // User is editing the deleted message image setting
    try {
        const photos = ctx.message.photo;
        if (!photos || photos.length === 0) {
            await ctx.reply("❌ No photo found in message.");
            return;
        }
        // Get the largest photo (highest resolution)
        const largestPhoto = photos[photos.length - 1];
        const fileId = largestPhoto.file_id;
        logger_1.logger.info(`[SETTINGS] Admin ${user.alias} (${user.telegram_id}) updating deleted message image`, { fileId });
        // Update setting in database
        await (0, settingsService_1.updateSetting)(session.key, fileId, user.telegram_id);
        // Refresh settings cache
        await settingsManager_1.settingsManager.refresh();
        // Send confirmation with preview
        await ctx.replyWithPhoto(fileId, {
            caption: `✅ <b>Deleted Message Image Updated</b>\n\n` +
                `This image will replace deleted messages:\n` +
                `• <b>Text messages:</b> Replaced with deletion notice\n` +
                `• <b>Media messages:</b> Original media replaced with this image\n` +
                `• <b>Non-editable media:</b> Deleted (stickers, voice notes, video notes)\n\n` +
                `<b>File ID:</b> <code>${fileId}</code>`,
            parse_mode: "HTML",
        });
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias || "Unknown", "update_setting", `Updated deleted_message_image_file_id to ${fileId}`);
        // Clear edit session
        (0, adminMenuCallbacks_1.clearSettingEditSession)(user.telegram_id);
        logger_1.logger.info(`[SETTINGS] Deleted message image updated successfully by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error(`[SETTINGS] Failed to update deleted message image for ${user.alias}`, { error });
        await ctx.reply("❌ Failed to update deleted message image. Please try again.");
    }
});
/**
 * Document handler for deleted message image setting (optional, for flexibility)
 * Allows admins to upload the image as a document/file
 */
exports.deletedMessageImageHandler.on("message:document", async (ctx, next) => {
    const user = ctx.dbUser;
    // User not loaded yet (e.g., new user or auth middleware didn't run)
    if (!user) {
        return next();
    }
    // Check if user has an active edit session for deleted message image
    const session = (0, adminMenuCallbacks_1.getSettingEditSession)(user.telegram_id);
    if (!session || session.key !== "deleted_message_image_file_id") {
        // Not editing this setting, pass to next handler
        return next();
    }
    // User is editing the deleted message image setting
    try {
        const document = ctx.message.document;
        if (!document) {
            await ctx.reply("❌ No document found in message.");
            return;
        }
        // Check if it's an image file
        const mimeType = document.mime_type || "";
        if (!mimeType.startsWith("image/")) {
            await ctx.reply("❌ Please send an image file (photo). Documents must be image types (JPEG, PNG, etc.).");
            return;
        }
        const fileId = document.file_id;
        logger_1.logger.info(`[SETTINGS] Admin ${user.alias} (${user.telegram_id}) updating deleted message image (document)`, { fileId, mimeType });
        // Update setting in database
        await (0, settingsService_1.updateSetting)(session.key, fileId, user.telegram_id);
        // Refresh settings cache
        await settingsManager_1.settingsManager.refresh();
        // Send confirmation
        await ctx.reply(`✅ <b>Deleted Message Image Updated</b>\n\n` +
            `File ID: <code>${fileId}</code>\n\n` +
            `<i>Note: You uploaded this as a document. It's recommended to send images as photos for better preview.</i>`, { parse_mode: "HTML" });
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias || "Unknown", "update_setting", `Updated deleted_message_image_file_id to ${fileId} (document)`);
        // Clear edit session
        (0, adminMenuCallbacks_1.clearSettingEditSession)(user.telegram_id);
        logger_1.logger.info(`[SETTINGS] Deleted message image (document) updated successfully by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error(`[SETTINGS] Failed to update deleted message image (document) for ${user.alias}`, { error });
        await ctx.reply("❌ Failed to update deleted message image. Please try again.");
    }
});
