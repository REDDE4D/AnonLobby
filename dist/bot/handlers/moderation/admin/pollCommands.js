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
exports.pollCommandsHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const shared_1 = require("../shared");
const telegram_1 = require("../../../../utils/telegram");
exports.pollCommandsHandler = new grammy_1.Composer();
/**
 * Format time remaining in human-readable format
 */
function formatTimeRemaining(seconds) {
    if (seconds < 60) {
        return `${seconds}s`;
    }
    else if (seconds < 3600) {
        const minutes = Math.floor(seconds / 60);
        return `${minutes}m`;
    }
    else if (seconds < 86400) {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }
    else {
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    }
}
/**
 * /pollhistory command - view poll history (admin only)
 */
exports.pollCommandsHandler.command("pollhistory", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    try {
        const { getRecentPolls, getPollStats, getTotalPollCount } = await Promise.resolve().then(() => __importStar(require("../../../services/pollService")));
        // Get statistics
        const stats = await getPollStats();
        const totalCount = await getTotalPollCount();
        // Get recent polls (last 10)
        const recentPolls = await getRecentPolls(10);
        let message = "📊 <b>Poll History</b>\n\n";
        // Show statistics
        message += `<b>Statistics:</b>\n`;
        message += `  • Total polls: ${stats.totalPolls}\n`;
        message += `  • Regular polls: ${stats.totalRegular}\n`;
        message += `  • Quiz polls: ${stats.totalQuiz}\n`;
        message += `  • Successfully sent: ${stats.totalSent}\n`;
        message += `  • Average recipients: ${stats.averageSentTo}\n\n`;
        if (recentPolls.length === 0) {
            message += `<i>No polls have been created yet.</i>\n\n`;
            message += `Use /createpoll to create your first poll!`;
        }
        else {
            message += `<b>Recent Polls (last ${recentPolls.length}):</b>\n\n`;
            for (const poll of recentPolls) {
                const pollType = poll.poll_type === "quiz" ? "🎓 Quiz" : "📊 Poll";
                const votingType = poll.is_anonymous ? "🔒" : "🔓";
                const multipleChoice = poll.allows_multiple_answers ? "☑️" : "◻️";
                const createdAt = new Date(poll.created_at).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                });
                message += `<b>ID ${poll.id}</b> • ${pollType} ${votingType} ${multipleChoice}\n`;
                message += `<b>Q:</b> ${(0, telegram_1.escapeHtml)(poll.question.substring(0, 60))}${poll.question.length > 60 ? "..." : ""}\n`;
                message += `<b>Options:</b> ${poll.options.length} • `;
                message += `<b>Sent to:</b> ${poll.sent_to_count}`;
                if (poll.failed_count > 0) {
                    message += ` (${poll.failed_count} failed)`;
                }
                message += `\n`;
                message += `<b>By:</b> ${(0, telegram_1.escapeHtml)(poll.created_by_alias)} • `;
                message += `<b>When:</b> ${createdAt}\n\n`;
            }
            if (totalCount > 10) {
                message += `<i>Showing 10 of ${totalCount} polls</i>\n\n`;
            }
            message += `\n<b>Commands:</b>\n`;
            message += `• <code>/pollinfo &lt;id&gt;</code> - View poll details\n`;
            message += `• <code>/searchpolls &lt;text&gt;</code> - Search polls`;
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Poll history viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error viewing poll history", { error });
        await ctx.reply("❌ An error occurred while fetching poll history.");
    }
});
/**
 * /pollinfo command - view detailed poll information (admin only)
 */
exports.pollCommandsHandler.command("pollinfo", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Poll Info</b>\n\n" +
            "Usage: <code>/pollinfo &lt;poll_id&gt;</code>\n\n" +
            "Get detailed information about a specific poll.\n\n" +
            "Example: <code>/pollinfo 5</code>", { parse_mode: "HTML" });
        return;
    }
    const pollId = parseInt(parts[1], 10);
    if (isNaN(pollId)) {
        await ctx.reply("❌ Invalid poll ID. Please provide a numeric ID.");
        return;
    }
    try {
        const { getPollById } = await Promise.resolve().then(() => __importStar(require("../../../services/pollService")));
        const poll = await getPollById(pollId);
        if (!poll) {
            await ctx.reply(`❌ Poll with ID ${pollId} not found.`);
            return;
        }
        const pollType = poll.poll_type === "quiz" ? "🎓 Quiz" : "📊 Regular Poll";
        const votingType = poll.is_anonymous ? "🔒 Anonymous" : "🔓 Public";
        const multipleChoice = poll.allows_multiple_answers
            ? "☑️ Multiple choice"
            : "◻️ Single choice";
        const createdAt = new Date(poll.created_at).toLocaleString("en-US", {
            dateStyle: "medium",
            timeStyle: "short",
        });
        const sentAt = poll.sent_at
            ? new Date(poll.sent_at).toLocaleString("en-US", {
                dateStyle: "medium",
                timeStyle: "short",
            })
            : "Not sent yet";
        let message = `📊 <b>Poll #${poll.id}</b>\n\n`;
        message += `<b>Question:</b>\n${(0, telegram_1.escapeHtml)(poll.question)}\n\n`;
        message += `<b>Options:</b>\n`;
        poll.options.forEach((opt, idx) => {
            const isCorrect = poll.poll_type === "quiz" && poll.correct_option_id === idx;
            const marker = isCorrect ? "✅ " : "";
            message += `${idx + 1}. ${marker}${(0, telegram_1.escapeHtml)(opt)}\n`;
        });
        message += `\n`;
        message += `<b>Settings:</b>\n`;
        message += `  • Type: ${pollType}\n`;
        message += `  • Voting: ${votingType}\n`;
        message += `  • Mode: ${multipleChoice}\n`;
        if (poll.poll_type === "quiz") {
            if (poll.explanation) {
                message += `  • Explanation: ${(0, telegram_1.escapeHtml)(poll.explanation)}\n`;
            }
        }
        if (poll.close_date) {
            const closeDate = new Date(poll.close_date * 1000).toLocaleString("en-US", {
                dateStyle: "medium",
                timeStyle: "short",
            });
            message += `  • Auto-closes: ${closeDate}\n`;
        }
        message += `\n`;
        message += `<b>Delivery:</b>\n`;
        message += `  • Successfully sent: ${poll.sent_to_count}\n`;
        if (poll.failed_count > 0) {
            message += `  • Failed: ${poll.failed_count}\n`;
        }
        message += `\n`;
        message += `<b>Metadata:</b>\n`;
        message += `  • Created by: ${(0, telegram_1.escapeHtml)(poll.created_by_alias)}\n`;
        message += `  • Created at: ${createdAt}\n`;
        message += `  • Sent at: ${sentAt}\n`;
        if (poll.job_id) {
            message += `  • Job ID: <code>${poll.job_id}</code>\n`;
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Poll ${pollId} info viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error viewing poll info", { error, pollId });
        await ctx.reply("❌ An error occurred while fetching poll information.");
    }
});
/**
 * /searchpolls command - search polls by question text (admin only)
 */
exports.pollCommandsHandler.command("searchpolls", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ").slice(1);
    if (parts.length === 0) {
        await ctx.reply("❓ <b>Search Polls</b>\n\n" +
            "Usage: <code>/searchpolls &lt;search term&gt;</code>\n\n" +
            "Search polls by question text.\n\n" +
            "Example: <code>/searchpolls favorite color</code>", { parse_mode: "HTML" });
        return;
    }
    const searchTerm = parts.join(" ");
    try {
        const { searchPolls } = await Promise.resolve().then(() => __importStar(require("../../../services/pollService")));
        const results = await searchPolls(searchTerm, 10);
        if (results.length === 0) {
            await ctx.reply(`🔍 No polls found matching: <b>${(0, telegram_1.escapeHtml)(searchTerm)}</b>`, { parse_mode: "HTML" });
            return;
        }
        let message = `🔍 <b>Search Results</b>\n\n`;
        message += `Found ${results.length} poll${results.length !== 1 ? "s" : ""} matching: <b>${(0, telegram_1.escapeHtml)(searchTerm)}</b>\n\n`;
        for (const poll of results) {
            const pollType = poll.poll_type === "quiz" ? "🎓" : "📊";
            const createdAt = new Date(poll.created_at).toLocaleString("en-US", {
                month: "short",
                day: "numeric",
            });
            message += `<b>ID ${poll.id}</b> ${pollType} • `;
            message += `${(0, telegram_1.escapeHtml)(poll.question.substring(0, 50))}${poll.question.length > 50 ? "..." : ""}\n`;
            message += `By ${(0, telegram_1.escapeHtml)(poll.created_by_alias)} • ${createdAt} • `;
            message += `Sent to ${poll.sent_to_count}\n\n`;
        }
        message += `\nUse <code>/pollinfo &lt;id&gt;</code> to view details.`;
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Poll search by ${user.alias}: "${searchTerm}"`);
    }
    catch (error) {
        logger_1.logger.error("Error searching polls", { error, searchTerm });
        await ctx.reply("❌ An error occurred while searching polls.");
    }
});
/**
 * /pollresults command - view poll voting results (admin only)
 */
exports.pollCommandsHandler.command("pollresults", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    if (parts.length < 2) {
        await ctx.reply("❓ <b>Poll Results</b>\n\n" +
            "Usage: <code>/pollresults &lt;poll_id&gt;</code>\n\n" +
            "View detailed voting results for a poll.\n\n" +
            "Example: <code>/pollresults 5</code>", { parse_mode: "HTML" });
        return;
    }
    const pollId = parseInt(parts[1], 10);
    if (isNaN(pollId)) {
        await ctx.reply("❌ Invalid poll ID. Please provide a numeric ID.");
        return;
    }
    try {
        const { getPollById } = await Promise.resolve().then(() => __importStar(require("../../../services/pollService")));
        const { getPollResults, getRecentVoters } = await Promise.resolve().then(() => __importStar(require("../../../services/voteService")));
        const poll = await getPollById(pollId);
        if (!poll) {
            await ctx.reply(`❌ Poll with ID ${pollId} not found.`);
            return;
        }
        const results = await getPollResults(pollId, !poll.is_anonymous);
        if (!results) {
            await ctx.reply("❌ Could not load poll results.");
            return;
        }
        let message = `📊 <b>Poll Results #${pollId}</b>\n\n`;
        message += `<b>Q:</b> ${(0, telegram_1.escapeHtml)(poll.question)}\n\n`;
        // Show options with vote counts and percentages
        poll.options.forEach((option, index) => {
            const voteCount = results.vote_counts[index] || 0;
            const percentage = results.percentages[index] || 0;
            // Visual progress bar
            const barLength = 10;
            const filledBars = Math.round((percentage / 100) * barLength);
            const progressBar = "▰".repeat(filledBars) + "▱".repeat(barLength - filledBars);
            // Mark correct answer for quiz polls
            const isCorrectAnswer = poll.poll_type === "quiz" && poll.correct_option_id === index;
            const correctMark = isCorrectAnswer ? " ✅" : "";
            message += `${index + 1}. ${(0, telegram_1.escapeHtml)(option)}${correctMark}\n`;
            message += `   ${progressBar} ${percentage.toFixed(1)}% (${voteCount} vote${voteCount !== 1 ? "s" : ""})\n\n`;
        });
        message += `━━━━━━━━━━━━━━━━━━━━\n\n`;
        // Show statistics
        message += `<b>Statistics:</b>\n`;
        message += `  • Unique voters: ${results.unique_voters}\n`;
        message += `  • Total votes: ${results.total_votes}\n`;
        message += `  • Sent to: ${poll.sent_to_count} users\n`;
        message += `  • Participation: ${((results.unique_voters / poll.sent_to_count) *
            100).toFixed(1)}%\n\n`;
        // Show voting type
        message += `<b>Settings:</b>\n`;
        message += `  • Type: ${poll.poll_type === "quiz" ? "Quiz 📝" : "Regular 📊"}\n`;
        message += `  • Voting: ${poll.is_anonymous ? "Anonymous 🎭" : "Public 🔓"}\n`;
        message += `  • Mode: ${poll.allows_multiple_answers ? "Multiple choice ☑️" : "Single choice ⚪"}\n`;
        message += `  • Status: ${poll.is_closed ? "Closed 🔒" : "Active ✅"}\n\n`;
        // Show recent voters
        const recentVoters = await getRecentVoters(pollId, 5);
        if (recentVoters.length > 0) {
            message += `<b>Recent Voters:</b>\n`;
            recentVoters.forEach((voter) => {
                const votedAt = new Date(voter.voted_at).toLocaleString("en-US", {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                });
                message += `  • ${(0, telegram_1.escapeHtml)(voter.alias)} - ${votedAt}\n`;
            });
            message += `\n`;
        }
        // For quiz polls, show explanation
        if (poll.poll_type === "quiz" && poll.explanation) {
            message += `<b>Explanation:</b>\n${(0, telegram_1.escapeHtml)(poll.explanation)}\n\n`;
        }
        // Show close date info
        if (poll.close_date && !poll.is_closed) {
            const now = Math.floor(Date.now() / 1000);
            const timeLeft = poll.close_date - now;
            if (timeLeft > 0) {
                const timeLeftStr = formatTimeRemaining(timeLeft);
                message += `⏰ <b>Auto-closes in:</b> ${timeLeftStr}\n\n`;
            }
        }
        else if (poll.is_closed && poll.closed_at) {
            const closedAt = new Date(poll.closed_at).toLocaleString("en-US", {
                dateStyle: "medium",
                timeStyle: "short",
            });
            message += `🔒 <b>Closed at:</b> ${closedAt}\n\n`;
        }
        message += `<i>💡 Tip: Users can view results by clicking "View Results" on the poll</i>`;
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`Poll ${pollId} results viewed by ${user.alias}`);
    }
    catch (error) {
        logger_1.logger.error("Error viewing poll results", { error, pollId });
        await ctx.reply("❌ An error occurred while fetching poll results.");
    }
});
/**
 * /repostpoll command - Manually repost a poll (admin only)
 */
exports.pollCommandsHandler.command("repostpoll", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    const user = ctx.dbUser;
    const args = ctx.message.text.split(" ").slice(1);
    if (args.length !== 1) {
        await ctx.reply("❌ Usage: /repostpoll <poll_id>\n\n" + "Example: /repostpoll 123", { parse_mode: "HTML" });
        return;
    }
    const pollId = parseInt(args[0], 10);
    if (isNaN(pollId)) {
        await ctx.reply("❌ Invalid poll ID. Must be a number.");
        return;
    }
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        // Trigger repost with manual flag
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "repostPoll",
            data: {
                pollId,
                isManualRepost: true,
            },
            createdAt: Date.now(),
        });
        if (result.success) {
            await ctx.reply(`✅ Poll #${pollId} repost queued!\n\n` +
                `Job ID: <code>${result.jobId}</code>\n\n` +
                `The poll will be reposted to all active users shortly.`, { parse_mode: "HTML" });
            logger_1.logger.info(`Admin ${user.alias} manually triggered repost of poll ${pollId}`, {
                pollId,
                jobId: result.jobId,
            });
        }
        else {
            await ctx.reply(`❌ Failed to queue poll repost\n\n` + `Reason: ${result.error}`, { parse_mode: "HTML" });
        }
    }
    catch (error) {
        logger_1.logger.error("Error in /repostpoll command", { error, pollId });
        await ctx.reply("❌ An error occurred while queueing the poll repost. Check the logs.", { parse_mode: "HTML" });
    }
});
