"use strict";
/**
 * Telegram utility barrel export.
 *
 * This module aggregates the focused submodules (formatting, errors,
 * keyboards, messaging) into a single import surface so existing callers
 * of `import { ... } from "../utils/telegram"` keep working unchanged.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.safeDeleteMessage = exports.deleteMessageWithRetry = exports.safeSendMessage = exports.createDidYouMeanKeyboard = exports.createApprovalKeyboard = exports.createFlagKeyboard = exports.createBlockKeyboard = exports.createMemberListKeyboard = exports.createUserInfoKeyboard = exports.shouldIgnoreMessageDeleteError = exports.isRateLimitError = exports.isThreadNotFoundError = exports.isUserDeactivatedError = exports.isBlockedByUserError = exports.formatDeletedMessagePlaceholder = exports.formatMediaCaption = exports.formatTextMessage = exports.formatAlias = exports.truncateText = exports.escapeMarkdown = exports.escapeHtml = void 0;
var formatting_1 = require("./formatting");
Object.defineProperty(exports, "escapeHtml", { enumerable: true, get: function () { return formatting_1.escapeHtml; } });
Object.defineProperty(exports, "escapeMarkdown", { enumerable: true, get: function () { return formatting_1.escapeMarkdown; } });
Object.defineProperty(exports, "truncateText", { enumerable: true, get: function () { return formatting_1.truncateText; } });
Object.defineProperty(exports, "formatAlias", { enumerable: true, get: function () { return formatting_1.formatAlias; } });
Object.defineProperty(exports, "formatTextMessage", { enumerable: true, get: function () { return formatting_1.formatTextMessage; } });
Object.defineProperty(exports, "formatMediaCaption", { enumerable: true, get: function () { return formatting_1.formatMediaCaption; } });
Object.defineProperty(exports, "formatDeletedMessagePlaceholder", { enumerable: true, get: function () { return formatting_1.formatDeletedMessagePlaceholder; } });
var errors_1 = require("./errors");
Object.defineProperty(exports, "isBlockedByUserError", { enumerable: true, get: function () { return errors_1.isBlockedByUserError; } });
Object.defineProperty(exports, "isUserDeactivatedError", { enumerable: true, get: function () { return errors_1.isUserDeactivatedError; } });
Object.defineProperty(exports, "isThreadNotFoundError", { enumerable: true, get: function () { return errors_1.isThreadNotFoundError; } });
Object.defineProperty(exports, "isRateLimitError", { enumerable: true, get: function () { return errors_1.isRateLimitError; } });
Object.defineProperty(exports, "shouldIgnoreMessageDeleteError", { enumerable: true, get: function () { return errors_1.shouldIgnoreMessageDeleteError; } });
var keyboards_1 = require("./keyboards");
Object.defineProperty(exports, "createUserInfoKeyboard", { enumerable: true, get: function () { return keyboards_1.createUserInfoKeyboard; } });
Object.defineProperty(exports, "createMemberListKeyboard", { enumerable: true, get: function () { return keyboards_1.createMemberListKeyboard; } });
Object.defineProperty(exports, "createBlockKeyboard", { enumerable: true, get: function () { return keyboards_1.createBlockKeyboard; } });
Object.defineProperty(exports, "createFlagKeyboard", { enumerable: true, get: function () { return keyboards_1.createFlagKeyboard; } });
Object.defineProperty(exports, "createApprovalKeyboard", { enumerable: true, get: function () { return keyboards_1.createApprovalKeyboard; } });
Object.defineProperty(exports, "createDidYouMeanKeyboard", { enumerable: true, get: function () { return keyboards_1.createDidYouMeanKeyboard; } });
var messaging_1 = require("./messaging");
Object.defineProperty(exports, "safeSendMessage", { enumerable: true, get: function () { return messaging_1.safeSendMessage; } });
Object.defineProperty(exports, "deleteMessageWithRetry", { enumerable: true, get: function () { return messaging_1.deleteMessageWithRetry; } });
Object.defineProperty(exports, "safeDeleteMessage", { enumerable: true, get: function () { return messaging_1.safeDeleteMessage; } });
