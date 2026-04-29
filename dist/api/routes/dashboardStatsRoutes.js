"use strict";
/**
 * Dashboard Stats Routes
 * Provides detailed statistics for the multi-bot dashboard
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const db_1 = require("../../db");
const rejectionReasonService_1 = require("../../bot/services/rejectionReasonService");
const router = (0, express_1.Router)();
// All routes require dashboard API key authentication
router.use(authMiddleware_1.verifyDashboardApiKey);
/**
 * GET /api/dashboard/stats
 * Get comprehensive dashboard statistics
 */
router.get("/stats", async (_req, res) => {
    try {
        // Collect all stats in parallel where possible
        const [memoryStats, banStats, rejectionStats, telegramStats,] = await Promise.all([
            getMemoryStats(),
            getBanStats(),
            getRejectionStats(),
            getTelegramAccountStats(),
        ]);
        const response = {
            memory: memoryStats,
            bans: banStats,
            rejections: rejectionStats,
            telegramAccounts: telegramStats,
            collectedAt: new Date().toISOString(),
        };
        res.json(response);
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting dashboard stats", { error });
        res.status(500).json({ error: "Failed to get dashboard statistics" });
    }
});
/**
 * Get memory usage statistics
 */
function getMemoryStats() {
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
async function getBanStats() {
    try {
        // Get total bans
        const totalResult = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM bans WHERE is_deleted = false");
        const total = parseInt(totalResult?.count || "0", 10);
        // Get breakdown by reason
        const reasonResults = await (0, db_1.queryMany)(`SELECT COALESCE(NULLIF(TRIM(reason), ''), 'Unspecified') as reason,
              COUNT(*) as count
       FROM bans
       WHERE is_deleted = false
       GROUP BY COALESCE(NULLIF(TRIM(reason), ''), 'Unspecified')
       ORDER BY count DESC
       LIMIT 20`);
        const byReason = reasonResults.map((r) => {
            const count = parseInt(r.count, 10);
            return {
                reason: r.reason,
                count,
                percentage: total > 0 ? (count / total) * 100 : 0,
            };
        });
        return { total, byReason };
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting ban stats", { error });
        return { total: 0, byReason: [] };
    }
}
/**
 * Get rejection reason statistics
 */
async function getRejectionStats() {
    try {
        const stats = await (0, rejectionReasonService_1.getRejectionReasonStats)();
        const total = stats.reduce((sum, s) => sum + s.usage_count, 0);
        const byReason = stats.map((s) => ({
            reasonText: s.reason_text,
            count: s.usage_count,
            percentage: s.percentage,
            isCustom: s.is_custom,
        }));
        return { total, byReason };
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting rejection stats", { error });
        return { total: 0, byReason: [] };
    }
}
/**
 * Get Telegram account status statistics
 */
async function getTelegramAccountStats() {
    try {
        // Get latest check
        const latestCheckResult = await (0, db_1.queryOne)(`SELECT check_date, blocked_count, deactivated_count, total_checked, total_active_users
       FROM daily_user_statistics
       ORDER BY check_date DESC
       LIMIT 1`);
        // Get 7-day summary
        const sevenDayResult = await (0, db_1.queryOne)(`SELECT
         COALESCE(SUM(blocked_count), 0) as blocked,
         COALESCE(SUM(deactivated_count), 0) as deactivated
       FROM daily_user_statistics
       WHERE check_date >= CURRENT_DATE - INTERVAL '7 days'`);
        const result = {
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting telegram account stats", { error });
        return {
            last7Days: {
                blockedCount: 0,
                deactivatedCount: 0,
            },
        };
    }
}
exports.default = router;
