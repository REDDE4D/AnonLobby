import { InlineKeyboard, GrammyError } from "grammy";
import { logger } from "./logger";
import { getRankPerks } from "../bot/services/rankService";
import { roleCache } from "../bot/services/roleService";

/**
 * Telegram utility functions for message formatting and keyboards
 */

/**
 * Add role suffix to alias (helper function to avoid duplication)
 * Note: This function returns HTML-safe output. The alias is escaped internally.
 *
 * Uses roleId to look up the role's display_tag and emoji from the roleCache.
 * Falls back to [VIP] for whitelisted users when the role has no display_tag.
 */
function addRoleSuffix(
  alias: string,
  roleId?: number,
  isWhitelisted?: boolean,
  senderTelegramId?: number
): string {
  // Escape the alias to prevent XSS, but keep the role suffix HTML intact
  const escapedAlias = escapeHtml(alias);

  // Wrap alias in clickable profile link for privileged recipients
  const displayAlias = senderTelegramId
    ? `<a href="tg://user?id=${senderTelegramId}">${escapedAlias}</a>`
    : escapedAlias;

  if (roleId !== undefined) {
    const role = roleCache.getById(roleId);
    if (role?.display_tag) {
      const emojiPrefix = role.emoji ? `${role.emoji} ` : "";
      return `${displayAlias} | <b>${emojiPrefix}${escapeHtml(role.display_tag)}</b>`;
    }
  }

  // Fallback: no display_tag on role, check whitelisted
  if (isWhitelisted) {
    return `${displayAlias} | <b>[VIP]</b>`;
  }
  return displayAlias;
}

/**
 * Apply rank-based cosmetic styling to an alias
 * Includes badge, color, and text effects based on user's rank tier
 *
 * @param alias - The base alias string
 * @param reputation - User's reputation score (determines rank tier)
 * @returns Styled alias string with HTML formatting
 */
function applyRankStyling(alias: string, reputation: number): string {
  const perks = getRankPerks(reputation);

  let styledAlias = alias;

  // Apply text effects based on rank (Telegram only supports basic HTML)
  switch (perks.nameEffect) {
    case "bold":
      styledAlias = `<b>${styledAlias}</b>`;
      break;
    case "italic":
      styledAlias = `<i>${styledAlias}</i>`;
      break;
    case "underline":
      styledAlias = `<u>${styledAlias}</u>`;
      break;
    case "bold_italic":
      styledAlias = `<b><i>${styledAlias}</i></b>`;
      break;
    case "bold_underline":
      styledAlias = `<b><u>${styledAlias}</u></b>`;
      break;
    case "bold_italic_underline":
      styledAlias = `<b><i><u>${styledAlias}</u></i></b>`;
      break;
    default:
      // No effect
      break;
  }

  // Add badge prefix if present
  if (perks.badge) {
    styledAlias = `${perks.badge} ${styledAlias}`;
  }

  return styledAlias;
}

/**
 * Format a message header with rank emoji and alias
 * Now includes rank-based cosmetic styling (colors, badges, effects)
 *
 * @param rankEmoji - Rank emoji to display
 * @param alias - User's alias
 * @param roleId - User's role_id for display tag lookup (optional)
 * @param isWhitelisted - Whether user is whitelisted (optional)
 * @param reputation - User's reputation score for rank styling (optional)
 */
export function formatAlias(
  rankEmoji: string,
  alias: string,
  roleId?: number,
  isWhitelisted?: boolean,
  reputation?: number,
  senderTelegramId?: number
): string {
  const displayAlias = addRoleSuffix(alias, roleId, isWhitelisted, senderTelegramId);

  // Apply rank styling if reputation is provided
  const styledAlias =
    reputation !== undefined
      ? applyRankStyling(displayAlias, reputation)
      : displayAlias;

  return `${rankEmoji} ${styledAlias}`;
}

/**
 * Format a text message for relay
 * Now includes rank-based cosmetic styling (colors, badges, effects)
 *
 * @param rankEmoji - Rank emoji to display
 * @param alias - User's alias
 * @param text - Message text content
 * @param replyToAlias - Alias being replied to (optional)
 * @param roleId - User's role_id for display tag lookup (optional)
 * @param isWhitelisted - Whether user is whitelisted (optional)
 * @param reputation - User's reputation score for rank styling (optional)
 */
export function formatTextMessage(
  rankEmoji: string,
  alias: string,
  text: string,
  replyToAlias?: string,
  roleId?: number,
  isWhitelisted?: boolean,
  reputation?: number,
  senderTelegramId?: number
): string {
  // addRoleSuffix handles HTML escaping of the alias internally
  const displayAlias = addRoleSuffix(alias, roleId, isWhitelisted, senderTelegramId);

  // Apply rank styling if reputation is provided
  const styledAlias =
    reputation !== undefined
      ? applyRankStyling(displayAlias, reputation)
      : displayAlias;

  let header = `${rankEmoji} ${styledAlias}`;

  // Add reply indicator if this is a reply
  if (replyToAlias) {
    const escapedReplyAlias = escapeHtml(replyToAlias);
    header += `\n<i>↩️ In reply to ${escapedReplyAlias}</i>`;
  }

  return `${header}\n\n${text}`;
}
/**
 * Format a media caption
 * Includes defensive checks to ensure caption is never empty
 * Now includes rank-based cosmetic styling (colors, badges, effects)
 *
 * @param rankEmoji - Rank emoji to display
 * @param alias - User's alias
 * @param originalCaption - Original media caption text (optional)
 * @param replyToAlias - Alias being replied to (optional)
 * @param roleId - User's role_id for display tag lookup (optional)
 * @param isWhitelisted - Whether user is whitelisted (optional)
 * @param reputation - User's reputation score for rank styling (optional)
 */
export function formatMediaCaption(
  rankEmoji: string,
  alias: string,
  originalCaption?: string,
  replyToAlias?: string,
  roleId?: number,
  isWhitelisted?: boolean,
  reputation?: number,
  senderTelegramId?: number
): string {
  // Defensive: Ensure rankEmoji and alias are never empty
  // Use fallbacks instead of returning without header
  if (!rankEmoji || !alias) {
    logger.error("[FORMAT] Invalid caption parameters - using fallbacks", {
      rankEmoji,
      alias,
      originalCaption,
      replyToAlias,
      stackTrace: new Error().stack, // Capture stack for debugging
    });

    // CHANGED: Use fallback values instead of returning empty
    rankEmoji = rankEmoji || "🔰"; // Newcomer fallback
    alias = alias || "Unknown User"; // Generic fallback
  }

  // Validate after fallback
  if (!rankEmoji || !alias) {
    logger.error("[FORMAT] Fallbacks failed - critical bug", {
      rankEmoji,
      alias,
    });
    // Last resort - at least show SOMETHING
    return `[System Error]\n\n${originalCaption || ""}`;
  }

  // addRoleSuffix handles HTML escaping of the alias internally
  const displayAlias = addRoleSuffix(alias, roleId, isWhitelisted, senderTelegramId);

  // Apply rank styling if reputation is provided
  const styledAlias =
    reputation !== undefined
      ? applyRankStyling(displayAlias, reputation)
      : displayAlias;

  let header = `${rankEmoji} ${styledAlias}`;

  // Add reply indicator if this is a reply
  if (replyToAlias) {
    const escapedReplyAlias = escapeHtml(replyToAlias);
    header += `\n<i>↩️ In reply to ${escapedReplyAlias}</i>`;
  }

  let caption = header;

  if (originalCaption) {
    caption += `\n\n${originalCaption}`;
  }

  return caption;
}

/**
 * Format deleted message placeholder
 * Used when admins delete messages to show a "deleted" notice
 */
export function formatDeletedMessagePlaceholder(
  reason?: string | null
): string {
  const displayReason =
    reason && reason.trim().length > 0
      ? escapeHtml(reason)
      : "No reason provided";

  return (
    `🗑️ <b>This post was deleted by an admin</b>\n\n` +
    `<b>Reason:</b> ${displayReason}`
  );
}

/**
 * Create inline keyboard for user info with moderation actions
 * @param userId - User ID (not alias) to use in callback data for security
 * @param isBlocked - Whether the user is blocked
 * @param showBackButton - Whether to show back button
 * @param backPage - Page number to return to
 * @param currentTab - Current tab name
 */
export function createUserInfoKeyboard(
  userId: number,
  isBlocked: boolean = false,
  showBackButton: boolean = false,
  backPage?: number,
  currentTab: "active" | "inactive" | "banned" = "active",
  alias?: string
) {
  const keyboard = new InlineKeyboard()
    .text("⚠️ Warn", `warn:${userId}`).style("danger").text("👢 Kick", `kick:${userId}`).style("danger")
    .row()
    .text("🔇 Mute", `mute:${userId}`).text("🔊 Unmute", `unmute:${userId}`).style("success")
    .row()
    .text("🚫 Ban", `ban:${userId}`).style("danger").text(isBlocked ? "✅ Unblock" : "🚷 Block", `block:${userId}`).style(isBlocked ? "success" : "danger");

  // Add copy alias button if alias is provided (Bot API 7.11+)
  if (alias) {
    keyboard.row().copyText("📋 Copy Alias", alias);
  }

  // Add back button if requested
  if (showBackButton) {
    keyboard.row().text("⬅️ Back to Members", `back_to_members:${currentTab}:${backPage || 0}`);
  }

  return keyboard;
}

/**
 * Create inline keyboard for member pagination
 * Shows 1 user per row for cleaner display
 */
export function createMemberListKeyboard(
  members: Array<{
    id: number;
    alias: string;
    role_id?: number;
    is_whitelisted?: boolean;
  }>,
  page: number,
  totalPages: number,
  currentTab: "active" | "inactive" | "banned" = "active"
) {
  const keyboard = new InlineKeyboard();

  // Show 10 members per page, 1 per row
  const startIdx = page * 10;
  const endIdx = Math.min(startIdx + 10, members.length);

  for (let i = startIdx; i < endIdx; i++) {
    const member = members[i];
    let displayAlias = member.alias;

    // Add role suffix from roleCache
    if (member.role_id !== undefined) {
      const memberRole = roleCache.getById(member.role_id);
      if (memberRole?.display_tag) {
        const emojiPrefix = memberRole.emoji ? `${memberRole.emoji} ` : "";
        displayAlias += ` - ${emojiPrefix}${memberRole.display_tag}`;
      } else if (member.is_whitelisted) {
        displayAlias += " - VIP";
      }
    } else if (member.is_whitelisted) {
      displayAlias += " - VIP";
    }

    keyboard.text(
      `👤 ${displayAlias}`,
      `userinfo_from_list:${member.id}:${page}:${currentTab}`
    ).row();
  }

  // Navigation buttons
  const hasNav = page > 0 || page < totalPages - 1;
  if (hasNav) {
    if (page > 0) {
      keyboard.text("◀️ Previous", `members:${currentTab}:${page - 1}`);
    }
    keyboard.text(`${page + 1}/${totalPages}`, "noop");
    if (page < totalPages - 1) {
      keyboard.text("Next ▶️", `members:${currentTab}:${page + 1}`);
    }
  }

  return keyboard;
}

/**
 * Create inline keyboard for blocking/unblocking
 * @param userId - User ID (not alias) to use in callback data for security
 * @param isBlocked - Whether the user is blocked
 */
export function createBlockKeyboard(
  userId: number,
  isBlocked: boolean
): InlineKeyboard {
  return new InlineKeyboard()
    .text(isBlocked ? "✅ Unblock" : "🚷 Block", `block:${userId}`);
}

/**
 * Create inline keyboard for flagging
 */
export function createFlagKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("🚩 Flag Content", "flag");
}

/**
 * Escape HTML special characters to prevent XSS
 */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Escape markdown special characters
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, "\\$&");
}

/**
 * Truncate text to a maximum length
 */
export function truncateText(text: string, maxLength: number = 100): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.substring(0, maxLength - 3) + "...";
}

/**
 * Create approval keyboard for admin group
 */
export function createApprovalKeyboard(
  userId: number,
  approvalId: string
): InlineKeyboard {
  return new InlineKeyboard()
    .text("✅ Approve", `approve:${approvalId}`).style("success").text("❌ Reject", `reject:${approvalId}`).style("danger")
    .row()
    .text("🚫 Block User", `block_approval:${approvalId}`).style("danger")
    .row()
    .text("👁️ View Media", `viewmedia:${userId}:${approvalId}`);
}

/**
 * Check if an error is a "bot was blocked by user" error
 * Supports both grammY's GrammyError and legacy error shapes
 */
export function isBlockedByUserError(error: unknown): boolean {
  if (!error) return false;

  // Check for grammY's native error type first
  if (error instanceof GrammyError) {
    return (
      error.error_code === 403 ||
      error.description.includes("bot was blocked by the user") ||
      error.description.includes("user is deactivated")
    );
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: { error_code?: number };
  };
  const errorMessage = err.message || err.description || String(error);
  return (
    errorMessage.includes("bot was blocked by the user") ||
    errorMessage.includes("bot can't initiate conversation with a user") ||
    errorMessage.includes("user is deactivated") ||
    (err.response?.error_code === 403 && errorMessage.includes("Forbidden"))
  );
}

/**
 * Check if an error indicates a user is deactivated or has blocked the bot
 * (permanent failures that should result in user removal)
 * Supports both grammY's GrammyError and legacy error shapes
 */
export function isUserDeactivatedError(error: unknown): boolean {
  if (!error) return false;

  // Check for grammY's native error type first
  if (error instanceof GrammyError) {
    return (
      error.description.includes("user is deactivated") ||
      error.description.includes("User is deactivated") ||
      error.description.includes("bot was blocked by the user") ||
      error.description.includes("bot can't initiate conversation with a user") ||
      (error.error_code === 403 &&
        (error.description.includes("Forbidden") ||
          error.description.includes("user is deactivated")))
    );
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: { error_code?: number };
  };
  const errorMessage = err.message || err.description || String(error);
  const errorCode = err.response?.error_code;

  // Check for explicit deactivation or blocking messages
  return (
    errorMessage.includes("user is deactivated") ||
    errorMessage.includes("User is deactivated") ||
    errorMessage.includes("bot was blocked by the user") ||
    errorMessage.includes("bot can't initiate conversation with a user") ||
    (errorCode === 403 &&
      (errorMessage.includes("Forbidden") ||
        errorMessage.includes("user is deactivated")))
  );
}

/**
 * Check if an error indicates a deleted/invalid forum topic thread.
 * This happens when a user manually deletes a topic from their private chat,
 * leaving a stale thread mapping in the database.
 * Supports both grammY's GrammyError and legacy error shapes.
 */
export function isThreadNotFoundError(error: unknown): boolean {
  if (!error) return false;

  const threadPatterns = [
    "message thread not found",
    "TOPIC_ID_INVALID",
    "TOPIC_DELETED",
    "TOPIC_CLOSED",
    "wrong message thread",
  ];

  if (error instanceof GrammyError) {
    if (error.error_code !== 400) return false;
    const desc = error.description;
    return threadPatterns.some((p) => desc.includes(p));
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: { error_code?: number; description?: string };
  };
  const errorCode = err.response?.error_code;
  if (errorCode !== 400) return false;

  const errorMessage =
    err.response?.description || err.description || err.message || String(error);
  return threadPatterns.some((p) => errorMessage.includes(p));
}

/**
 * Rate limit error information
 */
export interface RateLimitInfo {
  isRateLimited: boolean;
  retryAfterSeconds: number;
}

/**
 * Check if an error is a Telegram 429 rate limit error
 * Returns the retry_after value if present
 * Supports both grammY's GrammyError and legacy error shapes
 *
 * @param error - Error to check
 * @returns RateLimitInfo with isRateLimited flag and retryAfterSeconds
 */
export function isRateLimitError(error: unknown): RateLimitInfo {
  if (!error) return { isRateLimited: false, retryAfterSeconds: 0 };

  // Check for grammY's native error type first
  if (error instanceof GrammyError) {
    if (error.error_code === 429) {
      return {
        isRateLimited: true,
        retryAfterSeconds: error.parameters?.retry_after || 5,
      };
    }
    // Also check description for rate limit messages
    if (
      error.description.includes("Too Many Requests") ||
      error.description.includes("FLOOD_WAIT")
    ) {
      const match = error.description.match(/retry after (\d+)/i);
      const retryAfter = match ? parseInt(match[1], 10) : 5;
      return { isRateLimited: true, retryAfterSeconds: retryAfter };
    }
    return { isRateLimited: false, retryAfterSeconds: 0 };
  }

  // Fallback for legacy/non-GrammyError shapes
  const err = error as {
    message?: string;
    description?: string;
    response?: {
      error_code?: number;
      parameters?: { retry_after?: number };
    };
    parameters?: { retry_after?: number };
  };

  const errorMessage = err.message || err.description || String(error);
  const errorCode = err.response?.error_code;

  // Check for 429 status code or "Too Many Requests" message
  const isRateLimited =
    errorCode === 429 ||
    errorMessage.includes("Too Many Requests") ||
    errorMessage.includes("retry after") ||
    errorMessage.includes("FLOOD_WAIT");

  if (!isRateLimited) {
    return { isRateLimited: false, retryAfterSeconds: 0 };
  }

  // Extract retry_after from response parameters
  const retryAfter =
    err.response?.parameters?.retry_after ||
    err.parameters?.retry_after ||
    0;

  // If retry_after not in parameters, try to parse from message
  let parsedRetryAfter = retryAfter;
  if (!parsedRetryAfter) {
    const match = errorMessage.match(/retry after (\d+)/i);
    if (match) {
      parsedRetryAfter = parseInt(match[1], 10);
    }
  }

  // Default to 5 seconds if no retry_after found
  return {
    isRateLimited: true,
    retryAfterSeconds: parsedRetryAfter || 5,
  };
}

/**
 * Safely send a message to a user, handling the case where they blocked the bot
 * Returns true if message was sent successfully, false if user blocked the bot
 */
export async function safeSendMessage(
  ctx: {
    reply: (
      message: string,
      options?: Record<string, unknown>
    ) => Promise<unknown>;
    from?: { id?: number; username?: string };
    chat?: { id?: number };
  },
  message: string,
  options?: Record<string, unknown>
): Promise<boolean> {
  try {
    await ctx.reply(message, options);
    return true;
  } catch (error: unknown) {
    if (isBlockedByUserError(error)) {
      const { logger } = await import("./logger");
      logger.info("User has blocked the bot", {
        userId: ctx.from?.id,
        username: ctx.from?.username,
        chatId: ctx.chat?.id,
      });
      return false;
    }
    // Re-throw other errors
    throw error;
  }
}

/**
 * Create an inline keyboard for "Did You Mean" suggestions
 * Converts a list of suggestions into clickable buttons that execute the original command
 *
 * @param suggestions - Array of suggested aliases
 * @param command - The command to execute (e.g., "warn", "kick", "promote")
 * @param additionalArgs - Additional command arguments (e.g., role for promote, reason for warn)
 * @returns Inline keyboard markup
 */
export function createDidYouMeanKeyboard(
  suggestions: string[],
  command: string,
  additionalArgs?: string
): InlineKeyboard | null {
  if (suggestions.length === 0) {
    return null;
  }

  // Limit to 5 suggestions to avoid too many buttons
  const limitedSuggestions = suggestions.slice(0, 5);

  const keyboard = new InlineKeyboard();

  // Create buttons in pairs (2 columns)
  for (let i = 0; i < limitedSuggestions.length; i += 2) {
    // Add first button in row
    const alias1 = limitedSuggestions[i];
    const args1 = additionalArgs ? `:${additionalArgs}` : "";
    keyboard.text(
      alias1.length > 20 ? alias1.substring(0, 20) + "..." : alias1,
      `didyoumean:${command}:${alias1}${args1}`
    );

    // Add second button if exists
    if (i + 1 < limitedSuggestions.length) {
      const alias2 = limitedSuggestions[i + 1];
      const args2 = additionalArgs ? `:${additionalArgs}` : "";
      keyboard.text(
        alias2.length > 20 ? alias2.substring(0, 20) + "..." : alias2,
        `didyoumean:${command}:${alias2}${args2}`
      );
    }

    keyboard.row();
  }

  // Add cancel button
  keyboard.text("❌ Cancel", "didyoumean:cancel");

  return keyboard;
}

/**
 * Delete a message with retry logic and exponential backoff
 * Telegram API can fail due to network issues or race conditions
 *
 * @param telegram - Telegram API instance
 * @param chatId - Chat ID where the message is located
 * @param messageId - Message ID to delete
 * @param maxRetries - Maximum number of retry attempts (default: 3)
 * @param baseDelayMs - Base delay for exponential backoff (default: 100ms)
 * @returns Object with success status and error details if failed
 */
export async function deleteMessageWithRetry(
  telegram: any,
  chatId: number,
  messageId: number,
  maxRetries: number = 3,
  baseDelayMs: number = 100
): Promise<{ success: boolean; error?: string; isPermanent?: boolean }> {
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      await telegram.deleteMessage(chatId, messageId);

      // Log successful retry if it wasn't the first attempt
      if (attempt > 0) {
        const { logger } = await import("./logger");
        logger.debug("Message deleted successfully after retry", {
          chatId,
          messageId,
          attempt: attempt + 1,
        });
      }

      return { success: true };
    } catch (error) {
      lastError = error;

      // Extract error details from GrammyError or legacy error shapes
      let errorMessage: string;
      let errorCode: number | undefined;

      if (error instanceof GrammyError) {
        errorMessage = error.description;
        errorCode = error.error_code;
      } else {
        const err = error as {
          message?: string;
          description?: string;
          response?: { error_code?: number };
        };
        errorMessage = err.message || err.description || String(error);
        errorCode = err.response?.error_code;
      }

      // Check for permanent failures that shouldn't be retried
      const isPermanentFailure =
        errorMessage.includes("message to delete not found") ||
        errorMessage.includes("message can't be deleted") ||
        errorMessage.includes("MESSAGE_DELETE_FORBIDDEN") ||
        errorMessage.includes("message is too old") ||
        (errorCode === 400 &&
          (errorMessage.includes("message to delete not found") ||
            errorMessage.includes("message can't be deleted")));

      if (isPermanentFailure) {
        const { logger } = await import("./logger");
        logger.debug("Message deletion failed with permanent error", {
          chatId,
          messageId,
          errorMessage,
          errorCode,
        });
        return {
          success: false,
          error: errorMessage,
          isPermanent: true,
        };
      }

      // If this wasn't the last attempt, wait and retry
      if (attempt < maxRetries - 1) {
        const backoffMs = Math.pow(2, attempt) * baseDelayMs;
        const { logger } = await import("./logger");
        logger.debug("Message deletion failed, retrying", {
          chatId,
          messageId,
          attempt: attempt + 1,
          maxRetries,
          backoffMs,
          errorMessage,
        });
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  // All retries failed
  let errorMessage: string;
  if (lastError instanceof GrammyError) {
    errorMessage = lastError.description;
  } else {
    const err = lastError as {
      message?: string;
      description?: string;
    };
    errorMessage = err?.message || err?.description || String(lastError);
  }

  return {
    success: false,
    error: errorMessage,
    isPermanent: false,
  };
}

/**
 * Safely delete a message, silently ignoring expected failures
 *
 * Use this for UI cleanup where failure is acceptable (e.g., deleting menu messages,
 * confirmation dialogs). For critical deletions where failure should be tracked,
 * use deleteMessageWithRetry instead.
 *
 * Expected failures that are silently ignored:
 * - Message already deleted (404/400 "message to delete not found")
 * - Message too old to delete
 * - No permission to delete
 *
 * @param telegram - Telegram API instance
 * @param chatId - Chat ID where the message is located
 * @param messageId - Message ID to delete
 * @returns true if deleted successfully, false if deletion failed (silently)
 */
export async function safeDeleteMessage(
  telegram: any,
  chatId: number,
  messageId: number
): Promise<boolean> {
  try {
    await telegram.deleteMessage(chatId, messageId);
    return true;
  } catch (error) {
    // Extract error details from GrammyError or legacy error shapes
    let errorMessage: string;
    let errorCode: number | undefined;

    if (error instanceof GrammyError) {
      errorMessage = error.description;
      errorCode = error.error_code;
    } else {
      const err = error as {
        message?: string;
        description?: string;
        response?: { error_code?: number; description?: string };
      };
      errorMessage =
        err.response?.description || err.message || err.description || String(error);
      errorCode = err.response?.error_code;
    }

    // These are expected failures that should be silently ignored
    const isExpectedFailure =
      errorMessage.includes("message to delete not found") ||
      errorMessage.includes("message can't be deleted") ||
      errorMessage.includes("MESSAGE_DELETE_FORBIDDEN") ||
      errorMessage.includes("message is too old") ||
      errorCode === 400 ||
      errorCode === 403;

    if (!isExpectedFailure) {
      // Log unexpected errors for debugging
      const { logger } = await import("./logger");
      logger.warn("Unexpected error deleting message", {
        chatId,
        messageId,
        errorMessage,
        errorCode,
      });
    }

    return false;
  }
}
