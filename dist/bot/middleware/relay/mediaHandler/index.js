"use strict";
/**
 * Media Handler Module
 *
 * Re-exports all media handling functions for backward compatibility
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendStickerToRecipient = exports.sendAnimationToRecipient = exports.sendVoiceToRecipient = exports.sendAudioToRecipient = exports.sendDocumentToRecipient = exports.sendVideoToRecipient = exports.sendPhotoToRecipient = exports.sendTextToRecipient = exports.sendBatchedMediaConfirmation = exports.relaySenderSingleMessage = exports.relayMediaGroupToRecipient = exports.relaySingleMediaGroupMessage = exports.relaySingleMessageToRecipient = void 0;
// Export single message relay functions
var singleMessageRelay_1 = require("./singleMessageRelay");
Object.defineProperty(exports, "relaySingleMessageToRecipient", { enumerable: true, get: function () { return singleMessageRelay_1.relaySingleMessageToRecipient; } });
Object.defineProperty(exports, "relaySingleMediaGroupMessage", { enumerable: true, get: function () { return singleMessageRelay_1.relaySingleMediaGroupMessage; } });
// Export media group relay functions
var mediaGroupRelay_1 = require("./mediaGroupRelay");
Object.defineProperty(exports, "relayMediaGroupToRecipient", { enumerable: true, get: function () { return mediaGroupRelay_1.relayMediaGroupToRecipient; } });
// Export sender relay functions
var senderRelay_1 = require("./senderRelay");
Object.defineProperty(exports, "relaySenderSingleMessage", { enumerable: true, get: function () { return senderRelay_1.relaySenderSingleMessage; } });
// Export confirmation tracking functions
var confirmationTracker_1 = require("./confirmationTracker");
Object.defineProperty(exports, "sendBatchedMediaConfirmation", { enumerable: true, get: function () { return confirmationTracker_1.sendBatchedMediaConfirmation; } });
// Export media type handlers (for internal use)
var mediaTypeHandlers_1 = require("./mediaTypeHandlers");
Object.defineProperty(exports, "sendTextToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendTextToRecipient; } });
Object.defineProperty(exports, "sendPhotoToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendPhotoToRecipient; } });
Object.defineProperty(exports, "sendVideoToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendVideoToRecipient; } });
Object.defineProperty(exports, "sendDocumentToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendDocumentToRecipient; } });
Object.defineProperty(exports, "sendAudioToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendAudioToRecipient; } });
Object.defineProperty(exports, "sendVoiceToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendVoiceToRecipient; } });
Object.defineProperty(exports, "sendAnimationToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendAnimationToRecipient; } });
Object.defineProperty(exports, "sendStickerToRecipient", { enumerable: true, get: function () { return mediaTypeHandlers_1.sendStickerToRecipient; } });
