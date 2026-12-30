// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger, logError } from "../../../utils/logger";
import { safeAnswerCallback, hasModerationPermission } from "./shared/helpers";
import {
  createDisputeFromCandidate,
  createDisputeInline,
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from "../../services/disputeService";
import {
  sendDisputeNotification,
  editDisputeNotificationResolved,
} from "../../services/disputeNotificationService";
import { getUserById } from "../../services/user";

export const dedupeCallbacks = new Composer<BotContext>();

/**
 * User-side dispute callback. Two payload shapes:
 *   `dedupe_dispute:c:<candidateId>`              — tier-1 candidate-backed
 *   `dedupe_dispute:t2:<prevMsg>:<newFid>:<prevFid>` — tier-2 inline
 *
 * Exported for unit tests so we don't need to spin up a Composer.
 */
export async function handleUserDisputeCallback(ctx: any): Promise<void> {
  const userId = ctx.dbUser?.id;
  if (!userId) {
    await safeAnswerCallback(ctx, "Unauthorized.");
    return;
  }

  try {
    const kind = ctx.match[1];
    let dispute: any;

    if (kind === "c") {
      const candidateId = parseInt(ctx.match[2], 10);
      if (!candidateId) {
        await safeAnswerCallback(ctx, "Invalid request.");
        return;
      }
      dispute = await createDisputeFromCandidate(candidateId, userId);
    } else if (kind === "t2") {
      const previousMessageId = parseInt(ctx.match[3], 10);
      const newFileId = parseInt(ctx.match[4], 10);
      const previousFileId = parseInt(ctx.match[5], 10);
      if (!previousMessageId || !newFileId || !previousFileId) {
        await safeAnswerCallback(ctx, "Invalid request.");
        return;
      }
      dispute = await createDisputeInline({
        disputerUserId: userId,
        previousMessageId,
        newFileId,
        previousFileId,
        tier: 2,
      });
    } else {
      await safeAnswerCallback(ctx, "Invalid request.");
      return;
    }

    // Guard: only notify admins if this dispute is new and not yet notified.
    // The upsert in createDisputeInline returns the existing row on conflict;
    // a previously-resolved row would have admin_notification_message_id set.
    if (
      dispute.status === "open" &&
      dispute.admin_notification_message_id == null
    ) {
      const [disputer, originalSender] = await Promise.all([
        getUserById(dispute.disputer_user_id),
        getUserById(dispute.original_sender_user_id),
      ]);
      await sendDisputeNotification(ctx.api, dispute, {
        disputerAlias: disputer?.alias ?? `user${dispute.disputer_user_id}`,
        originalSenderAlias:
          originalSender?.alias ?? `user${dispute.original_sender_user_id}`,
      });
    }

    await safeAnswerCallback(ctx, "Reported to moderators. Thanks!");
    logger.info("Cross-user duplicate disputed", {
      userId,
      disputeId: dispute.id,
      tier: dispute.tier,
    });

    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch {
      /* editing may fail if the message is too old; ignore */
    }
  } catch (err) {
    logError(err as Error, { action: "user-dispute-callback" });
    await safeAnswerCallback(ctx, "Something went wrong. Try again later.");
  }
}

dedupeCallbacks.callbackQuery(
  /^dedupe_dispute:(c|t2)(?::(\d+))?(?::(\d+):(\d+):(\d+))?$/,
  handleUserDisputeCallback
);

/* ---------------------- Mod-side callbacks ---------------------- */

export async function modGate(ctx: any): Promise<boolean> {
  const user = ctx.dbUser;
  if (!user) {
    await safeAnswerCallback(ctx, "Unauthorized.");
    return false;
  }
  // role_id is the roles-table PK (1,2,3...), NOT a hierarchy_level. The old
  // `role_id < 50` check was always true, rejecting everyone. Use the canonical
  // permission check so mods AND admins pass.
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "Moderators only.");
    return false;
  }
  return true;
}

export async function handleDisputeConfirmCallback(ctx: any): Promise<void> {
  if (!(await modGate(ctx))) return;
  const disputeId = parseInt(ctx.match[1], 10);
  if (!disputeId) {
    await safeAnswerCallback(ctx, "Invalid request.");
    return;
  }
  try {
    const dispute = await confirmDuplicate(disputeId, ctx.dbUser.id);
    await editDisputeNotificationResolved(ctx.api, dispute);
    await safeAnswerCallback(ctx, "Confirmed as duplicate.");
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch { /* ignore */ }
  } catch (err) {
    logError(err as Error, { action: "dispute-confirm-callback", disputeId });
    await safeAnswerCallback(ctx, "Something went wrong.");
  }
}

export async function handleDisputeWhitelistCallback(ctx: any): Promise<void> {
  if (!(await modGate(ctx))) return;
  const disputeId = parseInt(ctx.match[1], 10);
  if (!disputeId) {
    await safeAnswerCallback(ctx, "Invalid request.");
    return;
  }
  try {
    const dispute = await whitelistDispute(disputeId, ctx.dbUser.id);
    await editDisputeNotificationResolved(ctx.api, dispute);
    await safeAnswerCallback(ctx, "Pair whitelisted.");
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch { /* ignore */ }
  } catch (err) {
    logError(err as Error, { action: "dispute-whitelist-callback", disputeId });
    await safeAnswerCallback(ctx, (err as Error).message || "Something went wrong.");
  }
}

export async function handleDisputeDismissCallback(ctx: any): Promise<void> {
  if (!(await modGate(ctx))) return;
  const disputeId = parseInt(ctx.match[1], 10);
  if (!disputeId) {
    await safeAnswerCallback(ctx, "Invalid request.");
    return;
  }
  try {
    const dispute = await dismissDispute(disputeId, ctx.dbUser.id);
    await editDisputeNotificationResolved(ctx.api, dispute);
    await safeAnswerCallback(ctx, "Dispute dismissed.");
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch { /* ignore */ }
  } catch (err) {
    logError(err as Error, { action: "dispute-dismiss-callback", disputeId });
    await safeAnswerCallback(ctx, "Something went wrong.");
  }
}

dedupeCallbacks.callbackQuery(/^dispute_confirm:(\d+)$/, handleDisputeConfirmCallback);
dedupeCallbacks.callbackQuery(/^dispute_whitelist:(\d+)$/, handleDisputeWhitelistCallback);
dedupeCallbacks.callbackQuery(/^dispute_dismiss:(\d+)$/, handleDisputeDismissCallback);
