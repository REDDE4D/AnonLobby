"use strict";
/**
 * Quick Moderation Callbacks
 * Interactive moderation flows with user picker, duration selector, and active mutes viewer
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.quickModerationCallbacks = void 0;
exports.getUserPickerSession = getUserPickerSession;
exports.clearUserPickerSession = clearUserPickerSession;
exports.getDurationSelectorSession = getDurationSelectorSession;
exports.clearDurationSelectorSession = clearDurationSelectorSession;
exports.getModerationActionSession = getModerationActionSession;
exports.clearModerationActionSession = clearModerationActionSession;
exports.setModerationActionSession = setModerationActionSession;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const lruCache_1 = require("../../../../utils/lruCache");
const helpers_1 = require("../shared/helpers");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
const db_1 = require("../../../../db");
const settingsManager_1 = require("../../../../utils/settingsManager");
const roleService_1 = require("../../../services/roleService");
exports.quickModerationCallbacks = new grammy_1.Composer();
// Session caches
const userPickerSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
const durationSelectorSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000,
});
const moderationActionSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000,
});
// Start auto-cleanup
userPickerSessions.startAutoCleanup();
durationSelectorSessions.startAutoCleanup();
moderationActionSessions.startAutoCleanup();
/**
 * Export session accessors
 */
function getUserPickerSession(telegramId) {
    return userPickerSessions.get(telegramId);
}
function clearUserPickerSession(telegramId) {
    userPickerSessions.delete(telegramId);
}
function getDurationSelectorSession(telegramId) {
    return durationSelectorSessions.get(telegramId);
}
function clearDurationSelectorSession(telegramId) {
    durationSelectorSessions.delete(telegramId);
}
function getModerationActionSession(telegramId) {
    return moderationActionSessions.get(telegramId);
}
function clearModerationActionSession(telegramId) {
    moderationActionSessions.delete(telegramId);
}
function setModerationActionSession(telegramId, session) {
    moderationActionSessions.set(telegramId, session);
}
/**
 * Moderation Submenu (from /admin)
 * Consolidates quick mod actions, active mutes, and view warnings
 */
exports.quickModerationCallbacks.callbackQuery("admin:moderation", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔧 Admin / ⚡ Moderation\n\n" +
        "Select an action:", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⚡ Quick Mod Actions", "admin:quickmod")
            .row()
            .text("👁️ Active Mutes", "quickmod:activemutes").text("📋 View Warnings", "warnings:list")
            .row()
            .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Quick Moderation Main Menu
 */
exports.quickModerationCallbacks.callbackQuery("admin:quickmod", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const message = `🔧 Admin / ⚡ Moderation / ⚡ Quick Mod\n\n` +
        `Select a moderation action:`;
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⚠️ Warn User", "quickmod:warn").text("🔇 Mute User", "quickmod:mute")
            .row()
            .text("👢 Kick User", "quickmod:kick").text("🚫 Ban User", "quickmod:ban")
            .row()
            .text("👁️ Active Mutes", "quickmod:activemutes")
            .row()
            .text("⬅️ Back", "admin:moderation").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Active Mutes Viewer - Shows all currently muted users
 */
exports.quickModerationCallbacks.callbackQuery(/^quickmod:activemutes(?::refresh)?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    try {
        // Query for active mutes
        const sql = `
      SELECT
        u.id as user_id,
        u.alias,
        u.reputation,
        m.created_at as muted_at,
        m.duration_minutes,
        m.reason,
        m.moderator_user_id,
        mod.alias as moderator_alias
      FROM moderation_actions m
      JOIN users u ON u.id = m.user_id
      LEFT JOIN users mod ON mod.id = m.moderator_user_id
      WHERE m.action = 'mute'
        AND m.unmuted_at IS NULL
        AND (m.duration_minutes IS NULL OR
             m.created_at + (m.duration_minutes || ' minutes')::INTERVAL > NOW())
      ORDER BY m.created_at DESC
      LIMIT 20
    `;
        const mutes = await (0, db_1.queryMany)(sql);
        let message = `🔧 Admin / ⚡ Quick Mod / 👁️ Active Mutes\n\n`;
        if (mutes.length === 0) {
            message += `<i>No users are currently muted.</i>`;
        }
        else {
            message += `Currently muted: <b>${mutes.length}</b> user${mutes.length !== 1 ? "s" : ""}\n`;
            message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
            for (const mute of mutes) {
                // Calculate rank emoji
                const rankEmoji = getRankEmoji(mute.reputation);
                // Format muted time ago
                const mutedAt = new Date(mute.muted_at);
                const mutedAgo = formatTimeAgo(mutedAt);
                // Calculate expiration
                let expiresInfo = "";
                if (mute.duration_minutes) {
                    const expiresAt = new Date(mutedAt.getTime() + mute.duration_minutes * 60 * 1000);
                    const expiresIn = formatTimeRemaining(expiresAt);
                    expiresInfo = ` | Expires: ${expiresIn}`;
                }
                else {
                    expiresInfo = ` | Permanent`;
                }
                message += `${rankEmoji} <b>${(0, telegram_1.escapeHtml)(mute.alias)}</b>\n`;
                message += `  Muted: ${mutedAgo} ago${expiresInfo}\n`;
                message += `  Reason: ${(0, telegram_1.escapeHtml)(mute.reason || "No reason")}\n`;
                message += `  By: ${(0, telegram_1.escapeHtml)(mute.moderator_alias || "System")}\n\n`;
            }
        }
        const keyboard = new grammy_1.InlineKeyboard();
        // Add unmute buttons (up to 10 users)
        if (mutes.length > 0) {
            message += `Select a user to unmute:`;
            const unmuteItems = mutes.slice(0, 10).map((mute, index) => ({
                text: `${index + 1}. ${mute.alias.substring(0, 15)}`,
                data: `quickmod:unmute:${mute.user_id}`,
            }));
            // Arrange unmute buttons in rows of 2
            for (let i = 0; i < unmuteItems.length; i++) {
                keyboard.text(unmuteItems[i].text, unmuteItems[i].data);
                if (i % 2 === 1 || i === unmuteItems.length - 1) {
                    keyboard.row();
                }
            }
        }
        keyboard.text("🔄 Refresh", "quickmod:activemutes:refresh");
        keyboard.row();
        keyboard.text("🔙 Back", "admin:quickmod").text("🔒 Close", "admin_action:close");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Failed to load active mutes", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Unmute user
 */
exports.quickModerationCallbacks.callbackQuery(/^quickmod:unmute:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    try {
        // Get target user info
        const targetUser = await (0, db_1.queryOne)("SELECT alias FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found", true);
            return;
        }
        // Update moderation action to mark as unmuted
        await (0, db_1.query)(`UPDATE moderation_actions
       SET unmuted_at = NOW(), unmuted_by_user_id = $1
       WHERE user_id = $2 AND action = 'mute' AND unmuted_at IS NULL`, [user.id, targetUserId]);
        await (0, auditLog_1.auditAdminAction)(user.alias, `Unmuted User: ${targetUser.alias}`, `User manually unmuted by ${user.alias}`);
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ ${targetUser.alias} has been unmuted`, false);
        // Note: User can manually refresh the active mutes view using the refresh button
    }
    catch (error) {
        logger_1.logger.error("Failed to unmute user", { error, targetUserId });
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Warn User - Start user picker
 */
exports.quickModerationCallbacks.callbackQuery("quickmod:warn", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    // Create user picker session
    userPickerSessions.set(user.telegram_id, {
        action: "warn",
        page: 0,
        sourceCallback: "admin:quickmod",
    });
    await showUserPicker(ctx, "warn", 0);
});
/**
 * Mute User - Start user picker
 */
exports.quickModerationCallbacks.callbackQuery("quickmod:mute", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    userPickerSessions.set(user.telegram_id, {
        action: "mute",
        page: 0,
        sourceCallback: "admin:quickmod",
    });
    await showUserPicker(ctx, "mute", 0);
});
/**
 * Kick User - Start user picker
 */
exports.quickModerationCallbacks.callbackQuery("quickmod:kick", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    userPickerSessions.set(user.telegram_id, {
        action: "kick",
        page: 0,
        sourceCallback: "admin:quickmod",
    });
    await showUserPicker(ctx, "kick", 0);
});
/**
 * Ban User - Start user picker
 */
exports.quickModerationCallbacks.callbackQuery("quickmod:ban", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    userPickerSessions.set(user.telegram_id, {
        action: "ban",
        page: 0,
        sourceCallback: "admin:quickmod",
    });
    await showUserPicker(ctx, "ban", 0);
});
/**
 * User Picker - Pagination handler
 */
exports.quickModerationCallbacks.callbackQuery(/^quickmod:picker:(\w+):(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const action = match[1];
    const page = parseInt(match[2], 10);
    await showUserPicker(ctx, action, page);
});
/**
 * User Selected - Show duration or reason prompt
 */
exports.quickModerationCallbacks.callbackQuery(/^quickmod:select:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const session = userPickerSessions.get(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired. Please start again.", true);
        return;
    }
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    try {
        // Get target user info
        const targetUser = await (0, db_1.queryOne)("SELECT id, alias, role, role_id FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found", true);
            return;
        }
        // Check if moderator can moderate this user (hierarchy-based)
        if (!(0, roleService_1.canModerate)(user, targetUser)) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ You cannot moderate this user (insufficient role hierarchy)", true);
            return;
        }
        // Clear user picker session
        clearUserPickerSession(user.telegram_id);
        // If mute action, show duration selector
        if (session.action === "mute") {
            durationSelectorSessions.set(user.telegram_id, {
                action: "mute",
                targetUserId: targetUser.id,
                targetAlias: targetUser.alias,
                sourceCallback: "admin:quickmod",
            });
            await showDurationSelector(ctx, targetUser);
            return;
        }
        // For warn/kick/ban, go straight to reason prompt
        moderationActionSessions.set(user.telegram_id, {
            action: session.action,
            targetUserId: targetUser.id,
            targetAlias: targetUser.alias,
            awaitingReason: true,
            sourceCallback: "admin:quickmod",
        });
        const actionEmoji = session.action === "warn" ? "⚠️" : session.action === "kick" ? "👢" : "🚫";
        const actionName = session.action.charAt(0).toUpperCase() + session.action.slice(1);
        await (0, helpers_1.safeEditMessageText)(ctx, `🔧 Admin / ⚡ Quick Mod / ${actionEmoji} ${actionName} / 📝 Reason\n\n` +
            `Target: <b>${(0, telegram_1.escapeHtml)(targetUser.alias)}</b>\n\n` +
            `Please reply with the reason for this ${session.action} action.\n\n` +
            `<i>Type your reason below (or /cancel to abort):</i>`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("❌ Cancel", "admin:quickmod"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Failed to process user selection", { error, targetUserId });
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Duration Selector - Show mute duration options
 */
async function showDurationSelector(ctx, targetUser) {
    const muteDurations = settingsManager_1.settingsManager.getMuteDurations();
    let message = `🔧 Admin / ⚡ Quick Mod / 🔇 Mute / ⏱️ Duration\n\n` +
        `Muting: <b>${(0, telegram_1.escapeHtml)(targetUser.alias)}</b>\n\n` +
        `Select mute duration:\n\n`;
    const keyboard = new grammy_1.InlineKeyboard();
    // Preset durations
    muteDurations.forEach((duration) => {
        const minutes = parseInt(duration, 10);
        let label = "";
        if (minutes < 60) {
            label = `${minutes}m`;
        }
        else if (minutes < 1440) {
            label = `${minutes / 60}h`;
        }
        else {
            label = `${minutes / 1440}d`;
        }
        keyboard.text(label, `quickmod:duration:${minutes}`).row();
    });
    // Add permanent and custom options
    keyboard.text("♾️ Permanent", "quickmod:duration:permanent").row();
    keyboard.text("⏱️ Custom Duration", "quickmod:duration:custom").row();
    keyboard.text("❌ Cancel", "admin:quickmod");
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
}
/**
 * Duration Selected - Prompt for reason
 */
exports.quickModerationCallbacks.callbackQuery(/^quickmod:duration:(permanent|custom|\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const session = durationSelectorSessions.get(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired. Please start again.", true);
        return;
    }
    const match = ctx.match;
    const durationStr = match[1];
    if (durationStr === "custom") {
        // Prompt for custom duration
        await (0, helpers_1.safeEditMessageText)(ctx, `🔇 <b>Mute ${(0, telegram_1.escapeHtml)(session.targetAlias)}</b>\n\n` +
            `Please enter custom duration in minutes:\n\n` +
            `<i>Example: 120 (for 2 hours)</i>`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("❌ Cancel", "admin:quickmod"),
        });
        durationSelectorSessions.set(user.telegram_id, {
            ...session,
            awaitingCustomInput: true,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    const duration = durationStr === "permanent" ? null : parseInt(durationStr, 10);
    // Clear duration selector session
    clearDurationSelectorSession(user.telegram_id);
    // Create moderation action session
    moderationActionSessions.set(user.telegram_id, {
        action: "mute",
        targetUserId: session.targetUserId,
        targetAlias: session.targetAlias,
        duration: duration ?? undefined,
        awaitingReason: true,
        sourceCallback: "admin:quickmod",
    });
    const durationText = duration ? `${duration} minutes` : "permanent";
    await (0, helpers_1.safeEditMessageText)(ctx, `🔧 Admin / ⚡ Quick Mod / 🔇 Mute / 📝 Reason\n\n` +
        `Target: <b>${(0, telegram_1.escapeHtml)(session.targetAlias)}</b>\n` +
        `Duration: <b>${durationText}</b>\n\n` +
        `Please reply with the reason for this mute.\n\n` +
        `<i>Type your reason below (or /cancel to abort):</i>`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("❌ Cancel", "admin:quickmod"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Show User Picker
 */
async function showUserPicker(ctx, action, page) {
    const USERS_PER_PAGE = 10;
    const offset = page * USERS_PER_PAGE;
    try {
        // Get active users (exclude banned and archived, ordered by last active).
        // Keep broader scope than /members (includes unapproved users so mods can
        // still act on them), but the SELECT and COUNT must apply the same filters
        // so pagination totals stay honest.
        const sql = `
      SELECT id, alias, reputation, last_active_at
      FROM users
      WHERE alias IS NOT NULL
        AND is_banned = false
        AND is_archived = FALSE
      ORDER BY last_active_at DESC NULLS LAST
      LIMIT $1 OFFSET $2
    `;
        const users = await (0, db_1.queryMany)(sql, [USERS_PER_PAGE, offset]);
        // Get total count (must match the SELECT filters exactly)
        const countResult = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM users WHERE alias IS NOT NULL AND is_banned = false AND is_archived = FALSE");
        const totalUsers = countResult?.count || 0;
        const totalPages = Math.ceil(totalUsers / USERS_PER_PAGE);
        const actionEmoji = action === "warn" ? "⚠️" : action === "mute" ? "🔇" : action === "kick" ? "👢" : "🚫";
        const actionName = action.charAt(0).toUpperCase() + action.slice(1);
        let message = `🔧 Admin / ⚡ Quick Mod / ${actionEmoji} ${actionName}\n\n` +
            `Select a user to ${action}:\n\n` +
            `Page ${page + 1} of ${totalPages}\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
        const keyboard = new grammy_1.InlineKeyboard();
        if (users.length === 0) {
            message += `<i>No users found.</i>`;
        }
        else {
            users.forEach((user, index) => {
                const rankEmoji = getRankEmoji(user.reputation);
                keyboard.text(`${index + 1}. ${rankEmoji} ${user.alias.substring(0, 20)}`, `quickmod:select:${user.id}`).row();
            });
        }
        // Pagination buttons
        if (page > 0) {
            keyboard.text("⬅️ Prev", `quickmod:picker:${action}:${page - 1}`);
        }
        if (page < totalPages - 1) {
            keyboard.text("➡️ Next", `quickmod:picker:${action}:${page + 1}`);
        }
        if (page > 0 || page < totalPages - 1) {
            keyboard.row();
        }
        keyboard.text("🔙 Back", "admin:quickmod").text("🔒 Close", "admin_action:close");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Failed to show user picker", { error, action, page });
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
}
/**
 * Helper: Get rank emoji from reputation
 */
function getRankEmoji(reputation) {
    if (reputation >= 1000)
        return "💎";
    if (reputation >= 500)
        return "🏆";
    if (reputation >= 200)
        return "🥇";
    if (reputation >= 50)
        return "🥈";
    return "🥉";
}
/**
 * Helper: Format time ago
 */
function formatTimeAgo(date) {
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    if (diffMins < 1)
        return "< 1 min";
    if (diffMins < 60)
        return `${diffMins} min`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24)
        return `${diffHours}h`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays}d`;
}
/**
 * Helper: Format time remaining
 */
function formatTimeRemaining(date) {
    const now = new Date();
    const diffMs = date.getTime() - now.getTime();
    if (diffMs <= 0)
        return "expired";
    const diffMins = Math.floor(diffMs / (1000 * 60));
    if (diffMins < 1)
        return "< 1 min";
    if (diffMins < 60)
        return `in ${diffMins} min`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24)
        return `in ${diffHours}h`;
    const diffDays = Math.floor(diffHours / 24);
    return `in ${diffDays}d`;
}
