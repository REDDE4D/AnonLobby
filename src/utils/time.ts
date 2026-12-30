// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Time utility functions for quota and scheduling calculations
 */

/**
 * Add minutes to a date
 */
export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

/**
 * Add days to a date
 */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

/**
 * Check if a date is expired (in the past)
 * Uses UTC timestamps for timezone-independent comparison
 * @param date The date to check
 * @returns true if the date is in the past
 */
export function isExpired(date: Date): boolean {
  return date.getTime() < Date.now(); // Both in UTC milliseconds
}

/**
 * Calculate days difference between two dates
 */
export function daysDifference(date1: Date, date2: Date): number {
  const diffTime = Math.abs(date2.getTime() - date1.getTime());
  return Math.floor(diffTime / (1000 * 60 * 60 * 24));
}

/**
 * Check if 7 days (one week) have passed since the given date
 * Uses UTC timestamps to avoid timezone issues (DST, server relocation)
 * @param date The starting date to check from
 * @returns true if 7 or more days have passed
 */
export function hasWeekPassed(date: Date): boolean {
  const now = Date.now(); // Current time in UTC milliseconds
  const weekInMs = 7 * 24 * 60 * 60 * 1000; // Exactly 7 days in milliseconds
  const dateMs = date.getTime(); // Convert date to UTC milliseconds
  return (now - dateMs) >= weekInMs;
}

/**
 * Format a date for display
 */
export function formatDate(date: Date): string {
  return date.toISOString().replace("T", " ").substring(0, 19);
}

/**
 * Get time remaining in a human-readable format
 */
export function getTimeRemaining(targetDate: Date): string {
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
  } else if (hours > 0) {
    return `${hours}h ${minutes % 60}m`;
  } else {
    return `${minutes}m`;
  }
}

/**
 * Custom timeout error class
 */
export class TimeoutError extends Error {
  constructor(message: string = "Operation timed out") {
    super(message);
    this.name = "TimeoutError";
  }
}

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
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMessage?: string
): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | undefined;
  let timeoutFired = false; // Flag to track if timeout has fired

  const timeoutPromise = new Promise<never>((_, reject) => {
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
  } catch (error) {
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
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
