// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Perceptual Dedupe Enqueue Helper
 *
 * Cross-user dedupe phase 2/3: enqueue async perceptual-hash compute for
 * newly-stored image/video files. Non-hashable media (and oversized files) get
 * marked 'skipped' so tier 2 lookups never consider them as candidates.
 *
 * Extracted verbatim from `singleMessageProcessor.ts`. This is a best-effort,
 * fire-and-forget operation: it NEVER throws and never blocks relay. All
 * underlying calls swallow their own errors via `.catch()` exactly as the
 * original inlined block did. The settings/file-id guard is the caller's
 * responsibility (preserved at the call site).
 */

import { logger } from "../../../utils/logger";
import { settingsManager } from "../../../utils/settingsManager";
import { MessageType, FileData } from "../../../types/database";

/**
 * Enqueue (or skip) perceptual-hash computation for a stored media file.
 *
 * Caller must have already verified `fileDbId` (derived from `dbMessage.file_id`),
 * `fileData`, and `settingsManager.getPerceptualDedupeEnabled()` before invoking —
 * this mirrors the guard that gated the original inlined block.
 */
export async function enqueuePerceptualDedupe(
  fileDbId: number,
  fileData: FileData,
  messageType: MessageType
): Promise<void> {
  const isHashable =
    messageType === "photo" ||
    messageType === "video" ||
    messageType === "animation" ||
    messageType === "video_note";
  const maxBytes = settingsManager.getPerceptualDedupeMaxFileMb() * 1024 * 1024;
  const tooBig =
    typeof fileData.file_size === "number" && fileData.file_size > maxBytes;

  const { markFilePhashStatus } = await import("../../services/mediaService");
  if (!isHashable || tooBig) {
    markFilePhashStatus(fileDbId, "skipped").catch((err) =>
      logger.warn(
        `[PHASH] markFilePhashStatus(skipped) failed for fileId=${fileDbId}: ${err?.message}`
      )
    );
  } else {
    // Mark pending synchronously BEFORE enqueue so the row's state is never
    // ambiguous (NULL = not-yet-enqueued; 'pending' = job in queue). Errors
    // here aren't fatal — the worker writes the terminal state.
    markFilePhashStatus(fileDbId, "pending").catch((err) =>
      logger.warn(
        `[PHASH] markFilePhashStatus(pending) failed for fileId=${fileDbId}: ${err?.message}`
      )
    );
    const { enqueuePerceptualHashJob } = await import("../../../queue");
    enqueuePerceptualHashJob({
      fileId: fileDbId,
      telegramFileId: fileData.file_id,
      fileSizeBytes: fileData.file_size,
      mediaType: messageType as "photo" | "video" | "animation" | "video_note",
    }).catch((err) =>
      logger.warn(
        `[PHASH] enqueue failed for fileId=${fileDbId}: ${err?.message}`
      )
    );
  }
}
