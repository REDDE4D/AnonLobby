// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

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
export const systemControlCallbacks = new grammy.Composer();
// Combine all system control handlers
systemControlCallbacks.use(coreControl.coreControlCallbacks);
systemControlCallbacks.use(maintenanceControl.maintenanceControlCallbacks);
systemControlCallbacks.use(restrictionControl.restrictionControlCallbacks);
systemControlCallbacks.use(ratingsControl.ratingsControlCallbacks);
systemControlCallbacks.use(queueControl.queueControlCallbacks);