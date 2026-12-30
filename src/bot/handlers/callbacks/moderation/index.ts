// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Moderation Callbacks Index
 * Combines all moderation action handlers
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { moderationWarnActions } from "./warnActions";
import { moderationKickActions } from "./kickActions";
import { moderationBanActions } from "./banActions";
import { moderationMuteActions } from "./muteActions";
import { moderationBlockActions } from "./blockActions";

export const moderationCallbacks = new Composer<BotContext>();

// Compose all moderation action handlers
moderationCallbacks.use(moderationWarnActions);
moderationCallbacks.use(moderationKickActions);
moderationCallbacks.use(moderationBanActions);
moderationCallbacks.use(moderationMuteActions);
moderationCallbacks.use(moderationBlockActions);

// Re-export individual modules for direct access if needed
export {
  moderationWarnActions,
  moderationKickActions,
  moderationBanActions,
  moderationMuteActions,
  moderationBlockActions,
};
