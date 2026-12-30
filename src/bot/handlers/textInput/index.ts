// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import {
  getPendingModerationAction,
  getPendingRejectionAction,
} from "../callbacks/shared/utilities";
import { flagWarningSessionsMap, flagBanSessionsMap, flagReasonSessionsMap, blockReasonSessionsMap } from "../callbacks/shared/helpers";
import { handleFlagWarningSession, handleFlagBanSession, handleFlagReasonSession, handleBlockReasonSession } from "./flagSessions";
import { handlePendingModerationAction } from "./moderationSessions";
import { handlePendingRejection, handleRejectionReasonEdit } from "./rejectionSessions";
import { handleQuickModModerationAction, handleQuickModCustomDuration } from "./quickModSessions";
import { voucherEntrySessionsMap } from "../callbacks/voucherCallbacks";
import { handleVoucherCodeEntry } from "./voucherSessions";
import {
  voucherGenerationSessions,
  voucherRevokeSessions,
  voucherInfoSessions,
} from "../moderation/admin/voucherMenu";
import {
  handleVoucherInfoLookup,
  handleVoucherRevocation,
  handleVoucherGenerationNotes,
} from "./voucherMenuSessions";
import {
  hasMaintenanceSession,
  getMaintenanceReasonSession,
  getMaintenanceDurationSession,
  handleMaintenanceReasonInput,
  handleMaintenanceDurationInput,
} from "./maintenanceTextHandler";
import { handleTopicTextInput } from "./topicSessions";
import {
  hasPendingAppealRejectSession,
  handleAppealRejectInput,
} from "./appealRejectTextInput";

export const moderationTextHandler = new Composer<BotContext>();

/**
 * Handle text input for pending moderation actions, rejections, and flag warnings
 *
 * Priority order (matches original implementation):
 * 1. Maintenance mode sessions (highest priority for admin operations)
 * 2. Flag warning session
 * 3. Flag ban session
 * 4. Voucher entry session
 * 5. Voucher menu sessions (info lookup, revocation, notes input)
 * 6. Quick Mod moderation action session
 * 7. Quick Mod custom duration session
 * 8. Rejection reason edit session
 * 9. Pending moderation action (warn/kick/ban reason input)
 * 10. Pending rejection action (approval rejection reason input)
 */
moderationTextHandler.on("message:text", async (ctx, next) => {
  // Federated messages carry relayed lobby content — not moderation text input.
  if ((ctx as any).state?.federated) return next();

  const user = ctx.dbUser!;
  const userId = ctx.from?.id;

  // Check for maintenance mode sessions first (highest priority for admin operations)
  if (userId && hasMaintenanceSession(userId)) {
    const reasonSession = getMaintenanceReasonSession(userId);
    if (reasonSession) {
      await handleMaintenanceReasonInput(ctx, user);
      return;
    }

    const durationSession = getMaintenanceDurationSession(userId);
    if (durationSession) {
      await handleMaintenanceDurationInput(ctx, user);
      return;
    }
  }

  // Check for topic management session (admin text input for topic names)
  if (userId) {
    const handled = await handleTopicTextInput(ctx, user);
    if (handled) return;
  }

  // Check for ban-appeal rejection-reason session (admin replying after
  // clicking Reject on an appeal). Must be BEFORE relay; runs before any
  // moderation/voucher session because it's a fast in-memory map lookup.
  if (userId && hasPendingAppealRejectSession(userId)) {
    const handled = await handleAppealRejectInput(ctx);
    if (handled) return;
  }

  // Check for flag reason session (user entering flag reason)
  if (userId && flagReasonSessionsMap.has(userId)) {
    await handleFlagReasonSession(ctx, user, userId);
    return;
  }

  // Check for block reason session (moderator entering block reason for approval)
  if (userId && blockReasonSessionsMap.has(userId)) {
    await handleBlockReasonSession(ctx, user, userId);
    return;
  }

  // Check for flag warning session first (highest priority)
  if (userId && flagWarningSessionsMap.has(userId)) {
    await handleFlagWarningSession(ctx, user, userId);
    return;
  }

  // Check for flag ban session (second priority)
  if (userId && flagBanSessionsMap.has(userId)) {
    await handleFlagBanSession(ctx, user, userId);
    return;
  }

  // Check for purge session (admin bulk delete workflow)
  if (userId) {
    const { handlePurgeSession } = await import("./purgeSession");
    if (await handlePurgeSession(ctx, user)) {
      return;
    }
  }

  // Check for voucher entry session (third priority)
  if (userId && voucherEntrySessionsMap.has(userId)) {
    await handleVoucherCodeEntry(ctx, user, userId);
    return;
  }

  // Check for voucher menu sessions (fourth priority)
  if (userId && voucherInfoSessions.has(userId)) {
    await handleVoucherInfoLookup(ctx, user, userId);
    return;
  }

  if (userId && voucherRevokeSessions.has(userId)) {
    await handleVoucherRevocation(ctx, user, userId);
    return;
  }

  const genSession = voucherGenerationSessions.get(userId);
  if (genSession && genSession.step === 'notes') {
    await handleVoucherGenerationNotes(ctx, user, userId);
    return;
  }

  // Check for Quick Mod moderation action session (fifth priority)
  const {
    getModerationActionSession,
    getDurationSelectorSession,
  } = await import("../callbacks/admin/quickModeration");

  if (userId) {
    const modActionSession = getModerationActionSession(userId);
    if (modActionSession && modActionSession.awaitingReason) {
      await handleQuickModModerationAction(ctx, user, modActionSession);
      return;
    }

    const durationSession = getDurationSelectorSession(userId);
    if (durationSession && durationSession.awaitingCustomInput) {
      await handleQuickModCustomDuration(ctx, user, durationSession);
      return;
    }
  }

  // Check for rejection reason edit session (seventh priority)
  const { getRejectionReasonEditSession } = await import(
    "../callbacks/admin/rejectionReasonsMenu"
  );
  if (userId) {
    const rejectionReasonSession = getRejectionReasonEditSession(userId);
    if (rejectionReasonSession) {
      await handleRejectionReasonEdit(ctx, user, rejectionReasonSession);
      return;
    }
  }

  // Check if this user has a pending moderation action
  const pendingAction = getPendingModerationAction(user.telegram_id);
  const pendingRejection = getPendingRejectionAction(user.telegram_id);

  if (!pendingAction && !pendingRejection) {
    // No pending action, pass to next middleware
    return next();
  }

  // Handle pending rejection
  if (pendingRejection) {
    await handlePendingRejection(ctx, user);
    return;
  }

  // Handle pending moderation action
  if (pendingAction) {
    await handlePendingModerationAction(ctx, user);
    return;
  }
});
