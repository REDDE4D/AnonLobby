"use strict";
/**
 * Rating Callbacks
 * Handles like, dislike, and flag button clicks on media messages
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.ratingCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const helpers_1 = require("./shared/helpers");
const ratingService_1 = require("../../services/ratingService");
const queue_1 = require("../../../queue");
const flagService_1 = require("../../services/flagService");
exports.ratingCallbacks = new grammy_1.Composer();
/**
 * Handle like/dislike rating callbacks
 * Pattern: rate:123:like or rate:123:dislike
 */
exports.ratingCallbacks.callbackQuery(/^rate:(\d+):(like|dislike)$/, async (ctx) => {
    const user = ctx.dbUser;
    // Extract messageId and ratingType from callback data
    const match = ctx.match;
    const messageId = parseInt(match[1], 10);
    const ratingType = match[2];
    try {
        // Handle the rating (add or change)
        const result = await (0, ratingService_1.handleRating)(messageId, user.id, ratingType);
        // Update rater's button immediately
        const { updateRaterButton } = await Promise.resolve().then(() => __importStar(require("../../services/ratingUpdateService")));
        await updateRaterButton(ctx.api, user.telegram_id, ctx.callbackQuery.message.message_id, messageId, result.counts).catch((error) => {
            logger_1.logger.warn("[RATING] Failed to update rater's button (non-critical)", {
                error,
                userId: user.id,
                messageId,
            });
        });
        // Check if we should update all users (every 5 ratings)
        // Counter is incremented inside handleRating
        if (result.shouldBroadcastUpdate) {
            // Enqueue rating update job (updates all relayed message copies in worker)
            const enqueueResult = await (0, queue_1.enqueueRatingUpdateJob)({
                messageId,
                raterUserId: user.id,
                ratingType,
                counts: result.counts,
                createdAt: Date.now(),
            });
            if (!enqueueResult.success) {
                logger_1.logger.error("[RATING] Failed to enqueue rating update job", {
                    messageId,
                    userId: user.id,
                    ratingType,
                    error: enqueueResult.error,
                });
                // Continue anyway - rating was saved, update will be retried
            }
            logger_1.logger.info("[RATING] Broadcasting rating update to all users", {
                messageId,
                updateCounter: result.updateCounter,
                jobId: enqueueResult.jobId,
            });
        }
        else {
            logger_1.logger.debug("[RATING] Skipping broadcast update (counter not reached)", {
                messageId,
                updateCounter: result.updateCounter,
            });
        }
        // Provide user feedback
        const emoji = ratingType === "like" ? "👍" : "👎";
        const action = result.previousRating ? `Changed to ${emoji}` : `${emoji}`;
        await (0, helpers_1.safeAnswerCallback)(ctx, `${action} (${result.counts.likes} 👍 | ${result.counts.dislikes} 👎)`, false);
        logger_1.logger.info("[RATING] Rating processed via callback", {
            messageId,
            userId: user.id,
            ratingType,
            previousRating: result.previousRating,
            newCounts: result.counts,
            broadcastUpdate: result.shouldBroadcastUpdate,
        });
    }
    catch (error) {
        const errorMsg = String(error);
        if (errorMsg.includes("cannot rate their own")) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ You can't rate your own message", true);
        }
        else if (errorMsg.includes("not found")) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Message not found", true);
        }
        else {
            logger_1.logger.error("[RATING] Error processing rating callback", {
                error,
                messageId,
                userId: user.id,
                ratingType,
            });
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Failed to process rating", true);
        }
    }
});
/**
 * Handle flag button callback
 * Pattern: rate:123:flag
 */
exports.ratingCallbacks.callbackQuery(/^rate:(\d+):flag$/, async (ctx) => {
    const user = ctx.dbUser;
    const match = ctx.match;
    const messageId = parseInt(match[1], 10);
    try {
        // Check if user already flagged this message
        const alreadyFlagged = await (0, flagService_1.hasUserFlaggedMessage)(user.id, messageId);
        if (alreadyFlagged) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "⚠️ You already flagged this message", true);
            return;
        }
        // Start a reason session - ask user to provide a reason
        helpers_1.flagReasonSessionsMap.set(user.telegram_id, { messageId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "🚩 Please type a reason for flagging", true);
        await ctx.api.sendMessage(ctx.from.id, "🚩 <b>Flag Content</b>\n\n" +
            "Please type your reason for flagging this message.\n\n" +
            "Type <code>/cancel</code> to cancel.", { parse_mode: "HTML" });
        logger_1.logger.info("[RATING] Flag reason session started", {
            messageId,
            userId: user.id,
        });
    }
    catch (error) {
        logger_1.logger.error("[RATING] Error flagging message", {
            error,
            messageId,
            userId: user.id,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Failed to flag message", true);
    }
});
