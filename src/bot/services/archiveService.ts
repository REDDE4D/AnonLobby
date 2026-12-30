// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryMany } from "../../db";
import { MessageType } from "../../types/database";
import { logger } from "../../utils/logger";

/**
 * Archive service - handles file archive queries
 */

/**
 * Get file counts by media type for all lobby files
 *
 * @returns Record of media types to counts
 */
export async function getArchiveFileCounts(): Promise<Record<string, number>> {
  try {
    const result = await queryMany<{ type: MessageType; count: string }>(
      `SELECT
        m.type,
        COUNT(*) as count
      FROM messages m
      JOIN files f ON m.file_id = f.id
      WHERE m.file_id IS NOT NULL
        AND m.type != 'text'
        AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
      GROUP BY m.type
      ORDER BY m.type ASC`
    );

    // Convert to object with type as key
    const counts: Record<string, number> = {};
    for (const row of result) {
      counts[row.type] = parseInt(row.count, 10);
    }

    return counts;
  } catch (error) {
    logger.error("Error getting archive file counts", { error });
    throw error;
  }
}

/**
 * Get all messages with files, optionally filtered by media type
 *
 * @param mediaType - Optional media type filter ("photo", "video", "document", "all")
 * @returns Array of messages with files, newest first
 */
export async function getArchiveMessages(
  mediaType?: string
): Promise<any[]> {
  try {
    let sql = `
      SELECT m.*
      FROM messages m
      JOIN files f ON m.file_id = f.id
      WHERE m.file_id IS NOT NULL
        AND m.type != 'text'
        AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
    `;

    const params: any[] = [];

    // Add media type filter
    if (mediaType && mediaType !== "all") {
      sql += ` AND m.type = $1`;
      params.push(mediaType);
    }

    sql += ` ORDER BY m.created_at DESC`;

    const messages = await queryMany<any>(sql, params);

    logger.info(`Retrieved ${messages.length} archive messages`, {
      mediaType: mediaType || "all",
    });

    return messages;
  } catch (error) {
    logger.error("Error getting archive messages", { error, mediaType });
    throw error;
  }
}
