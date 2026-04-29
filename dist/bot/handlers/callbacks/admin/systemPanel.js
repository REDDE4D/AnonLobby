"use strict";
/**
 * System Panel Callbacks
 * Combines system control, queue stats, topic cleanup, and rate limits
 * under a single admin submenu
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.systemPanelCallbacks = void 0;
const grammy_1 = require("grammy");
const helpers_1 = require("../shared/helpers");
exports.systemPanelCallbacks = new grammy_1.Composer();
/**
 * Main System Panel (from /admin)
 */
exports.systemPanelCallbacks.callbackQuery("admin:system", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔧 Admin / 🔧 System\n\n" +
        "Select an action:", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("🔄 System Control", "settings_menu:control")
            .text("📈 Queue Stats", "admin_action:queuestats")
            .row()
            .text("🧹 Topic Cleanup", "admin_action:cleanup")
            .text("🚫 Rate Limits", "admin_action:ratelimits")
            .row()
            .text("⬅️ Back", "admin_action:back")
            .text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
