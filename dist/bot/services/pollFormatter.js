"use strict";
/**
 * Poll Formatter Service
 * Formats custom poll messages and keyboards for inline voting
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatPollMessage = formatPollMessage;
exports.createPollKeyboard = createPollKeyboard;
exports.createPollAdminKeyboard = createPollAdminKeyboard;
const grammy_1 = require("grammy");
const telegram_1 = require("../../utils/telegram");
/**
 * Format a poll message with current results
 */
function formatPollMessage(poll, results) {
    const { question, options, poll_type, is_closed } = poll;
    let message = `📊 <b>${(0, telegram_1.escapeHtml)(question)}</b>\n\n`;
    // Show options with vote counts
    options.forEach((option, index) => {
        const voteCount = results?.vote_counts[index] || 0;
        const percentage = results?.percentages[index] || 0;
        // Visual progress bar
        const barLength = 10;
        const filledBars = Math.round((percentage / 100) * barLength);
        const progressBar = "▰".repeat(filledBars) + "▱".repeat(barLength - filledBars);
        // Checkmark for quiz correct answer (only show when closed)
        const isCorrectAnswer = poll_type === "quiz" && poll.correct_option_id === index;
        const correctMark = is_closed && isCorrectAnswer ? " ✅" : "";
        message += `${index + 1}. ${(0, telegram_1.escapeHtml)(option)}${correctMark}\n`;
        message += `   ${progressBar} ${percentage.toFixed(1)}% (${voteCount} vote${voteCount !== 1 ? "s" : ""})\n\n`;
    });
    // Show total vote statistics
    const totalVotes = results?.total_votes || 0;
    const uniqueVoters = results?.unique_voters || 0;
    message += `━━━━━━━━━━━━━━━━━━━━\n`;
    message += `👥 ${uniqueVoters} voter${uniqueVoters !== 1 ? "s" : ""} • `;
    message += `🗳️ ${totalVotes} total vote${totalVotes !== 1 ? "s" : ""}\n`;
    // Show voting type
    if (!poll.is_anonymous) {
        message += `🔓 Public voting\n`;
    }
    if (poll.allows_multiple_answers) {
        message += `☑️ Multiple choice allowed\n`;
    }
    // Show quiz explanation when closed
    if (is_closed && poll_type === "quiz" && poll.explanation) {
        message += `\n💡 <b>Explanation:</b> ${(0, telegram_1.escapeHtml)(poll.explanation)}\n`;
    }
    // Show poll status
    if (is_closed) {
        message += `\n🔒 <b>Poll Closed</b>`;
    }
    else if (poll.close_date) {
        const now = Math.floor(Date.now() / 1000);
        const timeLeft = poll.close_date - now;
        if (timeLeft > 0) {
            const timeLeftStr = formatTimeRemaining(timeLeft);
            message += `\n⏰ Closes in: ${timeLeftStr}`;
        }
    }
    return message;
}
/**
 * Create inline keyboard for poll voting
 */
function createPollKeyboard(pollId, poll, userSelectedOptions) {
    const keyboard = new grammy_1.InlineKeyboard();
    // Don't show vote buttons if poll is closed
    if (poll.is_closed) {
        return keyboard;
    }
    // Create button for each option
    poll.options.forEach((option, index) => {
        const isSelected = userSelectedOptions?.includes(index) ?? false;
        const emoji = isSelected ? "✅" : "⚪";
        const truncatedOption = option.length > 25 ? option.substring(0, 22) + "..." : option;
        if (index > 0)
            keyboard.row();
        keyboard.text(`${emoji} ${truncatedOption}`, `vote:${pollId}:${index}`);
    });
    // Add view results button
    keyboard.row().text("📊 View Results", `poll_results:${pollId}`);
    // For multiple choice polls, add submit/clear buttons
    if (poll.allows_multiple_answers && userSelectedOptions && userSelectedOptions.length > 0) {
        keyboard.row()
            .text(`✅ Submit Vote (${userSelectedOptions.length})`, `poll_submit:${pollId}`)
            .text("🗑️ Clear", `poll_clear:${pollId}`);
    }
    return keyboard;
}
/**
 * Create admin poll management keyboard
 */
function createPollAdminKeyboard(pollId, isClosed) {
    const keyboard = new grammy_1.InlineKeyboard();
    if (!isClosed) {
        keyboard.text("🔒 Close Poll", `poll_admin_close:${pollId}`).row();
    }
    keyboard
        .text("📊 View Results", `poll_results:${pollId}`)
        .text("📝 Poll Info", `poll_admin_info:${pollId}`);
    return keyboard;
}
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
