// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

/**
 * Queue Control Callbacks
 * Handles: Queue stats display and refresh
 * Callback prefixes: control:queuestats*
 */
import * as grammy from "grammy";
import * as logger from "../../../../../utils/logger";
import * as helpers from "../../shared/helpers";
export const queueControlCallbacks = new grammy.Composer();
/**
 * Show queue stats
 */
queueControlCallbacks.callbackQuery("control:queuestats", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const { getAggregatedBullMQStats } = await Promise.resolve().then(() => __importStar(require("../../../../services/bullmqStatsAggregator")));
    const { formatBullMQStatsMessage } = await Promise.resolve().then(() => __importStar(require("../../shared/utilities")));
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
    const { getAggregatedBullMQStats } = await Promise.resolve().then(() => __importStar(require("../../../../services/bullmqStatsAggregator")));
    const { formatBullMQStatsMessage } = await Promise.resolve().then(() => __importStar(require("../../shared/utilities")));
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