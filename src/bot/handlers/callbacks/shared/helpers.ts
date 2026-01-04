import { BotContext } from "../../../middleware/auth";
import { getAllUsers } from "../../../services/user";
import {
  sendMessageRateLimited,
  editMessageTextRateLimited,
} from "../../../services/rateLimit";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import {
  RuleEditSession,
  FlagWarningSession,
  FlagBanSession,
  WelcomeEditSession,
} from "./types";
import { User } from "../../../../types/database";
import { Telegram } from "telegraf";

/**
 * Check if user has moderation permissions (mod or admin)
 * Returns true if authorized, false otherwise
 */
export function hasModerationPermission(user: User): boolean {
  return user.role === "mod" || user.role === "admin";
}

/**
 * Check if user has admin permissions
 * Returns true if authorized, false otherwise
 */
export function hasAdminPermission(user: User): boolean {
  return user.role === "admin";
}

/**
 * Check if user is the bot owner (initial admin from config)
 * Returns true if user is the owner, false otherwise
 */
export function isOwnerPermission(user: User): boolean {
  const { config } = require("../../../../utils/config");
  return (
    user.role === "admin" &&
    config.initialAdminTelegramId &&
    user.telegram_id === config.initialAdminTelegramId
  );
}

/**
 * Send a moderation notification to all lobby members
 * Uses the job queue system for efficient background processing
 */
export async function sendLobbyNotification(
  message: string,
  moderatorUserId: number,
  moderatorAlias: string
): Promise<void> {
  try {
    const { enqueueAdminOpsJob } = await import("../../../../queue");

    await enqueueAdminOpsJob({
      adminUserId: moderatorUserId,
      adminChatId: 0, // No completion message needed for moderation actions
      adminAlias: moderatorAlias,
      operation: "lobbyNotification",
      data: {
        lobbyMessage: message,
      },
      createdAt: Date.now(),
    });

    logger.info(`[LOBBY_NOTIFICATION] Enqueued lobby notification job from ${moderatorAlias}`);
  } catch (error) {
    logger.error("Failed to enqueue lobby notification job", { error });
    throw error;
  }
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
    await ctx.answerCbQuery(text, { show_alert: showAlert });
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
      ctx.telegram,
      chatId,
      messageId,
      undefined,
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
approvalMediaMessages.startAutoCleanup();
approvalNotificationMessages.startAutoCleanup();
memberSearchSessions.startAutoCleanup();
welcomeEditSessions.startAutoCleanup();
flagPreviewMessages.startAutoCleanup();

/**
 * Delete flag preview messages after moderation action
 */
export async function deleteFlagPreviewMessage(
  telegram: Telegram,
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
