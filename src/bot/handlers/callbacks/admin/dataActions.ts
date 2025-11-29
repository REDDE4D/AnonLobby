/**
 * Admin Data Actions
 * Extracted from adminMenuCallbacks.ts
 * Handles viewing and managing data: approvals, incomplete users, flags, rate limits
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { escapeHtml } from "../../../../utils/telegram";
import { safeAnswerCallback, safeEditMessageText } from "../shared/helpers";
import { getTimeAgo } from "../shared/utilities";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../../utils/progressBar";

export const dataActionsCallbacks = new Composer<BotContext>();

/**
 * View pending approvals
 */
dataActionsCallbacks.action("admin_action:pendingapprovals", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { queryMany } = await import("../../../../db");

  try {
    // Get all pending approvals
    const approvals = await queryMany<any>(
      `SELECT a.id, a.user_id, a.created_at, u.alias, u.telegram_id
       FROM approvals a
       JOIN users u ON u.id = a.user_id
       WHERE a.status = 'pending'
       ORDER BY a.created_at ASC
       LIMIT 50`
    );

    if (approvals.length === 0) {
      await safeEditMessageText(
        ctx,
        `✅ <b>No Pending Approvals</b>\n\n` +
          `All approval requests have been processed.`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("⬅️ Back", "admin_action:pending"),
              Markup.button.callback("❌ Close", "admin_action:close"),
            ],
          ]).reply_markup,
        }
      );
      await safeAnswerCallback(ctx);
      return;
    }

    let message = `📋 <b>Pending Approvals</b> (${approvals.length})\n\n`;

    for (const approval of approvals.slice(0, 20)) {
      const timeAgo = getTimeAgo(approval.created_at);
      message += `• <b>${escapeHtml(approval.alias || `User ${approval.user_id}`)}</b>\n`;
      message += `  Submitted: ${timeAgo}\n\n`;
    }

    if (approvals.length > 20) {
      message += `\n<i>...and ${approvals.length - 20} more</i>\n`;
    }

    message += `\nUse the /pending command to view and manage approvals with media previews.`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:pending"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error fetching pending approvals", { error });
    await safeAnswerCallback(ctx, "❌ Error loading approvals");
  }
});

/**
 * View incomplete users
 */
dataActionsCallbacks.action("admin_action:incompleteusers", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { queryMany } = await import("../../../../db");

  try {
    // Get users who haven't completed initial requirements
    const incompleteUsers = await queryMany<any>(
      `SELECT u.id, u.alias, u.telegram_id, u.created_at, u.last_active_at,
              COUNT(m.id) as media_count
       FROM users u
       LEFT JOIN messages m ON m.user_id = u.id
       WHERE u.joined_at IS NULL
         AND u.is_banned = false
         AND u.created_at > NOW() - INTERVAL '7 days'
       GROUP BY u.id
       ORDER BY u.created_at DESC
       LIMIT 50`
    );

    if (incompleteUsers.length === 0) {
      await safeEditMessageText(
        ctx,
        `✅ <b>No Incomplete Users</b>\n\n` +
          `All recent users have completed their initial requirements.`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("⬅️ Back", "admin_action:pending"),
              Markup.button.callback("❌ Close", "admin_action:close"),
            ],
          ]).reply_markup,
        }
      );
      await safeAnswerCallback(ctx);
      return;
    }

    let message = `⏳ <b>Incomplete Users</b> (${incompleteUsers.length})\n\n`;
    message += `<i>Users who haven't completed initial media requirements (last 7 days)</i>\n\n`;

    for (const incompleteUser of incompleteUsers.slice(0, 15)) {
      const timeAgo = getTimeAgo(incompleteUser.created_at);
      const lastActive = getTimeAgo(incompleteUser.last_active_at);

      message += `• <b>${escapeHtml(incompleteUser.alias || `User ${incompleteUser.id}`)}</b>\n`;
      message += `  Joined: ${timeAgo}\n`;
      message += `  Last active: ${lastActive}\n`;
      message += `  Media sent: ${incompleteUser.media_count}\n\n`;
    }

    if (incompleteUsers.length > 15) {
      message += `\n<i>...and ${incompleteUsers.length - 15} more</i>\n`;
    }

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:pending"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error fetching incomplete users", { error });
    await safeAnswerCallback(ctx, "❌ Error loading users");
  }
});

/**
 * View flagged content
 */
dataActionsCallbacks.action("admin_action:flags", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const { queryMany } = await import("../../../../db");

  try {
    const flags = await queryMany<any>(
      `SELECT f.id, f.reason, f.created_at, f.is_resolved,
              reporter.alias as reporter_alias,
              reported.alias as reported_alias
       FROM flags f
       JOIN users reporter ON reporter.id = f.reporter_user_id
       JOIN users reported ON reported.id = f.reported_user_id
       WHERE f.is_resolved = false
       ORDER BY f.created_at DESC
       LIMIT 50`
    );

    if (flags.length === 0) {
      await safeEditMessageText(
        ctx,
        `✅ <b>No Active Flags</b>\n\n` + `All flags have been resolved.`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("⬅️ Back", "admin_action:lobby"),
              Markup.button.callback("❌ Close", "admin_action:close"),
            ],
          ]).reply_markup,
        }
      );
      await safeAnswerCallback(ctx);
      return;
    }

    let message = `🚩 <b>Flagged Content</b> (${flags.length} active)\n\n`;

    for (const flag of flags.slice(0, 15)) {
      const timeAgo = getTimeAgo(flag.created_at);

      message += `• <b>${escapeHtml(flag.reported_alias)}</b> flagged by ${escapeHtml(flag.reporter_alias)}\n`;
      message += `  Reason: ${escapeHtml(flag.reason)}\n`;
      message += `  ${timeAgo}\n\n`;
    }

    if (flags.length > 15) {
      message += `\n<i>...and ${flags.length - 15} more</i>\n`;
    }

    message += `\nUse <code>/flags</code> command to review and manage flagged content.`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error fetching flags", { error });
    await safeAnswerCallback(ctx, "❌ Error loading flags");
  }
});

/**
 * View rate limited users
 */
dataActionsCallbacks.action("admin_action:ratelimits", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  try {
    const { getAllRateLimitStats, getUserById } = await import(
      "../../../services/rateLimit"
    );

    const allStats = getAllRateLimitStats();

    // Filter only auto-blocked users
    const blockedUsers = allStats.filter((stat) => stat.autoBlocked);

    if (blockedUsers.length === 0) {
      await safeEditMessageText(
        ctx,
        `✅ <b>No Rate Limited Users</b>\n\n` +
          `No users are currently auto-blocked for rate limiting.`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("⬅️ Back", "admin_action:lobby"),
              Markup.button.callback("❌ Close", "admin_action:close"),
            ],
          ]).reply_markup,
        }
      );
      await safeAnswerCallback(ctx);
      return;
    }

    let message = `⏱️ <b>Rate Limited Users</b> (${blockedUsers.length})\n\n`;
    message += `<i>Users currently auto-blocked for excessive messaging</i>\n\n`;

    // Show progress bar for processing
    let processed = 0;
    const total = Math.min(blockedUsers.length, 15);

    for (const stat of blockedUsers.slice(0, 15)) {
      const targetUser = await getUserById(stat.userId);
      const userDisplay = targetUser?.alias || `User ${stat.userId}`;

      message += `• <b>${escapeHtml(userDisplay)}</b>\n`;
      message += `  Messages: ${stat.messageCount}/${stat.maxMessages}\n`;
      message += `  Window: ${stat.windowMs / 1000}s\n\n`;

      processed++;

      // Update progress periodically
      if (shouldUpdateProgress(processed, total)) {
        const progressBar = createProgressBar(processed, total, 15);
        await safeEditMessageText(
          ctx,
          `⏱️ <b>Loading Rate Limited Users...</b>\n\n${progressBar}\n\nProcessing ${processed}/${total} users...`,
          { parse_mode: "HTML" }
        );
      }
    }

    if (blockedUsers.length > 15) {
      message += `\n<i>...and ${blockedUsers.length - 15} more</i>\n`;
    }

    message += `\nTo unblock a user, use:\n<code>/unblock &lt;alias&gt;</code>`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error fetching rate limits", { error });
    await safeAnswerCallback(ctx, "❌ Error loading rate limits");
  }
});

/**
 * View queue statistics (redirect to system control)
 */
dataActionsCallbacks.action("admin_action:queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  // Redirect to the control:queuestats action in systemControl module
  // This is handled by firing the other action
  try {
    // Manually trigger the system control queue stats
    const { getAggregatedQueueStats } = await import(
      "../../../middleware/relay/queueStatsAggregator"
    );
    const { formatQueueStatsMessage } = await import("../shared/utilities");

    const stats = getAggregatedQueueStats();
    const message = formatQueueStatsMessage(stats);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔄 Refresh", "control:queuestats:refresh")],
        [
          Markup.button.callback("⬅️ Back", "admin_action:lobby"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error showing queue stats", { error });
    await safeAnswerCallback(ctx, "❌ Error loading queue stats");
  }
});
