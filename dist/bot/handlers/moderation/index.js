"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderationHandler = void 0;
const grammy_1 = require("grammy");
const index_1 = require("./userModeration/index");
const moderationHistory_1 = require("./moderationHistory");
const memberManagement_1 = require("./memberManagement");
const admin_1 = require("./admin");
const contentManagement_1 = require("./contentManagement");
const lobbyConfiguration_1 = require("./lobbyConfiguration");
const topicCleanup_1 = require("./topicCleanup");
/**
 * Combined moderation handler that includes all moderation-related commands
 */
exports.moderationHandler = new grammy_1.Composer();
// Register all sub-handlers
exports.moderationHandler.use(index_1.userModerationHandler);
exports.moderationHandler.use(moderationHistory_1.moderationHistoryHandler);
exports.moderationHandler.use(memberManagement_1.memberManagementHandler);
exports.moderationHandler.use(admin_1.adminCommandsHandler);
exports.moderationHandler.use(contentManagement_1.contentManagementHandler);
exports.moderationHandler.use(lobbyConfiguration_1.lobbyConfigurationHandler);
exports.moderationHandler.use(topicCleanup_1.topicCleanupHandler);
// Re-export shared utilities for convenience
__exportStar(require("./shared"), exports);
