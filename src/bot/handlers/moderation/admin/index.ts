// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { userManagementHandler } from "./userManagement";
import { settingsCommandsHandler } from "./settingsCommands";
import { approvalCommandsHandler } from "./approvalCommands";
import { pollCommandsHandler } from "./pollCommands";
import { voucherCommandsHandler } from "./voucherCommands";
import { voucherMenuHandler } from "./voucherMenu";
import { mediaManagementHandler } from "./mediaManagement";
import { dashboardCommandsHandler } from "./dashboardCommands";
import { topicManagementHandler } from "./topicManagement";
import { federationCommandsHandler } from "./federationCommands";
import { invitesCommandHandler } from "./invitesCommand";
import { healthCommandHandler } from "./healthCommand";
import { createInviteCommandHandler } from "./createInviteCommand";

// Create main admin commands composer
export const adminCommandsHandler = new Composer<BotContext>();

// Register all admin command handlers
adminCommandsHandler.use(userManagementHandler);
adminCommandsHandler.use(healthCommandHandler);
adminCommandsHandler.use(settingsCommandsHandler);
adminCommandsHandler.use(approvalCommandsHandler);
adminCommandsHandler.use(pollCommandsHandler);
adminCommandsHandler.use(voucherCommandsHandler);
adminCommandsHandler.use(voucherMenuHandler);
adminCommandsHandler.use(mediaManagementHandler);
adminCommandsHandler.use(dashboardCommandsHandler);
adminCommandsHandler.use(topicManagementHandler);
adminCommandsHandler.use(federationCommandsHandler);
adminCommandsHandler.use(invitesCommandHandler);
adminCommandsHandler.use(createInviteCommandHandler);
