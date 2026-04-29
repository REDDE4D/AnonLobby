"use strict";
/**
 * Moderation Callbacks Index
 * Combines all moderation action handlers
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderationBlockActions = exports.moderationMuteActions = exports.moderationBanActions = exports.moderationKickActions = exports.moderationWarnActions = exports.moderationCallbacks = void 0;
const grammy_1 = require("grammy");
const warnActions_1 = require("./warnActions");
Object.defineProperty(exports, "moderationWarnActions", { enumerable: true, get: function () { return warnActions_1.moderationWarnActions; } });
const kickActions_1 = require("./kickActions");
Object.defineProperty(exports, "moderationKickActions", { enumerable: true, get: function () { return kickActions_1.moderationKickActions; } });
const banActions_1 = require("./banActions");
Object.defineProperty(exports, "moderationBanActions", { enumerable: true, get: function () { return banActions_1.moderationBanActions; } });
const muteActions_1 = require("./muteActions");
Object.defineProperty(exports, "moderationMuteActions", { enumerable: true, get: function () { return muteActions_1.moderationMuteActions; } });
const blockActions_1 = require("./blockActions");
Object.defineProperty(exports, "moderationBlockActions", { enumerable: true, get: function () { return blockActions_1.moderationBlockActions; } });
exports.moderationCallbacks = new grammy_1.Composer();
// Compose all moderation action handlers
exports.moderationCallbacks.use(warnActions_1.moderationWarnActions);
exports.moderationCallbacks.use(kickActions_1.moderationKickActions);
exports.moderationCallbacks.use(banActions_1.moderationBanActions);
exports.moderationCallbacks.use(muteActions_1.moderationMuteActions);
exports.moderationCallbacks.use(blockActions_1.moderationBlockActions);
