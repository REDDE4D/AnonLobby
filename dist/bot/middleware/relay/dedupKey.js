"use strict";
/**
 * Deduplication Key Generation
 *
 * Generates hybrid deduplication keys for message relay:
 * - Media (photo/video/document/etc): file_unique_id + user_id (file-level dedup)
 * - Text: message_id + user_id (message-level dedup)
 *
 * This prevents:
 * - Media spam: User accidentally sends same photo 3 times → relay only once
 * - Text duplication: Each text message is unique → relay each one
 *
 * The dedup key is used for:
 * 1. BullMQ job ID (prevents duplicate jobs in queue)
 * 2. Redis lock key (prevents duplicate processing by workers)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateDedupKey = generateDedupKey;
exports.formatLockKey = formatLockKey;
exports.formatJobId = formatJobId;
exports.parseJobId = parseJobId;
const logger_1 = require("../../../utils/logger");
/**
 * Message types that should use file-level deduplication
 * These types have a file_unique_id from Telegram
 */
const MEDIA_TYPES = [
    'photo',
    'video',
    'document',
    'audio',
    'voice',
    'animation',
    'sticker',
    'video_note',
];
/**
 * Generate deduplication key for relay jobs
 *
 * Strategy:
 * - Media: file_unique_id + user_id (same file by same user = deduplicate)
 * - Text: message_id + user_id (each message unique)
 *
 * @param userId - User ID
 * @param messageId - Database message ID
 * @param messageType - Message type (text, photo, video, etc.)
 * @param fileUniqueId - Telegram's permanent file ID (for media)
 * @returns Deduplication key
 */
function generateDedupKey(userId, messageId, messageType, fileUniqueId) {
    if (MEDIA_TYPES.includes(messageType) && fileUniqueId) {
        // File-level: Same file by same user = deduplicate
        // Example: "AgADBAADr6cxG4..." + "__" + "12345" = "AgADBAADr6cxG4...__12345"
        // NOTE: Using __ instead of : because BullMQ doesn't allow colons in job IDs
        const key = `${fileUniqueId}__${userId}`;
        logger_1.logger.debug(`[DEDUP] Generated file-level key: ${key} (type: ${messageType})`);
        return key;
    }
    else {
        // Message-level: Each message is unique
        // Example: "98765" + "__" + "12345" = "98765__12345"
        // NOTE: Using __ instead of : because BullMQ doesn't allow colons in job IDs
        const key = `${messageId}__${userId}`;
        logger_1.logger.debug(`[DEDUP] Generated message-level key: ${key} (type: ${messageType})`);
        return key;
    }
}
/**
 * Format deduplication key as Redis lock key
 *
 * Adds "relay:lock:" prefix for namespacing in Redis.
 *
 * @param dedupKey - Deduplication key
 * @returns Redis lock key
 */
function formatLockKey(dedupKey) {
    return `relay:lock:${dedupKey}`;
}
/**
 * Format deduplication key as BullMQ job ID
 *
 * Adds "relay-" prefix to match existing job ID convention.
 * Unlike the old implementation, this does NOT include timestamp or nonce,
 * making job IDs idempotent (same message = same job ID).
 *
 * @param dedupKey - Deduplication key
 * @returns Job ID for BullMQ
 */
function formatJobId(dedupKey) {
    return `relay-${dedupKey}`;
}
/**
 * Parse job ID back to deduplication key
 *
 * Utility function for debugging and monitoring.
 *
 * @param jobId - BullMQ job ID
 * @returns Deduplication key or null if invalid format
 */
function parseJobId(jobId) {
    if (jobId.startsWith('relay-')) {
        return jobId.substring(6); // Remove "relay-" prefix
    }
    return null;
}
