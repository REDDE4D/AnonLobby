/**
 * Poll Formatter Service
 * Formats custom poll messages and keyboards for inline voting
 */

import { Markup } from "telegraf";
import { PollResults } from "./voteService";
import { Poll } from "./pollService";

/**
 * Format a poll message with current results
 */
export function formatPollMessage(
  poll: Poll,
  results?: PollResults
): string {
  const { question, options, poll_type, is_closed } = poll;

  let message = `📊 <b>${escapeHtml(question)}</b>\n\n`;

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

    message += `${index + 1}. ${escapeHtml(option)}${correctMark}\n`;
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
    message += `\n💡 <b>Explanation:</b> ${escapeHtml(poll.explanation)}\n`;
  }

  // Show poll status
  if (is_closed) {
    message += `\n🔒 <b>Poll Closed</b>`;
  } else if (poll.close_date) {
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
export function createPollKeyboard(
  pollId: number,
  poll: Poll,
  userSelectedOptions?: number[]
): any {
  const buttons: any[][] = [];

  // Don't show vote buttons if poll is closed
  if (poll.is_closed) {
    return Markup.inlineKeyboard(buttons);
  }

  // Create button for each option
  poll.options.forEach((option, index) => {
    const isSelected = userSelectedOptions?.includes(index) ?? false;
    const emoji = isSelected ? "✅" : "⚪";
    const truncatedOption = option.length > 25 ? option.substring(0, 22) + "..." : option;

    buttons.push([
      Markup.button.callback(
        `${emoji} ${truncatedOption}`,
        `vote:${pollId}:${index}`
      ),
    ]);
  });

  // Add view results button
  buttons.push([
    Markup.button.callback(
      "📊 View Results",
      `poll_results:${pollId}`
    ),
  ]);

  // For multiple choice polls, add submit/clear buttons
  if (poll.allows_multiple_answers && userSelectedOptions && userSelectedOptions.length > 0) {
    buttons.push([
      Markup.button.callback(
        `✅ Submit Vote (${userSelectedOptions.length})`,
        `poll_submit:${pollId}`
      ),
      Markup.button.callback(
        "🗑️ Clear",
        `poll_clear:${pollId}`
      ),
    ]);
  }

  return Markup.inlineKeyboard(buttons);
}

/**
 * Create admin poll management keyboard
 */
export function createPollAdminKeyboard(pollId: number, isClosed: boolean): any {
  const buttons: any[][] = [];

  if (!isClosed) {
    buttons.push([
      Markup.button.callback(
        "🔒 Close Poll",
        `poll_admin_close:${pollId}`
      ),
    ]);
  }

  buttons.push([
    Markup.button.callback(
      "📊 View Results",
      `poll_results:${pollId}`
    ),
    Markup.button.callback(
      "📝 Poll Info",
      `poll_admin_info:${pollId}`
    ),
  ]);

  return Markup.inlineKeyboard(buttons);
}

/**
 * Format time remaining in human-readable format
 */
function formatTimeRemaining(seconds: number): string {
  if (seconds < 60) {
    return `${seconds}s`;
  } else if (seconds < 3600) {
    const minutes = Math.floor(seconds / 60);
    return `${minutes}m`;
  } else if (seconds < 86400) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  } else {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
}

/**
 * Escape HTML special characters
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
