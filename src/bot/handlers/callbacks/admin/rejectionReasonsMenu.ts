/**
 * Rejection Reasons Menu Callbacks
 * Handles all rejection reason management actions (CRUD, stats viewing)
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import {
  getAllRejectionReasons,
  getRejectionReasonById,
  toggleRejectionReasonStatus,
  deleteRejectionReason,
  getRejectionReasonStats,
  getActiveReasonCount,
} from "../../../services/rejectionReasonService";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasAdminPermission,
} from "../shared/helpers";
import { escapeHtml } from "../../../../utils/telegram";

export const rejectionReasonsMenuCallbacks = new Composer<BotContext>();

// Session storage for editing rejection reasons
interface RejectionReasonEditSession {
  action: "add" | "edit";
  reasonId?: number;
}

const rejectionReasonEditSessions = new LRUCache<
  number,
  RejectionReasonEditSession
>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

rejectionReasonEditSessions.startAutoCleanup();

/**
 * Export session accessors for external use (moderationTextHandler)
 */
export function getRejectionReasonEditSession(
  telegramId: number
): RejectionReasonEditSession | undefined {
  return rejectionReasonEditSessions.get(telegramId);
}

export function setRejectionReasonEditSession(
  telegramId: number,
  session: RejectionReasonEditSession
): void {
  rejectionReasonEditSessions.set(telegramId, session);
}

export function clearRejectionReasonEditSession(telegramId: number): void {
  rejectionReasonEditSessions.delete(telegramId);
}

/**
 * Main rejection reasons menu
 * Shows list of all reasons with active/inactive status
 */
rejectionReasonsMenuCallbacks.action(
  "settings_menu:rejection_reasons",
  async (ctx) => {
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    try {
      const reasons = await getAllRejectionReasons();
      const activeCount = await getActiveReasonCount();

      let message = `📝 <b>Rejection Reasons</b>\n\n`;
      message += `Active: ${activeCount}/10\n\n`;

      if (reasons.length === 0) {
        message += `<i>No rejection reasons configured.</i>\n\n`;
      } else {
        message += `<b>Configured Reasons:</b>\n`;
        for (const reason of reasons) {
          const status = reason.is_active ? "✅" : "❌";
          message += `${status} ${escapeHtml(reason.reason_text)}\n`;
        }
        message += `\n`;
      }

      const buttons: any[][] = [];

      // Add "Add New" button only if under limit
      if (activeCount < 10) {
        buttons.push([
          Markup.button.callback("➕ Add New Reason", "rejection_reasons:add"),
        ]);
      }

      // Manage and stats buttons
      if (reasons.length > 0) {
        buttons.push([
          Markup.button.callback(
            "✏️ Manage Reasons",
            "rejection_reasons:manage"
          ),
          Markup.button.callback("📊 View Statistics", "rejection_reasons:stats"),
        ]);
      }

      buttons.push([Markup.button.callback("🔙 Back", "admin_menu")]);

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
      });
      await safeAnswerCallback(ctx);
    } catch (error) {
      logger.error("Error in rejection reasons menu", {
        error: error instanceof Error ? error.message : error,
      });
      await safeAnswerCallback(ctx, "❌ Error loading reasons");
    }
  }
);

/**
 * Manage reasons submenu
 * Shows list of all reasons with edit/delete buttons
 */
rejectionReasonsMenuCallbacks.action("rejection_reasons:manage", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const reasons = await getAllRejectionReasons();

    let message = `✏️ <b>Manage Rejection Reasons</b>\n\n`;
    message += `Select a reason to edit:\n\n`;

    const buttons: any[][] = [];

    for (const reason of reasons) {
      const status = reason.is_active ? "✅" : "❌";
      const label =
        status +
        " " +
        (reason.reason_text.length > 30
          ? reason.reason_text.substring(0, 30) + "..."
          : reason.reason_text);
      buttons.push([
        Markup.button.callback(label, `rejection_reasons:edit:${reason.id}`),
      ]);
    }

    buttons.push([
      Markup.button.callback("🔙 Back", "settings_menu:rejection_reasons"),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in manage rejection reasons", {
      error: error instanceof Error ? error.message : error,
    });
    await safeAnswerCallback(ctx, "❌ Error");
  }
});

/**
 * Add new rejection reason
 * Creates edit session and prompts for text input
 */
rejectionReasonsMenuCallbacks.action("rejection_reasons:add", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    // Check active limit
    const activeCount = await getActiveReasonCount();
    if (activeCount >= 10) {
      await safeAnswerCallback(ctx, "❌ Active limit reached (10)");
      return;
    }

    // Create edit session
    setRejectionReasonEditSession(user.telegram_id, {
      action: "add",
    });

    await safeEditMessageText(
      ctx,
      `➕ <b>Add New Rejection Reason</b>\n\n` +
        `Please type the rejection reason text (3-200 characters):`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback(
              "❌ Cancel",
              "settings_menu:rejection_reasons"
            ),
          ],
        ]).reply_markup,
      }
    );
    await safeAnswerCallback(ctx, "Type rejection reason");
    logger.info(`Admin ${user.telegram_id} started adding new rejection reason`);
  } catch (error) {
    logger.error("Error in add rejection reason", {
      error: error instanceof Error ? error.message : error,
    });
    await safeAnswerCallback(ctx, "❌ Error");
  }
});

/**
 * Edit rejection reason menu
 * Shows options to edit text, toggle status, or delete
 */
rejectionReasonsMenuCallbacks.action(
  /^rejection_reasons:edit:(\d+)$/,
  async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    try {
      const reason = await getRejectionReasonById(reasonId);
      if (!reason) {
        await safeAnswerCallback(ctx, "❌ Reason not found");
        return;
      }

      const statusText = reason.is_active ? "✅ Active" : "❌ Inactive";
      const toggleLabel = reason.is_active ? "❌ Deactivate" : "✅ Activate";

      const message =
        `✏️ <b>Edit Rejection Reason</b>\n\n` +
        `<b>Current Text:</b>\n${escapeHtml(reason.reason_text)}\n\n` +
        `<b>Status:</b> ${statusText}\n\n` +
        `What would you like to do?`;

      const buttons: any[][] = [
        [
          Markup.button.callback(
            "✏️ Edit Text",
            `rejection_reasons:edittext:${reasonId}`
          ),
        ],
        [
          Markup.button.callback(
            toggleLabel,
            `rejection_reasons:toggle:${reasonId}`
          ),
        ],
        [
          Markup.button.callback(
            "🗑️ Delete",
            `rejection_reasons:delete:${reasonId}`
          ),
        ],
        [Markup.button.callback("🔙 Back", "rejection_reasons:manage")],
      ];

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
      });
      await safeAnswerCallback(ctx);
    } catch (error) {
      logger.error("Error in edit rejection reason menu", {
        error: error instanceof Error ? error.message : error,
        reasonId,
      });
      await safeAnswerCallback(ctx, "❌ Error");
    }
  }
);

/**
 * Edit rejection reason text
 * Creates edit session and prompts for text input
 */
rejectionReasonsMenuCallbacks.action(
  /^rejection_reasons:edittext:(\d+)$/,
  async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    try {
      const reason = await getRejectionReasonById(reasonId);
      if (!reason) {
        await safeAnswerCallback(ctx, "❌ Reason not found");
        return;
      }

      // Create edit session
      setRejectionReasonEditSession(user.telegram_id, {
        action: "edit",
        reasonId,
      });

      await safeEditMessageText(
        ctx,
        `✏️ <b>Edit Rejection Reason Text</b>\n\n` +
          `<b>Current:</b> ${escapeHtml(reason.reason_text)}\n\n` +
          `Please type the new text (3-200 characters):`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback(
                "❌ Cancel",
                `rejection_reasons:edit:${reasonId}`
              ),
            ],
          ]).reply_markup,
        }
      );
      await safeAnswerCallback(ctx, "Type new text");
      logger.info(`Admin ${user.telegram_id} started editing reason ${reasonId}`);
    } catch (error) {
      logger.error("Error in edit rejection reason text", {
        error: error instanceof Error ? error.message : error,
        reasonId,
      });
      await safeAnswerCallback(ctx, "❌ Error");
    }
  }
);

/**
 * Toggle rejection reason active status
 */
rejectionReasonsMenuCallbacks.action(
  /^rejection_reasons:toggle:(\d+)$/,
  async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    try {
      const reason = await toggleRejectionReasonStatus(reasonId);
      if (!reason) {
        await safeAnswerCallback(
          ctx,
          "❌ Cannot toggle - check active limit (10)"
        );
        return;
      }

      logger.info(`Admin ${user.telegram_id} toggled reason ${reasonId} to ${reason.is_active ? "active" : "inactive"}`);

      // Update the edit menu with new status
      const statusText = reason.is_active ? "✅ Active" : "❌ Inactive";
      const toggleLabel = reason.is_active ? "❌ Deactivate" : "✅ Activate";

      const message =
        `✏️ <b>Edit Rejection Reason</b>\n\n` +
        `<b>Current Text:</b>\n${escapeHtml(reason.reason_text)}\n\n` +
        `<b>Status:</b> ${statusText}\n\n` +
        `What would you like to do?`;

      const buttons: any[][] = [
        [
          Markup.button.callback(
            "✏️ Edit Text",
            `rejection_reasons:edittext:${reasonId}`
          ),
        ],
        [
          Markup.button.callback(
            toggleLabel,
            `rejection_reasons:toggle:${reasonId}`
          ),
        ],
        [
          Markup.button.callback(
            "🗑️ Delete",
            `rejection_reasons:delete:${reasonId}`
          ),
        ],
        [Markup.button.callback("🔙 Back", "rejection_reasons:manage")],
      ];

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
      });

      await safeAnswerCallback(
        ctx,
        reason.is_active ? "✅ Activated" : "❌ Deactivated"
      );
    } catch (error) {
      logger.error("Error toggling rejection reason", {
        error: error instanceof Error ? error.message : error,
        reasonId,
      });
      await safeAnswerCallback(ctx, "❌ Error");
    }
  }
);

/**
 * Delete rejection reason
 * Shows confirmation or error if reason has been used
 */
rejectionReasonsMenuCallbacks.action(
  /^rejection_reasons:delete:(\d+)$/,
  async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser!;

    if (!hasAdminPermission(user)) {
      await safeAnswerCallback(ctx, "❌ Admin only");
      return;
    }

    try {
      const deleted = await deleteRejectionReason(reasonId);

      if (!deleted) {
        await safeAnswerCallback(
          ctx,
          "❌ Cannot delete - reason has been used"
        );
        return;
      }

      await safeAnswerCallback(ctx, "🗑️ Deleted");
      logger.info(`Admin ${user.telegram_id} deleted rejection reason ${reasonId}`);

      // Return to manage menu
      const reasons = await getAllRejectionReasons();

      let message = `✏️ <b>Manage Rejection Reasons</b>\n\n`;
      message += `Select a reason to edit:\n\n`;

      const buttons: any[][] = [];

      for (const reason of reasons) {
        const status = reason.is_active ? "✅" : "❌";
        const label =
          status +
          " " +
          (reason.reason_text.length > 30
            ? reason.reason_text.substring(0, 30) + "..."
            : reason.reason_text);
        buttons.push([
          Markup.button.callback(label, `rejection_reasons:edit:${reason.id}`),
        ]);
      }

      buttons.push([
        Markup.button.callback("🔙 Back", "settings_menu:rejection_reasons"),
      ]);

      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
      });
    } catch (error) {
      logger.error("Error deleting rejection reason", {
        error: error instanceof Error ? error.message : error,
        reasonId,
      });
      await safeAnswerCallback(ctx, "❌ Error");
    }
  }
);

/**
 * View rejection reason statistics
 */
rejectionReasonsMenuCallbacks.action("rejection_reasons:stats", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const stats = await getRejectionReasonStats();

    let message = `📊 <b>Rejection Reason Statistics</b>\n\n`;

    if (stats.length === 0) {
      message += `<i>No rejections recorded yet.</i>\n\n`;
    } else {
      // Group by custom vs preset
      const presetStats = stats.filter((s) => !s.is_custom);
      const customStats = stats.filter((s) => s.is_custom);

      if (presetStats.length > 0) {
        message += `<b>Preset Reasons:</b>\n`;
        for (const stat of presetStats) {
          message += `• ${escapeHtml(stat.reason_text)}: ${stat.usage_count} (${stat.percentage.toFixed(1)}%)\n`;
        }
        message += `\n`;
      }

      if (customStats.length > 0) {
        const totalCustom = customStats.reduce(
          (sum, s) => sum + s.usage_count,
          0
        );
        const totalCustomPercent = customStats.reduce(
          (sum, s) => sum + s.percentage,
          0
        );
        message += `<b>Custom Reasons:</b> ${totalCustom} (${totalCustomPercent.toFixed(1)}%)\n`;
      }
    }

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("🔙 Back", "settings_menu:rejection_reasons"),
        ],
      ]).reply_markup,
    });
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error viewing rejection reason stats", {
      error: error instanceof Error ? error.message : error,
    });
    await safeAnswerCallback(ctx, "❌ Error");
  }
});
