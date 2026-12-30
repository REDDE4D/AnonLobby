// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Queue Control Callbacks
 * Handles: Queue stats display and refresh
 * Callback prefixes: control:queuestats*
 */
import * as grammy from "grammy";
import * as logger from "../../../../../utils/logger";
import * as helpers from "../../shared/helpers";
import { BotContext } from "../../../../middleware/auth";
export const queueControlCallbacks = new grammy.Composer<BotContext>();
/**
 * Show queue stats
 */
queueControlCallbacks.callbackQuery("control:queuestats", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const { getAggregatedBullMQStats } = await import("../../../../services/bullmqStatsAggregator");
    const { formatBullMQStatsMessage } = await import("../../shared/utilities");
    try {
        const stats = await getAggregatedBullMQStats();
        const message = formatBullMQStatsMessage(stats);
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("🔄 Refresh", "control:queuestats:refresh")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to get queue stats", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Refresh queue stats
 */
queueControlCallbacks.callbackQuery("control:queuestats:refresh", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const { getAggregatedBullMQStats } = await import("../../../../services/bullmqStatsAggregator");
    const { formatBullMQStatsMessage } = await import("../../shared/utilities");
    try {
        const stats = await getAggregatedBullMQStats();
        const message = formatBullMQStatsMessage(stats);
        await helpers.safeEditMessageText(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("🔄 Refresh", "control:queuestats:refresh")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx, "🔄 Refreshed", false);
    }
    catch (error) {
        logger.logger.error("Failed to refresh queue stats", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});