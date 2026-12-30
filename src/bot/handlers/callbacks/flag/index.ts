// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Flag Callbacks - Main Index
 *
 * Combines all flag-related callback handlers into a single composer.
 * Split from original 1129-line file for better maintainability.
 *
 * Structure:
 * - viewActions.ts: View and dismiss flag handlers
 * - warnActions.ts: Warning-related handlers
 * - banActions.ts: Ban-related handlers
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { flagViewActions } from "./viewActions";
import { flagWarnActions } from "./warnActions";
import { flagBanActions } from "./banActions";

export const flagCallbacks = new Composer<BotContext>();

// Combine all flag-related handlers
flagCallbacks.use(flagViewActions);
flagCallbacks.use(flagWarnActions);
flagCallbacks.use(flagBanActions);
