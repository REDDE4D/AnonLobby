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
exports.approvalCommandsHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const shared_1 = require("../shared");
const telegram_1 = require("../../../../utils/telegram");
const approvalService_1 = require("../../../services/approvalService");
const user_1 = require("../../../services/user");
const settingsManager_1 = require("../../../../utils/settingsManager");
const settingsService_1 = require("../../../services/settingsService");
exports.approvalCommandsHandler = new grammy_1.Composer();
/**
 * Helper function to format time ago
 */
function getTimeAgo(date) {
    const now = new Date();
    const diffMs = now.getTime() - new Date(date).getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);
    if (diffMins < 1)
        return "just now";
    if (diffMins < 60)
        return `${diffMins}m ago`;
    if (diffHours < 24)
        return `${diffHours}h ago`;
    return `${diffDays}d ago`;
}
/**
 * /pendingapprovals command - list all pending approval requests with remove options (admin only)
 */
exports.approvalCommandsHandler.command("pendingapprovals", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const pendingApprovals = await (0, approvalService_1.getAllPendingApprovals)();
        if (pendingApprovals.length === 0) {
            await ctx.reply("✅ No pending approval requests found.");
            return;
        }
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        // Build message with approval list
        let message = `📋 <b>Pending Approval Requests</b>\n\n`;
        message += `Found ${pendingApprovals.length} pending approval${pendingApprovals.length > 1 ? "s" : ""}:\n\n`;
        // Create keyboard for each approval
        const keyboard = new InlineKeyboard();
        for (const approval of pendingApprovals) {
            const approvalUser = await (0, user_1.getUserById)(approval.user_id);
            const userAlias = approvalUser?.alias || `User #${approval.user_id}`;
            const messageIds = JSON.parse(approval.message_ids);
            const timeAgo = getTimeAgo(approval.created_at);
            message += `• ${(0, telegram_1.escapeHtml)(userAlias)} - ${messageIds.length} media (${timeAgo})\n`;
            // Add remove button for this approval
            keyboard.text(`🗑️ Remove ${userAlias}`, `remove_approval:${approval.id}`).row();
        }
        // Add "Remove All" button at the bottom
        keyboard.text("🗑️ Remove All", "remove_all_approvals");
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        logger_1.logger.info(`Pending approvals list viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error listing pending approvals", { error });
        await ctx.reply("❌ An error occurred while fetching pending approvals.");
    }
});
/**
 * /incompleteusers command - list all users who contacted the bot but never started approval flow (admin only)
 */
exports.approvalCommandsHandler.command("incompleteusers", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
        // Get all users with null alias AND null joined_at
        // These are users who contacted the bot but never started the approval flow
        const incompleteUsers = await queryMany(`SELECT id, telegram_id, created_at, last_active_at, first_name, last_name, username
       FROM users
       WHERE alias IS NULL
       AND joined_at IS NULL
       ORDER BY created_at DESC`);
        if (incompleteUsers.length === 0) {
            await ctx.reply("✅ No incomplete users found.");
            return;
        }
        // Build message with user list
        let message = `👥 <b>Incomplete Users</b>\n\n`;
        message += `Found ${incompleteUsers.length} user${incompleteUsers.length > 1 ? "s" : ""} who contacted the bot but never started the approval flow:\n\n`;
        // Show first 20 users (to avoid message length limits)
        const displayLimit = 20;
        const usersToDisplay = incompleteUsers.slice(0, displayLimit);
        for (const incompleteUser of usersToDisplay) {
            const timeAgo = getTimeAgo(incompleteUser.created_at);
            const name = incompleteUser.first_name ||
                incompleteUser.username ||
                `User #${incompleteUser.telegram_id}`;
            const lastActive = getTimeAgo(incompleteUser.last_active_at);
            message += `• ${(0, telegram_1.escapeHtml)(name)} (ID: ${incompleteUser.telegram_id})\n`;
            message += `  Created: ${timeAgo} | Last active: ${lastActive}\n\n`;
        }
        if (incompleteUsers.length > displayLimit) {
            message += `\n<i>...and ${incompleteUsers.length - displayLimit} more</i>\n`;
        }
        message += `\n<b>Note:</b> These users contacted /start but never set an alias.`;
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
                .text("🗑️ Remove All Incomplete Users", "remove_all_incomplete"),
        });
        logger_1.logger.info(`Incomplete users list viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error listing incomplete users", { error });
        await ctx.reply("❌ An error occurred while fetching incomplete users.");
    }
});
/**
 * /viewadmins command - list all bot admins (admin only)
 */
exports.approvalCommandsHandler.command("viewadmins", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getAllAdmins } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        const admins = await getAllAdmins();
        if (admins.length === 0) {
            await ctx.reply("❌ No admins found in the system.");
            return;
        }
        let message = `👑 <b>Bot Administrators</b>\n\n`;
        message += `Total Admins: ${admins.length}\n\n`;
        for (const admin of admins) {
            message += `• ${(0, telegram_1.escapeHtml)(admin.alias || "Unknown")} (ID: ${admin.telegram_id})\n`;
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Admins list viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error listing admins", { error });
        await ctx.reply("❌ An error occurred while fetching admins.");
    }
});
/**
 * /viewmoderators command - list all bot moderators (admin only)
 */
exports.approvalCommandsHandler.command("viewmoderators", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getAllMods } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        const moderators = await getAllMods();
        if (moderators.length === 0) {
            await ctx.reply("❌ No moderators found in the system.");
            return;
        }
        let message = `👥 <b>Bot Moderators</b>\n\n`;
        message += `Total Moderators: ${moderators.length}\n\n`;
        for (const moderator of moderators) {
            message += `• ${(0, telegram_1.escapeHtml)(moderator.alias || "Unknown")} (ID: ${moderator.telegram_id})\n`;
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Moderators list viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error listing moderators", { error });
        await ctx.reply("❌ An error occurred while fetching moderators.");
    }
});
/**
 * Get all whitelisted users (admin only)
 */
exports.approvalCommandsHandler.command("viewwhitelist", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getAllWhitelistedUsers } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
        const whitelistedUsers = await getAllWhitelistedUsers();
        if (whitelistedUsers.length === 0) {
            await ctx.reply("✅ No whitelisted users found.");
            return;
        }
        let message = `🛡️ <b>Whitelisted Users</b>\n\n`;
        message += `Total Whitelisted Users: ${whitelistedUsers.length}\n\n`;
        for (const whitelistedUser of whitelistedUsers) {
            message += `• ${(0, telegram_1.escapeHtml)(whitelistedUser.alias || "Unknown")} (ID: ${whitelistedUser.telegram_id})\n`;
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Whitelisted users list viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error listing whitelisted users", { error });
        await ctx.reply("❌ An error occurred while fetching whitelisted users.");
    }
});
/**
 * /recreateapprovals command - recreate approval notifications for pending approvals (admin only, queued)
 */
exports.approvalCommandsHandler.command("recreateapprovals", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        // Enqueue the admin operation job
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        const { config } = await Promise.resolve().then(() => __importStar(require("../../../../utils/config")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "recreateApprovals",
            data: {
                // Pass admin group chat ID so worker uses the correct group
                adminGroupChatId: config.adminGroupChatId,
            },
            createdAt: Date.now(),
        });
        if (result.success) {
            await ctx.reply("✅ <b>Recreate Approvals - Job Queued</b>\n\n" +
                `Your request has been queued for processing.\n\n` +
                `Job ID: <code>${result.jobId}</code>\n\n` +
                `Approval notifications will be recreated shortly. The bot will remain responsive while this processes in the background.`, { parse_mode: "HTML" });
            logger_1.logger.info(`Admin ${user.alias} queued recreateApprovals operation`, {
                jobId: result.jobId,
            });
        }
        else {
            throw new Error(result.error || "Failed to enqueue job");
        }
    }
    catch (error) {
        logger_1.logger.error("Error enqueueing recreateApprovals job", { error });
        await ctx.reply("❌ An error occurred while queueing the operation. Check the logs for details.", { parse_mode: "HTML" });
    }
});
/**
 * /allowregister <telegram_id> - Allow a specific Telegram ID to register when registration is closed (admin only)
 */
exports.approvalCommandsHandler.command("allowregister", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const args = ctx.message.text.split(" ").slice(1);
    if (args.length === 0) {
        await ctx.reply("❌ <b>Usage:</b> <code>/allowregister &lt;telegram_id&gt;</code>\n\n" +
            "This allows a specific Telegram ID to register even when registration is closed.", { parse_mode: "HTML" });
        return;
    }
    const telegramId = parseInt(args[0], 10);
    if (isNaN(telegramId) || telegramId <= 0) {
        await ctx.reply("❌ Invalid Telegram ID. Please provide a valid numeric ID.");
        return;
    }
    try {
        const currentAllowed = settingsManager_1.settingsManager.getRegistrationAllowedIds();
        if (currentAllowed.includes(telegramId)) {
            await ctx.reply(`ℹ️ Telegram ID <code>${telegramId}</code> is already on the registration allowlist.`, { parse_mode: "HTML" });
            return;
        }
        const newAllowed = [...currentAllowed, telegramId];
        await (0, settingsService_1.updateSetting)("registration_allowed_ids", newAllowed, user.telegram_id);
        await settingsManager_1.settingsManager.refresh();
        await ctx.reply(`✅ <b>Registration Allowlist Updated</b>\n\n` +
            `Telegram ID <code>${telegramId}</code> can now register even when registration is closed.\n\n` +
            `Total allowed IDs: ${newAllowed.length}`, { parse_mode: "HTML" });
        logger_1.logger.info(`Admin ${user.alias} added ${telegramId} to registration allowlist`);
    }
    catch (error) {
        logger_1.logger.error("Error adding to registration allowlist", { error, telegramId });
        await ctx.reply("❌ An error occurred while updating the allowlist.");
    }
});
/**
 * /denyregister <telegram_id> - Remove a Telegram ID from the registration allowlist (admin only)
 */
exports.approvalCommandsHandler.command("denyregister", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const args = ctx.message.text.split(" ").slice(1);
    if (args.length === 0) {
        await ctx.reply("❌ <b>Usage:</b> <code>/denyregister &lt;telegram_id&gt;</code>\n\n" +
            "This removes a Telegram ID from the registration allowlist.", { parse_mode: "HTML" });
        return;
    }
    const telegramId = parseInt(args[0], 10);
    if (isNaN(telegramId) || telegramId <= 0) {
        await ctx.reply("❌ Invalid Telegram ID. Please provide a valid numeric ID.");
        return;
    }
    try {
        const currentAllowed = settingsManager_1.settingsManager.getRegistrationAllowedIds();
        if (!currentAllowed.includes(telegramId)) {
            await ctx.reply(`ℹ️ Telegram ID <code>${telegramId}</code> is not on the registration allowlist.`, { parse_mode: "HTML" });
            return;
        }
        const newAllowed = currentAllowed.filter((id) => id !== telegramId);
        await (0, settingsService_1.updateSetting)("registration_allowed_ids", newAllowed, user.telegram_id);
        await settingsManager_1.settingsManager.refresh();
        await ctx.reply(`✅ <b>Registration Allowlist Updated</b>\n\n` +
            `Telegram ID <code>${telegramId}</code> has been removed from the allowlist.\n\n` +
            `Remaining allowed IDs: ${newAllowed.length}`, { parse_mode: "HTML" });
        logger_1.logger.info(`Admin ${user.alias} removed ${telegramId} from registration allowlist`);
    }
    catch (error) {
        logger_1.logger.error("Error removing from registration allowlist", { error, telegramId });
        await ctx.reply("❌ An error occurred while updating the allowlist.");
    }
});
/**
 * /viewallowlist - View all Telegram IDs on the registration allowlist (admin only)
 */
exports.approvalCommandsHandler.command("viewallowlist", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const allowedIds = settingsManager_1.settingsManager.getRegistrationAllowedIds();
        const registrationOpen = settingsManager_1.settingsManager.getRegistrationOpen();
        let message = `📋 <b>Registration Allowlist</b>\n\n`;
        message += `Registration Status: ${registrationOpen ? "✅ Open" : "🚫 Closed"}\n\n`;
        if (allowedIds.length === 0) {
            message += `<i>No Telegram IDs on the allowlist.</i>\n\n`;
        }
        else {
            message += `<b>Allowed IDs (${allowedIds.length}):</b>\n`;
            for (const id of allowedIds) {
                message += `• <code>${id}</code>\n`;
            }
            message += `\n`;
        }
        message += `<b>Commands:</b>\n`;
        message += `• <code>/allowregister &lt;id&gt;</code> - Add ID to allowlist\n`;
        message += `• <code>/denyregister &lt;id&gt;</code> - Remove ID from allowlist`;
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Registration allowlist viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error viewing registration allowlist", { error });
        await ctx.reply("❌ An error occurred while fetching the allowlist.");
    }
});
