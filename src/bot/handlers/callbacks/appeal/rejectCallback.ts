// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import type { BotContext } from "../../../middleware/auth";
import { startAppealRejectSession } from "../../textInput/appealRejectTextInput";
import { safeAnswerCallback, hasModerationPermission } from "../shared/helpers";

export const appealRejectCallbacks = new Composer<BotContext>();

/**
 * Reject button — opens a per-admin text-input session. The follow-up
 * message in the admin group is captured by `appealRejectTextInput.ts`,
 * which is wired into the moderationTextHandler chain BEFORE relay.
 */
appealRejectCallbacks.callbackQuery(
  /^appeal:reject:(\d+)$/,
  async (ctx) => {
    const appealId = parseInt(ctx.match[1], 10);
    const adminTelegramId = ctx.from?.id;
    if (!adminTelegramId) return;

    if (!ctx.dbUser || !hasModerationPermission(ctx.dbUser)) {
      await safeAnswerCallback(ctx, "⛔ Moderator access required");
      return;
    }

    startAppealRejectSession(adminTelegramId, appealId);
    await safeAnswerCallback(ctx);
    await ctx.reply(
      `Reply with the rejection reason for appeal #${appealId} (max 500 chars).`,
      { reply_markup: { force_reply: true, selective: true } }
    );
  }
);
