"use strict";
/**
 * Inactive Users Callbacks
 * Handlers for removing inactive users who missed their weekly quota
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.inactiveCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const auditLog_1 = require("../../../../utils/auditLog");
const telegram_1 = require("../../../../utils/telegram");
const user_1 = require("../../../services/user");
const rankService_1 = require("../../../services/rankService");
const settingsManager_1 = require("../../../../utils/settingsManager");
exports.inactiveCallbacks = new grammy_1.Composer();
/**
 * Remove single inactive user
 */
exports.inactiveCallbacks.callbackQuery(/^inactive:remove:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    const targetUserId = parseInt(match[1], 10);
    try {
        const targetUser = await (0, user_1.getUserById)(targetUserId);
        if (!targetUser) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found (may already be removed)");
            return;
        }
        // Double-check the user is still eligible for removal
        if (targetUser.role !== "user") {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Cannot remove mods/admins");
            return;
        }
        if (targetUser.is_whitelisted) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Cannot remove whitelisted users");
            return;
        }
        const alias = targetUser.alias || "Unknown";
        // Delete the user with reason
        await (0, user_1.deleteUserWithReason)(targetUserId, "admin_manual", user.id);
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias, `Removed inactive user: ${alias}`, `Reason: Inactive with missed quota`);
        logger_1.logger.info(`Removed inactive user ${alias} by ${user.alias}`, {
            targetUserId,
            adminId: user.id,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Removed ${alias}`);
        // Refresh the list with default 7 days
        await refreshInactiveList(ctx, 7);
    }
    catch (error) {
        logger_1.logger.error("Error removing inactive user", { error, targetUserId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error removing user");
    }
});
/**
 * Remove all inactive users (bulk operation)
 */
exports.inactiveCallbacks.callbackQuery(/^inactive:removeall:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    const inactiveDays = parseInt(match[1], 10);
    try {
        const inactiveUsers = await (0, user_1.getInactiveUsersWithMissedQuota)(inactiveDays);
        if (inactiveUsers.length === 0) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "✅ No users to remove");
            return;
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, `Removing ${inactiveUsers.length} users...`);
        // Update message to show progress
        await (0, helpers_1.safeEditMessageText)(ctx, `⏳ <b>Removing ${inactiveUsers.length} inactive users...</b>\n\nPlease wait...`, { parse_mode: "HTML" });
        let removedCount = 0;
        const failedUsers = [];
        for (const inactiveUser of inactiveUsers) {
            try {
                await (0, user_1.deleteUserWithReason)(inactiveUser.id, "admin_manual", user.id);
                removedCount++;
            }
            catch (error) {
                logger_1.logger.error(`Failed to remove inactive user ${inactiveUser.alias}`, { error });
                failedUsers.push(inactiveUser.alias || "Unknown");
            }
        }
        // Audit log
        await (0, auditLog_1.auditAdminAction)(user.alias, `Bulk removed ${removedCount} inactive users`, `Days inactive: ${inactiveDays}+, Failed: ${failedUsers.length}`);
        logger_1.logger.info(`Bulk removed ${removedCount} inactive users by ${user.alias}`, {
            removedCount,
            failedCount: failedUsers.length,
            adminId: user.id,
        });
        // Show result
        let message = `✅ <b>Bulk Removal Complete</b>\n\n`;
        message += `Removed: ${removedCount} users\n`;
        if (failedUsers.length > 0) {
            message += `Failed: ${failedUsers.length} users\n`;
            if (failedUsers.length <= 5) {
                message += `\n<i>Failed users: ${failedUsers.map(telegram_1.escapeHtml).join(", ")}</i>`;
            }
        }
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("🔄 Refresh", `inactive:refresh:${inactiveDays}`)
                .row()
                .text("❌ Close", "admin_action:close"),
        });
    }
    catch (error) {
        logger_1.logger.error("Error in bulk removal of inactive users", { error });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ An error occurred during bulk removal.", { parse_mode: "HTML" });
    }
});
/**
 * Refresh inactive users list
 */
exports.inactiveCallbacks.callbackQuery(/^inactive:refresh:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    const inactiveDays = parseInt(match[1], 10);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Refreshing...");
    await refreshInactiveList(ctx, inactiveDays);
});
/**
 * Helper: Refresh the inactive users list
 */
async function refreshInactiveList(ctx, inactiveDays) {
    try {
        const inactiveUsers = await (0, user_1.getInactiveUsersWithMissedQuota)(inactiveDays);
        const weeklyRequirement = settingsManager_1.settingsManager.getWeeklyMediaRequirement();
        if (inactiveUsers.length === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>No inactive users found</b>\n\n` +
                `No users are inactive for ${inactiveDays}+ days with missed quota (below ${weeklyRequirement} media).`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("🔄 Refresh", `inactive:refresh:${inactiveDays}`)
                    .row()
                    .text("❌ Close", "admin_action:close"),
            });
            return;
        }
        // Build message with user list
        let message = `📋 <b>Inactive Users (${inactiveDays}+ days, missed quota)</b>\n\n`;
        message += `<i>Users with &lt;${weeklyRequirement} media who haven't been active in ${inactiveDays}+ days</i>\n`;
        message += `<i>Excludes: Admins, Mods, Whitelisted</i>\n\n`;
        // Display up to 15 users inline
        const displayLimit = 15;
        const usersToShow = inactiveUsers.slice(0, displayLimit);
        for (const u of usersToShow) {
            const rankEmoji = (0, rankService_1.getRankEmoji)(u.reputation);
            const daysAgo = Math.floor((Date.now() - new Date(u.last_active_at).getTime()) / (1000 * 60 * 60 * 24));
            message += `${rankEmoji} <b>${(0, telegram_1.escapeHtml)(u.alias || "Unknown")}</b>\n`;
            message += `   Last active: ${daysAgo} days ago | Media: ${u.weekly_media_count}/${weeklyRequirement}\n`;
        }
        if (inactiveUsers.length > displayLimit) {
            message += `\n<i>...and ${inactiveUsers.length - displayLimit} more users</i>\n`;
        }
        message += `\n<b>Total: ${inactiveUsers.length} user${inactiveUsers.length !== 1 ? "s" : ""}</b>`;
        // Create inline buttons for actions
        const keyboard = new grammy_1.InlineKeyboard();
        // Individual remove buttons for first 5 users
        const buttonLimit = 5;
        for (let i = 0; i < Math.min(usersToShow.length, buttonLimit); i++) {
            const u = usersToShow[i];
            keyboard
                .text(`🗑️ Remove ${(0, telegram_1.escapeHtml)(u.alias || "Unknown").substring(0, 20)}`, `inactive:remove:${u.id}`)
                .row();
        }
        // Bulk action buttons
        keyboard
            .text(`🗑️ Remove All (${inactiveUsers.length})`, `inactive:removeall:${inactiveDays}`)
            .text("🔄 Refresh", `inactive:refresh:${inactiveDays}`);
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error refreshing inactive users list", { error });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ An error occurred while refreshing the list.", { parse_mode: "HTML" });
    }
}
