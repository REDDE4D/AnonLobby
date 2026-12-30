// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Leaderboard callback handlers
 * Handles leaderboard navigation, refresh, and user stats viewing
 * Created: 2026-01-05
 */

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";
import {
  getLeaderboardWithCache,
  formatLeaderboardMessage,
  createLeaderboardKeyboard,
  invalidateLeaderboardCache,
} from "../../services/leaderboardService";
import { logger } from "../../../utils/logger";
import type {
  LeaderboardPeriod,
  LeaderboardCategory,
} from "../../../types/leaderboard";

export const leaderboardCallbacks = new Composer<BotContext>();

/**
 * Main leaderboard navigation callback
 * Pattern: leaderboard:period:category:page
 * Example: leaderboard:daily:all_media:0
 */
leaderboardCallbacks.callbackQuery(
  /^leaderboard:([^:]+):([^:]+):(\d+)$/,
  async (ctx) => {
    const period = ctx.match[1] as LeaderboardPeriod;
    const category = ctx.match[2] as LeaderboardCategory;
    const page = parseInt(ctx.match[3]);

    try {
      // Fetch leaderboard data (with caching)
      const result = await getLeaderboardWithCache(period, category, 100);

      // Calculate pagination
      const pageSize = 10;
      const totalPages = Math.ceil(result.totalUsers / pageSize);

      // Validate page number
      if (page < 0 || (page >= totalPages && totalPages > 0)) {
        await safeAnswerCallback(ctx, "Invalid page number");
        return;
      }

      // Format message and keyboard
      const message = formatLeaderboardMessage(
        result.entries,
        period,
        category,
        page
      );
      const keyboard = createLeaderboardKeyboard(
        period,
        category,
        page,
        result.totalUsers
      );

      // Update message
      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });

      await safeAnswerCallback(ctx);
    } catch (error) {
      logger.error("[Leaderboard] Error in navigation callback", {
        error,
        period,
        category,
        page,
        userId: ctx.from?.id,
      });
      await safeAnswerCallback(ctx, "Error loading leaderboard");
    }
  }
);

/**
 * Refresh leaderboard callback
 * Clears cache for specific leaderboard and reloads from database
 * Pattern: leaderboard_refresh:period:category:page
 */
leaderboardCallbacks.callbackQuery(
  /^leaderboard_refresh:([^:]+):([^:]+):(\d+)$/,
  async (ctx) => {
    const period = ctx.match[1] as LeaderboardPeriod;
    const category = ctx.match[2] as LeaderboardCategory;
    const page = parseInt(ctx.match[3]);

    try {
      // Invalidate entire cache (simpler than selective invalidation)
      invalidateLeaderboardCache();

      logger.info("[Leaderboard] Cache invalidated by user", {
        userId: ctx.from?.id,
        period,
        category,
      });

      // Fetch fresh data
      const result = await getLeaderboardWithCache(period, category, 100);

      // Calculate pagination
      const pageSize = 10;
      const totalPages = Math.ceil(result.totalUsers / pageSize);

      // Reset to page 0 if current page is now invalid
      const validatedPage =
        page >= totalPages && totalPages > 0 ? 0 : page;

      // Format message and keyboard
      const message = formatLeaderboardMessage(
        result.entries,
        period,
        category,
        validatedPage
      );
      const keyboard = createLeaderboardKeyboard(
        period,
        category,
        validatedPage,
        result.totalUsers
      );

      // Update message
      await safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
      });

      await safeAnswerCallback(ctx, "✅ Refreshed");
    } catch (error) {
      logger.error("[Leaderboard] Error in refresh callback", {
        error,
        period,
        category,
        page,
        userId: ctx.from?.id,
      });
      await safeAnswerCallback(ctx, "Error refreshing leaderboard");
    }
  }
);

/**
 * No-op callback for disabled buttons
 * Used for page indicator button that shouldn't do anything
 */
leaderboardCallbacks.callbackQuery("noop", async (ctx) => {
  await safeAnswerCallback(ctx);
});
