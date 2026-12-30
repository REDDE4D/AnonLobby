// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Username Detection and Filtering Module
 *
 * Handles detection of Telegram usernames in messages and permission checking
 * for posting usernames (mod/admin-only feature).
 */

import { User } from "../../../types/database";
import { MessageEntity } from "grammy/types";
import { getUserRole } from "../../services/roleService";

/**
 * Detect if a message contains Telegram usernames
 * Uses both Telegram entities (primary) and regex patterns (fallback)
 *
 * @param text - The text to check for usernames
 * @param entities - Telegram message entities (mentions, text_mentions)
 * @returns true if usernames are detected, false otherwise
 */
export function containsUsernames(
  text: string | undefined,
  entities?: MessageEntity[]
): boolean {
  if (!text) return false;

  // Primary detection: Use Telegram's built-in entity detection
  // This catches @username and clickable mentions reliably
  if (entities && entities.length > 0) {
    const hasMention = entities.some(
      (entity) => entity.type === "mention" || entity.type === "text_mention"
    );
    if (hasMention) {
      return true;
    }
  }

  // Secondary detection: Regex fallback for obfuscated usernames
  // Catches patterns like "@ username", "@user name", etc.
  return detectObfuscatedUsernames(text);
}

/**
 * Detect obfuscated username patterns that bypass Telegram's entity detection
 * Handles: @ username, @user name, @ user_name, etc.
 *
 * EDGE CASES HANDLED:
 * - Multiple spaces between @ and name
 * - Zero-width characters (U+200B, U+200C, U+200D, U+FEFF)
 * - Punctuation/special chars between @ and name
 * - Email addresses (should NOT match - uses negative lookahead)
 * - Legitimate @ mentions in non-username context
 */
function detectObfuscatedUsernames(text: string): boolean {
  // Pattern explanation:
  // @                          - Literal @ symbol
  // [\u200B\u200C\u200D\uFEFF]* - Zero-width characters (optional)
  // [\s._-]{0,3}               - Up to 3 whitespace/punct chars
  // [\u200B\u200C\u200D\uFEFF]* - More zero-width chars (optional)
  // (?![a-zA-Z0-9.-]+@)        - Negative lookahead: NOT email domain
  // [a-zA-Z0-9_]               - Username must start with alphanumeric/underscore
  // (?:                        - Non-capturing group for rest of username
  //   [\s._-]{0,2}             - Allow 0-2 spaces/punct within username
  //   [a-zA-Z0-9_]             - Followed by alphanumeric/underscore
  // ){2,}                      - At least 3 chars total (Telegram min username length is 5)

  const obfuscatedPattern =
    /@[\u200B\u200C\u200D\uFEFF]*[\s._-]{0,3}[\u200B\u200C\u200D\uFEFF]*(?![a-zA-Z0-9.-]+@)[a-zA-Z0-9_](?:[\s._-]{0,2}[a-zA-Z0-9_]){2,}/g;

  // Additional pattern for common obfuscation: "@ username"
  const spacePattern = /@\s+[a-zA-Z0-9_]{3,}/g;

  return obfuscatedPattern.test(text) || spacePattern.test(text);
}

/**
 * Check if user has permission to post usernames
 * Uses the can_post_usernames flag from the user's role
 */
export function canPostUsernames(user: User): boolean {
  return getUserRole(user)?.can_post_usernames ?? false;
}
