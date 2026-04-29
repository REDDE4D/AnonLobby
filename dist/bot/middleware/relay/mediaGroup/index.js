"use strict";
/**
 * Media Group Module - Index
 *
 * Re-exports all public functions and types from the media group components
 * to maintain backward compatibility with existing imports.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.clearMediaGroupState = exports.relayMediaGroupToUsers = exports.processMediaGroup = exports.handleMediaGroupItem = exports.LOCK_CLEANUP_INTERVAL_MS = exports.LOCK_TIMEOUT_MS = exports.lockTimestamps = exports.mediaGroupLocks = exports.processingMediaGroups = exports.mediaGroupBuffers = void 0;
// Export buffer management
var buffer_1 = require("./buffer");
Object.defineProperty(exports, "mediaGroupBuffers", { enumerable: true, get: function () { return buffer_1.mediaGroupBuffers; } });
Object.defineProperty(exports, "processingMediaGroups", { enumerable: true, get: function () { return buffer_1.processingMediaGroups; } });
Object.defineProperty(exports, "mediaGroupLocks", { enumerable: true, get: function () { return buffer_1.mediaGroupLocks; } });
Object.defineProperty(exports, "lockTimestamps", { enumerable: true, get: function () { return buffer_1.lockTimestamps; } });
Object.defineProperty(exports, "LOCK_TIMEOUT_MS", { enumerable: true, get: function () { return buffer_1.LOCK_TIMEOUT_MS; } });
Object.defineProperty(exports, "LOCK_CLEANUP_INTERVAL_MS", { enumerable: true, get: function () { return buffer_1.LOCK_CLEANUP_INTERVAL_MS; } });
// Export processing functions
var processor_1 = require("./processor");
Object.defineProperty(exports, "handleMediaGroupItem", { enumerable: true, get: function () { return processor_1.handleMediaGroupItem; } });
Object.defineProperty(exports, "processMediaGroup", { enumerable: true, get: function () { return processor_1.processMediaGroup; } });
// Export relay functions
var relay_1 = require("./relay");
Object.defineProperty(exports, "relayMediaGroupToUsers", { enumerable: true, get: function () { return relay_1.relayMediaGroupToUsers; } });
// Export cleanup functions
var cleanup_1 = require("./cleanup");
Object.defineProperty(exports, "clearMediaGroupState", { enumerable: true, get: function () { return cleanup_1.clearMediaGroupState; } });
