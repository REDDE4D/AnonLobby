// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram error classification helpers.
 *
 * Normalizes error shapes across GrammyError (grammY's native error class)
 * and legacy {response: {error_code, description}} objects, then classifies
 * them for decision-making in the relay pipeline and moderation handlers.
 */

import { GrammyError } from "grammy";

/**
 * Check if an error is a "bot was blocked by user" error
 * Supports both grammY's GrammyError and legacy error shapes
 */
export function isBlockedByUserError(error: unknown): boolean {
  if (!error) return false;

  // Check for grammY's native error type first
  if (error instanceof GrammyError) {
    return (
      error.error_code === 403 ||
      error.description.includes("bot was blocked by the user") ||
      error.description.includes("user is deactivated")
    );
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: { error_code?: number };
  };
  const errorMessage = err.message || err.description || String(error);
  return (
    errorMessage.includes("bot was blocked by the user") ||
    errorMessage.includes("bot can't initiate conversation with a user") ||
    errorMessage.includes("user is deactivated") ||
    (err.response?.error_code === 403 && errorMessage.includes("Forbidden"))
  );
}

/**
 * Check if an error indicates a user is deactivated or has blocked the bot
 * (permanent failures that should result in user removal)
 * Supports both grammY's GrammyError and legacy error shapes
 */
export function isUserDeactivatedError(error: unknown): boolean {
  if (!error) return false;

  // Check for grammY's native error type first
  if (error instanceof GrammyError) {
    return (
      error.description.includes("user is deactivated") ||
      error.description.includes("User is deactivated") ||
      error.description.includes("bot was blocked by the user") ||
      error.description.includes("bot can't initiate conversation with a user") ||
      (error.error_code === 403 &&
        (error.description.includes("Forbidden") ||
          error.description.includes("user is deactivated")))
    );
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: { error_code?: number };
  };
  const errorMessage = err.message || err.description || String(error);
  const errorCode = err.response?.error_code;

  // Check for explicit deactivation or blocking messages
  return (
    errorMessage.includes("user is deactivated") ||
    errorMessage.includes("User is deactivated") ||
    errorMessage.includes("bot was blocked by the user") ||
    errorMessage.includes("bot can't initiate conversation with a user") ||
    (errorCode === 403 &&
      (errorMessage.includes("Forbidden") ||
        errorMessage.includes("user is deactivated")))
  );
}

/**
 * Check if an error indicates a deleted/invalid forum topic thread.
 * This happens when a user manually deletes a topic from their private chat,
 * leaving a stale thread mapping in the database.
 * Supports both grammY's GrammyError and legacy error shapes.
 */
export function isThreadNotFoundError(error: unknown): boolean {
  if (!error) return false;

  const threadPatterns = [
    "message thread not found",
    "TOPIC_ID_INVALID",
    "TOPIC_DELETED",
    "TOPIC_CLOSED",
    "wrong message thread",
  ];

  if (error instanceof GrammyError) {
    if (error.error_code !== 400) return false;
    const desc = error.description;
    return threadPatterns.some((p) => desc.includes(p));
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: { error_code?: number; description?: string };
  };
  const errorCode = err.response?.error_code;
  if (errorCode !== 400) return false;

  const errorMessage =
    err.response?.description || err.description || err.message || String(error);
  return threadPatterns.some((p) => errorMessage.includes(p));
}

/**
 * Rate limit error information
 */
export interface RateLimitInfo {
  isRateLimited: boolean;
  retryAfterSeconds: number;
}

/**
 * Check if an error is a Telegram 429 rate limit error
 * Returns the retry_after value if present
 * Supports both grammY's GrammyError and legacy error shapes
 *
 * @param error - Error to check
 * @returns RateLimitInfo with isRateLimited flag and retryAfterSeconds
 */
export function isRateLimitError(error: unknown): RateLimitInfo {
  if (!error) return { isRateLimited: false, retryAfterSeconds: 0 };

  // Check for grammY's native error type first
  if (error instanceof GrammyError) {
    if (error.error_code === 429) {
      return {
        isRateLimited: true,
        retryAfterSeconds: error.parameters?.retry_after || 5,
      };
    }
    // Also check description for rate limit messages
    if (
      error.description.includes("Too Many Requests") ||
      error.description.includes("FLOOD_WAIT")
    ) {
      const match = error.description.match(/retry after (\d+)/i);
      const retryAfter = match ? parseInt(match[1], 10) : 5;
      return { isRateLimited: true, retryAfterSeconds: retryAfter };
    }
    return { isRateLimited: false, retryAfterSeconds: 0 };
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: {
      error_code?: number;
      parameters?: { retry_after?: number };
    };
    parameters?: { retry_after?: number };
  };

  const errorMessage = err.message || err.description || String(error);
  const errorCode = err.response?.error_code;

  // Check for 429 status code or "Too Many Requests" message
  const isRateLimited =
    errorCode === 429 ||
    errorMessage.includes("Too Many Requests") ||
    errorMessage.includes("retry after") ||
    errorMessage.includes("FLOOD_WAIT");

  if (!isRateLimited) {
    return { isRateLimited: false, retryAfterSeconds: 0 };
  }

  // Extract retry_after from response parameters
  const retryAfter =
    err.response?.parameters?.retry_after ||
    err.parameters?.retry_after ||
    0;

  // If retry_after not in parameters, try to parse from message
  let parsedRetryAfter = retryAfter;
  if (!parsedRetryAfter) {
    const match = errorMessage.match(/retry after (\d+)/i);
    if (match) {
      parsedRetryAfter = parseInt(match[1], 10);
    }
  }

  // Default to 5 seconds if no retry_after found
  return {
    isRateLimited: true,
    retryAfterSeconds: parsedRetryAfter || 5,
  };
}

/**
 * Check whether a Telegram deletion error represents an acceptable "already gone"
 * scenario (message was already deleted, either by us, by the user, or by Telegram).
 *
 * Callers that need to distinguish "acceptable failure" from "real failure" (e.g.,
 * for bookkeeping or user-facing error reporting) can use this helper instead of
 * hand-rolling the error-code + description check. Callers that only care about
 * best-effort deletion should prefer safeDeleteMessage() which handles this internally.
 */
export function shouldIgnoreMessageDeleteError(error: unknown): boolean {
  let errorMessage: string;
  let errorCode: number | undefined;

  if (error instanceof GrammyError) {
    errorMessage = error.description;
    errorCode = error.error_code;
  } else {
    const err = error as {
      message?: string;
      description?: string;
      response?: { error_code?: number; description?: string };
    };
    errorMessage =
      err.response?.description || err.message || err.description || String(error);
    errorCode = err.response?.error_code;
  }

  const msg = errorMessage.toLowerCase();
  return (
    errorCode === 400 &&
    (msg.includes("message to delete not found") ||
      msg.includes("message can't be deleted"))
  );
}
