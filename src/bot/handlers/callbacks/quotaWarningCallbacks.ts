// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import {
  getUserPendingQuotaWarning,
  acknowledgeQuotaWarning,
  getQuotaProgress,
} from "../../services/quotaService";
import { invalidateRecipientCache } from "../../services/user/recipientFilter";

export const quotaWarningCallbacks = new Composer<BotContext>();

/**
 * Handle acknowledge quota warning callback
 */
quotaWarningCallbacks.callbackQuery(/^quota_warning_ack:(\d+)$/, async (ctx) => {
  const pendingQuotaWarningId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  try {
    // Verify pending quota warning belongs to this user
    const pendingQuotaWarning = await getUserPendingQuotaWarning(user.id);
    if (!pendingQuotaWarning || pendingQuotaWarning.id !== pendingQuotaWarningId) {
      await ctx.answerCallbackQuery("This warning has already been acknowledged.");
      return;
    }

    if (pendingQuotaWarning.status !== "pending") {
      await ctx.answerCallbackQuery("This warning has already been acknowledged.");
      return;
    }

    // Acknowledge the warning
    await acknowledgeQuotaWarning(pendingQuotaWarningId);

    // Invalidate recipient cache so user can receive messages again
    invalidateRecipientCache();

    await ctx.answerCallbackQuery("Quota warning acknowledged");

    // Show quota progress in the updated message
    const quotaInfo = getQuotaProgress(user);

    await ctx.editMessageText(
      `✅ <b>Quota Warning Acknowledged</b>\n\n` +
        `You can now send and receive messages again.\n\n` +
        `<b>Current progress:</b> ${quotaInfo}\n\n` +
        `⚠️ <b>Important:</b> You must meet your weekly quota requirement ` +
        `before your deadline or you will be removed from the lobby.\n\n` +
        `Send media to the lobby to increase your count!`,
      { parse_mode: "HTML" }
    );

    logger.info(
      `User ${user.id} (${user.alias}) acknowledged quota warning ${pendingQuotaWarningId}`
    );
  } catch (error) {
    logger.error("Error acknowledging quota warning", {
      error,
      userId: user.id,
      pendingQuotaWarningId,
    });
    await ctx.answerCallbackQuery("Error processing response. Please try again.");
  }
});
