// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Scheduled Announcement Service
 * CRUD operations for database-backed scheduled announcements
 */

import { query, queryOne, queryMany } from "../../db";
import { ScheduledAnnouncement } from "../../types/database";
import { logger } from "../../utils/logger";

/**
 * Create a scheduled announcement
 */
export async function createScheduledAnnouncement(params: {
  message: string;
  scheduledAt: Date;
  createdByUserId: number;
  createdByAlias: string;
  createdByTelegramId: number;
}): Promise<ScheduledAnnouncement> {
  const result = await queryOne<ScheduledAnnouncement>(
    `INSERT INTO scheduled_announcements (message, scheduled_at, created_by_user_id, created_by_alias, created_by_telegram_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [
      params.message,
      params.scheduledAt,
      params.createdByUserId,
      params.createdByAlias,
      params.createdByTelegramId,
    ]
  );

  if (!result) {
    throw new Error("Failed to create scheduled announcement");
  }

  logger.info("[ScheduledAnnouncement] Created", {
    id: result.id,
    scheduledAt: params.scheduledAt,
    createdBy: params.createdByAlias,
  });

  return result;
}

/**
 * Get scheduled announcements with optional filtering
 */
export async function getScheduledAnnouncements(params?: {
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<ScheduledAnnouncement[]> {
  const conditions: string[] = [];
  const values: any[] = [];
  let paramIdx = 1;

  if (params?.status) {
    conditions.push(`status = $${paramIdx++}`);
    values.push(params.status);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = params?.limit ?? 50;
  const offset = params?.offset ?? 0;

  return queryMany<ScheduledAnnouncement>(
    `SELECT * FROM scheduled_announcements
     ${whereClause}
     ORDER BY
       CASE WHEN status = 'pending' THEN 0 ELSE 1 END,
       scheduled_at DESC
     LIMIT $${paramIdx++} OFFSET $${paramIdx}`,
    [...values, limit, offset]
  );
}

/**
 * Get a single scheduled announcement by ID
 */
export async function getScheduledAnnouncementById(
  id: number
): Promise<ScheduledAnnouncement | null> {
  return queryOne<ScheduledAnnouncement>(
    `SELECT * FROM scheduled_announcements WHERE id = $1`,
    [id]
  );
}

/**
 * Cancel a pending scheduled announcement
 * Returns true if the announcement was found and canceled
 */
export async function cancelScheduledAnnouncement(
  id: number
): Promise<boolean> {
  const result = await query(
    `UPDATE scheduled_announcements
     SET status = 'canceled', canceled_at = NOW()
     WHERE id = $1 AND status = 'pending'`,
    [id]
  );

  const updated = (result.rowCount ?? 0) > 0;

  if (updated) {
    logger.info("[ScheduledAnnouncement] Canceled", { id });
  }

  return updated;
}

/**
 * Get pending announcements that are due for delivery
 * Used by the cron job to find announcements whose scheduled time has passed
 */
export async function getDueAnnouncements(): Promise<
  ScheduledAnnouncement[]
> {
  return queryMany<ScheduledAnnouncement>(
    `SELECT * FROM scheduled_announcements
     WHERE status = 'pending' AND scheduled_at <= NOW()
     ORDER BY scheduled_at ASC`
  );
}

/**
 * Mark a scheduled announcement as sent
 */
export async function markAnnouncementSent(
  id: number,
  jobId: string
): Promise<void> {
  await query(
    `UPDATE scheduled_announcements
     SET status = 'sent', sent_at = NOW(), job_id = $2
     WHERE id = $1`,
    [id, jobId]
  );

  logger.info("[ScheduledAnnouncement] Marked as sent", { id, jobId });
}

/**
 * Mark a scheduled announcement as failed
 */
export async function markAnnouncementFailed(
  id: number,
  errorMessage: string
): Promise<void> {
  await query(
    `UPDATE scheduled_announcements
     SET status = 'failed', error_message = $2
     WHERE id = $1`,
    [id, errorMessage]
  );

  logger.warn("[ScheduledAnnouncement] Marked as failed", {
    id,
    errorMessage,
  });
}
