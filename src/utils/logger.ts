// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import winston from "winston";
import { isBotError, getErrorSeverity, getUserMessage } from "./errors";
import { config } from "./config";

/**
 * Create Winston logger instance
 * Development: pretty console output
 * Production: file + console output
 */
export const logger = winston.createLogger({
  level: config.nodeEnv === "development" ? "debug" : "info",
  format: winston.format.combine(
    winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: "anonlobby-bot" },
  transports: [
    // Console output
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.printf(({ level, message, timestamp, ...metadata }) => {
          let msg = `${timestamp} [${level}]: ${message}`;
          if (
            Object.keys(metadata).length > 0 &&
            metadata.service !== "anonlobby-bot"
          ) {
            msg += ` ${JSON.stringify(metadata)}`;
          }
          return msg;
        })
      ),
    }),
  ],
});

// Add file transports in both dev and production
logger.add(
  new winston.transports.File({
    filename: "logs/error.log",
    level: "error",
    maxsize: 5242880, // 5MB
    maxFiles: 5,
  })
);
logger.add(
  new winston.transports.File({
    filename: "logs/combined.log",
    maxsize: 5242880, // 5MB
    maxFiles: 5,
  })
);

// Add debug log file in development
if (config.nodeEnv === "development") {
  logger.add(
    new winston.transports.File({
      filename: "logs/debug.log",
      level: "debug",
      maxsize: 10485760, // 10MB
      maxFiles: 3,
    })
  );
}

/**
 * Dedicated logger for album / media-group diagnostics.
 *
 * Writes one structured line per event to `logs/album.log` so that when a
 * future "items vanished from album" report comes in, the relevant trace
 * is isolated from the firehose in `combined.log`.
 *
 * Also echoes to the main `logger` so existing console/file destinations
 * still see the same lines (useful for `pm2 logs` tailing).
 *
 * Each line carries:
 *   - `mgid`: Telegram media_group_id
 *   - `event`: one of "incoming", "inherit", "drop:*", "rejected", "buffered",
 *              "process", "worker", "relay-out", etc.
 *   - additional event-specific fields (msgId, count, reason, etc.)
 */
export const albumLogger = winston.createLogger({
  level: "info",
  format: winston.format.combine(
    winston.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss.SSS" }),
    winston.format.json()
  ),
  defaultMeta: { service: "anonlobby-bot", channel: "album" },
  transports: [
    new winston.transports.File({
      filename: "logs/album.log",
      maxsize: 20971520, // 20MB — albums are noisy and we want a wide window
      maxFiles: 10,
    }),
  ],
});

/**
 * Log a structured album event. Mirrors to the main logger at info level so
 * it also shows up in pm2 stdout / combined.log for live tailing.
 */
export function logAlbumEvent(
  event: string,
  fields: Record<string, unknown>
): void {
  const payload = { event, ...fields };
  albumLogger.info(`[ALBUM] ${event}`, payload);
  logger.info(`[ALBUM] ${event}`, payload);
}

/**
 * Log user action
 */
export function logUserAction(
  telegramId: number,
  action: string,
  details?: Record<string, unknown>
) {
  logger.info(`User action: ${action}`, {
    telegramId,
    action,
    ...details,
  });
}

/**
 * Log moderation action
 */
export function logModAction(
  modTelegramId: number,
  targetTelegramId: number,
  action: string,
  reason?: string
) {
  logger.warn(`Moderation: ${action}`, {
    modTelegramId,
    targetTelegramId,
    action,
    reason,
  });
}

/**
 * Log error with context
 * Enhanced to handle custom BotError instances
 */
export function logError(
  error: Error,
  context?: Record<string, unknown>
): void {
  // Check if this is a custom BotError
  if (isBotError(error)) {
    const botError = error as Error & {
      severity: string;
      name: string;
      code: string;
      userMessage: string;
      context?: Record<string, unknown>;
      timestamp: Date;
    };
    const logLevel = severityToLogLevel(botError.severity);

    logger[logLevel]("Bot error occurred", {
      errorName: botError.name,
      errorCode: botError.code,
      errorMessage: botError.message,
      userMessage: botError.userMessage,
      severity: botError.severity,
      errorContext: botError.context,
      timestamp: botError.timestamp,
      stack: botError.stack,
      ...context,
    });
  } else {
    // Standard error logging
    const severity = getErrorSeverity(error);
    const logLevel = severityToLogLevel(severity);

    logger[logLevel]("Error occurred", {
      error: error.message,
      stack: error.stack,
      severity,
      ...context,
    });
  }
}

/**
 * Convert error severity to Winston log level
 */
function severityToLogLevel(severity: string): "error" | "warn" | "info" {
  switch (severity) {
    case "critical":
    case "high":
      return "error";
    case "medium":
      return "warn";
    case "low":
    default:
      return "info";
  }
}

/**
 * Log error and return user-friendly message
 * Useful for error handling in command handlers
 */
export function logErrorAndGetMessage(
  error: unknown,
  context?: Record<string, unknown>
): string {
  if (error instanceof Error) {
    logError(error, context);
  } else {
    logger.error("Unknown error occurred", { error, ...context });
  }

  return getUserMessage(error);
}

/**
 * Set logger level at runtime
 * Valid levels: 'error', 'warn', 'info', 'debug'
 */
export function setLogLevel(level: string): void {
  const validLevels = ["error", "warn", "info", "debug"];

  if (!validLevels.includes(level)) {
    logger.warn(
      `Invalid log level: ${level}. Valid levels: ${validLevels.join(", ")}`
    );
    return;
  }

  logger.level = level;
  logger.info(`Log level changed to: ${level}`);
}
