// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryOne, queryMany } from "../../db";
import { Message, MessageType, FileData } from "../../types/database";
import { BotContext } from "../middleware/auth";
import { Message as TelegramMessage } from "grammy/types";
import { getOrCreateFile, getFileById, fileToFileData } from "./fileService";
import { hammingDistance } from "./perceptualHashService";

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
 * Lightweight check of a message's soft-delete flag.
 *
 * Used by the relay fan-out to poll for mid-relay cancellation (admin /delete)
 * between batches without fetching the entire row (which includes the file_data
 * JSONB and caption). Returns true only when the message exists and is deleted.
 */
export async function isMessageDeleted(messageId: number): Promise<boolean> {
  const row = await queryOne<{ is_deleted: boolean | null }>(
    "SELECT is_deleted FROM messages WHERE id = $1",
    [messageId]
  );
  return row?.is_deleted === true;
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
  messageIds: number[],
  includeDeleted = false
): Promise<Message[]> {
  if (messageIds.length === 0) return [];

  // By default soft-deleted rows are excluded so callers that relay media to the
  // lobby never replay deleted submissions. Admin audit views (e.g. Approval
  // History) pass includeDeleted=true to surface a rejected user's media, which
  // is soft-deleted on rejection but intentionally retained.
  const deletedFilter = includeDeleted
    ? ""
    : " AND (is_deleted IS NULL OR is_deleted = FALSE)";

  return queryMany<Message>(
    `SELECT * FROM messages WHERE id = ANY($1)${deletedFilter} ORDER BY created_at ASC`,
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

// Federation note: federated incoming messages pass through storeMessage (singleMessageProcessor.ts:140)
// before the federated-skip gate, so they always populate both `messages` and `files` with the
// Telegram-global file_unique_id — meaning this query catches cross-peer duplicates automatically.
/**
 * Check whether any user has sent the same file (matched by file_unique_id)
 * within the given lookback window. Unlike checkDuplicateFile, this is NOT
 * filtered by sender_user_id, so it catches cross-user re-uploads.
 *
 * @param fileUniqueId - Telegram's permanent file identifier
 * @param windowDays - Lookback window in days. 0 = unlimited.
 * @returns The most recent matched message row, or null if none.
 */
export async function checkCrossUserDuplicateFile(
  fileUniqueId: string,
  windowDays: number
): Promise<Message | null> {
  if (windowDays === 0) {
    return queryOne<Message>(
      `SELECT m.* FROM messages m
       JOIN files f ON m.file_id = f.id
       WHERE f.file_unique_id = $1
         AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
       ORDER BY m.created_at DESC
       LIMIT 1`,
      [fileUniqueId]
    );
  }

  const timeThreshold = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  return queryOne<Message>(
    `SELECT m.* FROM messages m
     JOIN files f ON m.file_id = f.id
     WHERE f.file_unique_id = $1
       AND m.created_at >= $2
       AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
     ORDER BY m.created_at DESC
     LIMIT 1`,
    [fileUniqueId, timeThreshold]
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

/** Lightweight row shape for tier 2 candidate scanning. */
export interface FilePhashRow {
  id: number;
  phash: Buffer;
  first_seen_at: Date;
}

/**
 * Find the first `files` row whose `phash` is within `threshold` Hamming
 * distance of the supplied hash, scoped to the window and excluding the
 * file we're checking (and excluding pairs in `dedupe_whitelist` — handled
 * by the caller via separate lookup, NOT in this SQL).
 *
 * Returns the closest match if one exists within the threshold, else null.
 * "First match" is currently "any within threshold" — for v1 we don't pick
 * the minimum-distance row, just the first; a brute-force ordering pass
 * over a few hundred candidates would be ~1ms but adds no detection value.
 *
 * @param hash - The new file's 8-byte pHash.
 * @param windowDays - Lookback in days. 0 = unlimited.
 * @param threshold - Max Hamming distance for a hit (0-64).
 * @param excludeFileId - The new file's own id (skip self-match).
 */
export async function findSimilarByPerceptualHash(
  hash: Buffer,
  windowDays: number,
  threshold: number,
  excludeFileId: number
): Promise<FilePhashRow | null> {
  // Cap on candidates streamed into Node memory per lookup. The hot path
  // currently never hits this (Phase 2 tier2Ctx is never passed), but Phase 3
  // inline hashing will call this on every image upload. 10k rows ≈ 80 KB of
  // phash bytes + a few hundred KB of date objects — fine for one lookup,
  // unbounded would scale with lobby age.
  const MAX_CANDIDATES = 10000;
  let sql: string;
  let params: unknown[];
  if (windowDays === 0) {
    sql = `SELECT id, phash, first_seen_at
           FROM files
           WHERE phash_status = 'computed'
           ORDER BY first_seen_at DESC
           LIMIT ${MAX_CANDIDATES}`;
    params = [];
  } else {
    const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
    sql = `SELECT id, phash, first_seen_at
           FROM files
           WHERE phash_status = 'computed'
             AND first_seen_at >= $1
           ORDER BY first_seen_at DESC
           LIMIT ${MAX_CANDIDATES}`;
    params = [cutoff];
  }

  const candidates = await queryMany<FilePhashRow>(sql, params);
  for (const candidate of candidates) {
    if (candidate.id === excludeFileId) continue;
    if (!candidate.phash || candidate.phash.length !== 8) continue;
    if (hammingDistance(hash, candidate.phash) <= threshold) {
      return candidate;
    }
  }
  return null;
}

/**
 * Mark a `files` row as successfully hashed.
 */
export async function setFilePhash(
  fileId: number,
  phash: Buffer
): Promise<void> {
  const { query } = await import("../../db");
  await query(
    `UPDATE files
     SET phash = $1,
         phash_status = 'computed',
         phash_computed_at = NOW()
     WHERE id = $2`,
    [phash, fileId]
  );
}

/**
 * Mark a `files` row as ineligible for perceptual hashing
 * (oversized, wrong media type, or download failed terminally).
 */
export async function markFilePhashStatus(
  fileId: number,
  status: "pending" | "skipped" | "failed"
): Promise<void> {
  const { query } = await import("../../db");
  // Only record phash_computed_at for terminal states; 'pending' means the job
  // is in the queue and hasn't been processed yet.
  if (status === "pending") {
    // Race-safe: only claim NULL rows. If the worker has already finished
    // (status is 'computed', 'failed', or 'skipped'), this no-ops instead of
    // overwriting the terminal state. The fire-and-forget pending write at
    // the enqueue callsite would otherwise race with a fast worker.
    await query(
      `UPDATE files SET phash_status = $1 WHERE id = $2 AND phash_status IS NULL`,
      [status, fileId]
    );
  } else {
    await query(
      `UPDATE files
       SET phash_status = $1,
           phash_computed_at = NOW()
       WHERE id = $2`,
      [status, fileId]
    );
  }
}

/** Lightweight row shape for tier 2 video candidate scanning. */
export interface FileFrameHashesRow {
  id: number;
  frame_hashes: Buffer[] | null;
  first_seen_at: Date;
}

/**
 * Write computed per-frame perceptual hashes for a video file. Mirrors
 * `setFilePhash` but writes the `frame_hashes BYTEA[]` column instead of
 * `phash BYTEA`. Status transitions to `'computed'`.
 */
export async function setFileFrameHashes(
  fileId: number,
  frameHashes: Buffer[]
): Promise<void> {
  const { query } = await import("../../db");
  await query(
    `UPDATE files
     SET frame_hashes = $1,
         phash_status = 'computed',
         phash_computed_at = NOW()
     WHERE id = $2`,
    [frameHashes, fileId]
  );
}

/**
 * Find the first `files` row whose `frame_hashes` contains at least one
 * frame within `threshold` Hamming distance of at least one of the
 * supplied new-frame hashes. Same window + exclude-self semantics as
 * `findSimilarByPerceptualHash`.
 *
 * "First match" is any-within-threshold, not minimum-distance — same v1
 * choice as the image variant.
 *
 * Whitelist filtering is the caller's responsibility (kept out of SQL so
 * we don't bloat the join).
 */
export async function findSimilarByFrameHashes(
  newFrames: Buffer[],
  windowDays: number,
  threshold: number,
  excludeFileId: number
): Promise<FileFrameHashesRow | null> {
  const MAX_CANDIDATES = 10000;
  let sql: string;
  let params: unknown[];
  if (windowDays === 0) {
    sql = `SELECT id, frame_hashes, first_seen_at
           FROM files
           WHERE phash_status = 'computed'
             AND frame_hashes IS NOT NULL
           ORDER BY first_seen_at DESC
           LIMIT ${MAX_CANDIDATES}`;
    params = [];
  } else {
    const cutoff = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
    sql = `SELECT id, frame_hashes, first_seen_at
           FROM files
           WHERE phash_status = 'computed'
             AND frame_hashes IS NOT NULL
             AND first_seen_at >= $1
           ORDER BY first_seen_at DESC
           LIMIT ${MAX_CANDIDATES}`;
    params = [cutoff];
  }

  const candidates = await queryMany<FileFrameHashesRow>(sql, params);
  for (const candidate of candidates) {
    if (candidate.id === excludeFileId) continue;
    if (!candidate.frame_hashes || candidate.frame_hashes.length === 0) continue;
    for (const newFrame of newFrames) {
      if (newFrame.length !== 8) continue;
      for (const storedFrame of candidate.frame_hashes) {
        if (!storedFrame || storedFrame.length !== 8) continue;
        if (hammingDistance(newFrame, storedFrame) <= threshold) {
          return candidate;
        }
      }
    }
  }
  return null;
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
