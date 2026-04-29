"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.adminCommandsHandler = void 0;
const grammy_1 = require("grammy");
const userManagement_1 = require("./userManagement");
const settingsCommands_1 = require("./settingsCommands");
const approvalCommands_1 = require("./approvalCommands");
const pollCommands_1 = require("./pollCommands");
const voucherCommands_1 = require("./voucherCommands");
const voucherMenu_1 = require("./voucherMenu");
const mediaManagement_1 = require("./mediaManagement");
const dashboardCommands_1 = require("./dashboardCommands");
const topicManagement_1 = require("./topicManagement");
const federationCommands_1 = require("./federationCommands");
// Create main admin commands composer
exports.adminCommandsHandler = new grammy_1.Composer();
// Register all admin command handlers
exports.adminCommandsHandler.use(userManagement_1.userManagementHandler);
exports.adminCommandsHandler.use(settingsCommands_1.settingsCommandsHandler);
exports.adminCommandsHandler.use(approvalCommands_1.approvalCommandsHandler);
exports.adminCommandsHandler.use(pollCommands_1.pollCommandsHandler);
exports.adminCommandsHandler.use(voucherCommands_1.voucherCommandsHandler);
exports.adminCommandsHandler.use(voucherMenu_1.voucherMenuHandler);
exports.adminCommandsHandler.use(mediaManagement_1.mediaManagementHandler);
exports.adminCommandsHandler.use(dashboardCommands_1.dashboardCommandsHandler);
exports.adminCommandsHandler.use(topicManagement_1.topicManagementHandler);
exports.adminCommandsHandler.use(federationCommands_1.federationCommandsHandler);
