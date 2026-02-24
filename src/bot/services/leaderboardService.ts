/**
 * Leaderboard service - queries, caching, and formatting for leaderboards
 * Created: 2026-01-05
 */

import { Markup } from "telegraf";
import { queryMany } from "../../db";
import { getRankInfo } from "./rankService";
import { LRUCache } from "../../utils/lruCache";
import { logger } from "../../utils/logger";
import { escapeHtml } from "../../utils/telegram";
import type {
  LeaderboardPeriod,
  LeaderboardCategory,
  LeaderboardEntry,
  LeaderboardResult,
} from "../../types/leaderboard";

// LRU cache for leaderboard results
// Cache key: "period:category" (e.g., "daily:all_media", "weekly:reputation")
// 5-minute TTL balances freshness with performance
const leaderboardCache = new LRUCache<string, LeaderboardResult>({
  maxSize: 100, // 4 periods × 2 categories × ~12 variations = ~96 max
  ttlMs: 5 * 60 * 1000, // 5 minutes
});

// Start automatic cache cleanup (runs every hour)
leaderboardCache.startAutoCleanup(60 * 60 * 1000);

/**
 * Get leaderboard data from database with time period and category filters
 * @param period Time period filter (daily/weekly/monthly/all_time)
 * @param category Category filter (all_media/reputation)
 * @param limit Maximum number of entries to return (default: 100)
 * @returns Array of leaderboard entries sorted by score DESC
 */
export async function getLeaderboard(
  period: LeaderboardPeriod,
  category: LeaderboardCategory,
  limit: number = 100
): Promise<LeaderboardEntry[]> {
  try {
    let sql: string;
    let params: any[] = [];

    if (category === "reputation") {
      // All-time reputation leaderboard
      // No time filter needed - reputation is cumulative
      sql = `
        SELECT
          id as user_id,
          alias,
          reputation as score,
          role,
          is_whitelisted
        FROM users
        WHERE alias IS NOT NULL
          AND is_banned = FALSE
        ORDER BY reputation DESC, alias ASC
        LIMIT $1
      `;
      params = [limit];
    } else {
      // Media leaderboard with time filter
      const timeInterval = getTimeInterval(period);

      if (period === "all_time") {
        // All-time media count (no time filter)
        sql = `
          SELECT
            u.id as user_id,
            u.alias,
            u.reputation,
            u.role,
            u.is_whitelisted,
            COUNT(m.id) as score
          FROM users u
          LEFT JOIN messages m ON u.id = m.sender_user_id
          WHERE u.alias IS NOT NULL
            AND u.is_banned = FALSE
            AND (m.type != 'text' OR m.type IS NULL)
            AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
          GROUP BY u.id, u.alias, u.reputation, u.role, u.is_whitelisted
          ORDER BY score DESC, u.alias ASC
          LIMIT $1
        `;
        params = [limit];
      } else {
        // Time-filtered media count (daily/weekly/monthly)
        // Using parameterized interval to prevent SQL injection
        sql = `
          SELECT
            u.id as user_id,
            u.alias,
            u.reputation,
            u.role,
            u.is_whitelisted,
            COUNT(m.id) as score
          FROM users u
          LEFT JOIN messages m ON u.id = m.sender_user_id
          WHERE u.alias IS NOT NULL
            AND u.is_banned = FALSE
            AND m.type != 'text'
            AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
            AND m.created_at >= NOW() - $2::interval
          GROUP BY u.id, u.alias, u.reputation, u.role, u.is_whitelisted
          HAVING COUNT(m.id) > 0
          ORDER BY score DESC, u.alias ASC
          LIMIT $1
        `;
        params = [limit, timeInterval];
      }
    }

    const results = await queryMany<{
      user_id: number;
      alias: string;
      score: string | number;
      reputation?: number;
      role?: "user" | "mod" | "admin";
      is_whitelisted?: boolean;
    }>(sql, params);

    // Transform results into LeaderboardEntry format
    return results.map((row) => {
      const score =
        typeof row.score === "string" ? parseInt(row.score) : row.score;
      const reputation = row.reputation || 0;
      const rankInfo = getRankInfo(reputation);

      return {
        userId: row.user_id,
        alias: row.alias,
        rankEmoji: rankInfo.emoji,
        rankName: rankInfo.name,
        score: score,
        role: row.role,
        isWhitelisted: row.is_whitelisted,
      };
    });
  } catch (error) {
    logger.error("[Leaderboard] Error fetching leaderboard data", {
      error,
      period,
      category,
      limit,
    });
    return [];
  }
}

/**
 * Get leaderboard data with caching
 * @param period Time period filter
 * @param category Category filter
 * @param limit Maximum number of entries
 * @returns LeaderboardResult with entries and metadata
 */
export async function getLeaderboardWithCache(
  period: LeaderboardPeriod,
  category: LeaderboardCategory,
  limit: number = 100
): Promise<LeaderboardResult> {
  const cacheKey = `${period}:${category}`;

  // Check cache first
  const cached = leaderboardCache.get(cacheKey);
  if (cached) {
    logger.debug("[Leaderboard] Cache hit", { cacheKey });
    return cached;
  }

  // Cache miss - fetch from database
  logger.debug("[Leaderboard] Cache miss", { cacheKey });
  const entries = await getLeaderboard(period, category, limit);

  const result: LeaderboardResult = {
    entries,
    period,
    category,
    totalUsers: entries.length,
    generatedAt: Date.now(),
  };

  // Store in cache
  leaderboardCache.set(cacheKey, result);

  return result;
}

/**
 * Get user's rank and score in a specific leaderboard
 * @param userId User ID to find
 * @param period Time period
 * @param category Category
 * @returns User's rank, score, and total users (or null if not found)
 */
export async function getUserRank(
  userId: number,
  period: LeaderboardPeriod,
  category: LeaderboardCategory
): Promise<{ rank: number; score: number; totalUsers: number } | null> {
  const result = await getLeaderboardWithCache(period, category, 1000);

  const userIndex = result.entries.findIndex(
    (entry) => entry.userId === userId
  );
  if (userIndex === -1) {
    return null;
  }

  return {
    rank: userIndex + 1,
    score: result.entries[userIndex].score,
    totalUsers: result.totalUsers,
  };
}

/**
 * Format leaderboard message for display
 * @param entries Leaderboard entries
 * @param period Time period
 * @param category Category
 * @param page Current page (0-indexed)
 * @returns Formatted HTML message
 */
export function formatLeaderboardMessage(
  entries: LeaderboardEntry[],
  period: LeaderboardPeriod,
  category: LeaderboardCategory,
  page: number
): string {
  const pageSize = 10;
  const startIdx = page * pageSize;
  const endIdx = Math.min(startIdx + pageSize, entries.length);

  // Build header
  const periodLabel = getPeriodLabel(period);
  const categoryLabel = getCategoryLabel(category);
  const timeInfo = getTimeInfo(period);

  const lines = [
    `🏆 <b>${periodLabel} Leaderboard - ${categoryLabel}</b>`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    "",
  ];

  if (period !== "all_time") {
    lines.push(`⏰ ${timeInfo}`);
  }

  lines.push(
    `👥 Results: ${entries.length} user${entries.length !== 1 ? "s" : ""}`
  );
  lines.push("");

  // Check if there are any entries
  if (entries.length === 0) {
    lines.push(`<i>No activity in the last ${timeInfo.toLowerCase()}.</i>`);
    lines.push(
      `<i>Be the first to send ${
        category === "reputation" ? "media" : "media"
      }!</i>`
    );
    return lines.join("\n");
  }

  // Add leaderboard entries for this page
  for (let i = startIdx; i < endIdx; i++) {
    const entry = entries[i];
    const position = i + 1;
    const medal = getMedalEmoji(position);

    // Format: 🥇 1. 💎 Alice - 45 media
    const roleIndicator =
      entry.role && entry.role !== "user" ? ` [${entry.role}]` : "";
    const whitelistIndicator = entry.isWhitelisted ? " ✅" : "";

    lines.push(
      `${medal} <b>#${position}</b> ${entry.rankEmoji} ${escapeHtml(
        entry.alias
      )}${roleIndicator}${whitelistIndicator} - ${entry.score} ${getScoreUnit(
        category
      )}`
    );
  }

  // Add footer if there are more pages
  if (entries.length > pageSize) {
    const totalPages = Math.ceil(entries.length / pageSize);
    lines.push("");
    lines.push(`<i>Page ${page + 1} of ${totalPages}</i>`);
  }

  return lines.join("\n");
}

/**
 * Create inline keyboard for leaderboard navigation
 * @param period Current period
 * @param category Current category
 * @param page Current page (0-indexed)
 * @param totalUsers Total number of users in leaderboard
 * @returns Inline keyboard markup
 */
export function createLeaderboardKeyboard(
  period: LeaderboardPeriod,
  category: LeaderboardCategory,
  page: number,
  totalUsers: number
) {
  const buttons: any[][] = [];
  const pageSize = 10;
  const totalPages = Math.ceil(totalUsers / pageSize);

  // Row 1: Period tabs (4 buttons)
  const periodButtons = [
    Markup.button.callback(
      period === "daily" ? "● Daily" : "○ Daily",
      `leaderboard:daily:${category}:0`
    ),
    Markup.button.callback(
      period === "weekly" ? "● Weekly" : "○ Weekly",
      `leaderboard:weekly:${category}:0`
    ),
    Markup.button.callback(
      period === "monthly" ? "● Monthly" : "○ Monthly",
      `leaderboard:monthly:${category}:0`
    ),
    Markup.button.callback(
      period === "all_time" ? "● All-Time" : "○ All-Time",
      `leaderboard:all_time:${category}:0`
    ),
  ];
  buttons.push(periodButtons);

  // Row 2: Category tabs (2 buttons)
  const categoryButtons = [
    Markup.button.callback(
      category === "all_media" ? "● 📊 All Media" : "○ 📊 All Media",
      `leaderboard:${period}:all_media:0`
    ),
    Markup.button.callback(
      category === "reputation" ? "● 🏆 Reputation" : "○ 🏆 Reputation",
      `leaderboard:${period}:reputation:0`
    ),
  ];
  buttons.push(categoryButtons);

  // Row 3: Pagination (only if more than 1 page)
  if (totalPages > 1) {
    const paginationButtons = [];

    if (page > 0) {
      paginationButtons.push(
        Markup.button.callback(
          "◀️ Previous",
          `leaderboard:${period}:${category}:${page - 1}`
        )
      );
    }

    paginationButtons.push(
      Markup.button.callback(`Page ${page + 1}/${totalPages}`, "noop")
    );

    if (page < totalPages - 1) {
      paginationButtons.push(
        Markup.button.callback(
          "Next ▶️",
          `leaderboard:${period}:${category}:${page + 1}`
        )
      );
    }

    buttons.push(paginationButtons);
  }

  // Row 4: Refresh button
  buttons.push([
    Markup.button.callback(
      "🔄 Refresh",
      `leaderboard_refresh:${period}:${category}:${page}`
    ),
  ]);

  return Markup.inlineKeyboard(buttons);
}

/**
 * Invalidate leaderboard cache (useful for admin commands or testing)
 */
export function invalidateLeaderboardCache(): void {
  leaderboardCache.clear();
  logger.info("[Leaderboard] Cache invalidated");
}

/**
 * Get cache statistics
 */
export function getLeaderboardCacheStats() {
  return leaderboardCache.getStats();
}

// Helper functions

/**
 * Convert period to SQL interval string
 */
function getTimeInterval(period: LeaderboardPeriod): string {
  switch (period) {
    case "daily":
      return "24 hours";
    case "weekly":
      return "7 days";
    case "monthly":
      return "30 days";
    case "all_time":
      return ""; // No interval for all-time
    default:
      return "7 days";
  }
}

/**
 * Get display label for period
 */
function getPeriodLabel(period: LeaderboardPeriod): string {
  switch (period) {
    case "daily":
      return "Daily";
    case "weekly":
      return "Weekly";
    case "monthly":
      return "Monthly";
    case "all_time":
      return "All-Time";
    default:
      return "Weekly";
  }
}

/**
 * Get display label for category
 */
function getCategoryLabel(category: LeaderboardCategory): string {
  switch (category) {
    case "all_media":
      return "All Media";
    case "reputation":
      return "Reputation";
    default:
      return "All Media";
  }
}

/**
 * Get time info description
 */
function getTimeInfo(period: LeaderboardPeriod): string {
  switch (period) {
    case "daily":
      return "Last 24 hours";
    case "weekly":
      return "Last 7 days";
    case "monthly":
      return "Last 30 days";
    case "all_time":
      return "All time";
    default:
      return "Last 7 days";
  }
}

/**
 * Get score unit label
 */
function getScoreUnit(category: LeaderboardCategory): string {
  switch (category) {
    case "all_media":
      return "media";
    case "reputation":
      return "reputation";
    default:
      return "media";
  }
}

/**
 * Get medal emoji for position
 */
function getMedalEmoji(position: number): string {
  switch (position) {
    case 1:
      return "🥇";
    case 2:
      return "🥈";
    case 3:
      return "🥉";
    default:
      return "  "; // Two spaces for alignment
  }
}
