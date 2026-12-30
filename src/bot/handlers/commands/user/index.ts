// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { startCommand } from "./startCommand";
import { infoCommands } from "./infoCommands";
import { aliasCommand } from "./aliasCommand";
import { archiveCommands } from "./archiveCommands";

export const userCommands = new Composer<BotContext>();

userCommands.use(startCommand);
userCommands.use(infoCommands);
userCommands.use(aliasCommand);
userCommands.use(archiveCommands);
