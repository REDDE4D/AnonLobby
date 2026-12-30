// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Moderation Mute Actions
 * Handles mute/unmute-related callbacks
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logCriticalError } from "../../../../utils/auditLog";
import { getUserById } from "../../../services/user";
import { escapeHtml } from "../../../../utils/telegram";
import { logger, logModAction } from "../../../../utils/logger";
import { sendMessageRateLimited } from "../../../services/rateLimit";
import { sendLobbyNotification } from "../../moderation/shared";
import {
  safeAnswerCallback,
  hasModerationPermission,
} from "../shared/helpers";

export const moderationMuteActions = new Composer<BotContext>();

/**
 * Handle mute callback - prompts for duration and reason
 */
moderationMuteActions.callbackQuery(/^mute:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can mute users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized mute attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  await ctx.answerCallbackQuery();

  await ctx.reply(
    `🔇 <b>Mute User: ${alias}</b>\n\n` +
      `Please use the command:\n` +
      `<code>/mute ${alias} &lt;duration&gt; [reason]</code>\n\n` +
      `Duration examples:\n` +
      `• <code>/mute ${alias} 5m spam</code>\n` +
      `• <code>/mute ${alias} 2h harassment</code>\n` +
      `• <code>/mute ${alias} 1d inappropriate content</code>\n` +
      `• <code>/mute ${alias} 1w repeated violations</code>`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle unmute callback
 */
moderationMuteActions.callbackQuery(/^unmute:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can unmute users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized unmute attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  try {
    const { getUserActiveMute, unmuteUser } = await import(
      "../../../services/moderationService"
    );

    // Check if user is muted
    const activeMute = await getUserActiveMute(targetUser.id);
    if (!activeMute) {
      await safeAnswerCallback(ctx, `${alias} is not currently muted`);
      return;
    }

    const success = await unmuteUser(targetUser.id);

    if (success) {
      // Invalidate cache so user can send messages immediately
      const { invalidateRecipientCache } = await import(
        "../../../services/user/recipientFilter"
      );
      invalidateRecipientCache();

      // Notify target user
      try {
        await sendMessageRateLimited(
          ctx.api,
          targetUser.telegram_id,
          `🔊 <b>You Have Been Unmuted</b>\n\n` +
            `You can now send messages to the lobby again.`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        // Ignore
      }

      // Send notification to lobby
      const { getRankEmoji } = await import("../../../services/rankService");
      const moderatorRankEmoji = getRankEmoji(user.reputation || 0);
      const moderatorDisplayName = `${moderatorRankEmoji} ${
        user.alias || "Moderator"
      }`;

      await sendLobbyNotification(
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
          `⚖️ <b>MODERATION ACTION</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `👤 <b>User:</b> <code>${escapeHtml(alias)}</code>\n` +
          `🔊 <b>Action:</b> <i>Unmuted</i>\n` +
          `✅ <b>Status:</b> Can send messages again\n` +
          `👮 <b>Moderator:</b> ${escapeHtml(moderatorDisplayName)}`,
        user.id,
        user.alias || "Moderator"
      );

      await safeAnswerCallback(ctx, `✅ ${alias} has been unmuted`);
      logModAction(user.telegram_id, targetUser.telegram_id, "unmute");
    } else {
      await safeAnswerCallback(ctx, `❌ Failed to unmute ${alias}`);
    }
  } catch (error) {
    logger.error("Error in unmute callback", { error });
    await logCriticalError(`Failed to unmute user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error unmuting user");
  }
});
