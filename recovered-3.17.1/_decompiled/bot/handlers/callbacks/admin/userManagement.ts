// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

/**
 * User Management Callbacks
 * Interactive flows for promoting, whitelisting, and managing users
 */
import * as grammy from "grammy";
import * as logger from "../../../../utils/logger";
import * as lruCache from "../../../../utils/lruCache";
import * as helpers from "../shared/helpers";
import * as auditLog from "../../../../utils/auditLog";
import * as telegram from "../../../../utils/telegram";
import * as db from "../../../../db";
import * as rankService from "../../../services/rankService";
import * as user from "../../../services/user";
import * as roleService from "../../../services/roleService";
export const userManagementCallbacks = new grammy.Composer();
const userManagementSessions = new lruCache.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
userManagementSessions.startAutoCleanup();
/**
 * Export session accessors for external use (text handler)
 */
export function getUserManagementSession(telegramId) {
    return userManagementSessions.get(telegramId);
}
export function clearUserManagementSession(telegramId) {
    userManagementSessions.delete(telegramId);
}
export function setUserManagementSession(telegramId, session) {
    userManagementSessions.set(telegramId, session);
}
/**
 * User Management Main Menu
 */
userManagementCallbacks.callbackQuery("admin_action:users", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    await helpers.safeEditMessageText(ctx, "🔧 Admin / 👥 User Management\n\n" +
        "Select an action:\n\n" +
        "• <b>Promote User</b> - Change user role (user/mod/admin)\n" +
        "• <b>Whitelist User</b> - Bypass quotas\n" +
        "• <b>Unwhitelist User</b> - Remove from whitelist\n" +
        "• <b>View Members</b> - Browse all lobby members\n" +
        "• <b>Check Blocked</b> - Find blocked/deleted/deactivated users", {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("👑 Promote User", "usermgmt:promote:pick").text("✅ Whitelist", "usermgmt:whitelist:pick")
            .row()
            .text("❌ Unwhitelist", "usermgmt:unwhitelist:pick")
            .row()
            .text("👥 View Members", "admin_action:members").text("🔍 Check Blocked", "admin_action:checkblocked")
            .row()
            .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    });
    await helpers.safeAnswerCallback(ctx);
});
/**
 * User Picker for Promote Action
 */
userManagementCallbacks.callbackQuery(/^usermgmt:promote:pick(?::(\d+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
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
    await helpers.safeAnswerCallback(ctx);
});
/**
 * User Picker for Whitelist Action
 */
userManagementCallbacks.callbackQuery(/^usermgmt:whitelist:pick(?::(\d+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasModerationPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Moderator/Admin only");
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
    await helpers.safeAnswerCallback(ctx);
});
/**
 * User Picker for Unwhitelist Action
 */
userManagementCallbacks.callbackQuery(/^usermgmt:unwhitelist:pick(?::(\d+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasModerationPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Moderator/Admin only");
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
    await helpers.safeAnswerCallback(ctx);
});
/**
 * User Selection Handler
 */
userManagementCallbacks.callbackQuery(/^usermgmt:select:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    const session = getUserManagementSession(user.telegram_id);
    if (!session) {
        await helpers.safeAnswerCallback(ctx, "❌ Session expired");
        return;
    }
    // Get target user info
    const targetUser = await db.queryOne("SELECT id, alias, role, role_id, reputation, is_whitelisted FROM users WHERE id = $1", [targetUserId]);
    if (!targetUser) {
        await helpers.safeAnswerCallback(ctx, "❌ User not found");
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
    await helpers.safeAnswerCallback(ctx);
});
/**
 * Role Selector for Promote
 */
async function showRoleSelector(ctx, targetUser) {
    const rankEmoji = rankService.getRankEmoji(targetUser.reputation || 0);
    const currentRoleEmoji = targetUser.role === "admin" ? "👑" : targetUser.role === "mod" ? "🛡️" : "👤";
    await helpers.safeEditMessageText(ctx, `🔧 Admin / 👥 User Mgmt / 👑 Promote\n\n` +
        `<b>User:</b> ${rankEmoji} ${telegram.escapeHtml(targetUser.alias)}\n` +
        `<b>Current role:</b> ${currentRoleEmoji} ${targetUser.role}\n\n` +
        `Select new role:`, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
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
userManagementCallbacks.callbackQuery(/^usermgmt:promote:role:(user|mod|admin):(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    const newRole = match[1];
    const targetUserId = parseInt(match[2], 10);
    const session = getUserManagementSession(user.telegram_id);
    if (!session || session.selectedUserId !== targetUserId) {
        await helpers.safeAnswerCallback(ctx, "❌ Session expired");
        return;
    }
    try {
        const targetUser = await db.queryOne("SELECT alias, role, role_id, telegram_id FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await helpers.safeAnswerCallback(ctx, "❌ User not found");
            return;
        }
        // Look up the role_id for the new role name
        const newRoleObj = roleService.roleCache.getByName(newRole);
        const newRoleId = newRoleObj?.id;
        // Dual-write: update both role (legacy enum) and role_id (new FK)
        if (newRoleId) {
            await db.query("UPDATE users SET role = $1, role_id = $3 WHERE id = $2", [newRole, targetUserId, newRoleId]);
        }
        else {
            await db.query("UPDATE users SET role = $1 WHERE id = $2", [newRole, targetUserId]);
        }
        // Audit log
        await auditLog.auditAdminAction(user.alias, `Promoted ${telegram.escapeHtml(targetUser.alias)} to ${newRole}`, `Previous role: ${targetUser.role}`);
        // Clear session
        clearUserManagementSession(user.telegram_id);
        await helpers.safeEditMessageText(ctx, `✅ <b>Promotion Successful</b>\n\n` +
            `${telegram.escapeHtml(targetUser.alias)} has been promoted to <b>${newRole}</b>.`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await helpers.safeAnswerCallback(ctx, `Promoted to ${newRole}`);
        // Sync lobby topics if promoted to mod+ (admin-only topics now visible)
        if (newRoleObj && newRoleObj.hierarchy_level >= 50) {
            try {
                const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                if (settingsManager.getTopicsEnabled()) {
                    const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                    await topicService.syncAllTopicsForUser(ctx.api, targetUser.telegram_id, targetUserId, true, targetUser.is_whitelisted);
                    logger.logger.info(`Synced lobby topics for promoted user ${targetUserId} (role: ${newRole})`);
                }
            }
            catch (topicError) {
                logger.logger.error("Failed to sync topics after callback role change", {
                    userId: targetUserId,
                    error: topicError instanceof Error ? topicError.message : topicError,
                });
            }
        }
    }
    catch (error) {
        logger.logger.error("Error promoting user", { error });
        await helpers.safeAnswerCallback(ctx, "❌ Error promoting user");
    }
});
/**
 * Show Whitelist Confirmation
 */
async function showWhitelistConfirm(ctx, targetUser) {
    const rankEmoji = rankService.getRankEmoji(targetUser.reputation || 0);
    await helpers.safeEditMessageText(ctx, `🔧 Admin / 👥 User Mgmt / ✅ Whitelist\n\n` +
        `<b>User:</b> ${rankEmoji} ${telegram.escapeHtml(targetUser.alias)}\n` +
        `<b>Current status:</b> ${targetUser.is_whitelisted ? "✅ Whitelisted" : "⚪ Not whitelisted"}\n\n` +
        `Whitelisted users bypass all quota requirements.\n\n` +
        `Confirm whitelist?`, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("✅ Confirm", `usermgmt:whitelist:confirm:${targetUser.id}`)
            .row()
            .text("« Back", "usermgmt:whitelist:pick")
            .text("🔒 Cancel", "admin_action:users"),
    });
}
/**
 * Execute Whitelist Action
 */
userManagementCallbacks.callbackQuery(/^usermgmt:whitelist:confirm:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasModerationPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    try {
        const targetUser = await db.queryOne("SELECT alias, is_whitelisted FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await helpers.safeAnswerCallback(ctx, "❌ User not found");
            return;
        }
        if (targetUser.is_whitelisted) {
            await helpers.safeAnswerCallback(ctx, "⚠️ Already whitelisted");
            return;
        }
        // Whitelist user
        await db.query("UPDATE users SET is_whitelisted = true WHERE id = $1", [targetUserId]);
        // Audit log
        await auditLog.auditAdminAction(user.alias, `Whitelisted ${telegram.escapeHtml(targetUser.alias)}`);
        // Clear session
        clearUserManagementSession(user.telegram_id);
        await helpers.safeEditMessageText(ctx, `✅ <b>Whitelist Successful</b>\n\n` +
            `${telegram.escapeHtml(targetUser.alias)} has been whitelisted.`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await helpers.safeAnswerCallback(ctx, "Whitelisted");
    }
    catch (error) {
        logger.logger.error("Error whitelisting user", { error });
        await helpers.safeAnswerCallback(ctx, "❌ Error whitelisting user");
    }
});
/**
 * Show Unwhitelist Confirmation
 */
async function showUnwhitelistConfirm(ctx, targetUser) {
    const rankEmoji = rankService.getRankEmoji(targetUser.reputation || 0);
    await helpers.safeEditMessageText(ctx, `🔧 Admin / 👥 User Mgmt / ❌ Unwhitelist\n\n` +
        `<b>User:</b> ${rankEmoji} ${telegram.escapeHtml(targetUser.alias)}\n\n` +
        `User will be subject to quota requirements again.\n\n` +
        `Confirm unwhitelist?`, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("✅ Confirm", `usermgmt:unwhitelist:confirm:${targetUser.id}`)
            .row()
            .text("« Back", "usermgmt:unwhitelist:pick")
            .text("🔒 Cancel", "admin_action:users"),
    });
}
/**
 * Execute Unwhitelist Action
 */
userManagementCallbacks.callbackQuery(/^usermgmt:unwhitelist:confirm:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasModerationPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Moderator/Admin only");
        return;
    }
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    try {
        const targetUser = await db.queryOne("SELECT alias, is_whitelisted FROM users WHERE id = $1", [targetUserId]);
        if (!targetUser) {
            await helpers.safeAnswerCallback(ctx, "❌ User not found");
            return;
        }
        if (!targetUser.is_whitelisted) {
            await helpers.safeAnswerCallback(ctx, "⚠️ Already not whitelisted");
            return;
        }
        // Unwhitelist user
        await db.query("UPDATE users SET is_whitelisted = false WHERE id = $1", [targetUserId]);
        // Audit log
        await auditLog.auditAdminAction(user.alias, `Unwhitelisted ${telegram.escapeHtml(targetUser.alias)}`);
        // Clear session
        clearUserManagementSession(user.telegram_id);
        await helpers.safeEditMessageText(ctx, `✅ <b>Unwhitelist Successful</b>\n\n` +
            `${telegram.escapeHtml(targetUser.alias)} has been removed from whitelist.`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await helpers.safeAnswerCallback(ctx, "Unwhitelisted");
    }
    catch (error) {
        logger.logger.error("Error unwhitelisting user", { error });
        await helpers.safeAnswerCallback(ctx, "❌ Error unwhitelisting user");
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
    const users = await user.getActiveMembersPage(pageSize, offset);
    const total = await user.getActiveMembersCount();
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const currentPage = session.page + 1;
    let message = `${title}\n\n`;
    message += `<b>Page ${currentPage} of ${totalPages}</b> (${total} users)\n\n`;
    const keyboard = new grammy.InlineKeyboard();
    for (const u of users) {
        const rankEmoji = rankService.getRankEmoji(u.reputation || 0);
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
    await helpers.safeEditMessageText(ctx, message, {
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
    const users = await db.queryMany(`SELECT id, alias, role, reputation
     FROM users
     WHERE is_whitelisted = true
       AND alias IS NOT NULL
     ORDER BY alias ASC
     LIMIT $1 OFFSET $2`, [pageSize, offset]);
    const totalCount = await db.queryOne(`SELECT COUNT(*) as count FROM users WHERE is_whitelisted = true AND alias IS NOT NULL AND is_archived = FALSE`);
    const total = totalCount?.count || 0;
    const totalPages = Math.ceil(total / pageSize);
    const currentPage = session.page + 1;
    let message = `❌ <b>Select user to unwhitelist:</b>\n\n`;
    message += `<b>Page ${currentPage} of ${totalPages}</b> (${total} whitelisted)\n\n`;
    if (users.length === 0) {
        message += `<i>No whitelisted users found.</i>`;
    }
    const keyboard = new grammy.InlineKeyboard();
    for (const u of users) {
        const rankEmoji = rankService.getRankEmoji(u.reputation || 0);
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
    await helpers.safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
}
/**
 * View Members - shows statistics and /members command info
 */
userManagementCallbacks.callbackQuery("admin_action:members", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasModerationPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Moderator/Admin only");
        return;
    }
    await helpers.safeAnswerCallback(ctx, "Loading members...");
    // Get member counts for display
    const activeCount = await db.queryOne("SELECT COUNT(*) as count FROM users WHERE joined_at IS NOT NULL AND is_banned = false AND is_archived = FALSE");
    const inactiveCount = await db.queryOne("SELECT COUNT(*) as count FROM users WHERE joined_at IS NULL AND is_archived = FALSE");
    const bannedCount = await user.getTotalBannedCount();
    await helpers.safeEditMessageText(ctx, `👥 <b>Member Management</b>\n\n` +
        `<b>Member Statistics:</b>\n` +
        `• Active members: ${activeCount?.count || 0}\n` +
        `• Inactive members: ${inactiveCount?.count || 0}\n` +
        `• Banned members: ${bannedCount}\n\n` +
        `To view the full interactive member list with search and pagination, use:\n` +
        `<code>/members</code>`, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("⬅️ Back", "admin_action:users")
            .text("❌ Close", "admin_action:close"),
    });
});
/**
 * Check Blocked Users - enqueue background scan for blocked/deleted/deactivated users
 */
userManagementCallbacks.callbackQuery("admin_action:checkblocked", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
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
            await helpers.safeEditMessageText(ctx, `✅ <b>Check Blocked Users - Queued</b>\n\n` +
                `The scan is processing in the background.\n` +
                `You will receive the results shortly.\n\n` +
                `Job ID: <code>${result.jobId}</code>`, {
                parse_mode: "HTML",
                reply_markup: new grammy.InlineKeyboard()
                    .text("⬅️ Back", "admin_action:users")
                    .text("❌ Close", "admin_action:close"),
            });
            await helpers.safeAnswerCallback(ctx, "Scan queued...");
            logger.logger.info(`Admin ${user.alias} queued checkBlocked from inline menu`, {
                jobId: result.jobId,
            });
        }
        else {
            throw new Error(result.error || "Failed to enqueue job");
        }
    }
    catch (error) {
        logger.logger.error("Error enqueueing checkBlocked job from inline menu", { error });
        await helpers.safeEditMessageText(ctx, `❌ <b>Failed to Queue Scan</b>\n\n` +
            `An error occurred. Check the logs for details.`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await helpers.safeAnswerCallback(ctx, "❌ Failed to queue scan", true);
    }
});