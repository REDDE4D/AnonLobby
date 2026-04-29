"use strict";
/**
 * Scheduled Announcement Service
 * CRUD operations for database-backed scheduled announcements
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.createScheduledAnnouncement = createScheduledAnnouncement;
exports.getScheduledAnnouncements = getScheduledAnnouncements;
exports.getScheduledAnnouncementById = getScheduledAnnouncementById;
exports.cancelScheduledAnnouncement = cancelScheduledAnnouncement;
exports.getDueAnnouncements = getDueAnnouncements;
exports.markAnnouncementSent = markAnnouncementSent;
exports.markAnnouncementFailed = markAnnouncementFailed;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
/**
 * Create a scheduled announcement
 */
async function createScheduledAnnouncement(params) {
    const result = await (0, db_1.queryOne)(`INSERT INTO scheduled_announcements (message, scheduled_at, created_by_user_id, created_by_alias, created_by_telegram_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`, [
        params.message,
        params.scheduledAt,
        params.createdByUserId,
        params.createdByAlias,
        params.createdByTelegramId,
    ]);
    if (!result) {
        throw new Error("Failed to create scheduled announcement");
    }
    logger_1.logger.info("[ScheduledAnnouncement] Created", {
        id: result.id,
        scheduledAt: params.scheduledAt,
        createdBy: params.createdByAlias,
    });
    return result;
}
/**
 * Get scheduled announcements with optional filtering
 */
async function getScheduledAnnouncements(params) {
    const conditions = [];
    const values = [];
    let paramIdx = 1;
    if (params?.status) {
        conditions.push(`status = $${paramIdx++}`);
        values.push(params.status);
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = params?.limit ?? 50;
    const offset = params?.offset ?? 0;
    return (0, db_1.queryMany)(`SELECT * FROM scheduled_announcements
     ${whereClause}
     ORDER BY
       CASE WHEN status = 'pending' THEN 0 ELSE 1 END,
       scheduled_at DESC
     LIMIT $${paramIdx++} OFFSET $${paramIdx}`, [...values, limit, offset]);
}
/**
 * Get a single scheduled announcement by ID
 */
async function getScheduledAnnouncementById(id) {
    return (0, db_1.queryOne)(`SELECT * FROM scheduled_announcements WHERE id = $1`, [id]);
}
/**
 * Cancel a pending scheduled announcement
 * Returns true if the announcement was found and canceled
 */
async function cancelScheduledAnnouncement(id) {
    const result = await (0, db_1.query)(`UPDATE scheduled_announcements
     SET status = 'canceled', canceled_at = NOW()
     WHERE id = $1 AND status = 'pending'`, [id]);
    const updated = (result.rowCount ?? 0) > 0;
    if (updated) {
        logger_1.logger.info("[ScheduledAnnouncement] Canceled", { id });
    }
    return updated;
}
/**
 * Get pending announcements that are due for delivery
 * Used by the cron job to find announcements whose scheduled time has passed
 */
async function getDueAnnouncements() {
    return (0, db_1.queryMany)(`SELECT * FROM scheduled_announcements
     WHERE status = 'pending' AND scheduled_at <= NOW()
     ORDER BY scheduled_at ASC`);
}
/**
 * Mark a scheduled announcement as sent
 */
async function markAnnouncementSent(id, jobId) {
    await (0, db_1.query)(`UPDATE scheduled_announcements
     SET status = 'sent', sent_at = NOW(), job_id = $2
     WHERE id = $1`, [id, jobId]);
    logger_1.logger.info("[ScheduledAnnouncement] Marked as sent", { id, jobId });
}
/**
 * Mark a scheduled announcement as failed
 */
async function markAnnouncementFailed(id, errorMessage) {
    await (0, db_1.query)(`UPDATE scheduled_announcements
     SET status = 'failed', error_message = $2
     WHERE id = $1`, [id, errorMessage]);
    logger_1.logger.warn("[ScheduledAnnouncement] Marked as failed", {
        id,
        errorMessage,
    });
}
