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
  public readonly context?: Record<string, any>;
  public readonly timestamp: Date;

  constructor(
    message: string,
    code: string,
    userMessage: string,
    severity: ErrorSeverity = "medium",
    context?: Record<string, any>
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
  constructor(identifier: string | number, context?: Record<string, any>) {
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
  constructor(userId: number, reason?: string, context?: Record<string, any>) {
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
  constructor(blockedBy: number, userId: number, context?: Record<string, any>) {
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
  constructor(alias: string, context?: Record<string, any>) {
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
  constructor(alias: string, reason: string, context?: Record<string, any>) {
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
  constructor(daysRemaining: number, context?: Record<string, any>) {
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
  constructor(required: number, current: number, type: "initial" | "weekly", context?: Record<string, any>) {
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
  constructor(userId: number, context?: Record<string, any>) {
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
  constructor(userId: number, reason?: string, context?: Record<string, any>) {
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
  constructor(requiredRole: string, userRole: string, context?: Record<string, any>) {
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
  constructor(reason: string, context?: Record<string, any>) {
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
  constructor(operation: string, originalError: any, context?: Record<string, any>) {
    super(
      `Database error during ${operation}: ${originalError.message}`,
      "DATABASE_ERROR",
      "A database error occurred. Please try again later.",
      "high",
      { operation, originalError: originalError.message, ...context }
    );
  }
}

export class DatabaseConnectionError extends BotError {
  constructor(originalError: any, context?: Record<string, any>) {
    super(
      `Database connection error: ${originalError.message}`,
      "DATABASE_CONNECTION_ERROR",
      "Cannot connect to database. Please try again later.",
      "critical",
      { originalError: originalError.message, ...context }
    );
  }
}

/**
 * Message and relay errors
 */

export class MessageNotFoundError extends BotError {
  constructor(messageId: number, context?: Record<string, any>) {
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
  constructor(recipientId: number, originalError: any, context?: Record<string, any>) {
    super(
      `Failed to relay message to ${recipientId}: ${originalError.message}`,
      "MESSAGE_RELAY_ERROR",
      "Failed to deliver message to some recipients.",
      "medium",
      { recipientId, originalError: originalError.message, ...context }
    );
  }
}

export class RateLimitError extends BotError {
  constructor(retryAfter?: number, context?: Record<string, any>) {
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
  constructor(field: string, reason: string, context?: Record<string, any>) {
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
  constructor(field: string, maxLength: number, actualLength: number, context?: Record<string, any>) {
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
  constructor(setting: string, reason: string, context?: Record<string, any>) {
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
  constructor(operation: string, originalError: any, context?: Record<string, any>) {
    super(
      `Telegram API error during ${operation}: ${originalError.message}`,
      "TELEGRAM_API_ERROR",
      "Telegram service error. Please try again.",
      "medium",
      { operation, originalError: originalError.message, ...context }
    );
  }
}

export class UserBlockedBotError extends BotError {
  constructor(userId: number, context?: Record<string, any>) {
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
export function isBotError(error: any): error is BotError {
  return error instanceof BotError;
}

/**
 * Utility function to extract user message from any error
 */
export function getUserMessage(error: any): string {
  if (isBotError(error)) {
    return error.userMessage;
  }

  // Handle known Telegram errors
  if (error?.response?.description) {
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
export function getErrorSeverity(error: any): ErrorSeverity {
  if (isBotError(error)) {
    return error.severity;
  }

  // Try to infer severity from error type/code
  const errorCode = error?.code;
  const errorMessage = error?.message?.toLowerCase() || "";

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
