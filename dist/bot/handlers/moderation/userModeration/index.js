"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.userModerationHandler = void 0;
const grammy_1 = require("grammy");
const warnCommand_1 = require("./warnCommand");
const kickCommand_1 = require("./kickCommand");
const banCommand_1 = require("./banCommand");
const muteCommand_1 = require("./muteCommand");
/**
 * Combined user moderation handler that includes all user moderation commands:
 * /warn, /kick, /ban, /unban, /mute, /unmute
 */
exports.userModerationHandler = new grammy_1.Composer();
exports.userModerationHandler.use(warnCommand_1.warnCommandHandler);
exports.userModerationHandler.use(kickCommand_1.kickCommandHandler);
exports.userModerationHandler.use(banCommand_1.banCommandHandler);
exports.userModerationHandler.use(muteCommand_1.muteCommandHandler);
