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
exports.memberManagementHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../services/user");
const statsService_1 = require("../../services/statsService");
const telegram_1 = require("../../../utils/telegram");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const shared_1 = require("./shared");
exports.memberManagementHandler = new grammy_1.Composer();
/**
 * Helper function to get member counts for all tabs
 */
async function getMemberCounts() {
    const [activeMembers, inactiveMembers, bannedCount] = await Promise.all([
        (0, user_1.getActiveMembersForList)(),
        (0, user_1.getInactiveMembersForList)(),
        (0, user_1.getTotalBannedCount)(),
    ]);
    return {
        active: activeMembers.length,
        inactive: inactiveMembers.length,
        banned: bannedCount,
    };
}
/**
 * Helper function to get members by tab type
 */
async function getMembersByTab(tab) {
    let members;
    switch (tab) {
        case "active":
            members = await (0, user_1.getActiveMembersForList)();
            break;
        case "inactive":
            members = await (0, user_1.getInactiveMembersForList)();
            break;
        case "banned":
            members = await (0, user_1.getBannedMembers)();
            break;
    }
    return members
        .filter((u) => u.alias !== null)
        .map((u) => ({
        id: u.id,
        alias: u.alias,
        role: u.role,
        is_whitelisted: u.is_whitelisted,
    }))
        .sort((a, b) => a.alias.localeCompare(b.alias)); // Sort alphabetically
}
/**
 * Helper function to create tab buttons for members list
 */
async function createTabButtons(currentTab) {
    const counts = await getMemberCounts();
    return [
        {
            text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
            callback_data: `members_tab:active:0`,
        },
        {
            text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`,
            callback_data: `members_tab:inactive:0`,
        },
        {
            text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
            callback_data: `members_tab:banned:0`,
        },
    ];
}
/**
 * Helper function to get letter range groups for quick navigation
 */
function getLetterGroups(users) {
    // Define letter ranges
    const ranges = [
        { label: "A-E", start: "A", end: "E" },
        { label: "F-J", start: "F", end: "J" },
        { label: "K-O", start: "K", end: "O" },
        { label: "P-T", start: "P", end: "T" },
        { label: "U-Z", start: "U", end: "Z" },
    ];
    const rangeGroups = [];
    ranges.forEach((range) => {
        // Find the first user whose alias starts with a letter in this range
        for (let i = 0; i < users.length; i++) {
            const firstLetter = users[i].alias[0].toUpperCase();
            if (firstLetter >= range.start && firstLetter <= range.end) {
                rangeGroups.push({
                    label: range.label,
                    page: Math.floor(i / 10),
                });
                break; // Only add the first occurrence of this range
            }
        }
    });
    return rangeGroups;
}
/**
 * /user command - Show detailed information about a user
 */
exports.memberManagementHandler.command("user", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const args = ctx.message.text.split(" ").slice(1);
    // Check if this is a reply to a message
    let targetAlias = null;
    if (args.length === 0) {
        const replyResult = await (0, shared_1.getAliasFromReply)(ctx);
        if (replyResult.alias) {
            targetAlias = replyResult.alias;
        }
        else if (replyResult.errorMessage) {
            await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
            return;
        }
    }
    else {
        targetAlias = args.join(" ");
    }
    if (!targetAlias) {
        await ctx.reply("❓ <b>User Info</b>\n\n" +
            "Usage: `/user <alias>` or reply to a message with `/user`\n\n" +
            "Shows detailed information about a user with moderation actions.", { parse_mode: "HTML" });
        return;
    }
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
    const userInfo = await (0, statsService_1.getUserInfoForMod)(targetUser.id);
    if (!userInfo) {
        await ctx.reply("❌ Could not retrieve user information.");
        return;
    }
    await ctx.reply(userInfo, {
        parse_mode: "HTML",
        reply_markup: (0, telegram_1.createUserInfoKeyboard)(targetUser.id, false, false, undefined, "active", targetUser.alias || undefined),
    });
});
/**
 * /members command - paginated member list with tabs (admin only)
 */
exports.memberManagementHandler.command("members", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const currentTab = "active"; // Default tab
    const page = 0;
    // Get members for current tab
    const users = await getMembersByTab(currentTab);
    const totalPages = Math.ceil(users.length / 10);
    if (users.length === 0) {
        await ctx.reply("No members found in this category.");
        return;
    }
    const keyboard = (0, telegram_1.createMemberListKeyboard)(users, page, totalPages, currentTab);
    // Create tab buttons
    const tabButtons = await createTabButtons(currentTab);
    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroups(users);
    const letterButtons = letterGroups.length > 0
        ? [
            letterGroups.map((lg) => ({
                text: lg.label,
                callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
            })),
        ]
        : [];
    // Tab label for header
    const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);
    // Add all buttons together
    const allButtons = [
        tabButtons,
        ...letterButtons,
        ...keyboard.inline_keyboard,
        [{ text: "🔍 Search Members", callback_data: "search_members" }],
    ];
    await ctx.reply(`👥 <b>Lobby Members - ${tabLabel}</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
        `Quick jump by letter or click an alias:`, {
        parse_mode: "HTML",
        reply_markup: {
            inline_keyboard: allButtons,
        },
    });
});
/**
 * /checkblocked command - Check for blocked/deleted users (queued)
 */
exports.memberManagementHandler.command("checkblocked", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        // Enqueue the admin operation job
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "checkBlocked",
            createdAt: Date.now(),
        });
        if (result.success) {
            await ctx.reply("✅ <b>Check Blocked Users - Job Queued</b>\n\n" +
                `Your request has been queued for processing.\n\n` +
                `Job ID: <code>${result.jobId}</code>\n\n` +
                `You will receive the results shortly. The bot will remain responsive while this processes in the background.`, { parse_mode: "HTML" });
            logger_1.logger.info(`Admin ${user.alias} queued checkBlocked operation`, {
                jobId: result.jobId,
            });
        }
        else {
            throw new Error(result.error || "Failed to enqueue job");
        }
    }
    catch (error) {
        logger_1.logger.error("Error enqueueing checkBlocked job", { error });
        await (0, auditLog_1.logCriticalError)("Failed to enqueue checkBlocked job", {
            admin: user.alias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred while queueing the operation. Check the logs for details.", { parse_mode: "HTML" });
    }
});
