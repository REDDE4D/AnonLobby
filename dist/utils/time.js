"use strict";
/**
 * Time utility functions for quota and scheduling calculations
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.TimeoutError = void 0;
exports.addMinutes = addMinutes;
exports.addDays = addDays;
exports.isExpired = isExpired;
exports.daysDifference = daysDifference;
exports.hasWeekPassed = hasWeekPassed;
exports.formatDate = formatDate;
exports.getTimeRemaining = getTimeRemaining;
exports.withTimeout = withTimeout;
exports.delay = delay;
/**
 * Add minutes to a date
 */
function addMinutes(date, minutes) {
    return new Date(date.getTime() + minutes * 60 * 1000);
}
/**
 * Add days to a date
 */
function addDays(date, days) {
    return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}
/**
 * Check if a date is expired (in the past)
 * Uses UTC timestamps for timezone-independent comparison
 * @param date The date to check
 * @returns true if the date is in the past
 */
function isExpired(date) {
    return date.getTime() < Date.now(); // Both in UTC milliseconds
}
/**
 * Calculate days difference between two dates
 */
function daysDifference(date1, date2) {
    const diffTime = Math.abs(date2.getTime() - date1.getTime());
    return Math.floor(diffTime / (1000 * 60 * 60 * 24));
}
/**
 * Check if 7 days (one week) have passed since the given date
 * Uses UTC timestamps to avoid timezone issues (DST, server relocation)
 * @param date The starting date to check from
 * @returns true if 7 or more days have passed
 */
function hasWeekPassed(date) {
    const now = Date.now(); // Current time in UTC milliseconds
    const weekInMs = 7 * 24 * 60 * 60 * 1000; // Exactly 7 days in milliseconds
    const dateMs = date.getTime(); // Convert date to UTC milliseconds
    return (now - dateMs) >= weekInMs;
}
/**
 * Format a date for display
 */
function formatDate(date) {
    return date.toISOString().replace("T", " ").substring(0, 19);
}
/**
 * Get time remaining in a human-readable format
 */
function getTimeRemaining(targetDate) {
    const now = new Date();
    const diff = targetDate.getTime() - now.getTime();
    if (diff <= 0) {
        return "expired";
    }
    const minutes = Math.floor(diff / (1000 * 60));
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days > 0) {
        return `${days}d ${hours % 24}h`;
    }
    else if (hours > 0) {
        return `${hours}h ${minutes % 60}m`;
    }
    else {
        return `${minutes}m`;
    }
}
/**
 * Custom timeout error class
 */
class TimeoutError extends Error {
    constructor(message = "Operation timed out") {
        super(message);
        this.name = "TimeoutError";
    }
}
exports.TimeoutError = TimeoutError;
/**
 * Wraps a promise with a timeout
 * @param promise The promise to wrap
 * @param timeoutMs Timeout in milliseconds
 * @param errorMessage Custom error message for timeout
 * @returns Promise that rejects with TimeoutError if timeout is exceeded
 *
 * Uses a cancellation flag to prevent race conditions where the timeout
 * fires after the promise completes, preventing memory leaks.
 */
async function withTimeout(promise, timeoutMs, errorMessage) {
    let timeoutHandle;
    let timeoutFired = false; // Flag to track if timeout has fired
    const timeoutPromise = new Promise((_, reject) => {
        timeoutHandle = setTimeout(() => {
            timeoutFired = true;
            reject(new TimeoutError(errorMessage || `Operation timed out after ${timeoutMs}ms`));
        }, timeoutMs);
    });
    try {
        // Race the promises
        const result = await Promise.race([promise, timeoutPromise]);
        // If we got here, the promise completed first
        // Clear the timeout immediately to prevent it from firing
        if (timeoutHandle !== undefined && !timeoutFired) {
            clearTimeout(timeoutHandle);
            timeoutHandle = undefined;
        }
        return result;
    }
    catch (error) {
        // If timeout fired, it's already cleared (no handle to clear)
        // If promise rejected, clear the timeout
        if (timeoutHandle !== undefined && !timeoutFired) {
            clearTimeout(timeoutHandle);
            timeoutHandle = undefined;
        }
        throw error;
    }
}
/**
 * Delay execution for a specified number of milliseconds
 * @param ms Milliseconds to delay
 * @returns Promise that resolves after the delay
 */
function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
