"use strict";
/**
 * Telegram inline keyboard builders.
 *
 * These functions create grammY InlineKeyboard instances used across the bot
 * for moderation actions, approvals, and inline-suggestion UI.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createUserInfoKeyboard = createUserInfoKeyboard;
exports.createMemberListKeyboard = createMemberListKeyboard;
exports.createBlockKeyboard = createBlockKeyboard;
exports.createFlagKeyboard = createFlagKeyboard;
exports.createApprovalKeyboard = createApprovalKeyboard;
exports.createDidYouMeanKeyboard = createDidYouMeanKeyboard;
const grammy_1 = require("grammy");
const roleService_1 = require("../../bot/services/roleService");
/**
 * Create inline keyboard for user info with moderation actions
 * @param userId - User ID (not alias) to use in callback data for security
 * @param isBlocked - Whether the user is blocked
 * @param showBackButton - Whether to show back button
 * @param backPage - Page number to return to
 * @param currentTab - Current tab name
 */
function createUserInfoKeyboard(userId, isBlocked = false, showBackButton = false, backPage, currentTab = "active", alias) {
    const keyboard = new grammy_1.InlineKeyboard()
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
function createMemberListKeyboard(members, page, totalPages, currentTab = "active") {
    const keyboard = new grammy_1.InlineKeyboard();
    // Show 10 members per page, 1 per row
    const startIdx = page * 10;
    const endIdx = Math.min(startIdx + 10, members.length);
    for (let i = startIdx; i < endIdx; i++) {
        const member = members[i];
        let displayAlias = member.alias;
        // Add role suffix from roleCache
        if (member.role_id !== undefined) {
            const memberRole = roleService_1.roleCache.getById(member.role_id);
            if (memberRole?.display_tag) {
                const emojiPrefix = memberRole.emoji ? `${memberRole.emoji} ` : "";
                displayAlias += ` - ${emojiPrefix}${memberRole.display_tag}`;
            }
            else if (member.is_whitelisted) {
                displayAlias += " - VIP";
            }
        }
        else if (member.is_whitelisted) {
            displayAlias += " - VIP";
        }
        keyboard.text(`👤 ${displayAlias}`, `userinfo_from_list:${member.id}:${page}:${currentTab}`).row();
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
function createBlockKeyboard(userId, isBlocked) {
    return new grammy_1.InlineKeyboard()
        .text(isBlocked ? "✅ Unblock" : "🚷 Block", `block:${userId}`);
}
/**
 * Create inline keyboard for flagging
 */
function createFlagKeyboard() {
    return new grammy_1.InlineKeyboard()
        .text("🚩 Flag Content", "flag");
}
/**
 * Create approval keyboard for admin group
 */
function createApprovalKeyboard(userId, approvalId) {
    return new grammy_1.InlineKeyboard()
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
function createDidYouMeanKeyboard(suggestions, command, additionalArgs) {
    if (suggestions.length === 0) {
        return null;
    }
    // Limit to 5 suggestions to avoid too many buttons
    const limitedSuggestions = suggestions.slice(0, 5);
    const keyboard = new grammy_1.InlineKeyboard();
    // Create buttons in pairs (2 columns)
    for (let i = 0; i < limitedSuggestions.length; i += 2) {
        // Add first button in row
        const alias1 = limitedSuggestions[i];
        const args1 = additionalArgs ? `:${additionalArgs}` : "";
        keyboard.text(alias1.length > 20 ? alias1.substring(0, 20) + "..." : alias1, `didyoumean:${command}:${alias1}${args1}`);
        // Add second button if exists
        if (i + 1 < limitedSuggestions.length) {
            const alias2 = limitedSuggestions[i + 1];
            const args2 = additionalArgs ? `:${additionalArgs}` : "";
            keyboard.text(alias2.length > 20 ? alias2.substring(0, 20) + "..." : alias2, `didyoumean:${command}:${alias2}${args2}`);
        }
        keyboard.row();
    }
    // Add cancel button
    keyboard.text("❌ Cancel", "didyoumean:cancel");
    return keyboard;
}
