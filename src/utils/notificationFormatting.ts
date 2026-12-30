// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Unified Notification Formatting Utilities
 *
 * This module provides consistent formatting functions for all lobby notifications.
 * See NOTIFICATION_STYLE_GUIDE.md for complete specification.
 */

import { escapeHtml } from "./telegram";
import { getRankEmoji } from "../bot/services/rankService";

/**
 * Format timestamp in ISO format with UTC timezone
 * @param date - Date object or ISO string
 * @returns Formatted timestamp: "YYYY-MM-DD HH:MM:SS UTC"
 */
export function formatTimestamp(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toISOString().replace("T", " ").substring(0, 19) + " UTC";
}

/**
 * Create standard separator line
 * @returns Box-drawing separator (24 characters)
 */
export function createSeparator(): string {
  return "━━━━━━━━━━━━━━━━━━━━━━";
}

/**
 * Format notification header with emoji, title, and separators
 * @param emoji - Primary emoji for notification type
 * @param title - Title text (will be bolded)
 * @returns Formatted header block
 */
export function formatNotificationHeader(emoji: string, title: string): string {
  return `${createSeparator()}\n${emoji} <b>${title}</b>\n${createSeparator()}`;
}

/**
 * Format moderator display with rank emoji and alias
 * @param alias - Moderator's alias
 * @param reputation - Moderator's reputation points
 * @returns Formatted moderator: "RANK_EMOJI ALIAS"
 */
export function formatModerator(alias: string, reputation: number): string {
  const rankEmoji = getRankEmoji(reputation);
  return `${rankEmoji} ${escapeHtml(alias)}`;
}

/**
 * Format user reference with optional code tag
 * @param alias - User's alias
 * @param includeCode - Whether to wrap in <code> tag (default: true)
 * @returns Formatted user reference
 */
export function formatUserRef(
  alias: string,
  includeCode: boolean = true
): string {
  const escaped = escapeHtml(alias);
  return includeCode ? `<code>${escaped}</code>` : escaped;
}

/**
 * Format footer text with emoji and italic styling
 * @param emoji - Leading emoji for context
 * @param text - Footer text
 * @returns Formatted footer line
 */
export function formatFooter(emoji: string, text: string): string {
  return `<i>${emoji} ${text}</i>`;
}

/**
 * Format a labeled field line
 * @param emoji - Field emoji indicator
 * @param label - Field label
 * @param value - Field value (will be HTML-escaped)
 * @param valueFormat - Optional formatting: 'code', 'italic', or 'plain' (default: 'plain')
 * @returns Formatted field line
 */
export function formatField(
  emoji: string,
  label: string,
  value: string,
  valueFormat: "code" | "italic" | "plain" = "plain"
): string {
  let formattedValue: string;

  switch (valueFormat) {
    case "code":
      formattedValue = `<code>${escapeHtml(value)}</code>`;
      break;
    case "italic":
      formattedValue = `<i>${escapeHtml(value)}</i>`;
      break;
    default:
      formattedValue = escapeHtml(value);
  }

  return `${emoji} <b>${label}:</b> ${formattedValue}`;
}

/**
 * Notification Types - Standard emoji and titles
 */
export const NotificationTypes = {
  MODERATION_ACTION: {
    emoji: "⚖️",
    title: "MODERATION ACTION",
  },
  ANNOUNCEMENT: {
    emoji: "🔔",
    title: "ANNOUNCEMENT",
  },
  FLAG: {
    emoji: "🚩",
    title: "CONTENT FLAGGED",
  },
  APPROVAL_REQUEST: {
    emoji: "🔔",
    title: "NEW APPROVAL REQUEST",
  },
  WARNING: {
    emoji: "⚠️",
    title: "WARNING RECEIVED",
  },
  BAN: {
    emoji: "🚫",
    title: "YOU HAVE BEEN BANNED",
  },
  KICK: {
    emoji: "👢",
    title: "YOU HAVE BEEN KICKED",
  },
  MUTE: {
    emoji: "🔇",
    title: "YOU HAVE BEEN MUTED",
  },
  UNMUTE: {
    emoji: "🔊",
    title: "YOU HAVE BEEN UNMUTED",
  },
  WELCOME: {
    emoji: "✅",
    title: "WELCOME TO THE LOBBY!",
  },
} as const;

/**
 * Action Types - Emoji indicators for moderation actions
 */
export const ActionEmojis = {
  warning: "⚠️",
  ban: "🚫",
  kick: "👢",
  mute: "🔇",
  unmute: "🔊",
} as const;

/**
 * Field Emojis - Standard indicators for common fields
 */
export const FieldEmojis = {
  user: "👤",
  moderator: "👮",
  announcement_from: "📣",
  message_details: "📄",
  statistics: "📊",
  alias: "✍️",
  timestamp: "🕐",
  help: "📖",
  review: "👁️",
  pinned: "📌",
  reason: "📝",
  duration: "⏱️",
  warnings: "⚠️",
} as const;
