import { BotContext } from "../../../middleware/auth";
import { getAllUsers } from "../../../services/user";
import { sendMessageRateLimited } from "../../../services/rateLimit";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import {
  RuleEditSession,
  FlagWarningSession,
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
 * Send a moderation notification to all lobby members
 */
export async function sendLobbyNotification(
  telegram: Telegram,
  message: string
): Promise<void> {
  try {
    const allUsers = await getAllUsers();
    const activeUsers = allUsers.filter((u) => u.alias && !u.is_banned);

    for (const recipient of activeUsers) {
      try {
        await sendMessageRateLimited(telegram, recipient.telegram_id, message, {
          parse_mode: "HTML",
        });
      } catch (error) {
        logger.error("Failed to send lobby notification", {
          error,
          recipientId: recipient.id,
        });
      }
    }
  } catch (error) {
    logger.error("Failed to send lobby notifications", { error });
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

// Storage for approval media message IDs (for cleanup after decision)
// Key: approvalId -> array of message IDs sent to admin group
// Using LRU cache with 24-hour TTL
export const approvalMediaMessages = new LRUCache<number, number[]>({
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

// Start automatic cleanup for all session caches
ruleEditSessions.startAutoCleanup();
flagWarningSessionsMap.startAutoCleanup();
approvalMediaMessages.startAutoCleanup();
memberSearchSessions.startAutoCleanup();
welcomeEditSessions.startAutoCleanup();
