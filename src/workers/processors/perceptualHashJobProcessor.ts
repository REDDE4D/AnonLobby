// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Perceptual-Hash Job Processor
 *
 * Consumes `PerceptualHashJobData` jobs:
 *   photo                      → hashImage  → files.phash         (Phase 2)
 *   video|animation|video_note → hashVideo  → files.frame_hashes  (Phase 3)
 *
 * Failures mark `phash_status='failed'` so future tier-2 lookups skip the
 * row. One retry (queueOptions); dead-letter after.
 */

import { Job } from "bullmq";
import { PerceptualHashJobData } from "../../queue/jobSchemas";
import { logger, logError } from "../../utils/logger";
import { hashImage, hashVideo } from "../../bot/services/perceptualHashService";
import {
  setFilePhash,
  setFileFrameHashes,
  markFilePhashStatus,
} from "../../bot/services/mediaService";
import { settingsManager } from "../../utils/settingsManager";
import { downloadTelegramFile } from "../shared/downloadTelegramFile";

export async function processPerceptualHashJob(
  job: Job<PerceptualHashJobData>
): Promise<void> {
  const { fileId, telegramFileId, fileSizeBytes, mediaType } = job.data;

  const maxMb = settingsManager.getPerceptualDedupeMaxFileMb();
  if (fileSizeBytes !== undefined && fileSizeBytes > maxMb * 1024 * 1024) {
    await markFilePhashStatus(fileId, "skipped");
    logger.debug(
      `[PHASH] fileId=${fileId} skipped (size ${fileSizeBytes} > ${maxMb}MB)`
    );
    return;
  }

  let buffer: Buffer;
  try {
    buffer = await downloadTelegramFile(telegramFileId);
  } catch (err) {
    await markFilePhashStatus(fileId, "failed");
    logError(err as Error, {
      action: "phash-download",
      fileId,
      telegramFileId,
      mediaType,
    });
    throw err;
  }

  if (mediaType === "photo") {
    let hash: Buffer;
    try {
      hash = await hashImage(buffer);
    } catch (err) {
      await markFilePhashStatus(fileId, "failed");
      logError(err as Error, { action: "phash-compute-image", fileId });
      throw err;
    }
    await setFilePhash(fileId, hash);
    logger.debug(`[PHASH] fileId=${fileId} (image) computed`);
  } else {
    const frameCount = settingsManager.getPerceptualDedupeVideoFrameCount();
    let frames: Buffer[];
    try {
      frames = await hashVideo(buffer, frameCount);
    } catch (err) {
      await markFilePhashStatus(fileId, "failed");
      logError(err as Error, { action: "phash-compute-video", fileId, mediaType });
      throw err;
    }
    await setFileFrameHashes(fileId, frames);
    logger.debug(
      `[PHASH] fileId=${fileId} (${mediaType}) computed (${frames.length} frames)`
    );
  }
}
