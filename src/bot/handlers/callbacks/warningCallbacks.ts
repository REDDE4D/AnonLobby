// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import {
  acceptWarning,
  rejectWarning,
  getUserPendingWarning
} from "../../services/moderationService";
import { tempBanUser } from "../../services/user";
import { invalidateRecipientCache } from "../../services/user/recipientFilter";

export const warningCallbacks = new Composer<BotContext>();

/**
 * Handle accept warning callback
 */
warningCallbacks.callbackQuery(/^warning_accept:(\d+)$/, async (ctx) => {
  const pendingWarningId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  try {
    // Verify pending warning belongs to this user
    const pendingWarning = await getUserPendingWarning(user.id);
    if (!pendingWarning || pendingWarning.id !== pendingWarningId) {
      await ctx.answerCallbackQuery("⚠️ Warning not found or already responded to");
      return;
    }

    if (pendingWarning.status !== 'pending') {
      await ctx.answerCallbackQuery("⚠️ You have already responded to this warning");
      return;
    }

    // Accept warning - sets 30-minute block
    await acceptWarning(pendingWarningId);

    // Invalidate recipient cache
    invalidateRecipientCache();

    await ctx.answerCallbackQuery("✅ Warning accepted");

    // Edit original message
    const unblockTime = new Date(Date.now() + 30 * 60 * 1000);
    await ctx.editMessageText(
      `✅ <b>Warning Accepted</b>\n\n` +
      `You are now blocked from sending and receiving messages for 30 minutes.\n\n` +
      `You will be automatically unblocked at ${unblockTime.toLocaleString()}\n\n` +
      `You can still use commands like /stats and /help.`,
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.id} (${user.alias}) accepted warning ${pendingWarningId}`);
  } catch (error) {
    logger.error("Error accepting warning", { error, user: user.id, pendingWarningId });
    await ctx.answerCallbackQuery("❌ Error processing response");
  }
});

/**
 * Handle reject warning callback
 */
warningCallbacks.callbackQuery(/^warning_reject:(\d+)$/, async (ctx) => {
  const pendingWarningId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  try {
    // Verify pending warning belongs to this user
    const pendingWarning = await getUserPendingWarning(user.id);
    if (!pendingWarning || pendingWarning.id !== pendingWarningId) {
      await ctx.answerCallbackQuery("⚠️ Warning not found or already responded to");
      return;
    }

    if (pendingWarning.status !== 'pending') {
      await ctx.answerCallbackQuery("⚠️ You have already responded to this warning");
      return;
    }

    // Reject warning - issues 48h ban
    await rejectWarning(pendingWarningId);
    await tempBanUser(user.id, 48, "Rejected warning - 48h temporary ban");

    // Invalidate recipient cache
    invalidateRecipientCache();

    await ctx.answerCallbackQuery("❌ Warning rejected - 48h ban issued");

    // Edit original message
    const banExpiry = new Date(Date.now() + 48 * 60 * 60 * 1000);
    await ctx.editMessageText(
      `❌ <b>Warning Rejected</b>\n\n` +
      `You have rejected the warning and received a 48-hour temporary ban.\n\n` +
      `Your ban will expire at ${banExpiry.toLocaleString()}\n\n` +
      `Please review the rules with /rules and reconsider your behavior.`,
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.id} (${user.alias}) rejected warning ${pendingWarningId} - issued 48h ban`);
  } catch (error) {
    logger.error("Error rejecting warning", { error, user: user.id, pendingWarningId });
    await ctx.answerCallbackQuery("❌ Error processing response");
  }
});
