// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

/**
 * System Routes
 * Provides system health, queue stats, and info
 */
import * as express from "express";
import * as logger from "../../utils/logger";
import * as authMiddleware from "../middleware/authMiddleware";
import * as roleMiddleware from "../middleware/roleMiddleware";
import * as db from "../../db";
import * as config from "../../utils/config";
import * as index from "../index";
import * as paymentService from "../../bot/services/paymentService";
const router = express.Router();
// All routes require authentication (session or API key) and admin role
router.use(authMiddleware.requireAuthOrApiKey);
router.use(roleMiddleware.requireAdmin);
/**
 * GET /api/system/health
 * Get detailed system health status
 */
router.get("/health", async (_req, res) => {
    try {
        // Check database
        let dbStatus = "ok";
        let dbPoolInfo = null;
        try {
            await db.pool.query("SELECT 1");
            dbPoolInfo = {
                totalCount: db.pool.totalCount,
                idleCount: db.pool.idleCount,
                waitingCount: db.pool.waitingCount,
            };
        }
        catch {
            dbStatus = "error";
        }
        // Check Telegram
        let telegramStatus = "unknown";
        const bot = index.getDashboardBot();
        if (bot) {
            try {
                await bot.api.getMe();
                telegramStatus = "ok";
            }
            catch {
                telegramStatus = "error";
            }
        }
        // Check Redis (for BullMQ)
        let redisStatus = "unknown";
        if (config.config.queueEnabled) {
            try {
                const { Redis } = await Promise.resolve().then(() => __importStar(require("ioredis")));
                const redis = new Redis({
                    host: config.config.redisHost,
                    port: config.config.redisPort,
                    password: config.config.redisPassword,
                    db: config.config.redisDb,
                    maxRetriesPerRequest: 1,
                    connectTimeout: 5000,
                });
                await redis.ping();
                await redis.quit();
                redisStatus = "ok";
            }
            catch {
                redisStatus = "error";
            }
        }
        res.json({
            status: dbStatus === "ok" && telegramStatus === "ok" ? "healthy" : "degraded",
            components: {
                database: {
                    status: dbStatus,
                    pool: dbPoolInfo,
                },
                telegram: {
                    status: telegramStatus,
                },
                redis: {
                    status: redisStatus,
                    enabled: config.config.queueEnabled,
                },
            },
            uptime: process.uptime(),
            memory: process.memoryUsage(),
        });
    }
    catch (error) {
        logger.logger.error("[API] Error getting system health", { error });
        res.status(500).json({ error: "Failed to get system health" });
    }
});
/**
 * GET /api/system/queues
 * Get BullMQ queue statistics
 */
router.get("/queues", async (_req, res) => {
    try {
        if (!config.config.queueEnabled) {
            res.json({
                enabled: false,
                message: "Queue system is not enabled",
            });
            return;
        }
        // Import queue stats dynamically
        const { getQueueStats } = await Promise.resolve().then(() => __importStar(require("../../queue")));
        const stats = await getQueueStats();
        res.json({
            enabled: true,
            queues: stats,
        });
    }
    catch (error) {
        logger.logger.error("[API] Error getting queue stats", { error });
        res.status(500).json({ error: "Failed to get queue statistics" });
    }
});
/**
 * POST /api/system/queues/clean
 * Clean completed/failed jobs from queues
 */
router.post("/queues/clean", async (req, res) => {
    try {
        if (!config.config.queueEnabled) {
            res.status(400).json({ error: "Queue system is not enabled" });
            return;
        }
        const { type } = req.body;
        const graceMs = 0;
        const cleanLimit = 1000;
        const { relayQueue, mediaGroupRelayQueue, adminOpsQueue, approvalOpsQueue } = await Promise.resolve().then(() => __importStar(require("../../queue")));
        let cleaned = 0;
        const queues = [relayQueue, mediaGroupRelayQueue, adminOpsQueue, approvalOpsQueue];
        for (const queue of queues) {
            if (type === "completed" || type === "all") {
                const completedCleaned = await queue.clean(graceMs, cleanLimit, "completed");
                cleaned += completedCleaned.length;
            }
            if (type === "failed" || type === "all") {
                const failedCleaned = await queue.clean(graceMs, cleanLimit, "failed");
                cleaned += failedCleaned.length;
            }
        }
        logger.logger.info("[API] Queue cleaned", {
            type,
            cleaned,
            cleanedBy: req.user.telegram_id,
        });
        res.json({ success: true, cleaned });
    }
    catch (error) {
        logger.logger.error("[API] Error cleaning queues", { error });
        res.status(500).json({ error: "Failed to clean queues" });
    }
});
/**
 * GET /api/system/info
 * Get system information
 */
router.get("/info", async (_req, res) => {
    try {
        // Get package version
        let version = "unknown";
        try {
            const pkg = await Promise.resolve().then(() => __importStar(require("../../../package.json")));
            version = pkg.version;
        }
        catch {
            version = process.env.npm_package_version || "unknown";
        }
        // Get bot info
        let botInfo = null;
        const bot = index.getDashboardBot();
        if (bot) {
            try {
                const me = await bot.api.getMe();
                botInfo = {
                    username: me.username,
                    firstName: me.first_name,
                    canJoinGroups: me.can_join_groups,
                    canReadAllGroupMessages: me.can_read_all_group_messages,
                    supportsInlineQueries: me.supports_inline_queries,
                };
            }
            catch {
                // Bot info not available
            }
        }
        res.json({
            version,
            environment: config.config.nodeEnv,
            lobbyName: config.config.lobbyName,
            uptime: process.uptime(),
            nodeVersion: process.version,
            platform: process.platform,
            bot: botInfo,
            features: {
                queueEnabled: config.config.queueEnabled,
                dashboardEnabled: config.config.dashboardEnabled,
                archivePaymentsEnabled: paymentService.isArchivePaymentsEnabled(),
            },
        });
    }
    catch (error) {
        logger.logger.error("[API] Error getting system info", { error });
        res.status(500).json({ error: "Failed to get system info" });
    }
});
/**
 * GET /api/system/logs
 * Get recent log entries (if stored in database)
 */
router.get("/logs", async (_req, res) => {
    try {
        // Note: Query params (level, limit) would be used if log storage was implemented
        // const level = req.query.level as string;
        // const limit = Math.min(parseInt(req.query.limit as string) || 100, 500);
        // Note: This requires a logs table - return empty if not available
        res.json({
            logs: [],
            message: "Log retrieval from database not implemented. Check server log files.",
        });
    }
    catch (error) {
        logger.logger.error("[API] Error getting logs", { error });
        res.status(500).json({ error: "Failed to get logs" });
    }
});
/** Helper to classify a Telegram API error into a user status */
function classifyTelegramError(error) {
    const errorMsg = (error instanceof Error ? error.message : String(error)).toLowerCase();
    const errorDescription = (error &&
        typeof error === "object" &&
        "response" in error &&
        error.response &&
        typeof error.response === "object" &&
        "description" in error.response
        ? String(error.response.description)
        : "").toLowerCase();
    if (errorMsg.includes("user is deactivated") ||
        errorDescription.includes("user is deactivated")) {
        return "deactivated";
    }
    else if (errorMsg.includes("user not found") ||
        errorMsg.includes("chat not found") ||
        errorDescription.includes("user not found") ||
        errorDescription.includes("chat not found")) {
        return "deleted";
    }
    else if (errorMsg.includes("bot was blocked") ||
        errorDescription.includes("bot was blocked")) {
        return "blocked";
    }
    return "unreachable";
}
/**
 * POST /api/system/check-blocked
 * Scan all users to find blocked/deleted/deactivated accounts
 * Streams progress via SSE events
 */
router.post("/check-blocked", async (req, res) => {
    const scanStartedAt = Date.now();
    logger.logger.info("[API] Check blocked scan starting", {
        requestedBy: req.user?.telegram_id,
    });
    // Detect if the client/proxy hangs up so we can attribute who closed first.
    let clientAborted = false;
    req.on("aborted", () => {
        clientAborted = true;
        logger.logger.warn("[API] Check blocked scan: client aborted request", {
            elapsedMs: Date.now() - scanStartedAt,
        });
    });
    res.on("close", () => {
        if (!res.writableEnded) {
            logger.logger.warn("[API] Check blocked scan: response closed before end", {
                elapsedMs: Date.now() - scanStartedAt,
                clientAborted,
            });
        }
    });
    try {
        // Set generous timeout for large lobbies
        req.setTimeout(600000); // 10 minutes
        res.setTimeout(600000);
        const bot = index.getDashboardBot();
        if (!bot) {
            res.status(503).json({ error: "Bot instance not available" });
            return;
        }
        const { queryMany: dbQueryMany } = await Promise.resolve().then(() => __importStar(require("../../db")));
        const users = await dbQueryMany("SELECT id, telegram_id, alias, first_name, last_name, username FROM users WHERE joined_at IS NOT NULL AND is_archived = FALSE ORDER BY id");
        logger.logger.info("[API] Check blocked scan loaded users", {
            total: users.length,
            elapsedMs: Date.now() - scanStartedAt,
        });
        // Set up SSE streaming
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");
        res.flushHeaders();
        const results = [];
        const total = users.length;
        const startTime = Date.now();
        let scanned = 0;
        // Send initial progress
        res.write(`data: ${JSON.stringify({ type: "progress", scanned: 0, total, found: 0, elapsedMs: 0 })}\n\n`);
        // Process users in parallel batches for performance
        const BATCH_SIZE = 25;
        for (let i = 0; i < users.length; i += BATCH_SIZE) {
            const batch = users.slice(i, i + BATCH_SIZE);
            const batchResults = await Promise.allSettled(batch.map(async (checkUser) => {
                try {
                    await bot.api.sendChatAction(checkUser.telegram_id, "typing");
                    return null; // accessible
                }
                catch (error) {
                    const status = classifyTelegramError(error);
                    const nameParts = [];
                    if (checkUser.first_name)
                        nameParts.push(checkUser.first_name);
                    if (checkUser.last_name)
                        nameParts.push(checkUser.last_name);
                    const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";
                    return {
                        name,
                        username: checkUser.username || null,
                        telegramId: checkUser.telegram_id,
                        alias: checkUser.alias,
                        userId: checkUser.id,
                        status,
                    };
                }
            }));
            for (const result of batchResults) {
                if (result.status === "fulfilled" && result.value !== null) {
                    results.push(result.value);
                }
            }
            scanned += batch.length;
            // Send progress after each batch
            res.write(`data: ${JSON.stringify({ type: "progress", scanned, total, found: results.length, elapsedMs: Date.now() - startTime })}\n\n`);
            // Periodic progress log so we can spot stalls without spamming
            if (scanned % 250 === 0 || scanned >= users.length) {
                logger.logger.info("[API] Check blocked scan progress", {
                    scanned,
                    total,
                    found: results.length,
                    elapsedMs: Date.now() - startTime,
                });
            }
            // Rate limit protection between batches
            if (i + BATCH_SIZE < users.length) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
        }
        const blocked = results.filter((u) => u.status === "blocked");
        const deleted = results.filter((u) => u.status === "deleted");
        const deactivated = results.filter((u) => u.status === "deactivated");
        const unreachable = results.filter((u) => u.status === "unreachable");
        logger.logger.info("[API] Check blocked scan completed", {
            totalUsers: users.length,
            inaccessible: results.length,
            scannedBy: req.user.telegram_id,
        });
        // Send complete event with full results
        res.write(`data: ${JSON.stringify({
            type: "complete",
            results,
            summary: {
                totalScanned: users.length,
                blocked: blocked.length,
                deleted: deleted.length,
                deactivated: deactivated.length,
                unreachable: unreachable.length,
                total: results.length,
            },
        })}\n\n`);
        res.end();
    }
    catch (error) {
        logger.logger.error("[API] Error scanning blocked users", { error });
        // If headers already sent (SSE started), send error event
        if (res.headersSent) {
            res.write(`data: ${JSON.stringify({ type: "error", message: "Failed to scan blocked users" })}\n\n`);
            res.end();
        }
        else {
            res.status(500).json({ error: "Failed to scan blocked users" });
        }
    }
});
/**
 * POST /api/system/check-blocked/recheck
 * Re-check a single user's status for sanity verification
 */
router.post("/check-blocked/recheck", async (req, res) => {
    try {
        const { telegramId } = req.body;
        if (!telegramId) {
            res.status(400).json({ error: "telegramId is required" });
            return;
        }
        const bot = index.getDashboardBot();
        if (!bot) {
            res.status(503).json({ error: "Bot instance not available" });
            return;
        }
        try {
            await bot.api.sendChatAction(telegramId, "typing");
            res.json({ telegramId, status: "accessible" });
        }
        catch (error) {
            const status = classifyTelegramError(error);
            res.json({ telegramId, status });
        }
    }
    catch (error) {
        logger.logger.error("[API] Error rechecking user", { error });
        res.status(500).json({ error: "Failed to recheck user" });
    }
});
/**
 * POST /api/system/check-blocked/delete
 * Delete inaccessible users (archives with 'admin_manual' reason)
 */
router.post("/check-blocked/delete", async (req, res) => {
    try {
        const { telegramIds } = req.body;
        if (!Array.isArray(telegramIds) || telegramIds.length === 0) {
            res.status(400).json({ error: "telegramIds array is required" });
            return;
        }
        const { queryMany: dbQueryMany, query: dbQuery } = await Promise.resolve().then(() => __importStar(require("../../db")));
        const { batchArchiveUsers } = await Promise.resolve().then(() => __importStar(require("../../bot/services/userArchiveService")));
        const usersToDelete = await dbQueryMany(`SELECT * FROM users WHERE telegram_id = ANY($1)`, [telegramIds]);
        const adminId = req.user?.id ?? 0;
        const archivedCount = await batchArchiveUsers(usersToDelete.map((u) => u.id), "admin_manual", adminId);
        // Soft-delete in batches
        const batchSize = 50;
        let deletedCount = 0;
        for (let i = 0; i < telegramIds.length; i += batchSize) {
            const batch = telegramIds.slice(i, i + batchSize);
            const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(",");
            const result = await dbQuery(`UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = 'account_blocked_bot'
         WHERE telegram_id IN (${placeholders}) AND is_archived = FALSE`, batch);
            deletedCount += result.rowCount || 0;
        }
        logger.logger.info("[API] Soft-deleted blocked users", {
            archived: archivedCount,
            deleted: deletedCount,
            deletedBy: req.user.telegram_id,
        });
        res.json({ success: true, archived: archivedCount, deleted: deletedCount });
    }
    catch (error) {
        logger.logger.error("[API] Error deleting blocked users", { error });
        res.status(500).json({ error: "Failed to delete users" });
    }
});
/**
 * POST /api/system/check-blocked/archive-migrate
 * Archive inaccessible users for bot migration (auto-restorable on /start)
 */
router.post("/check-blocked/archive-migrate", async (req, res) => {
    try {
        const { telegramIds } = req.body;
        if (!Array.isArray(telegramIds) || telegramIds.length === 0) {
            res.status(400).json({ error: "telegramIds array is required" });
            return;
        }
        const { queryMany: dbQueryMany, query: dbQuery } = await Promise.resolve().then(() => __importStar(require("../../db")));
        const { batchArchiveUsers } = await Promise.resolve().then(() => __importStar(require("../../bot/services/userArchiveService")));
        const usersToArchive = await dbQueryMany(`SELECT * FROM users WHERE telegram_id = ANY($1)`, [telegramIds]);
        const adminId = req.user?.id ?? 0;
        const archivedCount = await batchArchiveUsers(usersToArchive.map((u) => u.id), "bot_migration", adminId);
        // Soft-delete in batches
        const batchSize = 50;
        let deletedCount = 0;
        for (let i = 0; i < telegramIds.length; i += batchSize) {
            const batch = telegramIds.slice(i, i + batchSize);
            const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(",");
            const result = await dbQuery(`UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = 'bot_migration'
         WHERE telegram_id IN (${placeholders}) AND is_archived = FALSE`, batch);
            deletedCount += result.rowCount || 0;
        }
        // No user_removals records — users can /start immediately on the new bot
        logger.logger.info("[API] Archived users for bot migration", {
            archived: archivedCount,
            deleted: deletedCount,
            archivedBy: req.user.telegram_id,
        });
        res.json({ success: true, archived: archivedCount, deleted: deletedCount });
    }
    catch (error) {
        logger.logger.error("[API] Error archiving users for migration", { error });
        res.status(500).json({ error: "Failed to archive users for migration" });
    }
});
/**
 * POST /api/system/announce
 * Send an announcement to all active lobby users
 */
router.post("/announce", async (req, res) => {
    try {
        const { message } = req.body;
        if (!message || typeof message !== "string" || message.trim().length === 0) {
            res.status(400).json({ error: "Message is required" });
            return;
        }
        if (message.length > 4000) {
            res.status(400).json({ error: "Message too long (max 4000 characters)" });
            return;
        }
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
        const adminId = req.user?.id ?? 0;
        const adminTelegramId = req.user?.telegram_id ?? 0;
        const adminAlias = req.user?.alias ?? "Dashboard Admin";
        const result = await enqueueAdminOpsJob({
            adminUserId: adminId,
            adminChatId: adminTelegramId,
            adminAlias,
            operation: "announce",
            data: {
                announcement: message.trim(),
            },
            createdAt: Date.now(),
        });
        if (!result.success) {
            res.status(500).json({ error: "Failed to enqueue announcement" });
            return;
        }
        logger.logger.info("[API] Announcement enqueued", {
            jobId: result.jobId,
            messageLength: message.length,
            sentBy: adminTelegramId,
        });
        res.json({
            success: true,
            jobId: result.jobId,
            message: "Announcement queued for delivery",
        });
    }
    catch (error) {
        logger.logger.error("[API] Error sending announcement", { error });
        res.status(500).json({ error: "Failed to send announcement" });
    }
});
/**
 * POST /api/system/announce/schedule
 * Schedule an announcement for a future date/time
 */
router.post("/announce/schedule", async (req, res) => {
    try {
        const { message, scheduledAt } = req.body;
        if (!message || typeof message !== "string" || message.trim().length === 0) {
            res.status(400).json({ error: "Message is required" });
            return;
        }
        if (message.length > 4000) {
            res.status(400).json({ error: "Message too long (max 4000 characters)" });
            return;
        }
        if (!scheduledAt || typeof scheduledAt !== "string") {
            res.status(400).json({ error: "scheduledAt is required (ISO 8601 date string)" });
            return;
        }
        const scheduledDate = new Date(scheduledAt);
        if (isNaN(scheduledDate.getTime())) {
            res.status(400).json({ error: "Invalid date format for scheduledAt" });
            return;
        }
        if (scheduledDate.getTime() <= Date.now()) {
            res.status(400).json({ error: "Scheduled time must be in the future" });
            return;
        }
        const { createScheduledAnnouncement } = await Promise.resolve().then(() => __importStar(require("../../bot/services/scheduledAnnouncementService")));
        const adminId = req.user?.id ?? 0;
        const adminTelegramId = req.user?.telegram_id ?? 0;
        const adminAlias = req.user?.alias ?? "Dashboard Admin";
        const announcement = await createScheduledAnnouncement({
            message: message.trim(),
            scheduledAt: scheduledDate,
            createdByUserId: adminId,
            createdByAlias: adminAlias,
            createdByTelegramId: adminTelegramId,
        });
        logger.logger.info("[API] Announcement scheduled", {
            id: announcement.id,
            scheduledAt: scheduledDate.toISOString(),
            scheduledBy: adminTelegramId,
        });
        res.json({
            success: true,
            id: announcement.id,
        });
    }
    catch (error) {
        logger.logger.error("[API] Error scheduling announcement", { error });
        res.status(500).json({ error: "Failed to schedule announcement" });
    }
});
/**
 * GET /api/system/announce/scheduled
 * List scheduled announcements
 */
router.get("/announce/scheduled", async (req, res) => {
    try {
        const status = req.query.status;
        const limit = Math.min(parseInt(req.query.limit) || 50, 200);
        const offset = parseInt(req.query.offset) || 0;
        const { getScheduledAnnouncements } = await Promise.resolve().then(() => __importStar(require("../../bot/services/scheduledAnnouncementService")));
        const announcements = await getScheduledAnnouncements({
            status,
            limit,
            offset,
        });
        // Transform snake_case to camelCase for the frontend
        const transformed = announcements.map((a) => ({
            id: a.id,
            message: a.message,
            scheduledAt: a.scheduled_at,
            status: a.status,
            createdByAlias: a.created_by_alias,
            createdAt: a.created_at,
            sentAt: a.sent_at,
            canceledAt: a.canceled_at,
            jobId: a.job_id,
            errorMessage: a.error_message,
        }));
        res.json({ announcements: transformed });
    }
    catch (error) {
        logger.logger.error("[API] Error listing scheduled announcements", { error });
        res.status(500).json({ error: "Failed to list scheduled announcements" });
    }
});
/**
 * DELETE /api/system/announce/scheduled/:id
 * Cancel a pending scheduled announcement
 */
router.delete("/announce/scheduled/:id", async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        if (isNaN(id)) {
            res.status(400).json({ error: "Invalid announcement ID" });
            return;
        }
        const { cancelScheduledAnnouncement } = await Promise.resolve().then(() => __importStar(require("../../bot/services/scheduledAnnouncementService")));
        const canceled = await cancelScheduledAnnouncement(id);
        if (!canceled) {
            res.status(404).json({ error: "Announcement not found or already processed" });
            return;
        }
        logger.logger.info("[API] Scheduled announcement canceled", {
            id,
            canceledBy: req.user?.telegram_id,
        });
        res.json({ success: true });
    }
    catch (error) {
        logger.logger.error("[API] Error canceling scheduled announcement", { error });
        res.status(500).json({ error: "Failed to cancel scheduled announcement" });
    }
});
export const default = router;