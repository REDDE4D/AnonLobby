// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram inline keyboard builders.
 *
 * These functions create grammY InlineKeyboard instances used across the bot
 * for moderation actions, approvals, and inline-suggestion UI.
 */

import { InlineKeyboard } from "grammy";
import { roleCache } from "../../bot/services/roleService";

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
