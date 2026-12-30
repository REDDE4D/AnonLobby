// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { BotContext } from "../../../middleware/auth";
import { editMessageTextRateLimited } from "../../../services/rateLimit";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import {
  RuleEditSession,
  FlagWarningSession,
  FlagBanSession,
  FlagReasonSession,
  BlockReasonSession,
  WelcomeEditSession,
} from "./types";
import { User } from "../../../../types/database";
import { Api } from "grammy";
import {
  hasPermission as roleHasPermission,
  hasAnyPermission as roleHasAnyPermission,
} from "../../../services/roleService";

/**
 * Check if user has moderation permissions
 * Delegates to the custom roles permission system
 */
export function hasModerationPermission(user: User): boolean {
  return roleHasAnyPermission(user, [
    "warn_users",
    "kick_users",
    "ban_users",
    "mute_users",
  ]);
}

/**
 * Check if user has admin permissions
 * Delegates to the custom roles permission system
 */
export function hasAdminPermission(user: User): boolean {
  return roleHasPermission(user, "manage_settings");
}

/**
 * Check if user is the bot owner (initial admin from config)
 */
export function isOwnerPermission(user: User): boolean {
  const { config } = require("../../../../utils/config");
  return (
    roleHasPermission(user, "manage_roles") &&
    config.initialAdminTelegramId &&
    user.telegram_id === config.initialAdminTelegramId
  );
}

/**
 * Safely answer a callback query, handling timeout errors gracefully
 * Telegram callback queries expire after a certain time, and attempting to answer
 * an expired query will throw a "query is too old" error
 */
export async function safeAnswerCallback(
  ctx: BotContext,
  text?: string,
  showAlert = false
): Promise<void> {
  try {
    await ctx.answerCallbackQuery({ text, show_alert: showAlert });
  } catch (error) {
    // Check if this is a "query is too old" error
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (
      errorMessage.includes("query is too old") ||
      errorMessage.includes("query ID is invalid")
    ) {
      logger.debug("Callback query expired, skipping answer", {
        text,
        userId: ctx.from?.id,
      });
      return; // Silently ignore expired queries
    }
    // Re-throw other errors
    throw error;
  }
}

/**
 * Safely edit a message with rate limiting
 * Wrapper around editMessageTextRateLimited for callback contexts
 * This prevents 429 "Too Many Requests" errors during high admin activity
 */
export async function safeEditMessageText(
  ctx: BotContext,
  text: string,
  extra?: Record<string, unknown>
): Promise<void> {
  const chatId = ctx.chat?.id;
  const messageId = ctx.callbackQuery?.message?.message_id;

  if (!chatId || !messageId) {
    logger.warn("Cannot edit message: missing chat ID or message ID", {
      userId: ctx.from?.id,
      hasChatId: !!chatId,
      hasMessageId: !!messageId,
    });
    return;
  }

  try {
    await editMessageTextRateLimited(
      ctx.api,
      chatId,
      messageId,
      text,
      extra
    );
  } catch (error) {
    logger.error("Failed to edit message text", {
      error,
      userId: ctx.from?.id,
      chatId,
      messageId,
    });
    // Don't throw - this is a non-critical operation
  }
}

// Session storage for rule editing (icon selection + text input)
// Using LRU cache with 15-minute TTL to prevent memory leaks
export const ruleEditSessions = new LRUCache<number, RuleEditSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Session storage for custom warning reasons from flags
// Using LRU cache with 15-minute TTL to prevent memory leaks
export const flagWarningSessionsMap = new LRUCache<number, FlagWarningSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Session storage for custom ban reasons from flags
// Using LRU cache with 15-minute TTL to prevent memory leaks
export const flagBanSessionsMap = new LRUCache<number, FlagBanSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Session storage for flag reason input (user entering reason for flagging)
// Using LRU cache with 15-minute TTL to prevent memory leaks
export const flagReasonSessionsMap = new LRUCache<number, FlagReasonSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Session storage for block reason input (moderator entering reason for blocking during approval)
// Using LRU cache with 15-minute TTL to prevent memory leaks
export const blockReasonSessionsMap = new LRUCache<number, BlockReasonSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Storage for approval media message IDs (for cleanup after decision)
// Key: approvalId -> array of message IDs sent to admin group (preview media)
// Using LRU cache with 24-hour TTL
export const approvalMediaMessages = new LRUCache<number, number[]>({
  maxSize: 5000,
  ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});

// Storage for approval notification message IDs (the message with approve/reject buttons)
// Key: approvalId -> message ID of the approval notification
// Using LRU cache with 24-hour TTL
export const approvalNotificationMessages = new LRUCache<number, number>({
  maxSize: 5000,
  ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});

// Session storage for member search
// Using LRU cache with 15-minute TTL for search sessions
export const memberSearchSessions = new LRUCache<number, boolean>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Session storage for welcome message editing
// Using LRU cache with 15-minute TTL
export const welcomeEditSessions = new LRUCache<number, WelcomeEditSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Storage for flag preview message IDs (for cleanup after action)
// Key: flagId -> array of message IDs sent to admin group showing previews
// Using LRU cache with 24-hour TTL
export const flagPreviewMessages = new LRUCache<number, number[]>({
  maxSize: 5000,
  ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});

// Start automatic cleanup for all session caches
ruleEditSessions.startAutoCleanup();
flagWarningSessionsMap.startAutoCleanup();
flagBanSessionsMap.startAutoCleanup();
flagReasonSessionsMap.startAutoCleanup();
blockReasonSessionsMap.startAutoCleanup();
approvalMediaMessages.startAutoCleanup();
approvalNotificationMessages.startAutoCleanup();
memberSearchSessions.startAutoCleanup();
welcomeEditSessions.startAutoCleanup();
flagPreviewMessages.startAutoCleanup();

/**
 * Delete flag preview messages after moderation action
 */
export async function deleteFlagPreviewMessage(
  telegram: Api,
  chatId: number,
  flagId: number
): Promise<void> {
  const messageIds = flagPreviewMessages.get(flagId);
  if (messageIds && messageIds.length > 0) {
    logger.debug(
      `Cleaning up ${messageIds.length} preview message(s) for flag ${flagId}`
    );

    for (const messageId of messageIds) {
      try {
        await telegram.deleteMessage(chatId, messageId);
        logger.debug(
          `Deleted flag preview message ${messageId} for flag ${flagId}`
        );
      } catch (error) {
        logger.debug(
          `Could not delete flag preview message ${messageId} for flag ${flagId}: ${
            error instanceof Error ? error.message : error
          }`
        );
      }
    }

    flagPreviewMessages.delete(flagId);
    logger.info(
      `Cleaned up ${messageIds.length} preview message(s) for flag ${flagId}`
    );
  }
}
