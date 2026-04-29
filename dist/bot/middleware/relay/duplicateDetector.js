"use strict";
/**
 * Duplicate Detector Module
 *
 * Handles duplicate media detection and album tracking to prevent
 * users from sending the same content multiple times.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerAlbum = registerAlbum;
exports.isMediaGroupProcessed = isMediaGroupProcessed;
exports.markMediaGroupAsProcessed = markMediaGroupAsProcessed;
exports.checkForDuplicateMedia = checkForDuplicateMedia;
exports.checkForPreviouslyRejectedMedia = checkForPreviouslyRejectedMedia;
exports.checkForBlockedMedia = checkForBlockedMedia;
exports.isForwardedFromBot = isForwardedFromBot;
exports.addToMediaGroupBuffer = addToMediaGroupBuffer;
exports.getMediaGroupBuffer = getMediaGroupBuffer;
exports.clearMediaGroupBuffer = clearMediaGroupBuffer;
exports.setMediaGroupBufferTimer = setMediaGroupBufferTimer;
const mediaService_1 = require("../../services/mediaService");
const logger_1 = require("../../../utils/logger");
const lruCache_1 = require("../../../utils/lruCache");
const types_1 = require("./types");
const settingsManager_1 = require("../../../utils/settingsManager");
const blockedMediaService_1 = require("../../services/blockedMediaService");
/**
 * Store for tracking album count per user (resets after 5 minutes)
 */
const userAlbumTrackers = new lruCache_1.LRUCache({
    maxSize: types_1.CACHE_CONFIG.SMALL_MAX_SIZE,
    ttlMs: types_1.CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});
/**
 * Store for tracking which media group IDs we've already seen (to avoid counting duplicates)
 */
const processedMediaGroups = new lruCache_1.LRUCache({
    maxSize: types_1.CACHE_CONFIG.DEFAULT_MAX_SIZE,
    ttlMs: types_1.CACHE_CONFIG.SHORT_TTL_MS, // 10 minutes
});
/**
 * Store for buffering media group messages before relaying
 * Key: media_group_id
 */
const mediaGroupBuffers = new Map();
// Start automatic cleanup for both caches
userAlbumTrackers.startAutoCleanup();
processedMediaGroups.startAutoCleanup();
/**
 * Get or update album tracker for a user
 */
function getAlbumTracker(userId) {
    const now = Date.now();
    const existing = userAlbumTrackers.get(userId);
    // If tracker exists and is recent (within 5 minutes), return it
    if (existing &&
        now - existing.lastActivity < types_1.RELAY_CONFIG.ALBUM_COUNTER_RESET_MS) {
        return existing;
    }
    // Create new tracker (count resets after 5 minutes)
    const newTracker = {
        count: 0,
        mediaGroups: new Set(),
        lastActivity: now,
    };
    userAlbumTrackers.set(userId, newTracker);
    return newTracker;
}
/**
 * Register a new album for a user and get the album number
 */
function registerAlbum(userId, mediaGroupId) {
    const tracker = getAlbumTracker(userId);
    tracker.lastActivity = Date.now();
    // If this media group hasn't been seen before, increment count
    if (!tracker.mediaGroups.has(mediaGroupId)) {
        tracker.mediaGroups.add(mediaGroupId);
        tracker.count++;
    }
    userAlbumTrackers.set(userId, tracker);
    return tracker.count;
}
/**
 * Check if a media group has been processed
 */
function isMediaGroupProcessed(mediaGroupId) {
    return processedMediaGroups.has(mediaGroupId);
}
/**
 * Mark a media group as processed
 */
function markMediaGroupAsProcessed(mediaGroupId) {
    processedMediaGroups.set(mediaGroupId, true);
}
/**
 * Check for duplicate media files
 * Returns true if duplicate detected, false otherwise
 */
async function checkForDuplicateMedia(userId, msg, messageType) {
    // Check if duplicate detection is enabled
    if (!settingsManager_1.settingsManager.getDuplicateDetectionEnabled()) {
        return false; // Detection disabled, allow all media
    }
    if (!(0, mediaService_1.isMediaType)(messageType)) {
        return false; // Not media, can't be duplicate
    }
    const fileData = (0, mediaService_1.extractFileData)(msg);
    if (fileData && fileData.file_unique_id) {
        const windowMinutes = settingsManager_1.settingsManager.getDuplicateDetectionWindowMinutes();
        const windowDays = settingsManager_1.settingsManager.getDuplicateDetectionWindowDays();
        const duplicate = await (0, mediaService_1.checkDuplicateFile)(userId, fileData.file_unique_id, windowMinutes, windowDays);
        return duplicate !== null;
    }
    return false;
}
/**
 * Check if media was previously submitted and rejected (soft-deleted).
 * Only applies during initial media collection for re-applying users.
 * Returns true if the media was previously rejected, false otherwise.
 */
async function checkForPreviouslyRejectedMedia(userId, msg, messageType) {
    if (!(0, mediaService_1.isMediaType)(messageType)) {
        return false;
    }
    const fileData = (0, mediaService_1.extractFileData)(msg);
    if (fileData && fileData.file_unique_id) {
        const previouslyRejected = await (0, mediaService_1.checkPreviouslyRejectedMedia)(userId, fileData.file_unique_id);
        return previouslyRejected !== null;
    }
    return false;
}
/**
 * Check if media is blocked globally by admin
 * Returns true if blocked, false otherwise
 */
async function checkForBlockedMedia(msg, messageType) {
    if (!(0, mediaService_1.isMediaType)(messageType)) {
        return false; // Not media, can't be blocked
    }
    const fileData = (0, mediaService_1.extractFileData)(msg);
    if (fileData && fileData.file_unique_id) {
        const blocked = await (0, blockedMediaService_1.isMediaBlocked)(fileData.file_unique_id);
        return blocked !== null;
    }
    return false;
}
/**
 * Check if message was forwarded from the bot itself
 */
function isForwardedFromBot(ctx, msg) {
    const botId = ctx.me?.id;
    if (!botId)
        return false;
    // Check if message has forward information
    if ("forward_from" in msg && msg.forward_from && "id" in msg.forward_from) {
        if (msg.forward_from.id === botId) {
            return true;
        }
    }
    if ("forward_from_chat" in msg && msg.forward_from_chat && "id" in msg.forward_from_chat) {
        if (msg.forward_from_chat.id === botId) {
            return true;
        }
    }
    return false;
}
/**
 * Add a message to the media group buffer
 * Returns true if this is the first message (buffer was just created)
 */
function addToMediaGroupBuffer(mediaGroupId, message, userId, messageType, ctx) {
    const existing = mediaGroupBuffers.get(mediaGroupId);
    const timestamp = Date.now();
    if (existing) {
        existing.messages.push(message);
        // Update ctx to use the latest one
        if (ctx) {
            existing.ctx = ctx;
        }
        const firstMessageTime = existing.firstMessageTime || timestamp;
        const timeSinceFirst = timestamp - firstMessageTime;
        logger_1.logger.debug(`[BUFFER] Added to existing buffer: mediaGroupId=${mediaGroupId}, ` +
            `messageId=${message.message_id}, bufferSize=${existing.messages.length}, ` +
            `timeSinceFirst=${timeSinceFirst}ms`);
        return false;
    }
    // Create new buffer - will be processed by timeout
    const newBuffer = {
        messages: [message],
        timer: null, // Will be set by caller
        userId,
        messageType,
        ctx,
        firstMessageTime: timestamp,
    };
    mediaGroupBuffers.set(mediaGroupId, newBuffer);
    logger_1.logger.debug(`[BUFFER] Created new buffer: mediaGroupId=${mediaGroupId}, ` +
        `messageId=${message.message_id}, userId=${userId}`);
    return true;
}
/**
 * Get buffered messages for a media group
 */
function getMediaGroupBuffer(mediaGroupId) {
    return mediaGroupBuffers.get(mediaGroupId);
}
/**
 * Clear media group buffer and cancel timer
 */
function clearMediaGroupBuffer(mediaGroupId) {
    const buffer = mediaGroupBuffers.get(mediaGroupId);
    if (buffer && buffer.timer) {
        clearTimeout(buffer.timer);
    }
    mediaGroupBuffers.delete(mediaGroupId);
}
/**
 * Set timer for media group buffer
 */
function setMediaGroupBufferTimer(mediaGroupId, timer) {
    const buffer = mediaGroupBuffers.get(mediaGroupId);
    if (buffer) {
        // Clear old timer if exists
        if (buffer.timer) {
            clearTimeout(buffer.timer);
        }
        buffer.timer = timer;
    }
}
