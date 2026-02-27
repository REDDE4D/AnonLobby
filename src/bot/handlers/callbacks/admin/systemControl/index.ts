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

import { Composer } from "grammy";
import { BotContext } from "../../../../middleware/auth";
import { coreControlCallbacks } from "./coreControl";
import { maintenanceControlCallbacks } from "./maintenanceControl";
import { restrictionControlCallbacks } from "./restrictionControl";
import { ratingsControlCallbacks } from "./ratingsControl";
import { queueControlCallbacks } from "./queueControl";

export const systemControlCallbacks = new Composer<BotContext>();

// Combine all system control handlers
systemControlCallbacks.use(coreControlCallbacks);
systemControlCallbacks.use(maintenanceControlCallbacks);
systemControlCallbacks.use(restrictionControlCallbacks);
systemControlCallbacks.use(ratingsControlCallbacks);
systemControlCallbacks.use(queueControlCallbacks);
