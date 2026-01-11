import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { userManagementHandler } from "./userManagement";
import { settingsCommandsHandler } from "./settingsCommands";
import { approvalCommandsHandler } from "./approvalCommands";
import { pollCommandsHandler } from "./pollCommands";
import { ticketArchiveCommandsHandler } from "./ticketArchiveCommands";
import { voucherCommandsHandler } from "./voucherCommands";
import { voucherMenuHandler } from "./voucherMenu";
import { mediaManagementHandler } from "./mediaManagement";

// Create main admin commands composer
export const adminCommandsHandler = new Composer<BotContext>();

// Register all admin command handlers
adminCommandsHandler.use(userManagementHandler);
adminCommandsHandler.use(settingsCommandsHandler);
adminCommandsHandler.use(approvalCommandsHandler);
adminCommandsHandler.use(pollCommandsHandler);
adminCommandsHandler.use(ticketArchiveCommandsHandler);
adminCommandsHandler.use(voucherCommandsHandler);
adminCommandsHandler.use(voucherMenuHandler);
adminCommandsHandler.use(mediaManagementHandler);
