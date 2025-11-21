import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { userCommands } from "./userCommands";
import { socialCommands } from "./socialCommands";
import { informationCommands } from "./informationCommands";
import { accountCommands } from "./accountCommands";
import { aliasHandler } from "./aliasHandler";

/**
 * Combined commands handler
 * Exports a single handler that combines all command modules
 */
export const commandsHandler = new Composer<BotContext>();

// Register all command handlers in order
// The order matters for the text handler in aliasHandler - it should be last
commandsHandler.use(userCommands);
commandsHandler.use(socialCommands);
commandsHandler.use(informationCommands);
commandsHandler.use(accountCommands);
commandsHandler.use(aliasHandler); // Must be last (handles text input for alias)

// Re-export getAliasInputMode for backward compatibility
export { getAliasInputMode } from "./aliasHandler";
