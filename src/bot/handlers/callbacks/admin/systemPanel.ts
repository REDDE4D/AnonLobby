// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * System Panel Callbacks
 * Combines system control, queue stats, topic cleanup, and rate limits
 * under a single admin submenu
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";

export const systemPanelCallbacks = new Composer<BotContext>();

/**
 * Main System Panel (from /admin)
 */
systemPanelCallbacks.callbackQuery("admin:system", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 Admin / 🔧 System\n\n" +
      "Select an action:",
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("🔄 System Control", "settings_menu:control")
        .text("📈 Queue Stats", "admin_action:queuestats")
        .row()
        .text("🧹 Topic Cleanup", "admin_action:cleanup")
        .text("🚫 Rate Limits", "admin_action:ratelimits")
        .row()
        .text("⬅️ Back", "admin_action:back")
        .text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});
