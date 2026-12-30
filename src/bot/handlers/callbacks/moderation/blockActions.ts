// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Moderation Block Actions
 * Handles block/unblock-related callbacks
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logCriticalError } from "../../../../utils/auditLog";
import { getUserById } from "../../../services/user";
import { toggleBlock } from "../../../services/blockService";
import { logger } from "../../../../utils/logger";
import { invalidateRecipientCacheForBlockedUser } from "../../../services/user/recipientFilter";
import { safeAnswerCallback } from "../shared/helpers";

export const moderationBlockActions = new Composer<BotContext>();

/**
 * Handle block/unblock callback
 */
moderationBlockActions.callbackQuery(/^block:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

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

  if (targetUser.id === user.id) {
    await safeAnswerCallback(ctx, "❌ Cannot block yourself");
    return;
  }

  try {
    const nowBlocked = await toggleBlock(user.id, targetUser.id);

    // Invalidate the blocked user's recipient cache (their recipient list changed)
    invalidateRecipientCacheForBlockedUser(targetUser.id);

    if (nowBlocked) {
      await safeAnswerCallback(ctx, `🚷 Blocked ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `✅ Unblocked ${alias}`);
    }
  } catch (error) {
    logger.error("Error in block callback", { error });
    await logCriticalError(`Failed to toggle block via callback for ${alias}`, {
      user: user.alias,
      targetAlias: alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error toggling block");
  }
});
