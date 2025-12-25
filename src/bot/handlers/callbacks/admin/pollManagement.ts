/**
 * Poll Management Callbacks
 * View poll history, results, and manage active polls
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
} from "../shared/helpers";
import { auditAdminAction } from "../../../../utils/auditLog";
import {
  getRecentPolls,
  getTotalPollCount,
  getPollById,
  closePoll,
} from "../../../services/pollService";
import { getPollResults } from "../../../services/voteService";

export const pollManagementCallbacks = new Composer<BotContext>();

/**
 * Poll Management Main Menu
 */
pollManagementCallbacks.action(/^admin:polls(?::(\d+))?$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const page = match[1] ? parseInt(match[1], 10) : 0;

  await showPollList(ctx, page);
});

/**
 * View Poll Details
 */
pollManagementCallbacks.action(/^admin:poll:view:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const pollId = parseInt(match[1], 10);

  await showPollDetails(ctx, pollId);
});

/**
 * View Poll Results
 */
pollManagementCallbacks.action(/^admin:poll:results:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const pollId = parseInt(match[1], 10);

  await showPollResults(ctx, pollId);
});

/**
 * Close Poll - Show confirmation
 */
pollManagementCallbacks.action(/^admin:poll:close:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const pollId = parseInt(match[1], 10);

  try {
    const poll = await getPollById(pollId);

    if (!poll) {
      await safeAnswerCallback(ctx, "❌ Poll not found", true);
      return;
    }

    if (poll.is_closed) {
      await safeAnswerCallback(ctx, "❌ Poll is already closed", true);
      return;
    }

    await safeEditMessageText(
      ctx,
      `🔒 <b>Close Poll</b>\n\n` +
        `Question: ${escapeHtml(poll.question)}\n\n` +
        `Are you sure you want to close this poll?\n\n` +
        `<i>Users will no longer be able to vote.</i>`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("✅ Yes, Close Poll", `admin:poll:close:confirm:${pollId}`),
            Markup.button.callback("❌ Cancel", `admin:poll:view:${pollId}`),
          ],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to show close poll confirmation", { error, pollId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Close Poll - Confirm
 */
pollManagementCallbacks.action(/^admin:poll:close:confirm:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const pollId = parseInt(match[1], 10);

  try {
    const poll = await getPollById(pollId);

    if (!poll) {
      await safeAnswerCallback(ctx, "❌ Poll not found", true);
      return;
    }

    if (poll.is_closed) {
      await safeAnswerCallback(ctx, "❌ Poll is already closed", true);
      return;
    }

    await closePoll(pollId);

    await auditAdminAction(
      user.alias!,
      `Closed Poll #${pollId}`,
      `Question: "${poll.question}"`
    );

    await safeAnswerCallback(ctx, "✅ Poll closed successfully", false);

    // Show poll details
    await showPollDetails(ctx, pollId);
  } catch (error) {
    logger.error("Failed to close poll", { error, pollId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Repost Poll - Show confirmation
 */
pollManagementCallbacks.action(/^admin:poll:repost:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const pollId = parseInt(match[1], 10);

  try {
    const poll = await getPollById(pollId);

    if (!poll) {
      await safeAnswerCallback(ctx, "❌ Poll not found", true);
      return;
    }

    if (poll.is_closed) {
      await safeAnswerCallback(ctx, "❌ Cannot repost closed poll", true);
      return;
    }

    if (poll.repost_count >= poll.max_reposts) {
      await safeAnswerCallback(
        ctx,
        `❌ Maximum reposts reached (${poll.max_reposts})`,
        true
      );
      return;
    }

    await safeEditMessageText(
      ctx,
      `🔄 <b>Repost Poll</b>\n\n` +
        `Question: ${escapeHtml(poll.question)}\n\n` +
        `Current repost count: ${poll.repost_count}/${poll.max_reposts}\n\n` +
        `Are you sure you want to repost this poll to all active users?\n\n` +
        `<i>The poll will be sent with current vote counts and a "Reposted at" timestamp.</i>`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback(
              "✅ Yes, Repost Now",
              `admin:poll:repost:confirm:${pollId}`
            ),
            Markup.button.callback("❌ Cancel", `admin:poll:view:${pollId}`),
          ],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to show repost confirmation", { error, pollId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Repost Poll - Confirm
 */
pollManagementCallbacks.action(/^admin:poll:repost:confirm:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const pollId = parseInt(match[1], 10);

  try {
    const { enqueueAdminOpsJob } = await import("../../../../queue");

    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "repostPoll",
      data: {
        pollId,
        isManualRepost: true,
      },
      createdAt: Date.now(),
    });

    if (result.success) {
      await safeAnswerCallback(ctx, "✅ Poll repost queued!", false);

      await safeEditMessageText(
        ctx,
        `✅ <b>Poll Repost Queued</b>\n\n` +
          `Poll #${pollId} will be reposted to all active users shortly.\n\n` +
          `Job ID: <code>${result.jobId}</code>`,
        { parse_mode: "HTML" }
      );

      await auditAdminAction(
        user.alias!,
        `Manual Poll Repost Queued`,
        `Poll #${pollId}`
      );
    } else {
      await safeAnswerCallback(
        ctx,
        `❌ Failed: ${result.error}`,
        true
      );
    }
  } catch (error) {
    logger.error("Failed to repost poll", { error, pollId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Show Poll List
 */
async function showPollList(ctx: BotContext, page: number) {
  const POLLS_PER_PAGE = 10;
  const offset = page * POLLS_PER_PAGE;

  try {
    const polls = await getRecentPolls(POLLS_PER_PAGE, offset);
    const totalPolls = await getTotalPollCount();
    const totalPages = Math.ceil(totalPolls / POLLS_PER_PAGE);

    let message =
      `🔧 Admin / 📊 Poll Management\n\n` +
      `Page ${page + 1} of ${totalPages} | Total: ${totalPolls} polls\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

    const buttons: any[][] = [];

    if (polls.length === 0) {
      message += `<i>No polls found.</i>`;
    } else {
      polls.forEach((poll) => {
        const status = poll.is_closed ? "🔒 Closed" : "📊 Active";

        // Add repost indicator if auto-repost is enabled
        const repostInfo = poll.auto_repost_enabled
          ? ` 🔄${poll.repost_count}/${poll.max_reposts}`
          : "";

        const turnout = poll.sent_to_count > 0
          ? `${poll.unique_voters}/${poll.sent_to_count} (${Math.round((poll.unique_voters / poll.sent_to_count) * 100)}%)`
          : `${poll.unique_voters} votes`;

        const timeInfo = poll.is_closed && poll.closed_at
          ? `Closed ${formatTimeAgo(new Date(poll.closed_at))}`
          : `Created ${formatTimeAgo(new Date(poll.created_at))}`;

        message +=
          `${status}${repostInfo} <b>${escapeHtml(poll.question.substring(0, 50))}${poll.question.length > 50 ? "..." : ""}</b>\n` +
          `  Votes: ${turnout} | ${timeInfo}\n` +
          `  By: ${escapeHtml(poll.created_by_alias)}\n\n`;

        buttons.push([
          Markup.button.callback(
            `📊 #${poll.id} - ${poll.question.substring(0, 20)}...`,
            `admin:poll:view:${poll.id}`
          ),
        ]);
      });
    }

    // Create new poll button
    buttons.push([
      Markup.button.callback("➕ Create New Poll", "admin_action:createpoll"),
    ]);

    // Pagination buttons
    const navButtons: any[] = [];
    if (page > 0) {
      navButtons.push(Markup.button.callback("⬅️ Prev", `admin:polls:${page - 1}`));
    }
    if (page < totalPages - 1) {
      navButtons.push(Markup.button.callback("➡️ Next", `admin:polls:${page + 1}`));
    }
    if (navButtons.length > 0) {
      buttons.push(navButtons);
    }

    buttons.push([
      Markup.button.callback("🔙 Back to Admin", "admin_action:back"),
      Markup.button.callback("🔒 Close", "admin_action:close"),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to show poll list", { error, page });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
}

/**
 * Show Poll Details
 */
async function showPollDetails(ctx: BotContext, pollId: number) {
  try {
    const poll = await getPollById(pollId);

    if (!poll) {
      await safeAnswerCallback(ctx, "❌ Poll not found", true);
      return;
    }

    const status = poll.is_closed ? "🔒 Closed" : "📊 Active";
    const pollType = poll.poll_type === "quiz" ? "Quiz" : "Regular";
    const votingType = poll.is_anonymous ? "Anonymous" : "Public";
    const multipleChoice = poll.allows_multiple_answers ? "Multiple" : "Single";

    let message =
      `🔧 Admin / 📊 Polls / 📋 Poll #${poll.id}\n\n` +
      `<b>Question:</b>\n${escapeHtml(poll.question)}\n\n` +
      `<b>Status:</b> ${status}\n` +
      `<b>Type:</b> ${pollType} | ${votingType} | ${multipleChoice} choice\n` +
      `<b>Created:</b> ${formatDateTime(new Date(poll.created_at))}\n` +
      `<b>By:</b> ${escapeHtml(poll.created_by_alias)}\n\n`;

    if (poll.sent_at) {
      const turnoutPercent = poll.sent_to_count > 0
        ? Math.round((poll.unique_voters / poll.sent_to_count) * 100)
        : 0;
      message +=
        `<b>Delivery:</b>\n` +
        `  Sent to: ${poll.sent_to_count} users\n` +
        `  Failed: ${poll.failed_count} users\n` +
        `  Sent at: ${formatDateTime(new Date(poll.sent_at))}\n\n` +
        `<b>Votes:</b>\n` +
        `  Total votes: ${poll.total_votes}\n` +
        `  Unique voters: ${poll.unique_voters}\n` +
        `  Turnout: ${turnoutPercent}%\n\n`;
    }

    if (poll.poll_type === "quiz" && poll.correct_option_id !== undefined) {
      message += `<b>Correct Answer:</b> Option ${poll.correct_option_id + 1}\n`;
      if (poll.explanation) {
        message += `<b>Explanation:</b> ${escapeHtml(poll.explanation)}\n`;
      }
      message += `\n`;
    }

    if (poll.close_date) {
      const closeDate = new Date(poll.close_date * 1000);
      if (poll.is_closed) {
        message += `<b>Closed:</b> ${formatDateTime(new Date(poll.closed_at!))}\n\n`;
      } else {
        message += `<b>Closes:</b> ${formatDateTime(closeDate)}\n\n`;
      }
    }

    // Repost information
    if (poll.auto_repost_enabled && poll.repost_interval_minutes) {
      message += `<b>Auto-Repost:</b>\n`;
      message += `  Enabled: Yes\n`;
      message += `  Interval: ${formatRepostInterval(poll.repost_interval_minutes)}\n`;
      message += `  Repost count: ${poll.repost_count}/${poll.max_reposts}\n`;
      if (poll.last_repost_at) {
        message += `  Last repost: ${formatDateTime(new Date(poll.last_repost_at))}\n`;
      }
      message += `\n`;
    }

    message += `<b>Options:</b>\n`;
    poll.options.forEach((option, index) => {
      message += `${index + 1}. ${escapeHtml(option)}\n`;
    });

    const buttons: any[][] = [];

    if (poll.unique_voters > 0) {
      buttons.push([
        Markup.button.callback("📈 View Results", `admin:poll:results:${poll.id}`),
      ]);
    }

    // Add "Repost Now" button if poll can be reposted
    if (!poll.is_closed && poll.repost_count < poll.max_reposts) {
      buttons.push([
        Markup.button.callback(
          `🔄 Repost Now (${poll.repost_count}/${poll.max_reposts})`,
          `admin:poll:repost:${poll.id}`
        ),
      ]);
    }

    if (!poll.is_closed) {
      buttons.push([
        Markup.button.callback("🔒 Close Poll", `admin:poll:close:${poll.id}`),
      ]);
    }

    buttons.push([
      Markup.button.callback("🔙 Back to List", "admin:polls:0"),
      Markup.button.callback("🔒 Close", "admin_action:close"),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to show poll details", { error, pollId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
}

/**
 * Show Poll Results with Progress Bars
 */
async function showPollResults(ctx: BotContext, pollId: number) {
  try {
    const poll = await getPollById(pollId);
    const results = await getPollResults(pollId);

    if (!poll || !results) {
      await safeAnswerCallback(ctx, "❌ Poll not found", true);
      return;
    }

    const status = poll.is_closed ? "🔒 Closed" : "📊 Active";
    const turnoutPercent = poll.sent_to_count > 0
      ? Math.round((poll.unique_voters / poll.sent_to_count) * 100)
      : 0;

    let message =
      `🔧 Admin / 📊 Polls / 📈 Results #${poll.id}\n\n` +
      `<b>Question:</b> ${escapeHtml(poll.question)}\n\n` +
      `<b>Status:</b> ${status}\n` +
      `<b>Votes:</b> ${results.total_votes} total, ${results.unique_voters} voters\n` +
      `<b>Turnout:</b> ${turnoutPercent}% (${results.unique_voters}/${poll.sent_to_count})\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

    // Sort options by vote count (descending)
    const sortedOptions = poll.options
      .map((option, index) => ({
        index,
        option,
        count: results.vote_counts[index] || 0,
        percentage: results.percentages[index] || 0,
      }))
      .sort((a, b) => b.count - a.count);

    sortedOptions.forEach((item, rank) => {
      const bar = createProgressBar(item.percentage, 20);
      const rankEmoji = rank === 0 ? "🥇" : rank === 1 ? "🥈" : rank === 2 ? "🥉" : `${rank + 1}.`;

      message +=
        `${rankEmoji} <b>${escapeHtml(item.option)}</b>\n` +
        `${bar} ${item.percentage.toFixed(1)}%\n` +
        `${item.count} vote${item.count !== 1 ? "s" : ""}\n\n`;
    });

    if (poll.poll_type === "quiz" && poll.correct_option_id !== undefined) {
      const correctOption = poll.options[poll.correct_option_id];
      message += `\n✅ <b>Correct Answer:</b> ${escapeHtml(correctOption)}\n`;

      const correctVotes = results.vote_counts[poll.correct_option_id] || 0;
      const correctPercent = results.total_votes > 0
        ? ((correctVotes / results.total_votes) * 100).toFixed(1)
        : "0";
      message += `<b>Accuracy:</b> ${correctPercent}% got it right\n`;
    }

    const buttons: any[][] = [];

    buttons.push([
      Markup.button.callback("🔄 Refresh", `admin:poll:results:${poll.id}`),
    ]);

    if (!poll.is_closed) {
      buttons.push([
        Markup.button.callback("🔒 Close Poll", `admin:poll:close:${poll.id}`),
      ]);
    }

    buttons.push([
      Markup.button.callback("🔙 Back to Details", `admin:poll:view:${poll.id}`),
      Markup.button.callback("🔒 Close", "admin_action:close"),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to show poll results", { error, pollId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
}

/**
 * Helper: Create progress bar
 */
function createProgressBar(percentage: number, length: number = 20): string {
  const filled = Math.round((percentage / 100) * length);
  const empty = length - filled;
  return "█".repeat(filled) + "░".repeat(empty);
}

/**
 * Helper: Escape HTML
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Helper: Format time ago
 */
function formatTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));

  if (diffMins < 1) return "< 1 min ago";
  if (diffMins < 60) return `${diffMins}m ago`;

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;

  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks < 4) return `${diffWeeks}w ago`;

  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths}mo ago`;
}

/**
 * Helper: Format date and time
 */
function formatDateTime(date: Date): string {
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Helper: Format repost interval for display
 */
function formatRepostInterval(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  if (minutes === 60) return "1h";
  if (minutes < 1440) {
    const hours = minutes / 60;
    return hours % 1 === 0 ? `${hours}h` : `${minutes}m`;
  }
  const days = minutes / 1440;
  return days % 1 === 0 ? `${days}d` : `${Math.floor(days)}d ${(minutes % 1440) / 60}h`;
}
