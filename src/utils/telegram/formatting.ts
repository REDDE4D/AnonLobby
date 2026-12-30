// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Text formatting helpers for Telegram messages (HTML-safe).
 *
 * Includes:
 *   - Escape/truncate utilities
 *   - Alias formatting with rank styling + role suffixes
 *   - Message/caption formatters used by the relay pipeline
 */

import { logger } from "../logger";
import { getRankPerks } from "../../bot/services/rankService";
import { roleCache } from "../../bot/services/roleService";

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
 * Create an HTML-safe alias, optionally wrapped in a clickable profile link.
 * This produces ONLY the alias text (no role suffix) so rank styling
 * can be applied without creating nested same-type HTML tags.
 */
function createLinkedAlias(alias: string, senderTelegramId?: number): string {
  const escapedAlias = escapeHtml(alias);
  return senderTelegramId
    ? `<a href="tg://user?id=${senderTelegramId}">${escapedAlias}</a>`
    : escapedAlias;
}

/**
 * Append role display tag or VIP suffix to a styled alias.
 * Called AFTER rank styling so the role's <b> tag is never nested
 * inside another <b> from rank effects.
 */
function appendRoleSuffix(
  styledAlias: string,
  roleId?: number,
  isWhitelisted?: boolean
): string {
  if (roleId !== undefined) {
    const role = roleCache.getById(roleId);
    if (role?.display_tag) {
      const emojiPrefix = role.emoji ? `${role.emoji} ` : "";
      return `${styledAlias} | <b>${emojiPrefix}${escapeHtml(role.display_tag)}</b>`;
    }
  }

  if (isWhitelisted) {
    return `${styledAlias} | <b>[VIP]</b>`;
  }
  return styledAlias;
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
  // Pipeline: link → style → suffix (prevents nested same-type HTML tags)
  let displayAlias = createLinkedAlias(alias, senderTelegramId);

  if (reputation !== undefined) {
    displayAlias = applyRankStyling(displayAlias, reputation);
  }

  displayAlias = appendRoleSuffix(displayAlias, roleId, isWhitelisted);

  return `${rankEmoji} ${displayAlias}`;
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
  // Pipeline: link → style → suffix (prevents nested same-type HTML tags)
  let displayAlias = createLinkedAlias(alias, senderTelegramId);

  if (reputation !== undefined) {
    displayAlias = applyRankStyling(displayAlias, reputation);
  }

  displayAlias = appendRoleSuffix(displayAlias, roleId, isWhitelisted);

  let header = `${rankEmoji} ${displayAlias}`;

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

  // Pipeline: link → style → suffix (prevents nested same-type HTML tags)
  let displayAlias = createLinkedAlias(alias, senderTelegramId);

  if (reputation !== undefined) {
    displayAlias = applyRankStyling(displayAlias, reputation);
  }

  displayAlias = appendRoleSuffix(displayAlias, roleId, isWhitelisted);

  let header = `${rankEmoji} ${displayAlias}`;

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
