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
 * User-related errors
 */

export class UserNotFoundError extends BotError {
  constructor(identifier: string | number, context?: Record<string, unknown>) {
    super(
      `User not found: ${identifier}`,
      "USER_NOT_FOUND",
      "User not found. They may have left or been removed.",
      "low",
      { identifier, ...context }
    );
  }
}

export class UserBannedError extends BotError {
  constructor(userId: number, reason?: string, context?: Record<string, unknown>) {
    super(
      `User ${userId} is banned: ${reason || "No reason provided"}`,
      "USER_BANNED",
      "You have been banned from this lobby. Contact an admin for more information.",
      "medium",
      { userId, reason, ...context }
    );
  }
}

export class UserBlockedError extends BotError {
  constructor(blockedBy: number, userId: number, context?: Record<string, unknown>) {
    super(
      `User ${userId} is blocked by ${blockedBy}`,
      "USER_BLOCKED",
      "This action cannot be completed because you are blocked.",
      "low",
      { blockedBy, userId, ...context }
    );
  }
}

export class AliasAlreadyExistsError extends BotError {
  constructor(alias: string, context?: Record<string, unknown>) {
    super(
      `Alias already exists: ${alias}`,
      "ALIAS_EXISTS",
      `The alias "${alias}" is already taken. Please choose a different one.`,
      "low",
      { alias, ...context }
    );
  }
}

export class AliasInvalidError extends BotError {
  constructor(alias: string, reason: string, context?: Record<string, unknown>) {
    super(
      `Invalid alias: ${alias} - ${reason}`,
      "ALIAS_INVALID",
      `Invalid alias: ${reason}`,
      "low",
      { alias, reason, ...context }
    );
  }
}

export class AliasCooldownError extends BotError {
  constructor(daysRemaining: number, context?: Record<string, unknown>) {
    super(
      `Alias change on cooldown: ${daysRemaining} days remaining`,
      "ALIAS_COOLDOWN",
      `You can change your alias in ${daysRemaining} days.`,
      "low",
      { daysRemaining, ...context }
    );
  }
}

/**
 * Quota and approval errors
 */

export class QuotaNotMetError extends BotError {
  constructor(required: number, current: number, type: "initial" | "weekly", context?: Record<string, unknown>) {
    super(
      `${type} quota not met: ${current}/${required}`,
      "QUOTA_NOT_MET",
      `You need to send ${required - current} more media items to meet the ${type} requirement.`,
      "medium",
      { required, current, type, ...context }
    );
  }
}

export class ApprovalPendingError extends BotError {
  constructor(userId: number, context?: Record<string, unknown>) {
    super(
      `User ${userId} approval is pending`,
      "APPROVAL_PENDING",
      "Your submission is pending admin review. You cannot send messages until approved.",
      "medium",
      { userId, ...context }
    );
  }
}

export class ApprovalRejectedError extends BotError {
  constructor(userId: number, reason?: string, context?: Record<string, unknown>) {
    super(
      `User ${userId} approval was rejected: ${reason || "No reason provided"}`,
      "APPROVAL_REJECTED",
      "Your submission was rejected. Please review the rules and contact an admin.",
      "medium",
      { userId, reason, ...context }
    );
  }
}

/**
 * Permission errors
 */

export class InsufficientPermissionsError extends BotError {
  constructor(requiredRole: string, userRole: string, context?: Record<string, unknown>) {
    super(
      `Insufficient permissions: requires ${requiredRole}, user has ${userRole}`,
      "INSUFFICIENT_PERMISSIONS",
      "You don't have permission to perform this action.",
      "low",
      { requiredRole, userRole, ...context }
    );
  }
}

export class CannotModerateError extends BotError {
  constructor(reason: string, context?: Record<string, unknown>) {
    super(
      `Cannot moderate: ${reason}`,
      "CANNOT_MODERATE",
      `Cannot perform moderation action: ${reason}`,
      "low",
      { reason, ...context }
    );
  }
}

/**
 * Database errors
 */

export class DatabaseError extends BotError {
  constructor(operation: string, originalError: unknown, context?: Record<string, unknown>) {
    const errorMessage = originalError instanceof Error ? originalError.message : String(originalError);
    super(
      `Database error during ${operation}: ${errorMessage}`,
      "DATABASE_ERROR",
      "A database error occurred. Please try again later.",
      "high",
      { operation, originalError: errorMessage, ...context }
    );
  }
}

export class DatabaseConnectionError extends BotError {
  constructor(originalError: unknown, context?: Record<string, unknown>) {
    const errorMessage = originalError instanceof Error ? originalError.message : String(originalError);
    super(
      `Database connection error: ${errorMessage}`,
      "DATABASE_CONNECTION_ERROR",
      "Cannot connect to database. Please try again later.",
      "critical",
      { originalError: errorMessage, ...context }
    );
  }
}

/**
 * Message and relay errors
 */

export class MessageNotFoundError extends BotError {
  constructor(messageId: number, context?: Record<string, unknown>) {
    super(
      `Message not found: ${messageId}`,
      "MESSAGE_NOT_FOUND",
      "Message not found.",
      "low",
      { messageId, ...context }
    );
  }
}

export class MessageRelayError extends BotError {
  constructor(recipientId: number, originalError: unknown, context?: Record<string, unknown>) {
    const errorMessage = originalError instanceof Error ? originalError.message : String(originalError);
    super(
      `Failed to relay message to ${recipientId}: ${errorMessage}`,
      "MESSAGE_RELAY_ERROR",
      "Failed to deliver message to some recipients.",
      "medium",
      { recipientId, originalError: errorMessage, ...context }
    );
  }
}

export class RateLimitError extends BotError {
  constructor(retryAfter?: number, context?: Record<string, unknown>) {
    super(
      `Rate limit exceeded${retryAfter ? `, retry after ${retryAfter}s` : ""}`,
      "RATE_LIMIT_EXCEEDED",
      "You're sending messages too quickly. Please slow down.",
      "low",
      { retryAfter, ...context }
    );
  }
}

/**
 * Validation errors
 */

export class ValidationError extends BotError {
  constructor(field: string, reason: string, context?: Record<string, unknown>) {
    super(
      `Validation error for ${field}: ${reason}`,
      "VALIDATION_ERROR",
      `Invalid ${field}: ${reason}`,
      "low",
      { field, reason, ...context }
    );
  }
}

export class InputTooLongError extends BotError {
  constructor(field: string, maxLength: number, actualLength: number, context?: Record<string, unknown>) {
    super(
      `Input too long for ${field}: ${actualLength}/${maxLength} characters`,
      "INPUT_TOO_LONG",
      `${field} is too long. Maximum ${maxLength} characters, you provided ${actualLength}.`,
      "low",
      { field, maxLength, actualLength, ...context }
    );
  }
}

/**
 * Configuration errors
 */

export class ConfigurationError extends BotError {
  constructor(setting: string, reason: string, context?: Record<string, unknown>) {
    super(
      `Configuration error for ${setting}: ${reason}`,
      "CONFIGURATION_ERROR",
      "Bot configuration error. Please contact an administrator.",
      "critical",
      { setting, reason, ...context }
    );
  }
}

/**
 * Telegram API errors
 */

export class TelegramAPIError extends BotError {
  constructor(operation: string, originalError: unknown, context?: Record<string, unknown>) {
    const errorMessage = originalError instanceof Error ? originalError.message : String(originalError);
    super(
      `Telegram API error during ${operation}: ${errorMessage}`,
      "TELEGRAM_API_ERROR",
      "Telegram service error. Please try again.",
      "medium",
      { operation, originalError: errorMessage, ...context }
    );
  }
}

export class UserBlockedBotError extends BotError {
  constructor(userId: number, context?: Record<string, unknown>) {
    super(
      `User ${userId} has blocked the bot`,
      "USER_BLOCKED_BOT",
      "Cannot send message: user has blocked the bot.",
      "low",
      { userId, ...context }
    );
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
