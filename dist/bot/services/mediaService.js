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
exports.storeMessage = storeMessage;
exports.getMessageById = getMessageById;
exports.getMessageByIdIncludingDeleted = getMessageByIdIncludingDeleted;
exports.getMessagesByIds = getMessagesByIds;
exports.getMessagesByMediaGroup = getMessagesByMediaGroup;
exports.getUserMessageCount = getUserMessageCount;
exports.getUserMediaCountByType = getUserMediaCountByType;
exports.getUserMediaCount = getUserMediaCount;
exports.isMediaType = isMediaType;
exports.isValidInitialMediaType = isValidInitialMediaType;
exports.getMessageType = getMessageType;
exports.extractFileData = extractFileData;
exports.countMediaInGroup = countMediaInGroup;
exports.getRecentMediaMessages = getRecentMediaMessages;
exports.getInitialMediaMessages = getInitialMediaMessages;
exports.softDeleteUserInitialMedia = softDeleteUserInitialMedia;
exports.checkDuplicateFile = checkDuplicateFile;
exports.checkPreviouslyRejectedMedia = checkPreviouslyRejectedMedia;
exports.deleteMessage = deleteMessage;
exports.deleteMediaGroup = deleteMediaGroup;
exports.getFileDataForMessage = getFileDataForMessage;
const db_1 = require("../../db");
const fileService_1 = require("./fileService");
/**
 * Store a message in the database for relay tracking and history
 *
 * This function stores both the original message metadata and any file attachments.
 * Used for reply chain tracking, moderation history, and media quota counting.
 *
 * @param senderUserId - Database ID of the user who sent the message
 * @param originalMessageId - Telegram message ID from the sender's chat
 * @param type - Type of message (text, photo, video, etc.)
 * @param caption - Optional caption for media messages
 * @param mediaGroupId - Optional Telegram media group ID for albums
 * @param replyToMessageId - Optional ID of message being replied to
 * @param repliedToAlias - Optional alias of user being replied to
 * @param fileData - Optional file metadata (file_id, file_unique_id, etc.)
 * @param topicId - Optional lobby topic ID if message was sent in a topic
 * @returns Promise resolving to the stored Message object
 * @throws {Error} If message storage fails
 */
async function storeMessage(senderUserId, originalMessageId, type, caption, mediaGroupId, replyToMessageId, repliedToAlias, fileData, topicId) {
    // Get or create file record if this is a media message
    let fileId = null;
    if (fileData) {
        const file = await (0, fileService_1.getOrCreateFile)(fileData);
        if (file) {
            fileId = file.id;
        }
    }
    // Resolve chain_root_id when this message is a reply.
    // - If parent has chain_root_id, copy it (we are mid-chain).
    // - Else use parent.id (parent IS the chain root).
    // - If parent doesn't exist (deleted, etc.), leave NULL.
    let chainRootId = null;
    if (replyToMessageId) {
        const parent = await (0, db_1.queryOne)(`SELECT id, chain_root_id FROM messages WHERE id = $1`, [replyToMessageId]);
        if (parent) {
            chainRootId = parent.chain_root_id ?? parent.id;
        }
    }
    const message = await (0, db_1.queryOne)(`INSERT INTO messages (
      sender_user_id,
      original_message_id,
      type,
      caption,
      media_group_id,
      reply_to_message_id,
      replied_to_alias,
      file_data,
      file_id,
      topic_id,
      chain_root_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING *`, [
        senderUserId,
        originalMessageId,
        type,
        caption || null,
        mediaGroupId || null,
        replyToMessageId || null,
        repliedToAlias || null,
        fileData ? JSON.stringify(fileData) : null, // Keep for backward compat
        fileId, // New column
        topicId || null,
        chainRootId,
    ]);
    if (!message) {
        throw new Error(`Failed to store message for user_id=${senderUserId}, ` +
            `telegram_message_id=${originalMessageId}, type=${type}. ` +
            `Database returned null. Check for constraint violations.`);
    }
    return message;
}
/**
 * Get message by ID (excludes deleted messages)
 * For admin operations that need to see deleted messages, use getMessageByIdIncludingDeleted
 */
async function getMessageById(messageId) {
    return (0, db_1.queryOne)("SELECT * FROM messages WHERE id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE)", [messageId]);
}
/**
 * Get message by ID including deleted messages
 * Use this for admin operations that need to access deleted messages (e.g., deletion worker)
 */
async function getMessageByIdIncludingDeleted(messageId) {
    return (0, db_1.queryOne)("SELECT * FROM messages WHERE id = $1", [messageId]);
}
/**
 * Get multiple messages by IDs
 */
async function getMessagesByIds(messageIds) {
    if (messageIds.length === 0)
        return [];
    return (0, db_1.queryMany)("SELECT * FROM messages WHERE id = ANY($1) AND (is_deleted IS NULL OR is_deleted = FALSE) ORDER BY created_at ASC", [messageIds]);
}
/**
 * Get messages by media group ID
 */
async function getMessagesByMediaGroup(mediaGroupId) {
    return (0, db_1.queryMany)("SELECT * FROM messages WHERE media_group_id = $1 ORDER BY created_at ASC", [mediaGroupId]);
}
/**
 * Get user's message count
 */
async function getUserMessageCount(userId) {
    const result = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM messages WHERE sender_user_id = $1", [userId]);
    return parseInt(result?.count || "0");
}
/**
 * Get user's media count by type
 */
async function getUserMediaCountByType(userId) {
    const results = await (0, db_1.queryMany)(`SELECT type, COUNT(*) as count 
     FROM messages 
     WHERE sender_user_id = $1 
     GROUP BY type`, [userId]);
    const counts = {};
    for (const row of results) {
        counts[row.type] = parseInt(row.count);
    }
    return counts;
}
/**
 * Get total media count for user (excludes text messages)
 */
async function getUserMediaCount(userId) {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count 
     FROM messages 
     WHERE sender_user_id = $1 AND type != 'text'`, [userId]);
    return parseInt(result?.count || "0");
}
/**
 * Check if message type is media
 */
function isMediaType(type) {
    return type !== "text";
}
/**
 * Check if message type is valid for initial media requirement
 * Only photos and videos count towards initial media
 */
function isValidInitialMediaType(type) {
    return type === "photo" || type === "video";
}
/**
 * Get media types from Telegram message
 */
function getMessageType(ctx) {
    const msg = ctx.message;
    if (!msg)
        return null;
    if ("photo" in msg && msg.photo)
        return "photo";
    if ("video" in msg && msg.video)
        return "video";
    if ("document" in msg && msg.document)
        return "document";
    if ("audio" in msg && msg.audio)
        return "audio";
    if ("voice" in msg && msg.voice)
        return "voice";
    if ("animation" in msg && msg.animation)
        return "animation";
    if ("sticker" in msg && msg.sticker)
        return "sticker";
    if ("video_note" in msg && msg.video_note)
        return "video_note";
    if ("text" in msg && msg.text)
        return "text";
    return null;
}
/**
 * Extract file data from Telegram message for storage
 * Returns file_id and relevant metadata for later retrieval
 */
function extractFileData(msg) {
    if (!msg)
        return null;
    if ("photo" in msg && msg.photo && msg.photo.length > 0) {
        // Get the largest photo size
        const largestPhoto = msg.photo[msg.photo.length - 1];
        return {
            file_id: largestPhoto.file_id,
            file_unique_id: largestPhoto.file_unique_id,
            width: largestPhoto.width,
            height: largestPhoto.height,
            file_size: largestPhoto.file_size,
        };
    }
    if ("video" in msg && msg.video) {
        return {
            file_id: msg.video.file_id,
            file_unique_id: msg.video.file_unique_id,
            width: msg.video.width,
            height: msg.video.height,
            duration: msg.video.duration,
            file_size: msg.video.file_size,
            mime_type: msg.video.mime_type,
            thumbnail: msg.video.thumbnail,
        };
    }
    if ("document" in msg && msg.document) {
        return {
            file_id: msg.document.file_id,
            file_unique_id: msg.document.file_unique_id,
            file_name: msg.document.file_name,
            file_size: msg.document.file_size,
            mime_type: msg.document.mime_type,
            thumbnail: msg.document.thumbnail,
        };
    }
    if ("audio" in msg && msg.audio) {
        return {
            file_id: msg.audio.file_id,
            file_unique_id: msg.audio.file_unique_id,
            duration: msg.audio.duration,
            file_size: msg.audio.file_size,
            mime_type: msg.audio.mime_type,
            thumbnail: msg.audio.thumbnail,
        };
    }
    if ("voice" in msg && msg.voice) {
        return {
            file_id: msg.voice.file_id,
            file_unique_id: msg.voice.file_unique_id,
            duration: msg.voice.duration,
            file_size: msg.voice.file_size,
            mime_type: msg.voice.mime_type,
        };
    }
    if ("animation" in msg && msg.animation) {
        return {
            file_id: msg.animation.file_id,
            file_unique_id: msg.animation.file_unique_id,
            width: msg.animation.width,
            height: msg.animation.height,
            duration: msg.animation.duration,
            file_size: msg.animation.file_size,
            mime_type: msg.animation.mime_type,
            thumbnail: msg.animation.thumbnail,
        };
    }
    if ("sticker" in msg && msg.sticker) {
        return {
            file_id: msg.sticker.file_id,
            file_unique_id: msg.sticker.file_unique_id,
            width: msg.sticker.width,
            height: msg.sticker.height,
            thumbnail: msg.sticker.thumbnail,
        };
    }
    if ("video_note" in msg && msg.video_note) {
        return {
            file_id: msg.video_note.file_id,
            file_unique_id: msg.video_note.file_unique_id,
            length: msg.video_note.length,
            duration: msg.video_note.duration,
            file_size: msg.video_note.file_size,
            thumbnail: msg.video_note.thumbnail,
        };
    }
    return null;
}
/**
 * Count media items in a media group
 */
async function countMediaInGroup(mediaGroupId) {
    const result = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM messages WHERE media_group_id = $1", [mediaGroupId]);
    return parseInt(result?.count || "0");
}
/**
 * Get all recent media messages from a user (for initial approval)
 * Returns messages from the last N minutes (default 35 to be safe for 30min window)
 */
async function getRecentMediaMessages(userId, minutesBack = 35) {
    const timeThreshold = new Date(Date.now() - minutesBack * 60 * 1000);
    return (0, db_1.queryMany)(`SELECT * FROM messages
     WHERE sender_user_id = $1
     AND type != 'text'
     AND created_at >= $2
     ORDER BY created_at ASC`, [userId, timeThreshold]);
}
/**
 * Get the N most recent media messages from a user (for initial approval)
 * Returns exactly count messages, ordered by creation time (oldest first)
 * This ensures we only get the exact number of initial media items for approval
 */
async function getInitialMediaMessages(userId, count) {
    return (0, db_1.queryMany)(`SELECT * FROM messages
     WHERE sender_user_id = $1
     AND type IN ('photo', 'video')
     AND (is_deleted IS NULL OR is_deleted = FALSE)
     ORDER BY created_at DESC
     LIMIT $2`, [userId, count]).then(messages => messages.reverse()); // Reverse to get oldest first
}
/**
 * Soft-delete all photo/video media messages for a user
 * Used when a user is rejected to prevent old media from appearing in future approval attempts
 *
 * @param userId - Database ID of the user
 * @returns Number of messages soft-deleted
 */
async function softDeleteUserInitialMedia(userId) {
    const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
    const result = await query(`UPDATE messages
     SET is_deleted = TRUE, deleted_at = NOW()
     WHERE sender_user_id = $1
     AND type IN ('photo', 'video')
     AND (is_deleted IS NULL OR is_deleted = FALSE)`, [userId]);
    return result.rowCount || 0;
}
/**
 * Check if a file with the same file_unique_id was sent by this user within the given time window
 * Returns the previous message if found (duplicate), null otherwise
 *
 * @param userId - User ID to check
 * @param fileUniqueId - Telegram's permanent file identifier
 * @param minutesBack - Time window in minutes (default: 30)
 * @param daysBack - Time window in days (0 = unlimited/permanent check)
 */
async function checkDuplicateFile(userId, fileUniqueId, minutesBack = 30, daysBack) {
    // Special case: 0 days = unlimited/permanent window
    if (daysBack === 0) {
        return (0, db_1.queryOne)(`SELECT m.* FROM messages m
       JOIN files f ON m.file_id = f.id
       WHERE m.sender_user_id = $1
         AND f.file_unique_id = $2
         AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
       ORDER BY m.created_at DESC
       LIMIT 1`, [userId, fileUniqueId]);
    }
    // Calculate effective window: use the longer of minutes or days
    let effectiveMinutes = minutesBack;
    if (daysBack !== undefined && daysBack > 0) {
        const daysInMinutes = daysBack * 24 * 60;
        effectiveMinutes = Math.max(minutesBack, daysInMinutes);
    }
    const timeThreshold = new Date(Date.now() - effectiveMinutes * 60 * 1000);
    // Use JOIN with files table for better performance
    return (0, db_1.queryOne)(`SELECT m.* FROM messages m
     JOIN files f ON m.file_id = f.id
     WHERE m.sender_user_id = $1
       AND f.file_unique_id = $2
       AND m.created_at >= $3
       AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
     ORDER BY m.created_at DESC
     LIMIT 1`, [userId, fileUniqueId, timeThreshold]);
}
/**
 * Check if a file was previously submitted by this user and soft-deleted (e.g., after rejection).
 * Unlike checkDuplicateFile, this INCLUDES soft-deleted messages to prevent
 * rejected users from re-submitting the same media.
 *
 * @param userId - User ID to check
 * @param fileUniqueId - Telegram's permanent file identifier
 * @returns The soft-deleted message if found, null otherwise
 */
async function checkPreviouslyRejectedMedia(userId, fileUniqueId) {
    return (0, db_1.queryOne)(`SELECT m.* FROM messages m
     JOIN files f ON m.file_id = f.id
     WHERE m.sender_user_id = $1
       AND f.file_unique_id = $2
       AND m.is_deleted = TRUE
     ORDER BY m.created_at DESC
     LIMIT 1`, [userId, fileUniqueId]);
}
/**
 * Soft delete a message (mark as deleted)
 */
async function deleteMessage(messageId, deletedByUserId) {
    const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
    const result = await query(`UPDATE messages
     SET is_deleted = TRUE,
         deleted_at = NOW(),
         deleted_by_user_id = $2
     WHERE id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE)`, [messageId, deletedByUserId]);
    return (result.rowCount || 0) > 0;
}
/**
 * Delete all messages in a media group
 */
async function deleteMediaGroup(mediaGroupId, deletedByUserId) {
    const { query } = await Promise.resolve().then(() => __importStar(require("../../db")));
    const result = await query(`UPDATE messages
     SET is_deleted = TRUE,
         deleted_at = NOW(),
         deleted_by_user_id = $2
     WHERE media_group_id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE)`, [mediaGroupId, deletedByUserId]);
    return result.rowCount || 0;
}
/**
 * Get file data for a message
 * Fetches from files table if file_id exists, falls back to file_data column
 *
 * @param message - Message record from database
 * @returns FileData object or null if no file data exists
 */
async function getFileDataForMessage(message) {
    // If message has file_id, fetch from files table
    if (message.file_id) {
        const file = await (0, fileService_1.getFileById)(message.file_id);
        if (file) {
            return (0, fileService_1.fileToFileData)(file);
        }
    }
    // Fallback to file_data column for backward compatibility
    if (message.file_data) {
        return typeof message.file_data === "string"
            ? JSON.parse(message.file_data)
            : message.file_data;
    }
    return null;
}
