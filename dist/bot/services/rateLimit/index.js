"use strict";
/**
 * Rate Limiting Service
 *
 * This module provides comprehensive rate limiting functionality:
 * - Telegram API rate limiting with message queuing
 * - User-level spam detection and throttling
 * - Rate-limited wrapper functions for all Telegram send operations
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.unblockUser = exports.getAllAutoBlockedUsers = exports.checkCommandRateLimit = exports.getUserRateLimitStats = exports.resetUserRateLimit = exports.checkUserRateLimit = exports.editMessageTextRateLimited = exports.sendMediaGroupRateLimited = exports.sendStickerRateLimited = exports.sendAnimationRateLimited = exports.sendVoiceRateLimited = exports.sendAudioRateLimited = exports.sendDocumentRateLimited = exports.sendVideoRateLimited = exports.sendPhotoRateLimited = exports.sendMessageRateLimited = exports.MessagePriority = exports.clearQueue = exports.getQueueStats = exports.queueMessage = void 0;
// Re-export Telegram API rate limiting and queue management
var telegramRateLimit_1 = require("./telegramRateLimit");
Object.defineProperty(exports, "queueMessage", { enumerable: true, get: function () { return telegramRateLimit_1.queueMessage; } });
Object.defineProperty(exports, "getQueueStats", { enumerable: true, get: function () { return telegramRateLimit_1.getQueueStats; } });
Object.defineProperty(exports, "clearQueue", { enumerable: true, get: function () { return telegramRateLimit_1.clearQueue; } });
Object.defineProperty(exports, "MessagePriority", { enumerable: true, get: function () { return telegramRateLimit_1.MessagePriority; } });
// Re-export rate-limited sender functions
var rateLimitedSenders_1 = require("./rateLimitedSenders");
Object.defineProperty(exports, "sendMessageRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendMessageRateLimited; } });
Object.defineProperty(exports, "sendPhotoRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendPhotoRateLimited; } });
Object.defineProperty(exports, "sendVideoRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendVideoRateLimited; } });
Object.defineProperty(exports, "sendDocumentRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendDocumentRateLimited; } });
Object.defineProperty(exports, "sendAudioRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendAudioRateLimited; } });
Object.defineProperty(exports, "sendVoiceRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendVoiceRateLimited; } });
Object.defineProperty(exports, "sendAnimationRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendAnimationRateLimited; } });
Object.defineProperty(exports, "sendStickerRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendStickerRateLimited; } });
Object.defineProperty(exports, "sendMediaGroupRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.sendMediaGroupRateLimited; } });
Object.defineProperty(exports, "editMessageTextRateLimited", { enumerable: true, get: function () { return rateLimitedSenders_1.editMessageTextRateLimited; } });
// Re-export user rate limiting functions
var userRateLimit_1 = require("./userRateLimit");
Object.defineProperty(exports, "checkUserRateLimit", { enumerable: true, get: function () { return userRateLimit_1.checkUserRateLimit; } });
Object.defineProperty(exports, "resetUserRateLimit", { enumerable: true, get: function () { return userRateLimit_1.resetUserRateLimit; } });
Object.defineProperty(exports, "getUserRateLimitStats", { enumerable: true, get: function () { return userRateLimit_1.getUserRateLimitStats; } });
Object.defineProperty(exports, "checkCommandRateLimit", { enumerable: true, get: function () { return userRateLimit_1.checkCommandRateLimit; } });
Object.defineProperty(exports, "getAllAutoBlockedUsers", { enumerable: true, get: function () { return userRateLimit_1.getAllAutoBlockedUsers; } });
Object.defineProperty(exports, "unblockUser", { enumerable: true, get: function () { return userRateLimit_1.unblockUser; } });
