// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Scheduled Jobs
 * Central entry point for all cron job definitions.
 * Each domain has its own module; this file orchestrates setup.
 */

import { logger } from "../../utils/logger";
import type { Bot } from "grammy";
import type { BotContext } from "../middleware/auth";
import { jobMutex } from "./jobMutex";
import { setupQuotaJobs } from "./quotaJobs";
import { setupMaintenanceJobs } from "./maintenanceJobs";
import { setupUserJobs } from "./userJobs";
import { setupScheduledContentJobs } from "./scheduledJobs";
import { setupGitHubUpdateCheck } from "./githubUpdates";

// Bot instance for sending notifications
let botInstance: Bot<BotContext> | null = null;

/**
 * Set the bot instance for scheduled job operations
 */
export function setJobsBotInstance(bot: Bot<BotContext>): void {
  botInstance = bot;
}

function getBotInstance(): Bot<BotContext> | null {
  return botInstance;
}

/**
 * Setup all scheduled jobs.
 * Call this function once during bot initialization.
 */
export function setupScheduledJobs(): void {
  // Check for stuck jobs every 30 minutes
  setInterval(() => jobMutex.checkStuckJobs(), 30 * 60 * 1000);

  setupQuotaJobs(getBotInstance);
  setupMaintenanceJobs();
  setupUserJobs(getBotInstance);
  setupScheduledContentJobs();
  setupGitHubUpdateCheck(() => getBotInstance()?.api);

  logger.info("All automated maintenance jobs scheduled successfully");
}
