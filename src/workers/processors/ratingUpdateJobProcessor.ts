// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Rating Update Job Processor
 *
 * Processes rating update jobs enqueued when users rate messages.
 * Updates all relayed message copies with new rating counts.
 *
 * This worker is dedicated to rating updates for better performance isolation
 * from the main relay workers.
 */

import { Job } from "bullmq";
import { RatingUpdateJobData } from "../../queue/jobSchemas";
import { getWorkerBotClient } from "../shared/botClient";
import { updateAllRelayedMessagesWithRatings } from "../../bot/services/ratingUpdateService";
import { logger, logError } from "../../utils/logger";

/**
 * Process a rating update job
 *
 * @param job - BullMQ job containing RatingUpdateJobData
 */
export async function processRatingUpdateJob(
  job: Job<RatingUpdateJobData>
): Promise<void> {
  const data = job.data;

  logger.info(
    `[RATING WORKER] Processing rating update job ${job.id} for message ${data.messageId}`
  );

  try {
    // Get Telegram API client
    const telegram = getWorkerBotClient();

    // Update progress to prevent stalling during long operations
    await job.updateProgress({
      stage: "starting_update",
      messageId: data.messageId,
      progress: 10,
    });

    // Update all relayed message copies with new rating counts
    await updateAllRelayedMessagesWithRatings(
      telegram,
      data.messageId,
      data.counts
    );

    // Final progress update before completion
    await job.updateProgress({
      stage: "completed",
      progress: 100,
    });

    logger.info(
      `[RATING WORKER] Successfully completed rating update job ${job.id} for message ${data.messageId}`
    );
  } catch (error) {
    logError(error as Error, {
      jobId: job.id,
      messageId: data.messageId,
      raterUserId: data.raterUserId,
      ratingType: data.ratingType,
    });

    logger.error("[RATING WORKER] Failed to update rating keyboards", {
      error: error instanceof Error ? error.message : String(error),
      jobId: job.id,
      messageId: data.messageId,
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  }
}
