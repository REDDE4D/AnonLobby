"use strict";
/**
 * Scheduled Jobs
 * Central entry point for all cron job definitions.
 * Each domain has its own module; this file orchestrates setup.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.setJobsBotInstance = setJobsBotInstance;
exports.setupScheduledJobs = setupScheduledJobs;
const logger_1 = require("../../utils/logger");
const jobMutex_1 = require("./jobMutex");
const quotaJobs_1 = require("./quotaJobs");
const maintenanceJobs_1 = require("./maintenanceJobs");
const userJobs_1 = require("./userJobs");
const scheduledJobs_1 = require("./scheduledJobs");
// Bot instance for sending notifications
let botInstance = null;
/**
 * Set the bot instance for scheduled job operations
 */
function setJobsBotInstance(bot) {
    botInstance = bot;
}
function getBotInstance() {
    return botInstance;
}
/**
 * Setup all scheduled jobs.
 * Call this function once during bot initialization.
 */
function setupScheduledJobs() {
    // Check for stuck jobs every 30 minutes
    setInterval(() => jobMutex_1.jobMutex.checkStuckJobs(), 30 * 60 * 1000);
    (0, quotaJobs_1.setupQuotaJobs)(getBotInstance);
    (0, maintenanceJobs_1.setupMaintenanceJobs)();
    (0, userJobs_1.setupUserJobs)(getBotInstance);
    (0, scheduledJobs_1.setupScheduledContentJobs)();
    logger_1.logger.info("All automated maintenance jobs scheduled successfully");
}
