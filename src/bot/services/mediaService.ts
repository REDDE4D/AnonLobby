import { queryOne, queryMany } from "../../db";
import { Message, MessageType, FileData } from "../../types/database";
import { BotContext } from "../middleware/auth";
import { Message as TelegramMessage } from "grammy/types";
import { getOrCreateFile, getFileById, fileToFileData } from "./fileService";

// Re-export for backward compatibility
export type { Message, MessageType, FileData };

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
export async function storeMessage(
  senderUserId: number,
  originalMessageId: number,
  type: MessageType,
  caption?: string,
  mediaGroupId?: string,
  replyToMessageId?: number,
  repliedToAlias?: string,
  fileData?: FileData | null,
  topicId?: number | null
): Promise<Message> {
  // Get or create file record if this is a media message
  let fileId: number | null = null;
  if (fileData) {
    const file = await getOrCreateFile(fileData);
    if (file) {
      fileId = file.id;
    }
  }

  // Resolve chain_root_id when this message is a reply.
  // - If parent has chain_root_id, copy it (we are mid-chain).
  // - Else use parent.id (parent IS the chain root).
  // - If parent doesn't exist (deleted, etc.), leave NULL.
  let chainRootId: number | null = null;
  if (replyToMessageId) {
    const parent = await queryOne<{ id: number; chain_root_id: number | null }>(
      `SELECT id, chain_root_id FROM messages WHERE id = $1`,
      [replyToMessageId]
    );
    if (parent) {
      chainRootId = parent.chain_root_id ?? parent.id;
    }
  }

  const message = await queryOne<Message>(
    `INSERT INTO messages (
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
    RETURNING *`,
    [
      senderUserId,
      originalMessageId,
      type,
      caption || null,
      mediaGroupId || null,
      replyToMessageId || null,
      repliedToAlias || null,
      fileData ? JSON.stringify(fileData) : null,  // Keep for backward compat
      fileId,  // New column
      topicId || null,
      chainRootId,
    ]
  );

  if (!message) {
    throw new Error(
      `Failed to store message for user_id=${senderUserId}, ` +
        `telegram_message_id=${originalMessageId}, type=${type}. ` +
        `Database returned null. Check for constraint violations.`
    );
  }

  return message;
}

/**
 * Get message by ID (excludes deleted messages)
 * For admin operations that need to see deleted messages, use getMessageByIdIncludingDeleted
 */
export async function getMessageById(
  messageId: number
): Promise<Message | null> {
  return queryOne<Message>(
    "SELECT * FROM messages WHERE id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE)",
    [messageId]
  );
}

/**
 * Get message by ID including deleted messages
 * Use this for admin operations that need to access deleted messages (e.g., deletion worker)
 */
export async function getMessageByIdIncludingDeleted(
  messageId: number
): Promise<Message | null> {
  return queryOne<Message>("SELECT * FROM messages WHERE id = $1", [messageId]);
}

/**
 * Get multiple messages by IDs
 */
export async function getMessagesByIds(
  messageIds: number[]
): Promise<Message[]> {
  if (messageIds.length === 0) return [];

  return queryMany<Message>(
    "SELECT * FROM messages WHERE id = ANY($1) AND (is_deleted IS NULL OR is_deleted = FALSE) ORDER BY created_at ASC",
    [messageIds]
  );
}

/**
 * Get messages by media group ID
 */
export async function getMessagesByMediaGroup(
  mediaGroupId: string
): Promise<Message[]> {
  return queryMany<Message>(
    "SELECT * FROM messages WHERE media_group_id = $1 ORDER BY created_at ASC",
    [mediaGroupId]
  );
}

/**
 * Get user's message count
 */
export async function getUserMessageCount(userId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM messages WHERE sender_user_id = $1",
    [userId]
  );
  return parseInt(result?.count || "0");
}

/**
 * Get user's media count by type
 */
export async function getUserMediaCountByType(
  userId: number
): Promise<Record<string, number>> {
  const results = await queryMany<{ type: string; count: string }>(
    `SELECT type, COUNT(*) as count 
     FROM messages 
     WHERE sender_user_id = $1 
     GROUP BY type`,
    [userId]
  );

  const counts: Record<string, number> = {};
  for (const row of results) {
    counts[row.type] = parseInt(row.count);
  }

  return counts;
}

/**
 * Get total media count for user (excludes text messages)
 */
export async function getUserMediaCount(userId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count 
     FROM messages 
     WHERE sender_user_id = $1 AND type != 'text'`,
    [userId]
  );
  return parseInt(result?.count || "0");
}

/**
 * Check if message type is media
 */
export function isMediaType(type: MessageType): boolean {
  return type !== "text";
}

/**
 * Check if message type is valid for initial media requirement
 * Only photos and videos count towards initial media
 */
export function isValidInitialMediaType(type: MessageType): boolean {
  return type === "photo" || type === "video";
}

/**
 * Get media types from Telegram message
 */
export function getMessageType(ctx: BotContext): MessageType | null {
  const msg = ctx.message;
  if (!msg) return null;

  if ("photo" in msg && msg.photo) return "photo";
  if ("video" in msg && msg.video) return "video";
  if ("document" in msg && msg.document) return "document";
  if ("audio" in msg && msg.audio) return "audio";
  if ("voice" in msg && msg.voice) return "voice";
  if ("animation" in msg && msg.animation) return "animation";
  if ("sticker" in msg && msg.sticker) return "sticker";
  if ("video_note" in msg && msg.video_note) return "video_note";
  if ("text" in msg && msg.text) return "text";

  return null;
}

/**
 * Extract file data from Telegram message for storage
 * Returns file_id and relevant metadata for later retrieval
 */
export function extractFileData(msg: TelegramMessage): FileData | null {
  if (!msg) return null;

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
export async function countMediaInGroup(mediaGroupId: string): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM messages WHERE media_group_id = $1",
    [mediaGroupId]
  );
  return parseInt(result?.count || "0");
}

/**
 * Get all recent media messages from a user (for initial approval)
 * Returns messages from the last N minutes (default 35 to be safe for 30min window)
 */
export async function getRecentMediaMessages(
  userId: number,
  minutesBack: number = 35
): Promise<Message[]> {
  const timeThreshold = new Date(Date.now() - minutesBack * 60 * 1000);

  return queryMany<Message>(
    `SELECT * FROM messages
     WHERE sender_user_id = $1
     AND type != 'text'
     AND created_at >= $2
     ORDER BY created_at ASC`,
    [userId, timeThreshold]
  );
}

/**
 * Get the N most recent media messages from a user (for initial approval)
 * Returns exactly count messages, ordered by creation time (oldest first)
 * This ensures we only get the exact number of initial media items for approval
 */
export async function getInitialMediaMessages(
  userId: number,
  count: number
): Promise<Message[]> {
  return queryMany<Message>(
    `SELECT * FROM messages
     WHERE sender_user_id = $1
     AND type IN ('photo', 'video')
     AND (is_deleted IS NULL OR is_deleted = FALSE)
     ORDER BY created_at DESC
     LIMIT $2`,
    [userId, count]
  ).then(messages => messages.reverse()); // Reverse to get oldest first
}

/**
 * Soft-delete all photo/video media messages for a user
 * Used when a user is rejected to prevent old media from appearing in future approval attempts
 *
 * @param userId - Database ID of the user
 * @returns Number of messages soft-deleted
 */
export async function softDeleteUserInitialMedia(
  userId: number
): Promise<number> {
  const { query } = await import("../../db");
  const result = await query(
    `UPDATE messages
     SET is_deleted = TRUE, deleted_at = NOW()
     WHERE sender_user_id = $1
     AND type IN ('photo', 'video')
     AND (is_deleted IS NULL OR is_deleted = FALSE)`,
    [userId]
  );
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
export async function checkDuplicateFile(
  userId: number,
  fileUniqueId: string,
  minutesBack: number = 30,
  daysBack?: number
): Promise<Message | null> {
  // Special case: 0 days = unlimited/permanent window
  if (daysBack === 0) {
    return queryOne<Message>(
      `SELECT m.* FROM messages m
       JOIN files f ON m.file_id = f.id
       WHERE m.sender_user_id = $1
         AND f.file_unique_id = $2
         AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
       ORDER BY m.created_at DESC
       LIMIT 1`,
      [userId, fileUniqueId]
    );
  }

  // Calculate effective window: use the longer of minutes or days
  let effectiveMinutes = minutesBack;
  if (daysBack !== undefined && daysBack > 0) {
    const daysInMinutes = daysBack * 24 * 60;
    effectiveMinutes = Math.max(minutesBack, daysInMinutes);
  }

  const timeThreshold = new Date(Date.now() - effectiveMinutes * 60 * 1000);

  // Use JOIN with files table for better performance
  return queryOne<Message>(
    `SELECT m.* FROM messages m
     JOIN files f ON m.file_id = f.id
     WHERE m.sender_user_id = $1
       AND f.file_unique_id = $2
       AND m.created_at >= $3
       AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
     ORDER BY m.created_at DESC
     LIMIT 1`,
    [userId, fileUniqueId, timeThreshold]
  );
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
export async function checkPreviouslyRejectedMedia(
  userId: number,
  fileUniqueId: string
): Promise<Message | null> {
  return queryOne<Message>(
    `SELECT m.* FROM messages m
     JOIN files f ON m.file_id = f.id
     WHERE m.sender_user_id = $1
       AND f.file_unique_id = $2
       AND m.is_deleted = TRUE
     ORDER BY m.created_at DESC
     LIMIT 1`,
    [userId, fileUniqueId]
  );
}

/**
 * Soft delete a message (mark as deleted)
 */
export async function deleteMessage(
  messageId: number,
  deletedByUserId: number
): Promise<boolean> {
  const { query } = await import("../../db");

  const result = await query(
    `UPDATE messages
     SET is_deleted = TRUE,
         deleted_at = NOW(),
         deleted_by_user_id = $2
     WHERE id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE)`,
    [messageId, deletedByUserId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Delete all messages in a media group
 */
export async function deleteMediaGroup(
  mediaGroupId: string,
  deletedByUserId: number
): Promise<number> {
  const { query } = await import("../../db");

  const result = await query(
    `UPDATE messages
     SET is_deleted = TRUE,
         deleted_at = NOW(),
         deleted_by_user_id = $2
     WHERE media_group_id = $1 AND (is_deleted IS NULL OR is_deleted = FALSE)`,
    [mediaGroupId, deletedByUserId]
  );

  return result.rowCount || 0;
}

/**
 * Get file data for a message
 * Fetches from files table if file_id exists, falls back to file_data column
 *
 * @param message - Message record from database
 * @returns FileData object or null if no file data exists
 */
export async function getFileDataForMessage(
  message: Message
): Promise<FileData | null> {
  // If message has file_id, fetch from files table
  if (message.file_id) {
    const file = await getFileById(message.file_id);
    if (file) {
      return fileToFileData(file);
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
