// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { userModerationHandler } from "./userModeration/index";
import { moderationHistoryHandler } from "./moderationHistory";
import { memberManagementHandler } from "./memberManagement";
import { adminCommandsHandler } from "./admin";
import { contentManagementHandler } from "./contentManagement";
import { lobbyConfigurationHandler } from "./lobbyConfiguration";
import { topicCleanupHandler } from "./topicCleanup";

// Inner composer that holds all the actual moderation sub-handlers.
const _moderationInner = new Composer<BotContext>();
_moderationInner.use(userModerationHandler);
_moderationInner.use(moderationHistoryHandler);
_moderationInner.use(memberManagementHandler);
_moderationInner.use(adminCommandsHandler);
_moderationInner.use(contentManagementHandler);
_moderationInner.use(lobbyConfigurationHandler);
_moderationInner.use(topicCleanupHandler);

/**
 * Combined moderation handler that includes all moderation-related commands.
 *
 * Federated messages (ctx.state.federated) are skipped entirely — they carry
 * relayed lobby content, not moderation commands directed at this bot.
 */
export const moderationHandler = new Composer<BotContext>();
moderationHandler.use(async (ctx, next) => {
  if ((ctx as any).state?.federated) {
    return next();
  }
  return _moderationInner.middleware()(ctx, next);
});

// Re-export shared utilities for convenience
export * from "./shared";
