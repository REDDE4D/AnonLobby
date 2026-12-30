// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * System Control Callbacks - Main Index
 *
 * Combines all system control callback handlers into a single composer.
 * Split from original 1214-line file for better maintainability.
 *
 * Structure:
 * - coreControl.ts: System control panel, reload config, restart bot
 * - maintenanceControl.ts: All maintenance mode handlers
 * - restrictionControl.ts: Content restriction toggles (messages/media)
 * - ratingsControl.ts: Media rating system panel and toggle
 * - queueControl.ts: Queue stats display and refresh
 */
import * as grammy from "grammy";
import * as coreControl from "./coreControl";
import * as maintenanceControl from "./maintenanceControl";
import * as restrictionControl from "./restrictionControl";
import * as ratingsControl from "./ratingsControl";
import * as queueControl from "./queueControl";
import { BotContext } from "../../../../middleware/auth";
export const systemControlCallbacks = new grammy.Composer<BotContext>();
// Combine all system control handlers
systemControlCallbacks.use(coreControl.coreControlCallbacks);
systemControlCallbacks.use(maintenanceControl.maintenanceControlCallbacks);
systemControlCallbacks.use(restrictionControl.restrictionControlCallbacks);
systemControlCallbacks.use(ratingsControl.ratingsControlCallbacks);
systemControlCallbacks.use(queueControl.queueControlCallbacks);