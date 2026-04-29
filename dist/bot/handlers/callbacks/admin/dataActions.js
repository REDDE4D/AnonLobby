"use strict";
/**
 * Admin Data Actions
 * Extracted from adminMenuCallbacks.ts
 * Handles viewing and managing data: approvals, incomplete users, flags, rate limits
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
exports.dataActionsCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const telegram_1 = require("../../../../utils/telegram");
const helpers_1 = require("../shared/helpers");
const utilities_1 = require("../shared/utilities");
const progressBar_1 = require("../../../../utils/progressBar");
exports.dataActionsCallbacks = new grammy_1.Composer();
/**
 * View pending approvals
 */
exports.dataActionsCallbacks.callbackQuery("admin_action:pendingapprovals", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
    try {
        // Get all pending approvals
        const approvals = await queryMany(`SELECT a.id, a.user_id, a.created_at, u.alias, u.telegram_id
       FROM pending_approvals a
       JOIN users u ON u.id = a.user_id
       WHERE a.status = 'pending'
       ORDER BY a.created_at ASC
       LIMIT 50`);
        if (approvals.length === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>No Pending Approvals</b>\n\n` +
                `All approval requests have been processed.`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("⬅️ Back", "admin_action:pending")
                    .text("❌ Close", "admin_action:close"),
            });
            await (0, helpers_1.safeAnswerCallback)(ctx);
            return;
        }
        let message = `📋 <b>Pending Approvals</b> (${approvals.length})\n\n`;
        for (const approval of approvals.slice(0, 20)) {
            const timeAgo = (0, utilities_1.getTimeAgo)(approval.created_at);
            message += `• <b>${(0, telegram_1.escapeHtml)(approval.alias || `User ${approval.user_id}`)}</b>\n`;
            message += `  Submitted: ${timeAgo}\n\n`;
        }
        if (approvals.length > 20) {
            message += `\n<i>...and ${approvals.length - 20} more</i>\n`;
        }
        message += `\nUse the /pending command to view and manage approvals with media previews.`;
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:pending")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error fetching pending approvals", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error loading approvals");
    }
});
/**
 * View incomplete users
 */
exports.dataActionsCallbacks.callbackQuery("admin_action:incompleteusers", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
    try {
        // Get users who haven't completed initial requirements
        const incompleteUsers = await queryMany(`SELECT u.id, u.alias, u.telegram_id, u.username, u.first_name, u.last_name,
              u.created_at, u.last_active_at,
              COUNT(m.id) as media_count
       FROM users u
       LEFT JOIN messages m ON m.sender_user_id = u.id
       WHERE u.joined_at IS NULL
         AND u.is_banned = false
         AND u.created_at > NOW() - INTERVAL '7 days'
       GROUP BY u.id, u.alias, u.telegram_id, u.username, u.first_name, u.last_name,
                u.created_at, u.last_active_at
       ORDER BY u.created_at DESC
       LIMIT 50`);
        if (incompleteUsers.length === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>No Incomplete Users</b>\n\n` +
                `All recent users have completed their initial requirements.`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("⬅️ Back", "admin_action:pending")
                    .text("❌ Close", "admin_action:close"),
            });
            await (0, helpers_1.safeAnswerCallback)(ctx);
            return;
        }
        let message = `⏳ <b>Incomplete Users</b> (${incompleteUsers.length})\n\n`;
        message += `<i>Users who haven't completed initial media requirements (last 7 days)</i>\n\n`;
        for (const incompleteUser of incompleteUsers.slice(0, 15)) {
            const timeAgo = (0, utilities_1.getTimeAgo)(incompleteUser.created_at);
            const lastActive = (0, utilities_1.getTimeAgo)(incompleteUser.last_active_at);
            // Build name from available data
            const nameParts = [];
            if (incompleteUser.first_name)
                nameParts.push(incompleteUser.first_name);
            if (incompleteUser.last_name)
                nameParts.push(incompleteUser.last_name);
            const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";
            const username = incompleteUser.username ? `@${incompleteUser.username}` : "No username";
            const alias = incompleteUser.alias ? ` (${(0, telegram_1.escapeHtml)(incompleteUser.alias)})` : "";
            message += `• ${(0, telegram_1.escapeHtml)(name)} - ${username}${alias}\n`;
            message += `  ID: <code>${incompleteUser.telegram_id}</code>\n`;
            message += `  Joined: ${timeAgo} | Last active: ${lastActive}\n`;
            message += `  Media sent: ${incompleteUser.media_count}\n\n`;
        }
        if (incompleteUsers.length > 15) {
            message += `\n<i>...and ${incompleteUsers.length - 15} more</i>\n`;
        }
        message += `\nUse the /incompleteusers command for full list with management options.`;
        // Count users older than 2 hours for the delete button
        const oldEnough = incompleteUsers.filter((u) => new Date(u.created_at).getTime() < Date.now() - 2 * 60 * 60 * 1000).length;
        const keyboard = new grammy_1.InlineKeyboard();
        // Add delete all button if there are incomplete users older than 2h
        if (oldEnough > 0) {
            keyboard
                .text(`🗑️ Delete Incomplete >2h (${oldEnough})`, "admin_action:delete_incomplete")
                .row();
        }
        keyboard
            .text("⬅️ Back", "admin_action:pending")
            .text("❌ Close", "admin_action:close");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error fetching incomplete users", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error loading users");
    }
});
/**
 * Delete all incomplete users
 */
exports.dataActionsCallbacks.callbackQuery("admin_action:delete_incomplete", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
    const { deleteUser } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
    try {
        // Get incomplete users older than 2 hours
        const incompleteUsers = await queryMany(`SELECT id, alias, telegram_id, created_at
       FROM users
       WHERE joined_at IS NULL
         AND is_banned = false
         AND created_at < NOW() - INTERVAL '2 hours'
         AND created_at > NOW() - INTERVAL '7 days'
       ORDER BY created_at DESC`);
        if (incompleteUsers.length === 0) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No incomplete users older than 2 hours");
            return;
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "⏳ Deleting...");
        let deleted = 0;
        for (const incompleteUser of incompleteUsers) {
            try {
                await deleteUser(incompleteUser.id);
                deleted++;
            }
            catch (error) {
                logger_1.logger.error("Error deleting incomplete user", {
                    userId: incompleteUser.id,
                    error,
                });
            }
        }
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Deleted ${deleted} incomplete users</b>\n\n` +
            `Removed users who haven't completed initial requirements and were created more than 2 hours ago.`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:pending")
                .text("❌ Close", "admin_action:close"),
        });
    }
    catch (error) {
        logger_1.logger.error("Error deleting incomplete users", { error });
        await ctx.reply("❌ Error deleting users");
    }
});
/**
 * View flagged content
 */
exports.dataActionsCallbacks.callbackQuery("admin_action:flags", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin" && user.role !== "mod") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
    try {
        const flags = await queryMany(`SELECT f.id, f.reason, f.created_at, f.status,
              reporter.alias as reporter_alias,
              reported.alias as reported_alias
       FROM flags f
       JOIN users reporter ON reporter.id = f.flagged_by_user_id
       JOIN messages m ON m.id = f.message_id
       JOIN users reported ON reported.id = m.sender_user_id
       WHERE f.status = 'open'
       ORDER BY f.created_at DESC
       LIMIT 50`);
        if (flags.length === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>No Active Flags</b>\n\n` + `All flags have been resolved.`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("⬅️ Back", "admin_action:lobby")
                    .text("❌ Close", "admin_action:close"),
            });
            await (0, helpers_1.safeAnswerCallback)(ctx);
            return;
        }
        let message = `🚩 <b>Flagged Content</b> (${flags.length} active)\n\n`;
        for (const flag of flags.slice(0, 15)) {
            const timeAgo = (0, utilities_1.getTimeAgo)(flag.created_at);
            message += `• <b>${(0, telegram_1.escapeHtml)(flag.reported_alias)}</b> flagged by ${(0, telegram_1.escapeHtml)(flag.reporter_alias)}\n`;
            message += `  Reason: ${(0, telegram_1.escapeHtml)(flag.reason)}\n`;
            message += `  ${timeAgo}\n\n`;
        }
        if (flags.length > 15) {
            message += `\n<i>...and ${flags.length - 15} more</i>\n`;
        }
        message += `\nUse <code>/flags</code> command to review and manage flagged content.`;
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:lobby")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error fetching flags", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error loading flags");
    }
});
/**
 * View rate limited users
 */
exports.dataActionsCallbacks.callbackQuery("admin_action:ratelimits", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin" && user.role !== "mod") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    try {
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        // TODO: Implement getAllRateLimitStats function in rateLimit service
        const allStats = []; // getAllRateLimitStats();
        // Filter only auto-blocked users
        const blockedUsers = allStats.filter((stat) => stat.autoBlocked);
        if (blockedUsers.length === 0) {
            await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>No Rate Limited Users</b>\n\n` +
                `No users are currently auto-blocked for rate limiting.`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("⬅️ Back", "admin_action:lobby")
                    .text("❌ Close", "admin_action:close"),
            });
            await (0, helpers_1.safeAnswerCallback)(ctx);
            return;
        }
        let message = `⏱️ <b>Rate Limited Users</b> (${blockedUsers.length})\n\n`;
        message += `<i>Users currently auto-blocked for excessive messaging</i>\n\n`;
        // Show progress bar for processing
        let processed = 0;
        let lastUpdate = 0;
        const total = Math.min(blockedUsers.length, 15);
        for (const stat of blockedUsers.slice(0, 15)) {
            const targetUser = await getUserById(stat.userId);
            const userDisplay = targetUser?.alias || `User ${stat.userId}`;
            message += `• <b>${(0, telegram_1.escapeHtml)(userDisplay)}</b>\n`;
            message += `  Messages: ${stat.messageCount}/${stat.maxMessages}\n`;
            message += `  Window: ${stat.windowMs / 1000}s\n\n`;
            processed++;
            // Update progress periodically
            if ((0, progressBar_1.shouldUpdateProgress)(processed, total, lastUpdate)) {
                const progressBar = (0, progressBar_1.createProgressBar)(processed, total, 15);
                await (0, helpers_1.safeEditMessageText)(ctx, `⏱️ <b>Loading Rate Limited Users...</b>\n\n${progressBar}\n\nProcessing ${processed}/${total} users...`, { parse_mode: "HTML" });
                lastUpdate = processed;
            }
        }
        if (blockedUsers.length > 15) {
            message += `\n<i>...and ${blockedUsers.length - 15} more</i>\n`;
        }
        message += `\nTo unblock a user, use:\n<code>/unblock &lt;alias&gt;</code>`;
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:lobby")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error fetching rate limits", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error loading rate limits");
    }
});
/**
 * View queue statistics (redirect to system control)
 */
exports.dataActionsCallbacks.callbackQuery("admin_action:queuestats", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    // Redirect to the control:queuestats action in systemControl module
    // This is handled by firing the other action
    try {
        // Manually trigger the system control queue stats
        const { getAggregatedBullMQStats } = await Promise.resolve().then(() => __importStar(require("../../../services/bullmqStatsAggregator")));
        const { formatBullMQStatsMessage } = await Promise.resolve().then(() => __importStar(require("../shared/utilities")));
        const stats = await getAggregatedBullMQStats();
        const message = formatBullMQStatsMessage(stats);
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("🔄 Refresh", "control:queuestats:refresh")
                .row()
                .text("⬅️ Back", "admin_action:lobby")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error showing queue stats", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error loading queue stats");
    }
});
