/**
 * Warning Management Callbacks
 * View and manage user warnings
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasAdminPermission,
} from "../shared/helpers";
import { auditAdminAction } from "../../../../utils/auditLog";
import { query, queryOne, queryMany } from "../../../../db";

export const warningManagementCallbacks = new Composer<BotContext>();

/**
 * Warning Management List (with pagination)
 * 🔧 Settings / 📋 Warning Management
 */
warningManagementCallbacks.action(
  /^warnings:list(?::(\d+))?$/,
  async (ctx) => {
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    const page = ctx.match[1] ? parseInt(ctx.match[1]) : 0;
    const pageSize = 10;

    // Get all warnings with user info, grouped by user
    const warnings = await queryMany<any>(
      `SELECT
      u.id as user_id,
      u.alias,
      u.telegram_id,
      COUNT(w.id) as warning_count,
      MAX(w.created_at) as last_warning_date,
      MAX(w.reason) as last_warning_reason
    FROM users u
    INNER JOIN warnings w ON w.user_id = u.id
    WHERE w.is_deleted = false
    GROUP BY u.id, u.alias, u.telegram_id
    ORDER BY warning_count DESC, last_warning_date DESC
    LIMIT $1 OFFSET $2`,
      [pageSize, page * pageSize]
    );

    // Get total count for pagination
    const totalResult = await queryMany<any>(
      `SELECT COUNT(DISTINCT user_id) as total
    FROM warnings
    WHERE is_deleted = false`
    );

    const totalUsers = totalResult[0]?.total || 0;
    const totalPages = Math.ceil(totalUsers / pageSize);

    // Breadcrumb navigation
    const breadcrumb = "🔧 Settings / 📋 Warning Management";

    if (warnings.length === 0) {
      await safeEditMessageText(
        ctx,
        `${breadcrumb}\n\n` +
          `No users with active warnings found.\n\n` +
          `<i>All clear!</i>`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("⬅️ Back to Settings", "settings_menu:back"),
              Markup.button.callback("🔒 Close", "settings_menu:close"),
            ],
          ]).reply_markup,
        }
      );
      await safeAnswerCallback(ctx);
      return;
    }

    let message = `${breadcrumb}\n\n`;
    message += `<b>Page ${page + 1} of ${totalPages}</b> (${totalUsers} users with warnings)\n\n`;

    const buttons: any[][] = [];

    for (const warning of warnings) {
      const lastWarningDate = new Date(warning.last_warning_date);
      message += `<b>${warning.alias}</b> - ${warning.warning_count} warning(s)\n`;
      message += `Last: ${lastWarningDate.toLocaleDateString()} - ${
        warning.last_warning_reason
      }\n\n`;

      buttons.push([
        Markup.button.callback(
          `👤 ${warning.alias} (${warning.warning_count})`,
          `warnings:view:${warning.user_id}`
        ),
      ]);
    }

    // Pagination buttons
    const paginationButtons: any[] = [];
    if (page > 0) {
      paginationButtons.push(
        Markup.button.callback("⬅️ Prev", `warnings:list:${page - 1}`)
      );
    }
    if (page < totalPages - 1) {
      paginationButtons.push(
        Markup.button.callback("Next ➡️", `warnings:list:${page + 1}`)
      );
    }
    if (paginationButtons.length > 0) {
      buttons.push(paginationButtons);
    }

    // Back and close buttons
    buttons.push([
      Markup.button.callback("⬅️ Back to Settings", "settings_menu:back"),
      Markup.button.callback("🔒 Close", "settings_menu:close"),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    await safeAnswerCallback(ctx);
  }
);

/**
 * View individual user's warnings
 * 🔧 Settings / 📋 Warning Management / 👤 User
 */
warningManagementCallbacks.action(/^warnings:view:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const userId = parseInt(ctx.match[1]);

  const targetUser = await queryOne<any>(
    "SELECT id, alias, telegram_id FROM users WHERE id = $1",
    [userId]
  );

  if (!targetUser) {
    await safeAnswerCallback(ctx, "❌ User not found", true);
    return;
  }

  const warnings = await queryMany<any>(
    `SELECT w.id, w.reason, w.created_at, u.alias as issued_by
    FROM warnings w
    LEFT JOIN users u ON u.id = w.issued_by_user_id
    WHERE w.user_id = $1 AND w.is_deleted = false
    ORDER BY w.created_at DESC`,
    [userId]
  );

  // Breadcrumb navigation
  const breadcrumb = `🔧 Settings / 📋 Warnings / 👤 ${targetUser.alias}`;

  let message = `${breadcrumb}\n\n`;
  message += `Total warnings: ${warnings.length}\n\n`;

  if (warnings.length > 0) {
    for (let i = 0; i < warnings.length; i++) {
      const warning = warnings[i];
      const date = new Date(warning.created_at);
      message += `<b>${i + 1}.</b> ${date.toLocaleDateString()}\n`;
      message += `   Reason: ${warning.reason}\n`;
      message += `   By: ${warning.issued_by || "System"}\n\n`;
    }
  }

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback(
          "🗑️ Clear All Warnings",
          `warnings:clear:${userId}`
        ),
      ],
      [
        Markup.button.callback("« Back to List", "warnings:list"),
        Markup.button.callback("🔒 Close", "settings_menu:close"),
      ],
    ]).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Clear all warnings for a user
 */
warningManagementCallbacks.action(/^warnings:clear:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const userId = parseInt(ctx.match[1]);

  const targetUser = await queryOne<any>(
    "SELECT alias FROM users WHERE id = $1",
    [userId]
  );

  if (!targetUser) {
    await safeAnswerCallback(ctx, "❌ User not found", true);
    return;
  }

  try {
    await query("UPDATE warnings SET is_deleted = true WHERE user_id = $1", [
      userId,
    ]);

    await auditAdminAction(
      user.alias!,
      `Warnings Cleared: ${targetUser.alias}`,
      "All warnings marked as deleted by admin"
    );

    await safeAnswerCallback(ctx, "✅ All warnings cleared", false);

    await safeEditMessageText(
      ctx,
      `✅ <b>Warnings Cleared</b>\n\n` +
        `All warnings for <b>${targetUser.alias}</b> have been removed.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("« Back to List", "warnings:list"),
            Markup.button.callback("🔒 Close", "settings_menu:close"),
          ],
        ]).reply_markup,
      }
    );
  } catch (error) {
    logger.error("Failed to clear warnings", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});
