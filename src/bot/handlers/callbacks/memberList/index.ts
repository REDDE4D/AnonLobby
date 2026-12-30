// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Member List Callbacks - Main Index
 *
 * Combines all member list-related callback handlers into a single composer.
 * Split from original 1002-line file for better maintainability.
 *
 * Structure:
 * - helpers.ts: Shared helper functions and cache
 * - userInfo.ts: User info display handlers
 * - navigation.ts: Pagination, tab switching, letter jumping
 * - search.ts: Member search functionality
 * - viewMedia.ts: Approval media viewing
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { memberListUserInfo } from "./userInfo";
import { memberListNavigation } from "./navigation";
import { memberListSearch } from "./search";
import { memberListViewMedia } from "./viewMedia";

export const memberListCallbacks = new Composer<BotContext>();

// Combine all member list-related handlers
memberListCallbacks.use(memberListUserInfo);
memberListCallbacks.use(memberListNavigation);
memberListCallbacks.use(memberListSearch);
memberListCallbacks.use(memberListViewMedia);
