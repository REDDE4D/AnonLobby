"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.logger = void 0;
exports.logUserAction = logUserAction;
exports.logModAction = logModAction;
exports.logError = logError;
exports.logErrorAndGetMessage = logErrorAndGetMessage;
exports.setLogLevel = setLogLevel;
const winston_1 = __importDefault(require("winston"));
const errors_1 = require("./errors");
const config_1 = require("./config");
/**
 * Create Winston logger instance
 * Development: pretty console output
 * Production: file + console output
 */
exports.logger = winston_1.default.createLogger({
    level: config_1.config.nodeEnv === "development" ? "debug" : "info",
    format: winston_1.default.format.combine(winston_1.default.format.timestamp({ format: "YYYY-MM-DD HH:mm:ss" }), winston_1.default.format.errors({ stack: true }), winston_1.default.format.splat(), winston_1.default.format.json()),
    defaultMeta: { service: "anonlobby-bot" },
    transports: [
        // Console output
        new winston_1.default.transports.Console({
            format: winston_1.default.format.combine(winston_1.default.format.colorize(), winston_1.default.format.printf(({ level, message, timestamp, ...metadata }) => {
                let msg = `${timestamp} [${level}]: ${message}`;
                if (Object.keys(metadata).length > 0 &&
                    metadata.service !== "anonlobby-bot") {
                    msg += ` ${JSON.stringify(metadata)}`;
                }
                return msg;
            })),
        }),
    ],
});
// Add file transports in both dev and production
exports.logger.add(new winston_1.default.transports.File({
    filename: "logs/error.log",
    level: "error",
    maxsize: 5242880, // 5MB
    maxFiles: 5,
}));
exports.logger.add(new winston_1.default.transports.File({
    filename: "logs/combined.log",
    maxsize: 5242880, // 5MB
    maxFiles: 5,
}));
// Add debug log file in development
if (config_1.config.nodeEnv === "development") {
    exports.logger.add(new winston_1.default.transports.File({
        filename: "logs/debug.log",
        level: "debug",
        maxsize: 10485760, // 10MB
        maxFiles: 3,
    }));
}
/**
 * Log user action
 */
function logUserAction(telegramId, action, details) {
    exports.logger.info(`User action: ${action}`, {
        telegramId,
        action,
        ...details,
    });
}
/**
 * Log moderation action
 */
function logModAction(modTelegramId, targetTelegramId, action, reason) {
    exports.logger.warn(`Moderation: ${action}`, {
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
function logError(error, context) {
    // Check if this is a custom BotError
    if ((0, errors_1.isBotError)(error)) {
        const botError = error;
        const logLevel = severityToLogLevel(botError.severity);
        exports.logger[logLevel]("Bot error occurred", {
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
    }
    else {
        // Standard error logging
        const severity = (0, errors_1.getErrorSeverity)(error);
        const logLevel = severityToLogLevel(severity);
        exports.logger[logLevel]("Error occurred", {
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
function severityToLogLevel(severity) {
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
function logErrorAndGetMessage(error, context) {
    if (error instanceof Error) {
        logError(error, context);
    }
    else {
        exports.logger.error("Unknown error occurred", { error, ...context });
    }
    return (0, errors_1.getUserMessage)(error);
}
/**
 * Set logger level at runtime
 * Valid levels: 'error', 'warn', 'info', 'debug'
 */
function setLogLevel(level) {
    const validLevels = ["error", "warn", "info", "debug"];
    if (!validLevels.includes(level)) {
        exports.logger.warn(`Invalid log level: ${level}. Valid levels: ${validLevels.join(", ")}`);
        return;
    }
    exports.logger.level = level;
    exports.logger.info(`Log level changed to: ${level}`);
}
