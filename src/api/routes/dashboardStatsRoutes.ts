// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Stats Routes
 * Provides detailed statistics for the multi-bot dashboard
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { verifyDashboardApiKey } from "../middleware/authMiddleware";
import { queryOne, queryMany } from "../../db";
import { getRejectionReasonStats } from "../../bot/services/rejectionReasonService";

const router = Router();

// All routes require dashboard API key authentication
router.use(verifyDashboardApiKey);

/**
 * Memory usage stats interface
 */
interface MemoryStats {
  heapUsed: number;
  heapTotal: number;
  rss: number;
  external: number;
}

/**
 * Ban reason stats interface
 */
interface BanReasonStats {
  reason: string;
  count: number;
  percentage: number;
}

/**
 * Rejection reason stats interface
 */
interface RejectionStats {
  reasonText: string;
  count: number;
  percentage: number;
  isCustom: boolean;
}

/**
 * Telegram account status interface
 */
interface TelegramAccountStats {
  latestCheck?: {
    checkDate: string;
    blockedCount: number;
    deactivatedCount: number;
    totalChecked: number;
    totalActiveUsers: number;
  };
  last7Days: {
    blockedCount: number;
    deactivatedCount: number;
  };
}

/**
 * Full dashboard stats response
 */
interface DashboardStatsResponse {
  memory: MemoryStats;
  bans: {
    total: number;
    byReason: BanReasonStats[];
  };
  rejections: {
    total: number;
    byReason: RejectionStats[];
  };
  telegramAccounts: TelegramAccountStats;
  collectedAt: string;
}

/**
 * GET /api/dashboard/stats
 * Get comprehensive dashboard statistics
 */
router.get("/stats", async (_req: Request, res: Response) => {
  try {
    // Collect all stats in parallel where possible
    const [
      memoryStats,
      banStats,
      rejectionStats,
      telegramStats,
    ] = await Promise.all([
      getMemoryStats(),
      getBanStats(),
      getRejectionStats(),
      getTelegramAccountStats(),
    ]);

    const response: DashboardStatsResponse = {
      memory: memoryStats,
      bans: banStats,
      rejections: rejectionStats,
      telegramAccounts: telegramStats,
      collectedAt: new Date().toISOString(),
    };

    res.json(response);
  } catch (error) {
    logger.error("[API] Error getting dashboard stats", { error });
    res.status(500).json({ error: "Failed to get dashboard statistics" });
  }
});

/**
 * Get memory usage statistics
 */
function getMemoryStats(): MemoryStats {
  const mem = process.memoryUsage();
  return {
    heapUsed: mem.heapUsed,
    heapTotal: mem.heapTotal,
    rss: mem.rss,
    external: mem.external,
  };
}

/**
 * Get ban statistics with reason breakdown
 */
async function getBanStats(): Promise<{
  total: number;
  byReason: BanReasonStats[];
}> {
  try {
    // Get total bans
    const totalResult = await queryOne<{ count: string }>(
      "SELECT COUNT(*) as count FROM bans WHERE is_deleted = false"
    );
    const total = parseInt(totalResult?.count || "0", 10);

    // Get breakdown by reason
    const reasonResults = await queryMany<{
      reason: string;
      count: string;
    }>(
      `SELECT COALESCE(NULLIF(TRIM(reason), ''), 'Unspecified') as reason,
              COUNT(*) as count
       FROM bans
       WHERE is_deleted = false
       GROUP BY COALESCE(NULLIF(TRIM(reason), ''), 'Unspecified')
       ORDER BY count DESC
       LIMIT 20`
    );

    const byReason: BanReasonStats[] = reasonResults.map((r) => {
      const count = parseInt(r.count, 10);
      return {
        reason: r.reason,
        count,
        percentage: total > 0 ? (count / total) * 100 : 0,
      };
    });

    return { total, byReason };
  } catch (error) {
    logger.error("[API] Error getting ban stats", { error });
    return { total: 0, byReason: [] };
  }
}

/**
 * Get rejection reason statistics
 */
async function getRejectionStats(): Promise<{
  total: number;
  byReason: RejectionStats[];
}> {
  try {
    const stats = await getRejectionReasonStats();

    const total = stats.reduce((sum, s) => sum + s.usage_count, 0);
    const byReason: RejectionStats[] = stats.map((s) => ({
      reasonText: s.reason_text,
      count: s.usage_count,
      percentage: s.percentage,
      isCustom: s.is_custom,
    }));

    return { total, byReason };
  } catch (error) {
    logger.error("[API] Error getting rejection stats", { error });
    return { total: 0, byReason: [] };
  }
}

/**
 * Get Telegram account status statistics
 */
async function getTelegramAccountStats(): Promise<TelegramAccountStats> {
  try {
    // Get latest check
    const latestCheckResult = await queryOne<{
      check_date: Date;
      blocked_count: string;
      deactivated_count: string;
      total_checked: string;
      total_active_users: string;
    }>(
      `SELECT check_date, blocked_count, deactivated_count, total_checked, total_active_users
       FROM daily_user_statistics
       ORDER BY check_date DESC
       LIMIT 1`
    );

    // Get 7-day summary
    const sevenDayResult = await queryOne<{
      blocked: string;
      deactivated: string;
    }>(
      `SELECT
         COALESCE(SUM(blocked_count), 0) as blocked,
         COALESCE(SUM(deactivated_count), 0) as deactivated
       FROM daily_user_statistics
       WHERE check_date >= CURRENT_DATE - INTERVAL '7 days'`
    );

    const result: TelegramAccountStats = {
      last7Days: {
        blockedCount: parseInt(sevenDayResult?.blocked || "0", 10),
        deactivatedCount: parseInt(sevenDayResult?.deactivated || "0", 10),
      },
    };

    if (latestCheckResult) {
      result.latestCheck = {
        checkDate: new Date(latestCheckResult.check_date).toISOString(),
        blockedCount: parseInt(latestCheckResult.blocked_count, 10),
        deactivatedCount: parseInt(latestCheckResult.deactivated_count, 10),
        totalChecked: parseInt(latestCheckResult.total_checked, 10),
        totalActiveUsers: parseInt(latestCheckResult.total_active_users, 10),
      };
    }

    return result;
  } catch (error) {
    logger.error("[API] Error getting telegram account stats", { error });
    return {
      last7Days: {
        blockedCount: 0,
        deactivatedCount: 0,
      },
    };
  }
}

export default router;
