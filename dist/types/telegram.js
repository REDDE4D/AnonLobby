"use strict";
/**
 * Telegram message type definitions and type guards
 * These provide type-safe access to grammY message properties
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.hasText = hasText;
exports.hasPhoto = hasPhoto;
exports.hasVideo = hasVideo;
exports.hasDocument = hasDocument;
exports.hasAudio = hasAudio;
exports.hasVoice = hasVoice;
exports.hasAnimation = hasAnimation;
exports.hasSticker = hasSticker;
exports.hasVideoNote = hasVideoNote;
exports.hasMediaGroupId = hasMediaGroupId;
exports.hasCaption = hasCaption;
exports.isMediaMessage = isMediaMessage;
/**
 * Type guard to check if message has text
 */
function hasText(msg) {
    return "text" in msg && typeof msg.text === "string";
}
/**
 * Type guard to check if message has photo
 */
function hasPhoto(msg) {
    return "photo" in msg && Array.isArray(msg.photo);
}
/**
 * Type guard to check if message has video
 */
function hasVideo(msg) {
    return "video" in msg && typeof msg.video === "object";
}
/**
 * Type guard to check if message has document
 */
function hasDocument(msg) {
    return "document" in msg && typeof msg.document === "object";
}
/**
 * Type guard to check if message has audio
 */
function hasAudio(msg) {
    return "audio" in msg && typeof msg.audio === "object";
}
/**
 * Type guard to check if message has voice
 */
function hasVoice(msg) {
    return "voice" in msg && typeof msg.voice === "object";
}
/**
 * Type guard to check if message has animation
 */
function hasAnimation(msg) {
    return "animation" in msg && typeof msg.animation === "object";
}
/**
 * Type guard to check if message has sticker
 */
function hasSticker(msg) {
    return "sticker" in msg && typeof msg.sticker === "object";
}
/**
 * Type guard to check if message has video note
 */
function hasVideoNote(msg) {
    return "video_note" in msg && typeof msg.video_note === "object";
}
/**
 * Type guard to check if message has media_group_id
 */
function hasMediaGroupId(msg) {
    return "media_group_id" in msg && typeof msg.media_group_id === "string";
}
/**
 * Type guard to check if message has caption
 */
function hasCaption(msg) {
    return "caption" in msg && typeof msg.caption === "string";
}
/**
 * Type guard to check if message is any media type
 */
function isMediaMessage(msg) {
    return (hasPhoto(msg) ||
        hasVideo(msg) ||
        hasDocument(msg) ||
        hasAudio(msg) ||
        hasVoice(msg) ||
        hasAnimation(msg) ||
        hasSticker(msg) ||
        hasVideoNote(msg));
}
