// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";

// Import all callback modules
import { userCallbacks } from "./userCallbacks";
import { moderationCallbacks } from "./moderation";
import { approvalCallbacks } from "./approval";
import { appealCallbacks } from "./appeal";
import { memberListCallbacks } from "./memberList";
import { leaderboardCallbacks } from "./leaderboardCallbacks";
import { flagCallbacks } from "./flag";
import { rulesCallbacks } from "./rulesCallbacks";
import { welcomeCallbacks } from "./welcomeCallbacks";
import { topicCleanupCallbacks } from "./topicCleanupCallbacks";
import { adminMenuCallbacks } from "./adminMenuCallbacks";
import { checkBlockedCallbacks } from "./checkBlockedCallbacks";
import { didYouMeanCallbacks } from "./didYouMeanCallbacks";
import { pollCreationMenuCallbacks } from "./admin/pollCreationMenu";
import { pollVoteCallbacks } from "./pollVoteCallbacks";
import { quickModerationCallbacks } from "./admin/quickModeration";
import { systemControlCallbacks } from "./admin/systemControl";
import { systemPanelCallbacks } from "./admin/systemPanel";
import { pollManagementCallbacks } from "./admin/pollManagement";
import { userManagementCallbacks } from "./admin/userManagement";
import { warningManagementCallbacks } from "./admin/warningManagement";
import { inactiveCallbacks } from "./admin/inactiveCallbacks";
import { purgeCallbacks } from "./admin/purgeCallbacks";
import { purgeUserCallbacks } from "./admin/purgeUserCallbacks";
import { archiveCallbacks } from "./archiveCallbacks";
import { paymentCallbacks } from "./paymentCallbacks";
import { voucherCallbacks } from "./voucherCallbacks";
import { ratingCallbacks } from "./ratingCallbacks";
import { warningCallbacks } from "./warningCallbacks";
import { quotaWarningCallbacks } from "./quotaWarningCallbacks";
import { helpCallbacks } from "./help";
import { inviteCallbacks } from "./admin/inviteCallbacks";
import { topicManagementCallbacks } from "./admin/topicManagement";
import { dedupeCallbacks } from "./dedupeCallbacks";

/**
 * Main callbacks handler that combines all callback modules
 *
 * This composer aggregates all callback handlers from individual modules:
 * - User callbacks (leave, cancel, admin help)
 * - Moderation callbacks (warn, kick, ban, mute, unmute, block, delete actions)
 * - Approval callbacks (approve, reject new users)
 * - Member list callbacks (view members, search, pagination, user info)
 * - Flag callbacks (view, dismiss, warn/ban from flags)
 * - Rules callbacks (edit, add, toggle, delete rules)
 * - Welcome callbacks (edit, add welcome messages)
 * - Topic cleanup callbacks (clear various topics in admin group)
 * - Admin menu callbacks (settings management, system control, warnings view)
 * - Check blocked callbacks (delete blocked/deleted/deactivated users)
 * - Did you mean callbacks (interactive command suggestions)
 * - Poll creation menu callbacks (interactive poll builder)
 * - Poll vote callbacks (vote, view results, admin poll management)
 * - Quick moderation callbacks (interactive moderation flows with user picker)
 * - System control callbacks (reload, restart, maintenance mode, content restrictions)
 * - Poll management callbacks (view poll history, results, close polls)
 * - User management callbacks (promote, whitelist, unwhitelist with interactive flows)
 * - Warning management callbacks (view warnings, clear warnings with breadcrumbs)
 * - Rating callbacks (like, dislike, flag buttons on media messages)
 * - Warning callbacks (accept, reject interactive warnings)
 */
export const callbacksHandler = new Composer<BotContext>();

// Register all callback modules
callbacksHandler.use(userCallbacks);
callbacksHandler.use(dedupeCallbacks);
callbacksHandler.use(moderationCallbacks);
callbacksHandler.use(approvalCallbacks);
callbacksHandler.use(appealCallbacks);
callbacksHandler.use(memberListCallbacks);
callbacksHandler.use(leaderboardCallbacks);
callbacksHandler.use(flagCallbacks);
callbacksHandler.use(rulesCallbacks);
callbacksHandler.use(welcomeCallbacks);
callbacksHandler.use(topicCleanupCallbacks);
callbacksHandler.use(adminMenuCallbacks);
callbacksHandler.use(checkBlockedCallbacks);
callbacksHandler.use(didYouMeanCallbacks);
callbacksHandler.use(pollCreationMenuCallbacks);
callbacksHandler.use(pollVoteCallbacks);
callbacksHandler.use(quickModerationCallbacks);
callbacksHandler.use(systemControlCallbacks);
callbacksHandler.use(systemPanelCallbacks);
callbacksHandler.use(pollManagementCallbacks);
callbacksHandler.use(userManagementCallbacks);
callbacksHandler.use(warningManagementCallbacks);
callbacksHandler.use(inactiveCallbacks);
callbacksHandler.use(purgeCallbacks);
callbacksHandler.use(purgeUserCallbacks);
callbacksHandler.use(archiveCallbacks);
callbacksHandler.use(paymentCallbacks);
callbacksHandler.use(voucherCallbacks);
callbacksHandler.use(ratingCallbacks);
callbacksHandler.use(warningCallbacks);
callbacksHandler.use(quotaWarningCallbacks);
callbacksHandler.use(helpCallbacks);
callbacksHandler.use(inviteCallbacks);
callbacksHandler.use(topicManagementCallbacks);
