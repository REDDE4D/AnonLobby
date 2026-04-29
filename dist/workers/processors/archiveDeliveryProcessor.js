"use strict";
/**
 * Archive Delivery Job Processor
 *
 * Downloads files from the Bot API (or local filesystem for self-hosted),
 * bundles them into ZIP archive(s), and sends to the user.
 * Runs in a background worker to avoid blocking the main bot process.
 *
 * Features:
 * - Direct filesystem reads for self-hosted Bot API with TELEGRAM_LOCAL=1
 * - HTTP download for official API or remote files
 * - Cloud fallback: if local/self-hosted file read fails, retries via official Telegram API
 * - Streaming ZIP creation via `archiver` (memory-efficient)
 * - Automatic splitting into multiple ZIPs if archive exceeds ~1.9GB
 * - Progress messages sent to user throughout the process
 * - Temp files cleaned up in finally block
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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.processArchiveDeliveryJob = processArchiveDeliveryJob;
const grammy_1 = require("grammy");
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const archiver_1 = __importDefault(require("archiver"));
const botClient_1 = require("../shared/botClient");
const logger_1 = require("../../utils/logger");
const config_1 = require("../../utils/config");
const archiveDeliveryService_1 = require("../../bot/services/archiveDeliveryService");
const mediaService_1 = require("../../bot/services/mediaService");
const paymentService_1 = require("../../bot/services/paymentService");
const auditLog_1 = require("../../utils/auditLog");
/** Max ZIP size before splitting (~1.9GB, safety margin under 2GB Bot API limit) */
const MAX_ZIP_SIZE_BYTES = 1.9 * 1024 * 1024 * 1024;
/** How often to update the progress message (every N files) */
const PROGRESS_UPDATE_INTERVAL = 25;
/** Type folder names in the ZIP */
const TYPE_FOLDERS = {
    photo: "photos",
    video: "videos",
    document: "documents",
    audio: "audio",
    voice: "voice_messages",
    animation: "gifs",
    video_note: "video_notes",
    sticker: "stickers",
};
/** Fallback file extensions by media type */
const DEFAULT_EXTENSIONS = {
    photo: ".jpg",
    video: ".mp4",
    document: ".bin",
    audio: ".mp3",
    voice: ".ogg",
    animation: ".mp4",
    video_note: ".mp4",
    sticker: ".webp",
};
/** Common MIME type to extension mapping */
const MIME_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/x-matroska": ".mkv",
    "audio/mpeg": ".mp3",
    "audio/ogg": ".ogg",
    "audio/mp4": ".m4a",
    "audio/x-wav": ".wav",
    "application/pdf": ".pdf",
    "application/zip": ".zip",
    "text/plain": ".txt",
};
/**
 * Resolve file extension for a file
 */
function resolveExtension(fileName, mimeType, messageType) {
    // 1. From file_name
    if (fileName) {
        const ext = path.extname(fileName);
        if (ext)
            return ext;
    }
    // 2. From MIME type
    if (mimeType && MIME_TO_EXT[mimeType]) {
        return MIME_TO_EXT[mimeType];
    }
    // 3. Fallback by media type
    return DEFAULT_EXTENSIONS[messageType] || ".bin";
}
/**
 * Format file size for display
 */
function formatSize(bytes) {
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024)
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
/** Official Telegram API root (used as fallback when local file read fails) */
const OFFICIAL_API_ROOT = "https://api.telegram.org";
/**
 * Download a file via the official Telegram API (cloud fallback)
 *
 * Used when the self-hosted Bot API's local file is missing/inaccessible.
 * The file_id is still valid on Telegram's servers regardless of local Bot API state.
 */
async function downloadFileFromCloud(fileId) {
    try {
        // Call getFile on the official API to get the cloud file_path
        const getFileUrl = `${OFFICIAL_API_ROOT}/bot${config_1.config.botToken}/getFile?file_id=${encodeURIComponent(fileId)}`;
        const getFileResponse = await fetch(getFileUrl);
        if (!getFileResponse.ok) {
            logger_1.logger.warn(`[ARCHIVE_DELIVERY] Cloud getFile failed: ${getFileResponse.status} for ${fileId}`);
            return null;
        }
        const getFileResult = await getFileResponse.json();
        if (!getFileResult.ok || !getFileResult.result?.file_path) {
            logger_1.logger.warn(`[ARCHIVE_DELIVERY] Cloud getFile returned no file_path for ${fileId}`);
            return null;
        }
        const cloudFilePath = getFileResult.result.file_path;
        const downloadUrl = `${OFFICIAL_API_ROOT}/file/bot${config_1.config.botToken}/${cloudFilePath}`;
        const response = await fetch(downloadUrl);
        if (!response.ok) {
            logger_1.logger.warn(`[ARCHIVE_DELIVERY] Cloud download failed: ${response.status} for ${cloudFilePath}`);
            return null;
        }
        return Buffer.from(await response.arrayBuffer());
    }
    catch (error) {
        logger_1.logger.warn(`[ARCHIVE_DELIVERY] Cloud fallback failed for ${fileId}`, { error });
        return null;
    }
}
/**
 * Download a file by resolving its path from the Bot API
 *
 * For self-hosted Bot API with TELEGRAM_LOCAL=1:
 *   - getFile() returns absolute filesystem path → read directly from disk
 *   - Falls back to official Telegram API if local file is missing
 *
 * For official API or remote setups:
 *   - getFile() returns relative path → download via HTTP
 */
async function downloadFile(telegram, fileId) {
    try {
        const file = await telegram.getFile(fileId);
        if (!file.file_path)
            return null;
        const filePath = file.file_path;
        // Self-hosted Bot API with --local: file_path is absolute
        if (path.isAbsolute(filePath)) {
            try {
                return await fs.promises.readFile(filePath);
            }
            catch (err) {
                logger_1.logger.warn(`[ARCHIVE_DELIVERY] Local file not found: ${filePath}, falling back to official API`, { err });
                return await downloadFileFromCloud(fileId);
            }
        }
        // Relative path: download via HTTP
        let downloadUrl;
        if (config_1.config.telegramFilesRoot) {
            downloadUrl = `${config_1.config.telegramFilesRoot}/${filePath}`;
        }
        else {
            downloadUrl = `${config_1.config.telegramApiRoot}/file/bot${config_1.config.botToken}/${filePath}`;
        }
        const response = await fetch(downloadUrl);
        if (!response.ok) {
            // If self-hosted API HTTP download failed, try cloud fallback
            const isUsingOfficialApi = config_1.config.telegramApiRoot === OFFICIAL_API_ROOT;
            if (!isUsingOfficialApi) {
                logger_1.logger.warn(`[ARCHIVE_DELIVERY] Self-hosted HTTP download failed: ${response.status} for ${filePath}, falling back to cloud`);
                return await downloadFileFromCloud(fileId);
            }
            logger_1.logger.warn(`[ARCHIVE_DELIVERY] HTTP download failed: ${response.status} for ${filePath}`);
            return null;
        }
        return Buffer.from(await response.arrayBuffer());
    }
    catch (error) {
        logger_1.logger.warn(`[ARCHIVE_DELIVERY] Failed to download file ${fileId}`, { error });
        return null;
    }
}
/**
 * Send or edit a progress message to the user
 */
async function sendProgress(telegram, chatId, messageId, text) {
    try {
        if (messageId) {
            await telegram.editMessageText(chatId, messageId, text, {
                parse_mode: "HTML",
            });
            return messageId;
        }
        else {
            const msg = await telegram.sendMessage(chatId, text, {
                parse_mode: "HTML",
            });
            return msg.message_id;
        }
    }
    catch (error) {
        // Edit may fail if text hasn't changed - ignore
        logger_1.logger.debug("[ARCHIVE_DELIVERY] Progress message update failed", { error });
        return messageId;
    }
}
/**
 * Create a ZIP archive from files and return the temp file path
 */
async function createZipArchive(files, zipPath) {
    return new Promise((resolve, reject) => {
        const output = fs.createWriteStream(zipPath);
        const archive = (0, archiver_1.default)("zip", {
            zlib: { level: 1 }, // Fast compression (files are already compressed media)
        });
        output.on("close", () => resolve());
        archive.on("error", (err) => reject(err));
        archive.on("warning", (err) => {
            if (err.code === "ENOENT") {
                logger_1.logger.warn("[ARCHIVE_DELIVERY] Archive warning", { err });
            }
            else {
                reject(err);
            }
        });
        archive.pipe(output);
        for (const file of files) {
            archive.append(file.buffer, { name: file.archivePath });
        }
        archive.finalize();
    });
}
/**
 * Main archive delivery processor
 */
async function processArchiveDeliveryJob(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    let progressMessageId = null;
    const tempFiles = [];
    const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "archive-"));
    logger_1.logger.info(`[ARCHIVE_DELIVERY] Processing job ${job.id} for user ${data.userAlias} ` +
        `(purchase ${data.purchaseId}, type: ${data.purchaseType})`);
    try {
        // Update purchase status to delivering
        await (0, paymentService_1.updatePurchaseStatus)(data.purchaseId, "delivering");
        // Send initial progress message
        progressMessageId = await sendProgress(telegram, data.userTelegramId, null, `📦 <b>Preparing Archive</b>\n\n` +
            `🔄 Fetching file list...`);
        // Fetch messages from database
        const timestampFilter = data.timestampFilter ? new Date(data.timestampFilter) : undefined;
        const messages = await (0, archiveDeliveryService_1.getArchiveMessagesForPurchase)(timestampFilter, data.categoryFilter);
        if (messages.length === 0) {
            await (0, paymentService_1.updatePurchaseStatus)(data.purchaseId, "failed", "No files found");
            await sendProgress(telegram, data.userTelegramId, progressMessageId, `❌ <b>Archive Failed</b>\n\nNo files found to deliver.`);
            await (0, auditLog_1.logPurchaseFailure)(data.userAlias, data.userId, data.purchaseTypeLabel, "No files found to deliver");
            return;
        }
        // Track per-type counters for file naming
        const typeCounters = {};
        let successCount = 0;
        let failedCount = 0;
        let currentZipFiles = [];
        let currentZipSize = 0;
        let zipPartNumber = 1;
        let totalZipParts = 0;
        let totalBytesArchived = 0;
        // Update progress
        await sendProgress(telegram, data.userTelegramId, progressMessageId, `📦 <b>Preparing Archive</b>\n\n` +
            `📊 Total files: ${messages.length}\n` +
            `🎯 Type: ${data.purchaseTypeLabel}\n\n` +
            `🔄 Downloading files... (0/${messages.length})`);
        // Process each message
        for (let i = 0; i < messages.length; i++) {
            const message = messages[i];
            // Update progress every N files
            if (i > 0 && i % PROGRESS_UPDATE_INTERVAL === 0) {
                progressMessageId = await sendProgress(telegram, data.userTelegramId, progressMessageId, `📦 <b>Preparing Archive</b>\n\n` +
                    `📊 Total files: ${messages.length}\n` +
                    `🎯 Type: ${data.purchaseTypeLabel}\n\n` +
                    `🔄 Downloading files... (${i}/${messages.length})\n` +
                    `✅ Downloaded: ${successCount} | ❌ Failed: ${failedCount}`);
                // Update BullMQ job progress
                await job.updateProgress({
                    stage: "downloading",
                    current: i,
                    total: messages.length,
                    successCount,
                    failedCount,
                });
            }
            // Get file data for this message
            const fileData = await (0, mediaService_1.getFileDataForMessage)(message);
            if (!fileData || !fileData.file_id) {
                failedCount++;
                continue;
            }
            // Download the file
            const buffer = await downloadFile(telegram, fileData.file_id);
            if (!buffer) {
                failedCount++;
                continue;
            }
            // Build archive path
            const messageType = message.type;
            const folder = TYPE_FOLDERS[messageType] || "other";
            typeCounters[messageType] = (typeCounters[messageType] || 0) + 1;
            const counter = typeCounters[messageType];
            const dateStr = new Date(message.created_at).toISOString().split("T")[0];
            const ext = resolveExtension(fileData.file_name, fileData.mime_type, messageType);
            const paddedCounter = String(counter).padStart(4, "0");
            const archivePath = `${folder}/${dateStr}_${paddedCounter}${ext}`;
            // Check if adding this file would exceed the ZIP size limit
            if (currentZipSize + buffer.length > MAX_ZIP_SIZE_BYTES && currentZipFiles.length > 0) {
                // Finalize current ZIP part and send it
                const zipFileName = `archive_part${zipPartNumber}.zip`;
                const zipPath = path.join(tempDir, zipFileName);
                tempFiles.push(zipPath);
                await sendProgress(telegram, data.userTelegramId, progressMessageId, `📦 <b>Creating Archive</b>\n\n` +
                    `📚 Creating part ${zipPartNumber}... (${currentZipFiles.length} files, ${formatSize(currentZipSize)})`);
                await createZipArchive(currentZipFiles, zipPath);
                // Send this ZIP part
                await telegram.sendDocument(data.userTelegramId, new grammy_1.InputFile(zipPath, zipFileName), {
                    caption: `📦 Archive Part ${zipPartNumber} (${currentZipFiles.length} files, ${formatSize(currentZipSize)})`,
                });
                totalBytesArchived += currentZipSize;
                totalZipParts++;
                zipPartNumber++;
                currentZipFiles = [];
                currentZipSize = 0;
            }
            // Add file to current ZIP batch
            currentZipFiles.push({ buffer, archivePath });
            currentZipSize += buffer.length;
            successCount++;
        }
        // Finalize the last (or only) ZIP part
        if (currentZipFiles.length > 0) {
            const isMultiPart = zipPartNumber > 1;
            const zipFileName = isMultiPart
                ? `archive_part${zipPartNumber}.zip`
                : `archive.zip`;
            const zipPath = path.join(tempDir, zipFileName);
            tempFiles.push(zipPath);
            await sendProgress(telegram, data.userTelegramId, progressMessageId, `📦 <b>Creating Archive</b>\n\n` +
                `📚 Creating ${isMultiPart ? `part ${zipPartNumber}` : "archive"}... ` +
                `(${currentZipFiles.length} files, ${formatSize(currentZipSize)})`);
            await createZipArchive(currentZipFiles, zipPath);
            // Free memory before upload
            currentZipFiles = [];
            await sendProgress(telegram, data.userTelegramId, progressMessageId, `📦 <b>Uploading Archive</b>\n\n` +
                `⬆️ Sending ${isMultiPart ? `part ${zipPartNumber}` : "archive"} ` +
                `(${formatSize(currentZipSize)})...`);
            const caption = isMultiPart
                ? `📦 Archive Part ${zipPartNumber} (${currentZipFiles.length} files, ${formatSize(currentZipSize)})`
                : undefined;
            await telegram.sendDocument(data.userTelegramId, new grammy_1.InputFile(zipPath, zipFileName), { caption });
            totalBytesArchived += currentZipSize;
            totalZipParts++;
        }
        // Send completion message
        let summaryMsg = `✅ <b>Archive Download Complete</b>\n\n`;
        summaryMsg += `🎯 <b>Type:</b> ${data.purchaseTypeLabel}\n`;
        summaryMsg += `📊 <b>Files:</b> ${successCount} archived`;
        if (failedCount > 0) {
            summaryMsg += ` (${failedCount} failed)`;
        }
        summaryMsg += `\n`;
        summaryMsg += `💾 <b>Size:</b> ${formatSize(totalBytesArchived)}`;
        if (totalZipParts > 1) {
            summaryMsg += ` across ${totalZipParts} parts`;
        }
        summaryMsg += `\n`;
        if (data.voucherCode) {
            summaryMsg += `\n💡 <i>Thank you for using your voucher!</i>`;
        }
        else {
            summaryMsg += `\n💡 <i>Thank you for your purchase!</i>`;
        }
        // Edit the progress message to show completion
        await sendProgress(telegram, data.userTelegramId, progressMessageId, summaryMsg);
        // Complete purchase
        await (0, paymentService_1.completePurchase)(data.purchaseId, data.telegramChargeId || "");
        // Audit logging
        if (data.voucherCode) {
            await (0, auditLog_1.logVoucherRedeemed)(data.userAlias, data.userId, data.voucherCode, data.purchaseTypeLabel, successCount);
        }
        else {
            // For paid purchases, extract star amount from purchase record
            await (0, auditLog_1.logPurchaseComplete)(data.userAlias, data.userId, data.purchaseTypeLabel, 0, // Stars amount not available in job data; logged separately in payment handler
            data.telegramChargeId || "", successCount, failedCount);
        }
        logger_1.logger.info(`[ARCHIVE_DELIVERY] Job ${job.id} completed: ${successCount} files, ` +
            `${failedCount} failed, ${totalZipParts} ZIP parts, ${formatSize(totalBytesArchived)}`);
    }
    catch (error) {
        logger_1.logger.error(`[ARCHIVE_DELIVERY] Job ${job.id} failed`, { error });
        // Update purchase status
        const errorMsg = error instanceof Error ? error.message : "Unknown error";
        await (0, paymentService_1.updatePurchaseStatus)(data.purchaseId, "failed", errorMsg).catch(() => { });
        // Notify user
        await sendProgress(telegram, data.userTelegramId, progressMessageId, `❌ <b>Archive Failed</b>\n\n` +
            `An error occurred while creating your archive. ` +
            `The system will retry automatically.\n\n` +
            `<i>If this persists, please contact support.</i>`).catch(() => { });
        throw error; // Re-throw to trigger BullMQ retry
    }
    finally {
        // Clean up temp files
        for (const tempFile of tempFiles) {
            try {
                await fs.promises.unlink(tempFile);
            }
            catch {
                // Ignore cleanup errors
            }
        }
        try {
            await fs.promises.rmdir(tempDir);
        }
        catch {
            // Ignore if dir not empty or already removed
        }
    }
}
