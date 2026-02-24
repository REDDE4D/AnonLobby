/**
 * Rating Callbacks
 * Handles like, dislike, and flag button clicks on media messages
 */

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { safeAnswerCallback } from "./shared/helpers";
import { handleRating, RatingType } from "../../services/ratingService";
import { enqueueRatingUpdateJob } from "../../../queue";
import { createFlag, hasUserFlaggedMessage } from "../../services/flagService";
import { sendFlagNotification } from "../../services/flagNotificationService";

export const ratingCallbacks = new Composer<BotContext>();

/**
 * Handle like/dislike rating callbacks
 * Pattern: rate:123:like or rate:123:dislike
 */
ratingCallbacks.callbackQuery(/^rate:(\d+):(like|dislike)$/, async (ctx) => {
  const user = ctx.dbUser!;

  // Extract messageId and ratingType from callback data
  const match = ctx.match;
  const messageId = parseInt(match[1], 10);
  const ratingType = match[2] as RatingType;

  try {
    // Handle the rating (add or change)
    const result = await handleRating(messageId, user.id, ratingType);

    // Update rater's button immediately
    const { updateRaterButton } = await import("../../services/ratingUpdateService");
    await updateRaterButton(
      ctx.api,
      user.telegram_id,
      ctx.callbackQuery!.message!.message_id,
      messageId,
      result.counts
    ).catch((error) => {
      logger.warn("[RATING] Failed to update rater's button (non-critical)", {
        error,
        userId: user.id,
        messageId,
      });
    });

    // Check if we should update all users (every 5 ratings)
    // Counter is incremented inside handleRating
    if (result.shouldBroadcastUpdate) {
      // Enqueue rating update job (updates all relayed message copies in worker)
      const enqueueResult = await enqueueRatingUpdateJob({
        messageId,
        raterUserId: user.id,
        ratingType,
        counts: result.counts,
        createdAt: Date.now(),
      });

      if (!enqueueResult.success) {
        logger.error("[RATING] Failed to enqueue rating update job", {
          messageId,
          userId: user.id,
          ratingType,
          error: enqueueResult.error,
        });
        // Continue anyway - rating was saved, update will be retried
      }

      logger.info("[RATING] Broadcasting rating update to all users", {
        messageId,
        updateCounter: result.updateCounter,
        jobId: enqueueResult.jobId,
      });
    } else {
      logger.debug("[RATING] Skipping broadcast update (counter not reached)", {
        messageId,
        updateCounter: result.updateCounter,
      });
    }

    // Provide user feedback
    const emoji = ratingType === "like" ? "👍" : "👎";
    const action = result.previousRating ? `Changed to ${emoji}` : `${emoji}`;

    await safeAnswerCallback(
      ctx,
      `${action} (${result.counts.likes} 👍 | ${result.counts.dislikes} 👎)`,
      false
    );

    logger.info("[RATING] Rating processed via callback", {
      messageId,
      userId: user.id,
      ratingType,
      previousRating: result.previousRating,
      newCounts: result.counts,
      broadcastUpdate: result.shouldBroadcastUpdate,
    });
  } catch (error) {
    const errorMsg = String(error);

    if (errorMsg.includes("cannot rate their own")) {
      await safeAnswerCallback(
        ctx,
        "❌ You can't rate your own message",
        true
      );
    } else if (errorMsg.includes("not found")) {
      await safeAnswerCallback(ctx, "❌ Message not found", true);
    } else {
      logger.error("[RATING] Error processing rating callback", {
        error,
        messageId,
        userId: user.id,
        ratingType,
      });
      await safeAnswerCallback(ctx, "❌ Failed to process rating", true);
    }
  }
});

/**
 * Handle flag button callback
 * Pattern: rate:123:flag
 */
ratingCallbacks.callbackQuery(/^rate:(\d+):flag$/, async (ctx) => {
  const user = ctx.dbUser!;

  const match = ctx.match;
  const messageId = parseInt(match[1], 10);

  try {
    // Check if user already flagged this message
    const alreadyFlagged = await hasUserFlaggedMessage(user.id, messageId);

    if (alreadyFlagged) {
      await safeAnswerCallback(
        ctx,
        "⚠️ You already flagged this message",
        true
      );
      return;
    }

    // Create flag
    const flag = await createFlag(
      user.id,
      messageId,
      "Flagged via rating button"
    );

    // Send notification to admin group with action buttons
    await sendFlagNotification(
      ctx.api,
      flag as any,
      messageId,
      user.alias || "Unknown",
      "Flagged via rating button"
    );

    await safeAnswerCallback(ctx, "🚩 Message flagged for review", false);

    logger.info("[RATING] Message flagged via rating button", {
      messageId,
      userId: user.id,
      flagId: flag.id,
    });
  } catch (error) {
    logger.error("[RATING] Error flagging message", {
      error,
      messageId,
      userId: user.id,
    });
    await safeAnswerCallback(ctx, "❌ Failed to flag message", true);
  }
});
