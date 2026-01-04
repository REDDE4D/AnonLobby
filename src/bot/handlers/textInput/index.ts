import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import {
  getPendingModerationAction,
  getPendingRejectionAction,
} from "../callbacks/shared/utilities";
import { flagWarningSessionsMap, flagBanSessionsMap } from "../callbacks/shared/helpers";
import { handleFlagWarningSession, handleFlagBanSession } from "./flagSessions";
import { handlePendingModerationAction } from "./moderationSessions";
import { handlePendingRejection, handleRejectionReasonEdit } from "./rejectionSessions";
import { handleQuickModModerationAction, handleQuickModCustomDuration } from "./quickModSessions";

export const moderationTextHandler = new Composer<BotContext>();

/**
 * Handle text input for pending moderation actions, rejections, and flag warnings
 *
 * Priority order (matches original implementation):
 * 1. Flag warning session (highest priority)
 * 2. Flag ban session
 * 3. Quick Mod moderation action session
 * 4. Quick Mod custom duration session
 * 5. Rejection reason edit session
 * 6. Pending moderation action (warn/kick/ban reason input)
 * 7. Pending rejection action (approval rejection reason input)
 */
moderationTextHandler.on("text", async (ctx, next) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;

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

  // Check for Quick Mod moderation action session (third priority)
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

  // Check for rejection reason edit session (fourth priority)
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
