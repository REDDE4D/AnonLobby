"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAliasInputMode = exports.commandsHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("./user");
const socialCommands_1 = require("./socialCommands");
const informationCommands_1 = require("./informationCommands");
const accountCommands_1 = require("./accountCommands");
const aliasHandler_1 = require("./aliasHandler");
/**
 * Combined commands handler
 * Exports a single handler that combines all command modules
 */
exports.commandsHandler = new grammy_1.Composer();
// Register all command handlers in order
// The order matters for the text handler in aliasHandler - it should be last
exports.commandsHandler.use(user_1.userCommands);
exports.commandsHandler.use(socialCommands_1.socialCommands);
exports.commandsHandler.use(informationCommands_1.informationCommands);
exports.commandsHandler.use(accountCommands_1.accountCommands);
exports.commandsHandler.use(aliasHandler_1.aliasHandler); // Must be last (handles text input for alias)
// Re-export getAliasInputMode for backward compatibility
var aliasHandler_2 = require("./aliasHandler");
Object.defineProperty(exports, "getAliasInputMode", { enumerable: true, get: function () { return aliasHandler_2.getAliasInputMode; } });
