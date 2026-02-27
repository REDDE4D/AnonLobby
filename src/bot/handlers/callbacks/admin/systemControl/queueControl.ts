/**
 * Queue Control Callbacks
 * Handles: Queue stats display and refresh
 * Callback prefixes: control:queuestats*
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../../middleware/auth";
import { logger } from "../../../../../utils/logger";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../../shared/helpers";

export const queueControlCallbacks = new Composer<BotContext>();

/**
 * Show queue stats
 */
queueControlCallbacks.callbackQuery("control:queuestats", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedBullMQStats } = await import(
    "../../../../services/bullmqStatsAggregator"
  );
  const { formatBullMQStatsMessage } = await import("../../shared/utilities");

  try {
    const stats = await getAggregatedBullMQStats();
    const message = formatBullMQStatsMessage(stats as any);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("🔄 Refresh", "control:queuestats:refresh")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to get queue stats", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Refresh queue stats
 */
queueControlCallbacks.callbackQuery("control:queuestats:refresh", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getAggregatedBullMQStats } = await import(
    "../../../../services/bullmqStatsAggregator"
  );
  const { formatBullMQStatsMessage } = await import("../../shared/utilities");

  try {
    const stats = await getAggregatedBullMQStats();
    const message = formatBullMQStatsMessage(stats as any);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("🔄 Refresh", "control:queuestats:refresh")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });

    await safeAnswerCallback(ctx, "🔄 Refreshed", false);
  } catch (error) {
    logger.error("Failed to refresh queue stats", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});
