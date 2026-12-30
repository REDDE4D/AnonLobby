// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Blocked Media Service
 * Manages global media blocklist for content moderation
 * Allows admins to block specific media files from being sent by any user
 */

import { query, queryOne } from "../../db";
import { logger } from "../../utils/logger";

export interface BlockedMedia {
  id: number;
  file_unique_id: string;
  blocked_by_user_id: number | null;
  blocked_at: Date;
  reason: string | null;
  unblocked_at: Date | null;
  unblocked_by_user_id: number | null;
}

/**
 * Check if media is blocked globally
 * Returns blocked record if found, null otherwise
 */
export async function isMediaBlocked(
  fileUniqueId: string
): Promise<BlockedMedia | null> {
  return queryOne<BlockedMedia>(
    `SELECT * FROM blocked_media
     WHERE file_unique_id = $1
       AND unblocked_at IS NULL
     LIMIT 1`,
    [fileUniqueId]
  );
}

/**
 * Block media globally
 * Returns the blocked record
 */
export async function blockMedia(
  fileUniqueId: string,
  blockedByUserId: number,
  reason?: string
): Promise<BlockedMedia> {
  // Check if already blocked
  const existing = await isMediaBlocked(fileUniqueId);
  if (existing) {
    logger.info("Media already blocked", { fileUniqueId });
    return existing;
  }

  // Insert new block record
  const result = await queryOne<BlockedMedia>(
    `INSERT INTO blocked_media (file_unique_id, blocked_by_user_id, reason)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_unique_id)
     DO UPDATE SET
       blocked_by_user_id = $2,
       blocked_at = NOW(),
       reason = $3,
       unblocked_at = NULL,
       unblocked_by_user_id = NULL
     RETURNING *`,
    [fileUniqueId, blockedByUserId, reason || null]
  );

  logger.info("Media blocked globally", {
    fileUniqueId: fileUniqueId.substring(0, 12) + "...",
    blockedByUserId,
    reason,
  });

  return result!;
}

/**
 * Unblock media globally
 * Returns true if unblocked, false if wasn't blocked
 */
export async function unblockMedia(
  fileUniqueId: string,
  unblockedByUserId: number
): Promise<boolean> {
  const result = await query(
    `UPDATE blocked_media
     SET unblocked_at = NOW(),
         unblocked_by_user_id = $2
     WHERE file_unique_id = $1
       AND unblocked_at IS NULL`,
    [fileUniqueId, unblockedByUserId]
  );

  const wasBlocked = (result.rowCount || 0) > 0;

  if (wasBlocked) {
    logger.info("Media unblocked globally", {
      fileUniqueId: fileUniqueId.substring(0, 12) + "...",
      unblockedByUserId,
    });
  }

  return wasBlocked;
}

/**
 * Get all currently blocked media (for admin list)
 */
export async function getBlockedMedia(): Promise<BlockedMedia[]> {
  const result = await query<BlockedMedia>(
    `SELECT * FROM blocked_media
     WHERE unblocked_at IS NULL
     ORDER BY blocked_at DESC`
  );
  return result.rows;
}

/**
 * Get block history for specific media
 */
export async function getMediaBlockHistory(
  fileUniqueId: string
): Promise<BlockedMedia[]> {
  const result = await query<BlockedMedia>(
    `SELECT * FROM blocked_media
     WHERE file_unique_id = $1
     ORDER BY blocked_at DESC`,
    [fileUniqueId]
  );
  return result.rows;
}
