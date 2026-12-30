// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne } from "../../db";
import { ModerationEvidence } from "../../types/database";
import { getMessageByIdIncludingDeleted } from "./mediaService";
import { logger } from "../../utils/logger";

/**
 * Capture evidence for a moderation action (warning or ban).
 * Snapshots the message content so it survives message deletion.
 * Wrapped in try/catch — evidence capture failure never breaks the warn/ban flow.
 */
export async function captureEvidence(params: {
  warningId?: number;
  banId?: number;
  flagId?: number;
  messageId?: number;
}): Promise<void> {
  try {
    const { warningId, banId, flagId, messageId } = params;

    if (!warningId && !banId) {
      logger.warn("captureEvidence called without warningId or banId");
      return;
    }

    let messageType: string | null = null;
    let caption: string | null = null;
    let fileId: number | null = null;
    let fileData: any = null;

    if (messageId) {
      const message = await getMessageByIdIncludingDeleted(messageId);
      if (message) {
        messageType = message.type;
        caption = message.caption;
        fileId = message.file_id ?? null;
        fileData = message.file_data ?? null;
      }
    }

    await query(
      `INSERT INTO moderation_evidence
        (warning_id, ban_id, flag_id, message_id, message_type, caption, file_id, file_data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT DO NOTHING`,
      [
        warningId ?? null,
        banId ?? null,
        flagId ?? null,
        messageId ?? null,
        messageType,
        caption,
        fileId,
        fileData ? JSON.stringify(fileData) : null,
      ]
    );
  } catch (error) {
    logger.error("Failed to capture moderation evidence (non-fatal)", {
      error,
      params,
    });
  }
}

/**
 * Get evidence for a specific moderation action.
 */
export async function getEvidenceByWarningId(
  warningId: number
): Promise<ModerationEvidence | null> {
  return queryOne<ModerationEvidence>(
    "SELECT * FROM moderation_evidence WHERE warning_id = $1",
    [warningId]
  );
}

export async function getEvidenceByBanId(
  banId: number
): Promise<ModerationEvidence | null> {
  return queryOne<ModerationEvidence>(
    "SELECT * FROM moderation_evidence WHERE ban_id = $1",
    [banId]
  );
}
