// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import type { BotContext } from "../../../middleware/auth";
import * as appealService from "../../../services/appealService";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
} from "../shared/helpers";

export const appealApproveCallbacks = new Composer<BotContext>();

/**
 * Approve a pending ban appeal from the admin group inline keyboard.
 *
 * Flow:
 *  - Authorize: only mods/admins. Plain users replying in the admin group
 *    via callback queries are blocked.
 *  - Service call (`appealService.approve`) marks status=approved, calls
 *    `unbanUser` which already DMs the user about the unban, and writes
 *    an audit_system_event.
 *  - Best-effort edit of the original admin-group message to record the
 *    decision; failures (message too old, identical text) are non-fatal.
 */
appealApproveCallbacks.callbackQuery(
  /^appeal:approve:(\d+)$/,
  async (ctx) => {
    const appealId = parseInt(ctx.match[1], 10);
    const adminTelegramId = ctx.from?.id;
    if (!adminTelegramId) return;

    if (!ctx.dbUser || !hasModerationPermission(ctx.dbUser)) {
      await safeAnswerCallback(ctx, "⛔ Moderator access required");
      return;
    }

    try {
      await appealService.approve(appealId, adminTelegramId);

      // Best-effort: append decision to original admin-group message
      const originalText =
        (ctx.callbackQuery as any)?.message?.text ??
        (ctx.callbackQuery as any)?.message?.caption ??
        "";
      const adminLabel = ctx.from?.first_name || `tg:${adminTelegramId}`;
      try {
        await safeEditMessageText(
          ctx,
          `${originalText}\n\n✅ Approved by ${adminLabel}.`,
          { parse_mode: "HTML" }
        );
      } catch {
        // editMessageText fails if the message is too old or unchanged; not fatal.
      }

      await safeAnswerCallback(ctx, "Appeal approved.");
    } catch (err: any) {
      logger.error("[appealApprove] Failed", {
        error: err?.message ?? err,
        appealId,
      });
      await safeAnswerCallback(ctx, err?.message ?? "Approval failed.");
    }
  }
);
