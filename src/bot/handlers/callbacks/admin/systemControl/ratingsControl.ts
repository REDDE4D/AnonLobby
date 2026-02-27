/**
 * Ratings Control Callbacks
 * Handles: Rating system panel and toggle
 * Callback prefixes: control:ratings*, control:toggle_ratings*
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../../middleware/auth";
import { logger } from "../../../../../utils/logger";
import { settingsManager } from "../../../../../utils/settingsManager";
import { updateSetting } from "../../../../services/settingsService";
import { auditAdminAction } from "../../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../../shared/helpers";

export const ratingsControlCallbacks = new Composer<BotContext>();

/**
 * Media Ratings Settings Panel
 */
ratingsControlCallbacks.callbackQuery("control:ratings", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../../services/settingsService");
    const ratingsEnabled = (await getSetting("media_ratings_enabled"))?.value === true;
    const likePoints = (await getSetting("rating_like_reputation_points"))?.value || 1;
    const dislikePoints = (await getSetting("rating_dislike_reputation_points"))?.value || -1;

    const message =
      `📊 <b>Media Rating System</b>\n\n` +
      `<b>Status:</b> ${ratingsEnabled ? "✅ Enabled" : "❌ Disabled"}\n\n` +
      (ratingsEnabled
        ? `Users can rate media with interactive buttons:\n` +
          `• 👍 Like: +${likePoints} reputation to sender\n` +
          `• 👎 Dislike: ${dislikePoints} reputation to sender\n` +
          `• 🚩 Flag: Report to moderators\n\n` +
          `<b>Features:</b>\n` +
          `• Counts displayed on buttons (e.g. "👍 42")\n` +
          `• Users can change their rating\n` +
          `• Self-rating is prevented\n` +
          `• All relayed copies update instantly\n\n`
        : `When enabled, rating buttons will appear on all media messages.\n\n`) +
      `<i>Buttons only appear on media (photos, videos, documents, audio, animations).\n` +
      `Text messages do not display rating buttons.</i>`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text(`${ratingsEnabled ? "❌ Disable" : "✅ Enable"} Ratings`, "control:toggle_ratings")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to load ratings settings", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Toggle media ratings feature
 */
ratingsControlCallbacks.callbackQuery("control:toggle_ratings", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { getSetting } = await import("../../../../services/settingsService");
    const ratingsSetting = await getSetting("media_ratings_enabled");

    if (!ratingsSetting) {
      await safeAnswerCallback(ctx, "❌ Setting not found", true);
      return;
    }

    const currentValue = ratingsSetting.value === true;
    const newValue = !currentValue;

    await updateSetting("media_ratings_enabled", newValue, user.telegram_id);
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      `Media Ratings: ${newValue ? "Enabled" : "Disabled"}`,
      newValue
        ? "Users can rate media with 👍👎🚩 buttons"
        : "Rating buttons disabled on media"
    );

    await safeAnswerCallback(
      ctx,
      `${newValue ? "✅" : "❌"} Media ratings ${newValue ? "enabled" : "disabled"}`,
      false
    );

    // Refresh the ratings panel to show new status
    const likePoints = (await getSetting("rating_like_reputation_points"))?.value || 1;
    const dislikePoints = (await getSetting("rating_dislike_reputation_points"))?.value || -1;

    const message =
      `📊 <b>Media Rating System</b>\n\n` +
      `<b>Status:</b> ${newValue ? "✅ Enabled" : "❌ Disabled"}\n\n` +
      (newValue
        ? `Users can rate media with interactive buttons:\n` +
          `• 👍 Like: +${likePoints} reputation to sender\n` +
          `• 👎 Dislike: ${dislikePoints} reputation to sender\n` +
          `• 🚩 Flag: Report to moderators\n\n` +
          `<b>Features:</b>\n` +
          `• Counts displayed on buttons (e.g. "👍 42")\n` +
          `• Users can change their rating\n` +
          `• Self-rating is prevented\n` +
          `• All relayed copies update instantly\n\n`
        : `When enabled, rating buttons will appear on all media messages.\n\n`) +
      `<i>Buttons only appear on media (photos, videos, documents, audio, animations).\n` +
      `Text messages do not display rating buttons.</i>`;

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text(`${newValue ? "❌ Disable" : "✅ Enable"} Ratings`, "control:toggle_ratings")
        .row()
        .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });
  } catch (error) {
    logger.error("Failed to toggle media ratings", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});
