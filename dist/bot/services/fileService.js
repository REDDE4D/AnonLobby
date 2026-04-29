"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getOrCreateFile = getOrCreateFile;
exports.getFileById = getFileById;
exports.getFileByUniqueId = getFileByUniqueId;
exports.fileToFileData = fileToFileData;
exports.checkDuplicateFileByUniqueId = checkDuplicateFileByUniqueId;
const db_1 = require("../../db");
/**
 * Get or create a file record from Telegram file data
 * Uses file_unique_id for deduplication
 *
 * @param fileData - Telegram file metadata
 * @returns File record or null if fileData is invalid
 */
async function getOrCreateFile(fileData) {
    if (!fileData || !fileData.file_unique_id) {
        return null;
    }
    // Use UPSERT pattern for atomic operation without race conditions
    // This eliminates lock contention when multiple workers process same file
    const thumbnail = fileData.thumbnail || fileData.thumb || null;
    const file = await (0, db_1.queryOne)(`INSERT INTO files (
      file_id,
      file_unique_id,
      file_size,
      mime_type,
      file_name,
      width,
      height,
      duration,
      length,
      thumbnail,
      usage_count,
      first_seen_at,
      last_seen_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 1, NOW(), NOW())
    ON CONFLICT (file_unique_id)
    DO UPDATE SET
      last_seen_at = NOW(),
      usage_count = files.usage_count + 1,
      file_id = EXCLUDED.file_id,
      file_size = COALESCE(EXCLUDED.file_size, files.file_size),
      mime_type = COALESCE(EXCLUDED.mime_type, files.mime_type),
      file_name = COALESCE(EXCLUDED.file_name, files.file_name),
      width = COALESCE(EXCLUDED.width, files.width),
      height = COALESCE(EXCLUDED.height, files.height),
      duration = COALESCE(EXCLUDED.duration, files.duration),
      length = COALESCE(EXCLUDED.length, files.length),
      thumbnail = COALESCE(EXCLUDED.thumbnail, files.thumbnail)
    RETURNING *`, [
        fileData.file_id,
        fileData.file_unique_id,
        fileData.file_size || null,
        fileData.mime_type || null,
        fileData.file_name || null,
        fileData.width || null,
        fileData.height || null,
        fileData.duration || null,
        fileData.length || null,
        thumbnail ? JSON.stringify(thumbnail) : null,
    ]);
    return file;
}
/**
 * Get file by ID
 *
 * @param fileId - Primary key of file record
 * @returns File record or null
 */
async function getFileById(fileId) {
    return (0, db_1.queryOne)(`SELECT * FROM files WHERE id = $1`, [fileId]);
}
/**
 * Get file by file_unique_id
 *
 * @param fileUniqueId - Telegram file_unique_id
 * @returns File record or null
 */
async function getFileByUniqueId(fileUniqueId) {
    return (0, db_1.queryOne)(`SELECT * FROM files WHERE file_unique_id = $1`, [fileUniqueId]);
}
/**
 * Convert File record back to FileData format for backward compatibility
 *
 * @param file - File database record
 * @returns FileData object matching the original format
 */
function fileToFileData(file) {
    const fileData = {
        file_id: file.file_id,
        file_unique_id: file.file_unique_id,
    };
    // Add optional fields only if they exist
    if (file.file_size !== null)
        fileData.file_size = file.file_size;
    if (file.mime_type !== null)
        fileData.mime_type = file.mime_type;
    if (file.file_name !== null)
        fileData.file_name = file.file_name;
    if (file.width !== null)
        fileData.width = file.width;
    if (file.height !== null)
        fileData.height = file.height;
    if (file.duration !== null)
        fileData.duration = file.duration;
    if (file.length !== null)
        fileData.length = file.length;
    if (file.thumbnail !== null) {
        // Parse thumbnail if it's a string
        fileData.thumbnail =
            typeof file.thumbnail === "string"
                ? JSON.parse(file.thumbnail)
                : file.thumbnail;
    }
    return fileData;
}
/**
 * Check for duplicate file within time window
 * Returns the file record if found
 *
 * @param userId - User who is sending the file
 * @param fileUniqueId - Telegram file_unique_id to check
 * @param minutesBack - How many minutes to look back (default 30)
 * @returns File record if duplicate found, null otherwise
 */
async function checkDuplicateFileByUniqueId(userId, fileUniqueId, minutesBack = 30) {
    const timeThreshold = new Date(Date.now() - minutesBack * 60 * 1000);
    // Query messages that reference this file within the time window
    const result = await (0, db_1.queryOne)(`SELECT f.* FROM files f
     JOIN messages m ON m.file_id = f.id
     WHERE m.sender_user_id = $1
       AND f.file_unique_id = $2
       AND m.created_at >= $3
       AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
     ORDER BY m.created_at DESC
     LIMIT 1`, [userId, fileUniqueId, timeThreshold]);
    return result;
}
