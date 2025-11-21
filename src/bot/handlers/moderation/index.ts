import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { userModerationHandler } from "./userModeration";
import { moderationHistoryHandler } from "./moderationHistory";
import { memberManagementHandler } from "./memberManagement";
import { adminCommandsHandler } from "./adminCommands";
import { contentManagementHandler } from "./contentManagement";
import { lobbyConfigurationHandler } from "./lobbyConfiguration";
import { topicCleanupHandler } from "./topicCleanup";

/**
 * Combined moderation handler that includes all moderation-related commands
 */
export const moderationHandler = new Composer<BotContext>();

// Register all sub-handlers
moderationHandler.use(userModerationHandler);
moderationHandler.use(moderationHistoryHandler);
moderationHandler.use(memberManagementHandler);
moderationHandler.use(adminCommandsHandler);
moderationHandler.use(contentManagementHandler);
moderationHandler.use(lobbyConfigurationHandler);
moderationHandler.use(topicCleanupHandler);

// Re-export shared utilities for convenience
export * from "./shared";
