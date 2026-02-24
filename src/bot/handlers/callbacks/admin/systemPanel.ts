/**
 * System Panel Callbacks
 * Combines system control, queue stats, topic cleanup, and rate limits
 * under a single admin submenu
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../shared/helpers";

export const systemPanelCallbacks = new Composer<BotContext>();

/**
 * Main System Panel (from /admin)
 */
systemPanelCallbacks.action("admin:system", async (ctx) => {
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
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("🔄 System Control", "settings_menu:control"),
          Markup.button.callback("📈 Queue Stats", "admin_action:queuestats"),
        ],
        [
          Markup.button.callback("🧹 Topic Cleanup", "admin_action:cleanup"),
          Markup.button.callback("🚫 Rate Limits", "admin_action:ratelimits"),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});
