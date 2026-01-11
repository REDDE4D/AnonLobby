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
       FROM pending_approvals a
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
      `SELECT u.id, u.alias, u.telegram_id, u.username, u.first_name, u.last_name,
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

      // Build name from available data
      const nameParts = [];
      if (incompleteUser.first_name) nameParts.push(incompleteUser.first_name);
      if (incompleteUser.last_name) nameParts.push(incompleteUser.last_name);
      const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";

      const username = incompleteUser.username ? `@${incompleteUser.username}` : "No username";
      const alias = incompleteUser.alias ? ` (${escapeHtml(incompleteUser.alias)})` : "";

      message += `• ${escapeHtml(name)} - ${username}${alias}\n`;
      message += `  ID: <code>${incompleteUser.telegram_id}</code>\n`;
      message += `  Joined: ${timeAgo} | Last active: ${lastActive}\n`;
      message += `  Media sent: ${incompleteUser.media_count}\n\n`;
    }

    if (incompleteUsers.length > 15) {
      message += `\n<i>...and ${incompleteUsers.length - 15} more</i>\n`;
    }

    message += `\nUse the /incompleteusers command for full list with management options.`;

    // Count users older than 2 hours for the delete button
    const oldEnough = incompleteUsers.filter(
      (u) => new Date(u.created_at).getTime() < Date.now() - 2 * 60 * 60 * 1000
    ).length;

    const buttons = [
      [
        Markup.button.callback("⬅️ Back", "admin_action:pending"),
        Markup.button.callback("❌ Close", "admin_action:close"),
      ],
    ];

    // Add delete all button if there are incomplete users older than 2h
    if (oldEnough > 0) {
      buttons.unshift([
        Markup.button.callback(
          `🗑️ Delete Incomplete >2h (${oldEnough})`,
          "admin_action:delete_incomplete"
        ),
      ]);
    }

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error fetching incomplete users", { error });
    await safeAnswerCallback(ctx, "❌ Error loading users");
  }
});

/**
 * Delete all incomplete users
 */
dataActionsCallbacks.action("admin_action:delete_incomplete", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { queryMany } = await import("../../../../db");
  const { deleteUser } = await import("../../../services/user");

  try {
    // Get incomplete users older than 2 hours
    const incompleteUsers = await queryMany<any>(
      `SELECT id, alias, telegram_id, created_at
       FROM users
       WHERE joined_at IS NULL
         AND is_banned = false
         AND created_at < NOW() - INTERVAL '2 hours'
         AND created_at > NOW() - INTERVAL '7 days'
       ORDER BY created_at DESC`
    );

    if (incompleteUsers.length === 0) {
      await safeAnswerCallback(ctx, "❌ No incomplete users older than 2 hours");
      return;
    }

    await safeAnswerCallback(ctx, "⏳ Deleting...");

    let deleted = 0;
    for (const incompleteUser of incompleteUsers) {
      try {
        await deleteUser(incompleteUser.id);
        deleted++;
      } catch (error) {
        logger.error("Error deleting incomplete user", {
          userId: incompleteUser.id,
          error,
        });
      }
    }

    await safeEditMessageText(
      ctx,
      `✅ <b>Deleted ${deleted} incomplete users</b>\n\n` +
        `Removed users who haven't completed initial requirements and were created more than 2 hours ago.`,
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
  } catch (error) {
    logger.error("Error deleting incomplete users", { error });
    await ctx.reply("❌ Error deleting users");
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
      `SELECT f.id, f.reason, f.created_at, f.status,
              reporter.alias as reporter_alias,
              reported.alias as reported_alias
       FROM flags f
       JOIN users reporter ON reporter.id = f.flagged_by_user_id
       JOIN messages m ON m.id = f.message_id
       JOIN users reported ON reported.id = m.sender_user_id
       WHERE f.status = 'open'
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
    const { getUserById } = await import("../../../services/user");

    // TODO: Implement getAllRateLimitStats function in rateLimit service
    const allStats: any[] = []; // getAllRateLimitStats();

    // Filter only auto-blocked users
    const blockedUsers = allStats.filter((stat: any) => stat.autoBlocked);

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
    let lastUpdate = 0;
    const total = Math.min(blockedUsers.length, 15);

    for (const stat of blockedUsers.slice(0, 15)) {
      const targetUser = await getUserById(stat.userId);
      const userDisplay = targetUser?.alias || `User ${stat.userId}`;

      message += `• <b>${escapeHtml(userDisplay)}</b>\n`;
      message += `  Messages: ${stat.messageCount}/${stat.maxMessages}\n`;
      message += `  Window: ${stat.windowMs / 1000}s\n\n`;

      processed++;

      // Update progress periodically
      if (shouldUpdateProgress(processed, total, lastUpdate)) {
        const progressBar = createProgressBar(processed, total, 15);
        await safeEditMessageText(
          ctx,
          `⏱️ <b>Loading Rate Limited Users...</b>\n\n${progressBar}\n\nProcessing ${processed}/${total} users...`,
          { parse_mode: "HTML" }
        );
        lastUpdate = processed;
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
    const { getAggregatedBullMQStats } = await import(
      "../../../services/bullmqStatsAggregator"
    );
    const { formatBullMQStatsMessage } = await import("../shared/utilities");

    const stats = await getAggregatedBullMQStats();
    const message = formatBullMQStatsMessage(stats as any);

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
