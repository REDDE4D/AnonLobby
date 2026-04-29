"use strict";
/**
 * Blocked Media Service
 * Manages global media blocklist for content moderation
 * Allows admins to block specific media files from being sent by any user
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.isMediaBlocked = isMediaBlocked;
exports.blockMedia = blockMedia;
exports.unblockMedia = unblockMedia;
exports.getBlockedMedia = getBlockedMedia;
exports.getMediaBlockHistory = getMediaBlockHistory;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
/**
 * Check if media is blocked globally
 * Returns blocked record if found, null otherwise
 */
async function isMediaBlocked(fileUniqueId) {
    return (0, db_1.queryOne)(`SELECT * FROM blocked_media
     WHERE file_unique_id = $1
       AND unblocked_at IS NULL
     LIMIT 1`, [fileUniqueId]);
}
/**
 * Block media globally
 * Returns the blocked record
 */
async function blockMedia(fileUniqueId, blockedByUserId, reason) {
    // Check if already blocked
    const existing = await isMediaBlocked(fileUniqueId);
    if (existing) {
        logger_1.logger.info("Media already blocked", { fileUniqueId });
        return existing;
    }
    // Insert new block record
    const result = await (0, db_1.queryOne)(`INSERT INTO blocked_media (file_unique_id, blocked_by_user_id, reason)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_unique_id)
     DO UPDATE SET
       blocked_by_user_id = $2,
       blocked_at = NOW(),
       reason = $3,
       unblocked_at = NULL,
       unblocked_by_user_id = NULL
     RETURNING *`, [fileUniqueId, blockedByUserId, reason || null]);
    logger_1.logger.info("Media blocked globally", {
        fileUniqueId: fileUniqueId.substring(0, 12) + "...",
        blockedByUserId,
        reason,
    });
    return result;
}
/**
 * Unblock media globally
 * Returns true if unblocked, false if wasn't blocked
 */
async function unblockMedia(fileUniqueId, unblockedByUserId) {
    const result = await (0, db_1.query)(`UPDATE blocked_media
     SET unblocked_at = NOW(),
         unblocked_by_user_id = $2
     WHERE file_unique_id = $1
       AND unblocked_at IS NULL`, [fileUniqueId, unblockedByUserId]);
    const wasBlocked = (result.rowCount || 0) > 0;
    if (wasBlocked) {
        logger_1.logger.info("Media unblocked globally", {
            fileUniqueId: fileUniqueId.substring(0, 12) + "...",
            unblockedByUserId,
        });
    }
    return wasBlocked;
}
/**
 * Get all currently blocked media (for admin list)
 */
async function getBlockedMedia() {
    const result = await (0, db_1.query)(`SELECT * FROM blocked_media
     WHERE unblocked_at IS NULL
     ORDER BY blocked_at DESC`);
    return result.rows;
}
/**
 * Get block history for specific media
 */
async function getMediaBlockHistory(fileUniqueId) {
    const result = await (0, db_1.query)(`SELECT * FROM blocked_media
     WHERE file_unique_id = $1
     ORDER BY blocked_at DESC`, [fileUniqueId]);
    return result.rows;
}
