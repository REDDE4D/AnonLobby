// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram utility barrel export.
 *
 * This module aggregates the focused submodules (formatting, errors,
 * keyboards, messaging) into a single import surface so existing callers
 * of `import { ... } from "../utils/telegram"` keep working unchanged.
 */

export {
  escapeHtml,
  escapeMarkdown,
  truncateText,
  formatAlias,
  formatTextMessage,
  formatMediaCaption,
  formatDeletedMessagePlaceholder,
} from "./formatting";

export {
  isBlockedByUserError,
  isUserDeactivatedError,
  isThreadNotFoundError,
  isRateLimitError,
  shouldIgnoreMessageDeleteError,
} from "./errors";
export type { RateLimitInfo } from "./errors";

export {
  createUserInfoKeyboard,
  createMemberListKeyboard,
  createBlockKeyboard,
  createFlagKeyboard,
  createApprovalKeyboard,
  createDidYouMeanKeyboard,
} from "./keyboards";

export {
  safeSendMessage,
  deleteMessageWithRetry,
  safeDeleteMessage,
} from "./messaging";
