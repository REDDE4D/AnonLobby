"use strict";
/**
 * Rating Update Job Processor
 *
 * Processes rating update jobs enqueued when users rate messages.
 * Updates all relayed message copies with new rating counts.
 *
 * This worker is dedicated to rating updates for better performance isolation
 * from the main relay workers.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.processRatingUpdateJob = processRatingUpdateJob;
const botClient_1 = require("../shared/botClient");
const ratingUpdateService_1 = require("../../bot/services/ratingUpdateService");
const logger_1 = require("../../utils/logger");
/**
 * Process a rating update job
 *
 * @param job - BullMQ job containing RatingUpdateJobData
 */
async function processRatingUpdateJob(job) {
    const data = job.data;
    logger_1.logger.info(`[RATING WORKER] Processing rating update job ${job.id} for message ${data.messageId}`);
    try {
        // Get Telegram API client
        const telegram = (0, botClient_1.getWorkerBotClient)();
        // Update progress to prevent stalling during long operations
        await job.updateProgress({
            stage: "starting_update",
            messageId: data.messageId,
            progress: 10,
        });
        // Update all relayed message copies with new rating counts
        await (0, ratingUpdateService_1.updateAllRelayedMessagesWithRatings)(telegram, data.messageId, data.counts);
        // Final progress update before completion
        await job.updateProgress({
            stage: "completed",
            progress: 100,
        });
        logger_1.logger.info(`[RATING WORKER] Successfully completed rating update job ${job.id} for message ${data.messageId}`);
    }
    catch (error) {
        (0, logger_1.logError)(error, {
            jobId: job.id,
            messageId: data.messageId,
            raterUserId: data.raterUserId,
            ratingType: data.ratingType,
        });
        logger_1.logger.error("[RATING WORKER] Failed to update rating keyboards", {
            error: error instanceof Error ? error.message : String(error),
            jobId: job.id,
            messageId: data.messageId,
        });
        // Re-throw to trigger BullMQ retry
        throw error;
    }
}
