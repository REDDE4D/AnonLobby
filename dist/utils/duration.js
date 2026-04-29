"use strict";
/**
 * Duration Parsing Utilities
 *
 * Provides consistent duration parsing across the application.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseDuration = parseDuration;
exports.formatDuration = formatDuration;
/**
 * Parse duration string to minutes
 * Supports: 5m, 2h, 1d, 1w, permanent
 *
 * @param duration - Duration string (e.g., "5m", "2h", "1d", "1w", "permanent")
 * @returns Duration in minutes
 *
 * @example
 * parseDuration("5m")    // 5
 * parseDuration("2h")    // 120
 * parseDuration("1d")    // 1440
 * parseDuration("1w")    // 10080
 * parseDuration("permanent") // 525600 (1 year)
 */
function parseDuration(duration) {
    // Handle permanent/indefinite durations
    if (duration === "permanent" || duration === "indefinite") {
        return 525600; // 1 year (effectively permanent)
    }
    const match = duration.match(/^(\d+)(m|h|d|w)$/);
    if (!match) {
        // Default to 1 hour if invalid format
        return 60;
    }
    const value = parseInt(match[1]);
    const unit = match[2];
    switch (unit) {
        case "m":
            return value;
        case "h":
            return value * 60;
        case "d":
            return value * 60 * 24;
        case "w":
            return value * 60 * 24 * 7;
        default:
            return 60; // Default to 1 hour
    }
}
/**
 * Format minutes as a human-readable duration string
 *
 * @param minutes - Duration in minutes
 * @returns Human-readable duration string
 *
 * @example
 * formatDuration(5)      // "5 minute(s)"
 * formatDuration(120)    // "2 hour(s)"
 * formatDuration(1440)   // "1 day(s)"
 */
function formatDuration(minutes) {
    if (minutes >= 525600) {
        return "permanent";
    }
    else if (minutes >= 10080) {
        const weeks = Math.floor(minutes / 10080);
        return `${weeks} week${weeks !== 1 ? "s" : ""}`;
    }
    else if (minutes >= 1440) {
        const days = Math.floor(minutes / 1440);
        return `${days} day${days !== 1 ? "s" : ""}`;
    }
    else if (minutes >= 60) {
        const hours = Math.floor(minutes / 60);
        return `${hours} hour${hours !== 1 ? "s" : ""}`;
    }
    else {
        return `${minutes} minute${minutes !== 1 ? "s" : ""}`;
    }
}
