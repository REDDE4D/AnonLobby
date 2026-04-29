"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendMessageRateLimited = sendMessageRateLimited;
exports.sendPhotoRateLimited = sendPhotoRateLimited;
exports.sendVideoRateLimited = sendVideoRateLimited;
exports.sendDocumentRateLimited = sendDocumentRateLimited;
exports.sendAudioRateLimited = sendAudioRateLimited;
exports.sendVoiceRateLimited = sendVoiceRateLimited;
exports.sendAnimationRateLimited = sendAnimationRateLimited;
exports.sendStickerRateLimited = sendStickerRateLimited;
exports.sendMediaGroupRateLimited = sendMediaGroupRateLimited;
exports.editMessageTextRateLimited = editMessageTextRateLimited;
exports.editMessageCaptionRateLimited = editMessageCaptionRateLimited;
exports.sendPollRateLimited = sendPollRateLimited;
const telegramRateLimit_1 = require("./telegramRateLimit");
/**
 * Rate-Limited Send Functions
 *
 * Wrapper functions for Telegram send operations that automatically
 * queue messages and handle rate limiting.
 */
/**
 * Wrapper for sendMessage with rate limiting
 */
async function sendMessageRateLimited(telegram, chatId, text, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendMessage(chatId, text, extra));
}
/**
 * Wrapper for sendPhoto with rate limiting
 */
async function sendPhotoRateLimited(telegram, chatId, photo, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendPhoto(chatId, photo, extra));
}
/**
 * Wrapper for sendVideo with rate limiting
 */
async function sendVideoRateLimited(telegram, chatId, video, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendVideo(chatId, video, extra));
}
/**
 * Wrapper for sendDocument with rate limiting
 */
async function sendDocumentRateLimited(telegram, chatId, document, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendDocument(chatId, document, extra));
}
/**
 * Wrapper for sendAudio with rate limiting
 */
async function sendAudioRateLimited(telegram, chatId, audio, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendAudio(chatId, audio, extra));
}
/**
 * Wrapper for sendVoice with rate limiting
 */
async function sendVoiceRateLimited(telegram, chatId, voice, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendVoice(chatId, voice, extra));
}
/**
 * Wrapper for sendAnimation with rate limiting
 */
async function sendAnimationRateLimited(telegram, chatId, animation, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendAnimation(chatId, animation, extra));
}
/**
 * Wrapper for sendSticker with rate limiting
 */
async function sendStickerRateLimited(telegram, chatId, sticker, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendSticker(chatId, sticker, extra));
}
/**
 * Wrapper for sendMediaGroup with rate limiting
 */
async function sendMediaGroupRateLimited(telegram, chatId, media, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendMediaGroup(chatId, media, extra));
}
/**
 * Wrapper for editMessageText with rate limiting
 */
async function editMessageTextRateLimited(telegram, chatId, messageId, text, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.editMessageText(chatId, messageId, text, extra));
}
/**
 * Wrapper for editMessageCaption with rate limiting
 */
async function editMessageCaptionRateLimited(telegram, chatId, messageId, caption, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.editMessageCaption(chatId, messageId, { caption, ...extra }));
}
/**
 * Wrapper for sendPoll with rate limiting
 */
async function sendPollRateLimited(telegram, chatId, question, options, extra) {
    return (0, telegramRateLimit_1.queueMessage)(chatId, () => telegram.sendPoll(chatId, question, options, extra));
}
