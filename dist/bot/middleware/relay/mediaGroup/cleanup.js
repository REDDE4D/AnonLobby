"use strict";
/**
 * Media Group Cleanup Module
 *
 * Handles cleanup functions for media group state including
 * buffer clearing and processing state management.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearMediaGroupState = clearMediaGroupState;
const logger_1 = require("../../../../utils/logger");
const buffer_1 = require("./buffer");
/**
 * Clear all media group processing state
 * Used for emergency recovery
 */
function clearMediaGroupState() {
    buffer_1.processingMediaGroups.clear();
    buffer_1.mediaGroupBuffers.clear();
    logger_1.logger.debug("[MEDIA_GROUP] Cleared all media group processing state");
}
