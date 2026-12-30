// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { userCommands } from "./user";
import { socialCommands } from "./socialCommands";
import { informationCommands } from "./informationCommands";
import { accountCommands } from "./accountCommands";
import { appealCommand } from "./appealCommand";
import { aliasHandler } from "./aliasHandler";

// Inner composer that holds all the actual command sub-handlers.
const _commandsInner = new Composer<BotContext>();
_commandsInner.use(userCommands);
_commandsInner.use(socialCommands);
_commandsInner.use(informationCommands);
_commandsInner.use(accountCommands);
_commandsInner.use(appealCommand);
_commandsInner.use(aliasHandler); // Must be last (handles text input for alias)

/**
 * Combined commands handler
 * Exports a single handler that combines all command modules.
 *
 * Federated messages (ctx.state.federated) are skipped entirely — they carry
 * relayed lobby content, not commands directed at this bot.
 */
export const commandsHandler = new Composer<BotContext>();
commandsHandler.use(async (ctx, next) => {
  if ((ctx as any).state?.federated) {
    // Skip all command sub-handlers; pass straight to the next top-level middleware.
    return next();
  }
  return _commandsInner.middleware()(ctx, next);
});

// Re-export getAliasInputMode for backward compatibility
export { getAliasInputMode } from "./aliasHandler";
