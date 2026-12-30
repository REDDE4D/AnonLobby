// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Custom Error Classes for AnonLobby Bot
 *
 * Provides structured error handling with error codes, user-friendly messages,
 * and severity levels for better error tracking and debugging.
 */

export type ErrorSeverity = "low" | "medium" | "high" | "critical";

/**
 * Base error class for all bot-specific errors
 */
export class BotError extends Error {
  public readonly code: string;
  public readonly userMessage: string;
  public readonly severity: ErrorSeverity;
  public readonly context?: Record<string, unknown>;
  public readonly timestamp: Date;

  constructor(
    message: string,
    code: string,
    userMessage: string,
    severity: ErrorSeverity = "medium",
    context?: Record<string, unknown>
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.userMessage = userMessage;
    this.severity = severity;
    this.context = context;
    this.timestamp = new Date();

    // Maintains proper stack trace for where our error was thrown (only available on V8)
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }

  /**
   * Convert error to JSON for logging
   */
  toJSON() {
    return {
      name: this.name,
      message: this.message,
      code: this.code,
      userMessage: this.userMessage,
      severity: this.severity,
      context: this.context,
      timestamp: this.timestamp,
      stack: this.stack,
    };
  }
}

/**
 * Utility function to check if error is a known BotError
 */
export function isBotError(error: unknown): error is BotError {
  return error instanceof BotError;
}

/**
 * Utility function to extract user message from any error
 */
export function getUserMessage(error: unknown): string {
  if (isBotError(error)) {
    return error.userMessage;
  }

  // Handle known Telegram errors
  if (
    error &&
    typeof error === "object" &&
    "response" in error &&
    error.response &&
    typeof error.response === "object" &&
    "description" in error.response &&
    typeof error.response.description === "string"
  ) {
    const description = error.response.description;
    if (description.includes("bot was blocked")) {
      return "Cannot send message: user has blocked the bot.";
    }
    if (description.includes("chat not found")) {
      return "Chat not found.";
    }
  }

  // Default generic message
  return "An error occurred. Please try again.";
}

/**
 * Utility function to determine error severity from any error
 */
export function getErrorSeverity(error: unknown): ErrorSeverity {
  if (isBotError(error)) {
    return error.severity;
  }

  // Try to infer severity from error type/code
  const errorCode =
    error && typeof error === "object" && "code" in error ? error.code : undefined;
  const errorMessage =
    error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message.toLowerCase()
      : "";

  if (
    errorMessage.includes("database") ||
    errorMessage.includes("connection") ||
    errorCode === "ECONNREFUSED"
  ) {
    return "critical";
  }

  if (errorMessage.includes("permission") || errorMessage.includes("unauthorized")) {
    return "medium";
  }

  return "medium"; // Default severity for unknown errors
}
