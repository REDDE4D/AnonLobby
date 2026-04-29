"use strict";
/**
 * Poll Vote Callbacks
 * Handles inline keyboard button callbacks for custom poll voting
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.pollVoteCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
const voteService_1 = require("../../services/voteService");
const pollService_1 = require("../../services/pollService");
const pollFormatter_1 = require("../../services/pollFormatter");
const shared_1 = require("../moderation/shared");
exports.pollVoteCallbacks = new grammy_1.Composer();
// Track temporary multiple-choice selections (not persisted until submit)
const multiChoiceSelections = new Map(); // Key: `${userId}-${pollId}`
/**
 * Handle vote button click
 */
exports.pollVoteCallbacks.callbackQuery(/^vote:(\d+):(\d+)$/, async (ctx) => {
    const pollId = parseInt(ctx.match[1], 10);
    const optionIndex = parseInt(ctx.match[2], 10);
    const user = ctx.dbUser;
    try {
        // Get poll data
        const poll = await (0, pollService_1.getPollById)(pollId);
        if (!poll) {
            await ctx.answerCallbackQuery("❌ Poll not found.");
            return;
        }
        // Check if poll is closed
        if (poll.is_closed) {
            await ctx.answerCallbackQuery("🔒 This poll is closed.");
            return;
        }
        // Validate option index
        if (optionIndex < 0 || optionIndex >= poll.options.length) {
            await ctx.answerCallbackQuery("❌ Invalid option.");
            return;
        }
        if (poll.allows_multiple_answers) {
            // Multiple choice: Toggle selection
            await handleMultipleChoiceVote(ctx, user, poll, pollId, optionIndex);
        }
        else {
            // Single choice: Record vote immediately
            await handleSingleChoiceVote(ctx, user, poll, pollId, optionIndex);
        }
    }
    catch (error) {
        logger_1.logger.error("Error handling vote", { error, pollId, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred. Please try again.");
    }
});
/**
 * Handle single choice vote (immediate submission)
 */
async function handleSingleChoiceVote(ctx, user, poll, pollId, optionIndex) {
    // Record the vote
    await (0, voteService_1.recordVote)(pollId, user.id, user.telegram_id, [optionIndex]);
    // Get updated results
    const results = await (0, voteService_1.getPollResults)(pollId);
    if (results) {
        // Update message with new results
        const updatedMessage = (0, pollFormatter_1.formatPollMessage)(poll, results);
        const currentVote = [optionIndex];
        const updatedKeyboard = (0, pollFormatter_1.createPollKeyboard)(pollId, poll, currentVote);
        try {
            await ctx.editMessageText(updatedMessage, {
                parse_mode: "HTML",
                reply_markup: updatedKeyboard,
            });
        }
        catch (error) {
            // Message might be unchanged
            logger_1.logger.debug("Could not update poll message", { error });
        }
    }
    await ctx.answerCallbackQuery(`✅ Voted for: ${poll.options[optionIndex]}`);
}
/**
 * Handle multiple choice vote (toggle selection, wait for submit)
 */
async function handleMultipleChoiceVote(ctx, user, poll, pollId, optionIndex) {
    const selectionKey = `${user.id}-${pollId}`;
    // Get current selections (from temp storage or database)
    let selectedOptions = multiChoiceSelections.get(selectionKey);
    if (!selectedOptions) {
        // Load existing vote from database
        const existingVote = await (0, voteService_1.getUserVote)(pollId, user.id);
        selectedOptions = existingVote ? [...existingVote.selected_options] : [];
    }
    // Toggle option
    const optionIndexPos = selectedOptions.indexOf(optionIndex);
    if (optionIndexPos >= 0) {
        // Deselect
        selectedOptions.splice(optionIndexPos, 1);
    }
    else {
        // Select
        selectedOptions.push(optionIndex);
    }
    // Store temporary selection
    multiChoiceSelections.set(selectionKey, selectedOptions);
    // Update keyboard to show selections
    const results = await (0, voteService_1.getPollResults)(pollId);
    const updatedMessage = (0, pollFormatter_1.formatPollMessage)(poll, results ?? undefined);
    const updatedKeyboard = (0, pollFormatter_1.createPollKeyboard)(pollId, poll, selectedOptions);
    try {
        await ctx.editMessageText(updatedMessage, {
            parse_mode: "HTML",
            reply_markup: updatedKeyboard,
        });
    }
    catch (error) {
        logger_1.logger.debug("Could not update poll message", { error });
    }
    const optionName = poll.options[optionIndex];
    if (optionIndexPos >= 0) {
        await ctx.answerCallbackQuery(`➖ Deselected: ${optionName}`);
    }
    else {
        await ctx.answerCallbackQuery(`➕ Selected: ${optionName}`);
    }
}
/**
 * Handle submit vote for multiple choice polls
 */
exports.pollVoteCallbacks.callbackQuery(/^poll_submit:(\d+)$/, async (ctx) => {
    const pollId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    const selectionKey = `${user.id}-${pollId}`;
    try {
        const poll = await (0, pollService_1.getPollById)(pollId);
        if (!poll) {
            await ctx.answerCallbackQuery("❌ Poll not found.");
            return;
        }
        if (poll.is_closed) {
            await ctx.answerCallbackQuery("🔒 This poll is closed.");
            return;
        }
        // Get selected options
        const selectedOptions = multiChoiceSelections.get(selectionKey);
        if (!selectedOptions || selectedOptions.length === 0) {
            await ctx.answerCallbackQuery("❌ No options selected.");
            return;
        }
        // Record the vote
        await (0, voteService_1.recordVote)(pollId, user.id, user.telegram_id, selectedOptions);
        // Clear temporary selection
        multiChoiceSelections.delete(selectionKey);
        // Get updated results
        const results = await (0, voteService_1.getPollResults)(pollId);
        if (results) {
            // Update message with new results
            const updatedMessage = (0, pollFormatter_1.formatPollMessage)(poll, results);
            const updatedKeyboard = (0, pollFormatter_1.createPollKeyboard)(pollId, poll, selectedOptions);
            try {
                await ctx.editMessageText(updatedMessage, {
                    parse_mode: "HTML",
                    reply_markup: updatedKeyboard,
                });
            }
            catch (error) {
                logger_1.logger.debug("Could not update poll message", { error });
            }
        }
        const optionNames = selectedOptions.map((idx) => poll.options[idx]).join(", ");
        await ctx.answerCallbackQuery(`✅ Vote submitted: ${optionNames}`);
    }
    catch (error) {
        logger_1.logger.error("Error submitting vote", { error, pollId, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred. Please try again.");
    }
});
/**
 * Handle clear selection for multiple choice polls
 */
exports.pollVoteCallbacks.callbackQuery(/^poll_clear:(\d+)$/, async (ctx) => {
    const pollId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    const selectionKey = `${user.id}-${pollId}`;
    try {
        const poll = await (0, pollService_1.getPollById)(pollId);
        if (!poll) {
            await ctx.answerCallbackQuery("❌ Poll not found.");
            return;
        }
        // Clear temporary selection
        multiChoiceSelections.delete(selectionKey);
        // Remove vote from database
        await (0, voteService_1.removeVote)(pollId, user.id);
        // Get updated results
        const results = await (0, voteService_1.getPollResults)(pollId);
        if (results) {
            // Update message with new results
            const updatedMessage = (0, pollFormatter_1.formatPollMessage)(poll, results);
            const updatedKeyboard = (0, pollFormatter_1.createPollKeyboard)(pollId, poll, []);
            try {
                await ctx.editMessageText(updatedMessage, {
                    parse_mode: "HTML",
                    reply_markup: updatedKeyboard,
                });
            }
            catch (error) {
                logger_1.logger.debug("Could not update poll message", { error });
            }
        }
        await ctx.answerCallbackQuery("🗑️ Selection cleared.");
    }
    catch (error) {
        logger_1.logger.error("Error clearing vote", { error, pollId, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred. Please try again.");
    }
});
/**
 * Handle view results button
 */
exports.pollVoteCallbacks.callbackQuery(/^poll_results:(\d+)$/, async (ctx) => {
    const pollId = parseInt(ctx.match[1], 10);
    try {
        const poll = await (0, pollService_1.getPollById)(pollId);
        if (!poll) {
            await ctx.answerCallbackQuery("❌ Poll not found.");
            return;
        }
        // Get results
        const results = await (0, voteService_1.getPollResults)(pollId);
        if (!results) {
            await ctx.answerCallbackQuery("❌ Could not load results.");
            return;
        }
        // Format detailed results message
        let resultMessage = `📊 <b>Poll Results</b>\n\n`;
        resultMessage += `<b>Q:</b> ${(0, telegram_1.escapeHtml)(poll.question)}\n\n`;
        // Show options with vote counts
        poll.options.forEach((option, index) => {
            const voteCount = results.vote_counts[index] || 0;
            const percentage = results.percentages[index] || 0;
            const isCorrectAnswer = poll.poll_type === "quiz" && poll.correct_option_id === index;
            const correctMark = poll.is_closed && isCorrectAnswer ? " ✅" : "";
            resultMessage += `${index + 1}. ${(0, telegram_1.escapeHtml)(option)}${correctMark}\n`;
            resultMessage += `   ${percentage.toFixed(1)}% (${voteCount} vote${voteCount !== 1 ? "s" : ""})\n\n`;
        });
        resultMessage += `━━━━━━━━━━━━━━━━━━━━\n`;
        resultMessage += `👥 ${results.unique_voters} voter${results.unique_voters !== 1 ? "s" : ""}\n`;
        resultMessage += `🗳️ ${results.total_votes} total vote${results.total_votes !== 1 ? "s" : ""}`;
        if (poll.is_closed) {
            resultMessage += `\n🔒 Poll is closed`;
        }
        await ctx.answerCallbackQuery();
        await ctx.reply(resultMessage, { parse_mode: "HTML" });
    }
    catch (error) {
        logger_1.logger.error("Error viewing poll results", { error, pollId });
        await ctx.answerCallbackQuery("❌ An error occurred. Please try again.");
    }
});
/**
 * Handle admin close poll button
 */
exports.pollVoteCallbacks.callbackQuery(/^poll_admin_close:(\d+)$/, async (ctx) => {
    const pollId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    try {
        if (!(0, shared_1.isAdmin)(ctx)) {
            await ctx.answerCallbackQuery("❌ Admin access required.");
            return;
        }
        const poll = await (0, pollService_1.getPollById)(pollId);
        if (!poll) {
            await ctx.answerCallbackQuery("❌ Poll not found.");
            return;
        }
        if (poll.is_closed) {
            await ctx.answerCallbackQuery("ℹ️ Poll is already closed.");
            return;
        }
        // Close the poll
        await (0, pollService_1.closePoll)(pollId);
        await ctx.answerCallbackQuery("✅ Poll closed.");
        // Notify in chat
        await ctx.reply(`🔒 <b>Poll Closed</b>\n\n` +
            `Poll "${(0, telegram_1.escapeHtml)(poll.question)}" has been closed by admin.\n\n` +
            `Use /pollresults ${pollId} to view final results.`, { parse_mode: "HTML" });
        logger_1.logger.info(`Admin ${user.alias} closed poll ${pollId}`);
    }
    catch (error) {
        logger_1.logger.error("Error closing poll", { error, pollId, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred. Please try again.");
    }
});
/**
 * Handle admin poll info button
 */
exports.pollVoteCallbacks.callbackQuery(/^poll_admin_info:(\d+)$/, async (ctx) => {
    const pollId = parseInt(ctx.match[1], 10);
    try {
        if (!(0, shared_1.isAdmin)(ctx)) {
            await ctx.answerCallbackQuery("❌ Admin access required.");
            return;
        }
        const poll = await (0, pollService_1.getPollById)(pollId);
        if (!poll) {
            await ctx.answerCallbackQuery("❌ Poll not found.");
            return;
        }
        const results = await (0, voteService_1.getPollResults)(pollId);
        let infoMessage = `ℹ️ <b>Poll Information</b>\n\n`;
        infoMessage += `<b>ID:</b> <code>${poll.id}</code>\n`;
        infoMessage += `<b>Question:</b> ${(0, telegram_1.escapeHtml)(poll.question)}\n`;
        infoMessage += `<b>Created by:</b> ${(0, telegram_1.escapeHtml)(poll.created_by_alias)}\n`;
        infoMessage += `<b>Created:</b> ${poll.created_at.toLocaleString()}\n`;
        infoMessage += `<b>Type:</b> ${poll.poll_type === "quiz" ? "Quiz 📝" : "Regular 📊"}\n`;
        infoMessage += `<b>Voting:</b> ${poll.is_anonymous ? "Anonymous 🎭" : "Public 🔓"}\n`;
        infoMessage += `<b>Options:</b> ${poll.allows_multiple_answers ? "Multiple choice ☑️" : "Single choice ⚪"}\n`;
        infoMessage += `<b>Status:</b> ${poll.is_closed ? "Closed 🔒" : "Active ✅"}\n\n`;
        if (results) {
            infoMessage += `<b>Statistics:</b>\n`;
            infoMessage += `  • Sent to: ${poll.sent_to_count} users\n`;
            infoMessage += `  • Voters: ${results.unique_voters}\n`;
            infoMessage += `  • Total votes: ${results.total_votes}\n`;
        }
        if (poll.close_date && !poll.is_closed) {
            const now = Math.floor(Date.now() / 1000);
            const timeLeft = poll.close_date - now;
            if (timeLeft > 0) {
                infoMessage += `\n⏰ <b>Auto-closes in:</b> ${formatTimeRemaining(timeLeft)}`;
            }
        }
        await ctx.answerCallbackQuery();
        await ctx.reply(infoMessage, { parse_mode: "HTML" });
    }
    catch (error) {
        logger_1.logger.error("Error viewing poll info", { error, pollId });
        await ctx.answerCallbackQuery("❌ An error occurred. Please try again.");
    }
});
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
