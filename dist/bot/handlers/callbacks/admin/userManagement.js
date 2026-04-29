"use strict";
/**
 * User Management Callbacks
 * Interactive flows for promoting, whitelisting, and managing users
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.userManagementCallbacks = void 0;
exports.getUserManagementSession = getUserManagementSession;
exports.clearUserManagementSession = clearUserManagementSession;
exports.setUserManagementSession = setUserManagementSession;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const lruCache_1 = require("../../../../utils/lruCache");
const helpers_1 = require("../shared/helpers");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
const db_1 = require("../../../../db");
const rankService_1 = require("../../../services/rankService");
const user_1 = require("../../../services/user");
const roleService_1 = require("../../../services/roleService");
exports.userManagementCallbacks = new grammy_1.Composer();
const userManagementSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
userManagementSessions.startAutoCleanup();
/**
 * Export session accessors for external use (text handler)
 */
function getUserManagementSession(telegramId) {
    return userManagementSessions.get(telegramId);
}
function clearUserManagementSession(telegramId) {
    userManagementSessions.delete(telegramId);
}
function setUserManagementSession(telegramId, session) {
    userManagementSessions.set(telegramId, session);
}
/**
 * User Management Main Menu
 */
exports.userManagementCallbacks.callbackQuery("admin_action:users", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔧 Admin / 👥 User Management\n\n" +
        "Select an action:\n\n" +
        "• <b>Promote User</b> - Change user role (user/mod/admin)\n" +
        "• <b>Whitelist User</b> - Bypass quotas\n" +
        "• <b>Unwhitelist User</b> - Remove from whitelist\n" +
        "• <b>View Members</b> - Browse all lobby members\n" +
        "• <b>Check Blocked</b> - Find blocked/deleted/deactivated users", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("👑 Promote User", "usermgmt:promote:pick").text("✅ Whitelist", "usermgmt:whitelist:pick")
            .row()
            .text("❌ Unwhitelist", "usermgmt:unwhitelist:pick")
            .row()
            .text("👥 View Members", "admin_action:members").text("🔍 Check Blocked", "admin_action:checkblocked")
            .row()
            .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * User Picker for Promote Action
 */
exports.userManagementCallbacks.callbackQuery(/^usermgmt:promote:pick(?::(\d+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    const page = match[1] ? parseInt(match[1], 10) : 0;
    // Create or update session
    const session = {
        action: "promote",
        page,
    };
    setUserManagementSession(user.telegram_id, session);
    await showUserPicker(ctx, session, "👑 Select user to promote:");
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * User Picker for Whitelist Action
 */
exports.userManagementCallbacks.callbackQuery(/^usermgmt:whitelist:pick(?::(\d+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const page = match[1] ? parseInt(match[1], 10) : 0;
    const session = {
        action: "whitelist",
        page,
    };
    setUserManagementSession(user.telegram_id, session);
    await showUserPicker(ctx, session, "✅ Select user to whitelist:");
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * User Picker for Unwhitelist Action
 */
exports.userManagementCallbacks.callbackQuery(/^usermgmt:unwhitelist:pick(?::(\d+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const page = match[1] ? parseInt(match[1], 10) : 0;
    const session = {
        action: "unwhitelist",
        page,
    };
    setUserManagementSession(user.telegram_id, session);
    // Show only whitelisted users
    await showWhitelistedUsers(ctx, session);
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * User Selection Handler
 */
exports.userManagementCallbacks.callbackQuery(/^usermgmt:select:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    const session = getUserManagementSession(user.telegram_id);
    if (!session) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    // Get target user info
    const targetUser = await (0, db_1.queryOne)("SELECT id, alias, role, role_id, reputation, is_whitelisted FROM users WHERE id = $1", [targetUserId]);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
        return;
    }
    session.selectedUserId = targetUserId;
    session.selectedAlias = targetUser.alias;
    setUserManagementSession(user.telegram_id, session);
    if (session.action === "promote") {
        // Show role selector
        await showRoleSelector(ctx, targetUser);
    }
    else if (session.action === "whitelist") {
        // Confirm whitelist
        await showWhitelistConfirm(ctx, targetUser);
    }
    else if (session.action === "unwhitelist") {
        // Confirm unwhitelist
        await showUnwhitelistConfirm(ctx, targetUser);
    }
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Role Selector for Promote
 */
async function showRoleSelector(ctx, targetUser) {
    const rankEmoji = (0, rankService_1.getRankEmoji)(targetUser.reputation || 0);
    const currentRoleEmoji = targetUser.role === "admin" ? "👑" : targetUser.role === "mod" ? "🛡️" : "👤";
    await (0, helpers_1.safeEditMessageText)(ctx, `🔧 Admin / 👥 User Mgmt / 👑 Promote\n\n` +
        `<b>User:</b> ${rankEmoji} ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n` +
        `<b>Current role:</b> ${currentRoleEmoji} ${targetUser.role}\n\n` +
        `Select new role:`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("👤 User", `usermgmt:promote:role:user:${targetUser.id}`)
            .text("🛡️ Mod", `usermgmt:promote:role:mod:${targetUser.id}`)
            .row()
            .text("👑 Admin", `usermgmt:promote:role:admin:${targetUser.id}`)
            .row()
            .text("« Back", "usermgmt:promote:pick")
            .text("🔒 Cancel", "admin_action:users"),
    });
}
/**
 * Execute Promote Action
 */
exports.userManagementCallbacks.callbackQuery(/^usermgmt:promote:role:(user|mod|admin):(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    const newRole = match[1];
    const targetUserId = parseInt(match[2], 10);
    const session = getUserManagementSession(user.telegram_id);
    if (!session || session.selectedUserId !== targetUserId) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Session expired");
        return;
    }
    try {
        const targetUser = await (0, db_1.queryOne)("SELECT alias, role, role_id, telegram_id FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        // Look up the role_id for the new role name
        const newRoleObj = roleService_1.roleCache.getByName(newRole);
        const newRoleId = newRoleObj?.id;
        // Dual-write: update both role (legacy enum) and role_id (new FK)
        if (newRoleId) {
            await (0, db_1.query)("UPDATE users SET role = $1, role_id = $3 WHERE id = $2", [newRole, targetUserId, newRoleId]);
        }
        else {
            await (0, db_1.query)("UPDATE users SET role = $1 WHERE id = $2", [newRole, targetUserId]);
        }
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias, `Promoted ${(0, telegram_1.escapeHtml)(targetUser.alias)} to ${newRole}`, `Previous role: ${targetUser.role}`);
        // Clear session
        clearUserManagementSession(user.telegram_id);
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Promotion Successful</b>\n\n` +
            `${(0, telegram_1.escapeHtml)(targetUser.alias)} has been promoted to <b>${newRole}</b>.`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `Promoted to ${newRole}`);
        // Sync lobby topics if promoted to mod+ (admin-only topics now visible)
        if (newRoleObj && newRoleObj.hierarchy_level >= 50) {
            try {
                const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                if (settingsManager.getTopicsEnabled()) {
                    const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                    await topicService.syncAllTopicsForUser(ctx.api, targetUser.telegram_id, targetUserId, true, targetUser.is_whitelisted);
                    logger_1.logger.info(`Synced lobby topics for promoted user ${targetUserId} (role: ${newRole})`);
                }
            }
            catch (topicError) {
                logger_1.logger.error("Failed to sync topics after callback role change", {
                    userId: targetUserId,
                    error: topicError instanceof Error ? topicError.message : topicError,
                });
            }
        }
    }
    catch (error) {
        logger_1.logger.error("Error promoting user", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error promoting user");
    }
});
/**
 * Show Whitelist Confirmation
 */
async function showWhitelistConfirm(ctx, targetUser) {
    const rankEmoji = (0, rankService_1.getRankEmoji)(targetUser.reputation || 0);
    await (0, helpers_1.safeEditMessageText)(ctx, `🔧 Admin / 👥 User Mgmt / ✅ Whitelist\n\n` +
        `<b>User:</b> ${rankEmoji} ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n` +
        `<b>Current status:</b> ${targetUser.is_whitelisted ? "✅ Whitelisted" : "⚪ Not whitelisted"}\n\n` +
        `Whitelisted users bypass all quota requirements.\n\n` +
        `Confirm whitelist?`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Confirm", `usermgmt:whitelist:confirm:${targetUser.id}`)
            .row()
            .text("« Back", "usermgmt:whitelist:pick")
            .text("🔒 Cancel", "admin_action:users"),
    });
}
/**
 * Execute Whitelist Action
 */
exports.userManagementCallbacks.callbackQuery(/^usermgmt:whitelist:confirm:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    try {
        const targetUser = await (0, db_1.queryOne)("SELECT alias, is_whitelisted FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        if (targetUser.is_whitelisted) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ Already whitelisted");
            return;
        }
        // Whitelist user
        await (0, db_1.query)("UPDATE users SET is_whitelisted = true WHERE id = $1", [targetUserId]);
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias, `Whitelisted ${(0, telegram_1.escapeHtml)(targetUser.alias)}`);
        // Clear session
        clearUserManagementSession(user.telegram_id);
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Whitelist Successful</b>\n\n` +
            `${(0, telegram_1.escapeHtml)(targetUser.alias)} has been whitelisted.`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Whitelisted");
    }
    catch (error) {
        logger_1.logger.error("Error whitelisting user", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error whitelisting user");
    }
});
/**
 * Show Unwhitelist Confirmation
 */
async function showUnwhitelistConfirm(ctx, targetUser) {
    const rankEmoji = (0, rankService_1.getRankEmoji)(targetUser.reputation || 0);
    await (0, helpers_1.safeEditMessageText)(ctx, `🔧 Admin / 👥 User Mgmt / ❌ Unwhitelist\n\n` +
        `<b>User:</b> ${rankEmoji} ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n\n` +
        `User will be subject to quota requirements again.\n\n` +
        `Confirm unwhitelist?`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Confirm", `usermgmt:unwhitelist:confirm:${targetUser.id}`)
            .row()
            .text("« Back", "usermgmt:unwhitelist:pick")
            .text("🔒 Cancel", "admin_action:users"),
    });
}
/**
 * Execute Unwhitelist Action
 */
exports.userManagementCallbacks.callbackQuery(/^usermgmt:unwhitelist:confirm:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    try {
        const targetUser = await (0, db_1.queryOne)("SELECT alias, is_whitelisted FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found");
            return;
        }
        if (!targetUser.is_whitelisted) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ Already not whitelisted");
            return;
        }
        // Unwhitelist user
        await (0, db_1.query)("UPDATE users SET is_whitelisted = false WHERE id = $1", [targetUserId]);
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias, `Unwhitelisted ${(0, telegram_1.escapeHtml)(targetUser.alias)}`);
        // Clear session
        clearUserManagementSession(user.telegram_id);
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Unwhitelist Successful</b>\n\n` +
            `${(0, telegram_1.escapeHtml)(targetUser.alias)} has been removed from whitelist.`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Unwhitelisted");
    }
    catch (error) {
        logger_1.logger.error("Error unwhitelisting user", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error unwhitelisting user");
    }
});
/**
 * Helper: Show User Picker
 */
async function showUserPicker(ctx, session, title) {
    const pageSize = 10;
    const offset = session.page * pageSize;
    // Use the canonical "active members" definition so this picker stays in sync
    // with the /members active tab. Excludes banned, archived, pending/rejected
    // approval, and unapproved users.
    const users = await (0, user_1.getActiveMembersPage)(pageSize, offset);
    const total = await (0, user_1.getActiveMembersCount)();
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = session.page + 1;
    let message = `${title}\n\n`;
    message += `<b>Page ${currentPage} of ${totalPages}</b> (${total} users)\n\n`;
    const keyboard = new grammy_1.InlineKeyboard();
    for (const u of users) {
        const rankEmoji = (0, rankService_1.getRankEmoji)(u.reputation || 0);
        const roleEmoji = u.role === "admin" ? "👑" : u.role === "mod" ? "🛡️" : "👤";
        keyboard.text(`${rankEmoji} ${u.alias} ${roleEmoji}`, `usermgmt:select:${u.id}`).row();
    }
    // Pagination buttons
    if (session.page > 0) {
        keyboard.text("⬅️ Prev", `usermgmt:${session.action}:pick:${session.page - 1}`);
    }
    if (currentPage < totalPages) {
        keyboard.text("Next ➡️", `usermgmt:${session.action}:pick:${session.page + 1}`);
    }
    if (session.page > 0 || currentPage < totalPages) {
        keyboard.row();
    }
    keyboard.text("« Back", "admin_action:users")
        .text("🔒 Cancel", "admin_action:close");
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
}
/**
 * Helper: Show Whitelisted Users
 */
async function showWhitelistedUsers(ctx, session) {
    const pageSize = 10;
    const offset = session.page * pageSize;
    // Get whitelisted users only
    const users = await (0, db_1.queryMany)(`SELECT id, alias, role, reputation
     FROM users
     WHERE is_whitelisted = true
       AND alias IS NOT NULL
     ORDER BY alias ASC
     LIMIT $1 OFFSET $2`, [pageSize, offset]);
    const totalCount = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM users WHERE is_whitelisted = true AND alias IS NOT NULL AND is_archived = FALSE`);
    const total = totalCount?.count || 0;
    const totalPages = Math.ceil(total / pageSize);
    const currentPage = session.page + 1;
    let message = `❌ <b>Select user to unwhitelist:</b>\n\n`;
    message += `<b>Page ${currentPage} of ${totalPages}</b> (${total} whitelisted)\n\n`;
    if (users.length === 0) {
        message += `<i>No whitelisted users found.</i>`;
    }
    const keyboard = new grammy_1.InlineKeyboard();
    for (const u of users) {
        const rankEmoji = (0, rankService_1.getRankEmoji)(u.reputation || 0);
        const roleEmoji = u.role === "admin" ? "👑" : u.role === "mod" ? "🛡️" : "👤";
        keyboard.text(`${rankEmoji} ${u.alias} ${roleEmoji}`, `usermgmt:select:${u.id}`).row();
    }
    // Pagination buttons
    if (session.page > 0) {
        keyboard.text("⬅️ Prev", `usermgmt:unwhitelist:pick:${session.page - 1}`);
    }
    if (currentPage < totalPages) {
        keyboard.text("Next ➡️", `usermgmt:unwhitelist:pick:${session.page + 1}`);
    }
    if (session.page > 0 || currentPage < totalPages) {
        keyboard.row();
    }
    keyboard.text("« Back", "admin_action:users")
        .text("🔒 Cancel", "admin_action:close");
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
}
/**
 * View Members - shows statistics and /members command info
 */
exports.userManagementCallbacks.callbackQuery("admin_action:members", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "Loading members...");
    // Get member counts for display
    const activeCount = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM users WHERE joined_at IS NOT NULL AND is_banned = false AND is_archived = FALSE");
    const inactiveCount = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM users WHERE joined_at IS NULL AND is_archived = FALSE");
    const bannedCount = await (0, user_1.getTotalBannedCount)();
    await (0, helpers_1.safeEditMessageText)(ctx, `👥 <b>Member Management</b>\n\n` +
        `<b>Member Statistics:</b>\n` +
        `• Active members: ${activeCount?.count || 0}\n` +
        `• Inactive members: ${inactiveCount?.count || 0}\n` +
        `• Banned members: ${bannedCount}\n\n` +
        `To view the full interactive member list with search and pagination, use:\n` +
        `<code>/members</code>`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⬅️ Back", "admin_action:users")
            .text("❌ Close", "admin_action:close"),
    });
});
/**
 * Check Blocked Users - enqueue background scan for blocked/deleted/deactivated users
 */
exports.userManagementCallbacks.callbackQuery("admin_action:checkblocked", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "checkBlocked",
            createdAt: Date.now(),
        });
        if (result.success) {
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Check Blocked Users - Queued</b>\n\n` +
                `The scan is processing in the background.\n` +
                `You will receive the results shortly.\n\n` +
                `Job ID: <code>${result.jobId}</code>`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("⬅️ Back", "admin_action:users")
                    .text("❌ Close", "admin_action:close"),
            });
            await (0, helpers_1.safeAnswerCallback)(ctx, "Scan queued...");
            logger_1.logger.info(`Admin ${user.alias} queued checkBlocked from inline menu`, {
                jobId: result.jobId,
            });
        }
        else {
            throw new Error(result.error || "Failed to enqueue job");
        }
    }
    catch (error) {
        logger_1.logger.error("Error enqueueing checkBlocked job from inline menu", { error });
        await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Failed to Queue Scan</b>\n\n` +
            `An error occurred. Check the logs for details.`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Failed to queue scan", true);
    }
});
