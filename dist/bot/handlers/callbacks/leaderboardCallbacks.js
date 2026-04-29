"use strict";
/**
 * Leaderboard callback handlers
 * Handles leaderboard navigation, refresh, and user stats viewing
 * Created: 2026-01-05
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.leaderboardCallbacks = void 0;
const grammy_1 = require("grammy");
const helpers_1 = require("./shared/helpers");
const leaderboardService_1 = require("../../services/leaderboardService");
const logger_1 = require("../../../utils/logger");
exports.leaderboardCallbacks = new grammy_1.Composer();
/**
 * Main leaderboard navigation callback
 * Pattern: leaderboard:period:category:page
 * Example: leaderboard:daily:all_media:0
 */
exports.leaderboardCallbacks.callbackQuery(/^leaderboard:([^:]+):([^:]+):(\d+)$/, async (ctx) => {
    const period = ctx.match[1];
    const category = ctx.match[2];
    const page = parseInt(ctx.match[3]);
    try {
        // Fetch leaderboard data (with caching)
        const result = await (0, leaderboardService_1.getLeaderboardWithCache)(period, category, 100);
        // Calculate pagination
        const pageSize = 10;
        const totalPages = Math.ceil(result.totalUsers / pageSize);
        // Validate page number
        if (page < 0 || (page >= totalPages && totalPages > 0)) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid page number");
            return;
        }
        // Format message and keyboard
        const message = (0, leaderboardService_1.formatLeaderboardMessage)(result.entries, period, category, page);
        const keyboard = (0, leaderboardService_1.createLeaderboardKeyboard)(period, category, page, result.totalUsers);
        // Update message
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("[Leaderboard] Error in navigation callback", {
            error,
            period,
            category,
            page,
            userId: ctx.from?.id,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error loading leaderboard");
    }
});
/**
 * Refresh leaderboard callback
 * Clears cache for specific leaderboard and reloads from database
 * Pattern: leaderboard_refresh:period:category:page
 */
exports.leaderboardCallbacks.callbackQuery(/^leaderboard_refresh:([^:]+):([^:]+):(\d+)$/, async (ctx) => {
    const period = ctx.match[1];
    const category = ctx.match[2];
    const page = parseInt(ctx.match[3]);
    try {
        // Invalidate entire cache (simpler than selective invalidation)
        (0, leaderboardService_1.invalidateLeaderboardCache)();
        logger_1.logger.info("[Leaderboard] Cache invalidated by user", {
            userId: ctx.from?.id,
            period,
            category,
        });
        // Fetch fresh data
        const result = await (0, leaderboardService_1.getLeaderboardWithCache)(period, category, 100);
        // Calculate pagination
        const pageSize = 10;
        const totalPages = Math.ceil(result.totalUsers / pageSize);
        // Reset to page 0 if current page is now invalid
        const validatedPage = page >= totalPages && totalPages > 0 ? 0 : page;
        // Format message and keyboard
        const message = (0, leaderboardService_1.formatLeaderboardMessage)(result.entries, period, category, validatedPage);
        const keyboard = (0, leaderboardService_1.createLeaderboardKeyboard)(period, category, validatedPage, result.totalUsers);
        // Update message
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Refreshed");
    }
    catch (error) {
        logger_1.logger.error("[Leaderboard] Error in refresh callback", {
            error,
            period,
            category,
            page,
            userId: ctx.from?.id,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error refreshing leaderboard");
    }
});
/**
 * No-op callback for disabled buttons
 * Used for page indicator button that shouldn't do anything
 */
exports.leaderboardCallbacks.callbackQuery("noop", async (ctx) => {
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
