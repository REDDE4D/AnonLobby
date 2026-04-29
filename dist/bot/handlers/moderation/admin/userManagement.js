"use strict";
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
exports.userManagementHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../../services/user");
const grammy_2 = require("grammy");
const settingsManager_1 = require("../../../../utils/settingsManager");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const auditLog_1 = require("../../../../utils/auditLog");
const rateLimit_1 = require("../../../services/rateLimit");
const shared_1 = require("../shared");
const quotaService_1 = require("../../../services/quotaService");
const rankService_1 = require("../../../services/rankService");
const roleService_1 = require("../../../services/roleService");
exports.userManagementHandler = new grammy_1.Composer();
/**
 * /promote command - change user role (admin only)
 */
exports.userManagementHandler.command("promote", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 3) {
        await ctx.reply("❓ <b>Promote User</b>\n\n" +
            "Usage: `/promote &lt;alias&gt; &lt;role&gt;`\n\n" +
            "Roles: user, mod, admin", { parse_mode: "HTML" });
        return;
    }
    // Use extractAliasAndArgs to properly handle multi-word aliases
    const { alias: targetAlias, remainingArgs, searchedAlias, } = await (0, shared_1.extractAliasAndArgs)(parts.slice(1));
    if (!targetAlias) {
        const suggestions = searchedAlias
            ? await (0, user_1.findSimilarAliases)(searchedAlias)
            : [];
        let message = `❌ User not found. Make sure the alias is correct.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    // The first remaining arg should be the role
    const newRole = remainingArgs[0];
    if (!newRole || !["user", "mod", "admin"].includes(newRole)) {
        await ctx.reply("❌ Invalid or missing role.\n\n" +
            "Usage: `/promote &lt;alias&gt; &lt;role&gt;`\n\n" +
            "Roles: user, mod, admin", { parse_mode: "HTML" });
        return;
    }
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>`;
            const { createDidYouMeanKeyboard } = await Promise.resolve().then(() => __importStar(require("../../../../utils/telegram")));
            const keyboard = createDidYouMeanKeyboard(suggestions, "promote", newRole);
            await ctx.reply(message, {
                parse_mode: "HTML",
                reply_markup: keyboard ?? undefined,
            });
        }
        else {
            await ctx.reply(message, { parse_mode: "HTML" });
        }
        return;
    }
    try {
        await (0, user_1.setUserRole)(targetUser.id, newRole);
        // Invalidate recipient cache so the promoted user starts receiving messages immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
        invalidateRecipientCache();
        await ctx.reply(`✅ ${targetAlias} is now a ${newRole}.`);
        // Notify user
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `🎖️ Your role has been changed to: <b>${newRole}</b>`, { parse_mode: "HTML" });
        await (0, auditLog_1.auditAdminAction)(user.alias, `User Promoted: ${targetAlias}`, `New role: ${newRole}`);
        logger_1.logger.info(`User ${targetAlias} promoted to ${newRole} by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error promoting user", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to promote user ${targetAlias} to ${newRole}`, {
            admin: user.alias,
            targetAlias,
            newRole,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /setrole command - assign a custom role to a user (requires manage_roles permission)
 * Uses the custom roles system (role_id) rather than the legacy enum.
 * Enforces hierarchy: cannot assign a role with higher hierarchy_level than your own.
 */
exports.userManagementHandler.command("setrole", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_roles")) {
        await ctx.reply("❌ You don't have permission to manage roles.");
        return;
    }
    const parts = ctx.message.text.split(" ");
    if (parts.length < 3) {
        await ctx.reply("❓ <b>Set Role</b>\n\n" +
            "Usage: <code>/setrole &lt;alias&gt; &lt;rolename&gt;</code>\n\n" +
            "Example: <code>/setrole John helper</code>\n\n" +
            "Assigns a custom role to a user. Use the role's name as defined in the roles system.", { parse_mode: "HTML" });
        return;
    }
    // Use extractAliasAndArgs to properly handle multi-word aliases
    const { alias: targetAlias, remainingArgs, searchedAlias, } = await (0, shared_1.extractAliasAndArgs)(parts.slice(1));
    if (!targetAlias) {
        const suggestions = searchedAlias
            ? await (0, user_1.findSimilarAliases)(searchedAlias)
            : [];
        let message = `❌ User not found. Make sure the alias is correct.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    // The first remaining arg should be the role name
    const roleName = remainingArgs[0];
    if (!roleName) {
        await ctx.reply("❌ Missing role name.\n\n" +
            "Usage: <code>/setrole &lt;alias&gt; &lt;rolename&gt;</code>", { parse_mode: "HTML" });
        return;
    }
    // Look up the role in the cache
    const targetRole = roleService_1.roleCache.getByName(roleName);
    if (!targetRole) {
        const allRoles = roleService_1.roleCache.getAll();
        const roleNames = allRoles.map((r) => r.name).join(", ");
        await ctx.reply(`❌ Role "<b>${(0, telegram_1.escapeHtml)(roleName)}</b>" not found.\n\n` +
            `Available roles: ${(0, telegram_1.escapeHtml)(roleNames)}`, { parse_mode: "HTML" });
        return;
    }
    // Hierarchy check: cannot assign a role with higher hierarchy_level than your own
    const myLevel = (0, roleService_1.getHierarchyLevel)(user);
    if (targetRole.hierarchy_level > myLevel) {
        await ctx.reply(`❌ You cannot assign the role "<b>${(0, telegram_1.escapeHtml)(targetRole.name)}</b>" because it has a higher hierarchy level than your own.`, { parse_mode: "HTML" });
        return;
    }
    // Look up the target user
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>`;
            const { createDidYouMeanKeyboard } = await Promise.resolve().then(() => __importStar(require("../../../../utils/telegram")));
            const keyboard = createDidYouMeanKeyboard(suggestions, "setrole", roleName);
            await ctx.reply(message, {
                parse_mode: "HTML",
                reply_markup: keyboard ?? undefined,
            });
        }
        else {
            await ctx.reply(message, { parse_mode: "HTML" });
        }
        return;
    }
    // Hierarchy check: cannot modify a user whose role is >= your own level
    if (!(0, roleService_1.canModerate)(user, targetUser)) {
        await ctx.reply(`❌ You cannot change the role of <b>${(0, telegram_1.escapeHtml)(targetAlias)}</b> because their current role is equal to or higher than yours.`, { parse_mode: "HTML" });
        return;
    }
    try {
        await (0, user_1.setUserRoleById)(targetUser.id, targetRole.id);
        // Invalidate recipient cache so the change takes effect immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
        invalidateRecipientCache();
        await ctx.reply(`✅ ${(0, telegram_1.escapeHtml)(targetAlias)} is now a <b>${(0, telegram_1.escapeHtml)(targetRole.name)}</b>.`, { parse_mode: "HTML" });
        // Notify the target user
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, targetUser.telegram_id, `🎖️ Your role has been changed to: <b>${(0, telegram_1.escapeHtml)(targetRole.name)}</b>`, { parse_mode: "HTML" });
        // Sync lobby topics if promoted to mod+ (admin-only topics now visible)
        if (targetRole.hierarchy_level >= 50) {
            try {
                const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                if (settingsManager.getTopicsEnabled()) {
                    const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                    await topicService.syncAllTopicsForUser(ctx.api, targetUser.telegram_id, targetUser.id, true, // promoted to mod+, so they get admin-only topics
                    targetUser.is_whitelisted);
                    logger_1.logger.info(`Synced lobby topics for promoted user ${targetUser.id} (role: ${targetRole.name})`);
                }
            }
            catch (topicError) {
                logger_1.logger.error("Failed to sync topics after role change", {
                    userId: targetUser.id,
                    error: topicError instanceof Error ? topicError.message : topicError,
                });
            }
        }
        await (0, auditLog_1.auditAdminAction)(user.alias, `Role Changed: ${targetAlias}`, `New role: ${targetRole.name} (id: ${targetRole.id})`);
        // Federation: sync role to peer bots (fire-and-forget)
        const { notifyRoleSync } = await Promise.resolve().then(() => __importStar(require("../../../services/federationService")));
        notifyRoleSync(targetUser.telegram_id, targetRole.name, user.alias || undefined);
        logger_1.logger.info(`User ${targetAlias} role set to ${targetRole.name} by ${user.alias}`, {
            targetUserId: targetUser.id,
            roleId: targetRole.id,
            roleName: targetRole.name,
        });
    }
    catch (error) {
        logger_1.logger.error("Error setting user role", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to set role ${targetRole.name} for user ${targetAlias}`, {
            admin: user.alias,
            targetAlias,
            roleName: targetRole.name,
            roleId: targetRole.id,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /whitelist command - add/remove from whitelist (admin only)
 */
exports.userManagementHandler.command("whitelist", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Whitelist User</b>\n\n" +
            "Usage: `/whitelist &lt;alias&gt;`\n\n" +
            "Adds user to whitelist (bypasses quotas).", { parse_mode: "HTML" });
        return;
    }
    const targetAlias = parts.slice(1).join(" ");
    // Debug logging to investigate encoding issues
    logger_1.logger.info(`Whitelist command - searching for alias: "${targetAlias}"`, {
        aliasLength: targetAlias.length,
        aliasBytes: Buffer.from(targetAlias).toString("hex"),
        codePoints: Array.from(targetAlias).map((c) => c.codePointAt(0)),
        admin: user.alias,
    });
    // Query all aliases containing similar characters for comparison
    const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
    const allUsers = await queryMany(`SELECT alias, encode(alias::bytea, 'hex') as alias_hex FROM users WHERE alias LIKE $1 LIMIT 10`, [`%${targetAlias.substring(0, 3)}%`]);
    logger_1.logger.info(`Similar aliases in database:`, {
        count: allUsers.length,
        aliases: allUsers.map((u) => ({ alias: u.alias, hex: u.alias_hex })),
    });
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    try {
        await (0, user_1.setWhitelist)(targetUser.id, true);
        await ctx.reply(`✅ ${targetAlias} has been whitelisted.`);
        await (0, auditLog_1.auditAdminAction)(user.alias, `User Whitelisted: ${targetAlias}`, "User can now send media without approval");
        logger_1.logger.info(`User ${targetAlias} whitelisted by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error whitelisting user", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to whitelist user ${targetAlias}`, {
            admin: user.alias,
            targetAlias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /unwhitelist command - remove from whitelist (admin only)
 */
exports.userManagementHandler.command("unwhitelist", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Remove from Whitelist</b>\n\n" +
            "Usage: `/unwhitelist &lt;alias&gt;`\n\n" +
            "Removes user from whitelist.", { parse_mode: "HTML" });
        return;
    }
    const targetAlias = parts.slice(1).join(" ");
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    try {
        await (0, user_1.setWhitelist)(targetUser.id, false);
        await ctx.reply(`✅ ${targetAlias} has been removed from whitelist.`);
        await (0, auditLog_1.auditAdminAction)(user.alias, `User Unwhitelisted: ${targetAlias}`, "Media now requires approval again");
        logger_1.logger.info(`User ${targetAlias} un-whitelisted by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error removing from whitelist", { error });
        await ctx.reply("❌ An error occurred.");
    }
});
/**
 * /lowquota command - show users with low quota progress (admin/mod only)
 */
exports.userManagementHandler.command("lowquota", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    try {
        // Parse optional threshold argument (default 50%)
        const parts = ctx.message.text.split(" ");
        let threshold = 50;
        if (parts.length > 1) {
            const parsedThreshold = parseInt(parts[1], 10);
            if (!isNaN(parsedThreshold) && parsedThreshold > 0 && parsedThreshold <= 100) {
                threshold = parsedThreshold;
            }
        }
        const lowQuotaUsers = await (0, quotaService_1.getUsersWithLowQuota)(threshold, 25);
        if (lowQuotaUsers.length === 0) {
            await ctx.reply(`✅ <b>No users with low quota</b>\n\n` +
                `All active users are at ${threshold}% or above their weekly quota requirement.`, { parse_mode: "HTML" });
            return;
        }
        let message = `⚠️ <b>Users with Low Quota Progress</b>\n`;
        message += `<i>Showing users below ${threshold}% of their weekly requirement</i>\n\n`;
        for (const info of lowQuotaUsers) {
            const rankEmoji = (0, rankService_1.getRankEmoji)(info.user.reputation);
            const progressBar = getProgressBar(info.quotaProgress);
            message += `${rankEmoji} <b>${(0, telegram_1.escapeHtml)(info.user.alias || "Unknown")}</b>\n`;
            message += `   ${progressBar} ${info.user.weekly_media_count}/${info.requiredQuota} (${info.quotaProgress}%)\n`;
            message += `   ⏰ ${info.daysRemaining} day${info.daysRemaining !== 1 ? "s" : ""} remaining\n\n`;
        }
        message += `<i>Total: ${lowQuotaUsers.length} user${lowQuotaUsers.length !== 1 ? "s" : ""} at risk</i>`;
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Low quota report generated by ${ctx.dbUser.alias}`, {
            threshold,
            usersFound: lowQuotaUsers.length,
        });
    }
    catch (error) {
        logger_1.logger.error("Error generating low quota report", { error });
        await ctx.reply("❌ An error occurred while generating the report.");
    }
});
/**
 * /inactiveusers command - show and remove inactive users who missed quota (admin only)
 */
exports.userManagementHandler.command("inactiveusers", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    try {
        // Parse optional days argument (default 7)
        const parts = ctx.message.text.split(" ");
        let inactiveDays = 7;
        if (parts.length > 1) {
            const parsedDays = parseInt(parts[1], 10);
            if (!isNaN(parsedDays) && parsedDays > 0 && parsedDays <= 365) {
                inactiveDays = parsedDays;
            }
        }
        const inactiveUsers = await (0, user_1.getInactiveUsersWithMissedQuota)(inactiveDays);
        const weeklyRequirement = settingsManager_1.settingsManager.getWeeklyMediaRequirement();
        if (inactiveUsers.length === 0) {
            await ctx.reply(`✅ <b>No inactive users found</b>\n\n` +
                `No users are inactive for ${inactiveDays}+ days with missed quota (below ${weeklyRequirement} media).`, { parse_mode: "HTML" });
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
        const keyboard = new grammy_2.InlineKeyboard();
        // Individual remove buttons for first 5 users
        const buttonLimit = 5;
        for (let i = 0; i < Math.min(usersToShow.length, buttonLimit); i++) {
            const u = usersToShow[i];
            keyboard.text(`🗑️ Remove ${(0, telegram_1.escapeHtml)(u.alias || "Unknown").substring(0, 20)}`, `inactive:remove:${u.id}`).row();
        }
        // Bulk action buttons
        keyboard.text(`🗑️ Remove All (${inactiveUsers.length})`, `inactive:removeall:${inactiveDays}`).text("🔄 Refresh", `inactive:refresh:${inactiveDays}`);
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        logger_1.logger.info(`Inactive users report generated by ${ctx.dbUser.alias}`, {
            inactiveDays,
            usersFound: inactiveUsers.length,
        });
    }
    catch (error) {
        logger_1.logger.error("Error generating inactive users report", { error });
        await ctx.reply("❌ An error occurred while generating the report.");
    }
});
/**
 * /reactivate command - restore an archived user and let them chat immediately (admin only)
 */
exports.userManagementHandler.command("reactivate", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Reactivate Archived User</b>\n\n" +
            "Usage: `/reactivate &lt;alias&gt;`\n\n" +
            "Restores a previously removed user from the archive.\n" +
            "The user will immediately be able to chat again with their preserved reputation and alias.", { parse_mode: "HTML" });
        return;
    }
    const targetAlias = parts.slice(1).join(" ");
    try {
        // Import archive service
        const { findArchivedUserByAlias, restoreArchivedUserByAdmin } = await Promise.resolve().then(() => __importStar(require("../../../services/userArchiveService")));
        // Check if user already exists (active)
        const existingUser = await (0, user_1.getUserByAlias)(targetAlias);
        if (existingUser) {
            await ctx.reply(`⚠️ User <b>${(0, telegram_1.escapeHtml)(targetAlias)}</b> is already active in the lobby.\n\n` +
                `If they can't chat, they may need to be approved. Use /approve instead.`, { parse_mode: "HTML" });
            return;
        }
        // Find the archived user
        const archivedUser = await findArchivedUserByAlias(targetAlias);
        if (!archivedUser) {
            await ctx.reply(`❌ No archived user found with alias "<b>${(0, telegram_1.escapeHtml)(targetAlias)}</b>".\n\n` +
                `This user either:\n` +
                `• Was never in the lobby\n` +
                `• Has already been reactivated\n` +
                `• Used a different alias`, { parse_mode: "HTML" });
            return;
        }
        // Format the deletion reason for display
        const reasonLabels = {
            quota_weekly: "Weekly quota failure",
            quota_initial: "Initial quota failure",
            incomplete: "Incomplete onboarding",
            admin_manual: "Manual removal by admin",
            account_blocked_bot: "Blocked the bot",
            account_deactivated: "Account deactivated",
            other: "Other",
        };
        const reasonLabel = reasonLabels[archivedUser.deletionReason] || archivedUser.deletionReason;
        // Restore the user
        const restoredUser = await restoreArchivedUserByAdmin(archivedUser, user.id);
        if (!restoredUser) {
            await ctx.reply(`❌ Failed to restore user "<b>${(0, telegram_1.escapeHtml)(targetAlias)}</b>". Check the logs for details.`, { parse_mode: "HTML" });
            return;
        }
        // Success message to admin
        await ctx.reply(`✅ <b>User Reactivated</b>\n\n` +
            `<b>Alias:</b> ${(0, telegram_1.escapeHtml)(archivedUser.alias || "Unknown")}\n` +
            `<b>Reputation:</b> ${archivedUser.reputation} points\n` +
            `<b>Original removal:</b> ${reasonLabel}\n` +
            `<b>Archived on:</b> ${archivedUser.archivedAt.toLocaleDateString()}\n\n` +
            `The user can now chat immediately.`, { parse_mode: "HTML" });
        // Notify the user
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, archivedUser.telegramId, `🎉 <b>Welcome back!</b>\n\n` +
            `An admin has reactivated your account. You can now chat in the lobby again!\n\n` +
            `Your reputation (${archivedUser.reputation} points) and alias have been preserved.`, { parse_mode: "HTML" });
        await (0, auditLog_1.auditAdminAction)(user.alias, `User Reactivated: ${targetAlias}`, `Restored from archive (reason: ${reasonLabel}), reputation: ${archivedUser.reputation}`);
        // Sync lobby topics for the restored user
        const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
        await syncTopicsIfEnabled(ctx.api, archivedUser.telegramId, restoredUser.id, restoredUser.role_id, restoredUser.is_whitelisted);
        logger_1.logger.info(`User ${targetAlias} reactivated by ${user.alias}`, {
            archivedUserId: archivedUser.originalId,
            newUserId: restoredUser.id,
            reputation: archivedUser.reputation,
            deletionReason: archivedUser.deletionReason,
        });
    }
    catch (error) {
        logger_1.logger.error("Error reactivating user", { error, targetAlias });
        await (0, auditLog_1.logCriticalError)(`Failed to reactivate user ${targetAlias}`, {
            admin: user.alias,
            targetAlias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred while reactivating the user.");
    }
});
/**
 * /resetstrikes command - reset invitation strikes for a user (admin only)
 * Usage: /resetstrikes <alias>
 */
exports.userManagementHandler.command("resetstrikes", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const args = ctx.message.text.split(" ").slice(1);
    if (args.length === 0) {
        await ctx.reply(`📋 <b>Reset Invitation Strikes</b>\n\n` +
            `Usage: <code>/resetstrikes &lt;alias&gt;</code>\n\n` +
            `This resets all invitation strikes for a user and restores their invite privileges.`, { parse_mode: "HTML" });
        return;
    }
    const extractResult = await (0, shared_1.extractAliasAndArgs)(args);
    const targetAlias = extractResult.alias || args.join(" ");
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        if (suggestions.length > 0) {
            await ctx.reply(`❌ User "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.\n\n` +
                `Did you mean: ${suggestions.map((s) => (0, telegram_1.escapeHtml)(s)).join(", ")}?`, { parse_mode: "HTML" });
        }
        else {
            await ctx.reply(`❌ User "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`, {
                parse_mode: "HTML",
            });
        }
        return;
    }
    try {
        const { resetStrikes, getStrikeCount } = await Promise.resolve().then(() => __importStar(require("../../../services/invitationService")));
        const previousCount = await getStrikeCount(targetUser.id);
        const resetCount = await resetStrikes(targetUser.id);
        await ctx.reply(`✅ <b>Strikes Reset</b>\n\n` +
            `User: ${(0, telegram_1.escapeHtml)(targetUser.alias)}\n` +
            `Strikes cleared: ${resetCount}\n` +
            `Invite privileges: ${targetUser.invite_banned ? "Restored" : "Already active"}`, { parse_mode: "HTML" });
        await (0, auditLog_1.auditAdminAction)(ctx.dbUser.alias || `ID:${ctx.dbUser.telegram_id}`, "resetstrikes", `Reset ${resetCount} invitation strike(s) for ${targetUser.alias}` +
            (targetUser.invite_banned ? " (invite privileges restored)" : ""));
        logger_1.logger.info(`Admin reset invitation strikes`, {
            adminId: ctx.dbUser.id,
            targetUserId: targetUser.id,
            targetAlias: targetUser.alias,
            previousCount,
            resetCount,
        });
    }
    catch (error) {
        logger_1.logger.error("Error resetting strikes", {
            error,
            targetUserId: targetUser.id,
        });
        await ctx.reply("❌ An error occurred while resetting strikes.");
    }
});
/**
 * Generate a simple text progress bar
 */
function getProgressBar(percentage) {
    const filled = Math.round(percentage / 10);
    const empty = 10 - filled;
    return "▓".repeat(filled) + "░".repeat(empty);
}
