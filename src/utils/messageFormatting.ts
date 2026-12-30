// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Message Formatting Utilities
 *
 * Helper functions for formatting messages, quotes, and content previews
 */

import { MessageType } from "../types/database";

/**
 * Information about a message being quoted in a reply fallback
 */
export interface QuotedMessageInfo {
  senderAlias: string;
  senderRankEmoji: string;
  messageType: MessageType;
  content?: string; // Caption or text content
}

/**
 * Parsed header from a relayed message
 * Format: "[emoji] Alias\n\n[content]"
 */
export interface ParsedRelayedMessageHeader {
  emoji: string;
  alias: string;
  content: string;
}

/**
 * Truncate text to a maximum length, adding ellipsis if truncated
 */
export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) {
    return text;
  }
  return text.substring(0, maxLength - 3) + "...";
}

/**
 * Capitalize first letter of a string
 */
export function capitalize(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Format a quoted message for fallback when reply chain cannot be established
 *
 * Returns formatted HTML text that can be prepended to a message caption/text
 *
 * Example output:
 * ```
 * 📝 <b>Replying to [Bronze] Alice:</b>
 * > "Original message content..."
 *
 * ```
 */
export function formatQuotedMessage(quoted: QuotedMessageInfo): string {
  // Prepare content preview
  let contentPreview = "";
  if (quoted.content && quoted.content.trim()) {
    // Truncate long content
    contentPreview = truncate(quoted.content.trim(), 100);
  } else {
    // No content - show media type label
    const mediaLabel =
      quoted.messageType !== "text"
        ? `[${capitalize(quoted.messageType)}] `
        : "";
    contentPreview = `${mediaLabel}(content)`;
  }

  // Use expandable blockquote (Bot API 7.4+) for a cleaner collapsed quote
  return (
    `<blockquote expandable>` +
    `📝 <b>Replying to ${quoted.senderRankEmoji} ${quoted.senderAlias}:</b>\n` +
    `${contentPreview}` +
    `</blockquote>\n`
  );
}

/**
 * Parse a relayed message header to extract rank emoji, alias, and content
 *
 * Relayed messages have format: "[emoji] Alias\n\n[content]"
 * This function attempts to extract these components from the message text
 *
 * Returns parsed components, or defaults if parsing fails
 */
export function parseRelayedMessageHeader(
  messageText: string
): ParsedRelayedMessageHeader {
  const lines = messageText.split("\n");

  // Default values if parsing fails
  const result: ParsedRelayedMessageHeader = {
    emoji: "",
    alias: "Unknown",
    content: messageText,
  };

  if (lines.length === 0) {
    return result;
  }

  // First line should be: "[emoji] Alias"
  const headerLine = lines[0];

  // Try to extract emoji and alias
  // Emojis are typically 1-2 characters, followed by space and alias
  const headerMatch = headerLine.match(/^([\uD800-\uDBFF][\uDC00-\uDFFF]|\S+)\s+(.+)$/);

  if (headerMatch) {
    result.emoji = headerMatch[1];
    result.alias = headerMatch[2];

    // Content is everything after the first empty line
    // Format: "emoji alias\n\ncontent"
    const emptyLineIndex = lines.findIndex((line) => line.trim() === "");
    if (emptyLineIndex !== -1 && emptyLineIndex < lines.length - 1) {
      result.content = lines.slice(emptyLineIndex + 1).join("\n");
    } else {
      result.content = ""; // No content after header
    }
  }

  return result;
}

/**
 * Strip role suffix from a parsed alias.
 * Relayed messages display: "emoji Alias | [RoleTag]" or "emoji Alias | RoleTag"
 * After Telegram strips HTML, the alias portion may include " | [VIP]", " | Admin", etc.
 *
 * Examples: "Alice | [VIP]" -> "Alice", "Alice | Admin" -> "Alice", "Alice" -> "Alice"
 */
export function stripRoleSuffix(alias: string): string {
  return alias.replace(/\s+\|\s+.*$/, "").trim();
}
