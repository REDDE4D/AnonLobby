// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Admin Operations Job Processor
 *
 * Main router for admin operation jobs enqueued by the main bot.
 * This allows long-running admin operations to run in the background
 * without blocking the main bot process.
 *
 * Supported operations:
 * - checkBlocked: Check for blocked/deleted/deactivated users
 * - announce: Send announcement to all active users
 * - recreateApprovals: Recreate approval notifications
 * - clearTopic: Clear all messages from a topic
 * - lobbyNotification: Send notification to all active users
 * - deleteMessage: Delete/replace a message from all recipients
 * - sendPoll: Send a poll to all active users
 * - repostPoll: Repost an existing poll with current votes
 * - syncTopics: Create lobby topics in all users' private chats
 * - syncTopicForUser: Create lobby topics for a specific user
 * - closeTopicInChats: Close a topic in all users' private chats
 * - reopenTopicInChats: Reopen a topic in all users' private chats
 * - renewTopicLinkages: Periodic renewal of topic thread mappings for all users
 */

import { Job } from "bullmq";
import { AdminOpsJobData } from "../../../queue/jobSchemas";
import { logger, logError } from "../../../utils/logger";
import { logCriticalError } from "../../../utils/auditLog";
import { processCheckBlockedOperation } from "./checkBlockedProcessor";
import { processAnnounceOperation } from "./announceProcessor";
import { processRecreateApprovalsOperation } from "./approvalProcessor";
import { processClearTopicOperation } from "./topicProcessor";
import {
  processLobbyNotificationOperation,
  processDeleteMessageOperation,
} from "./messageProcessor";
import {
  processSendPollOperation,
  processRepostPollOperation,
} from "./pollProcessor";
import {
  processSyncTopicsOperation,
  processSyncTopicForUserOperation,
  processCloseTopicInChatsOperation,
  processReopenTopicInChatsOperation,
} from "./lobbyTopicSyncProcessor";
import { processRenewTopicLinkagesOperation } from "./topicRenewalProcessor";

/**
 * Process an admin operation job
 *
 * @param job - BullMQ job containing AdminOpsJobData
 */
export async function processAdminOpsJob(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;

  logger.info(
    `[WORKER] Processing admin ops job ${job.id} for admin ${data.adminAlias}, operation: ${data.operation}`
  );

  try {
    switch (data.operation) {
      case "checkBlocked":
        await processCheckBlockedOperation(job);
        break;
      case "announce":
        await processAnnounceOperation(job);
        break;
      case "recreateApprovals":
        await processRecreateApprovalsOperation(job);
        break;
      case "clearTopic":
        await processClearTopicOperation(job);
        break;
      case "lobbyNotification":
        await processLobbyNotificationOperation(job);
        break;
      case "deleteMessage":
        await processDeleteMessageOperation(job);
        break;
      case "sendPoll":
        await processSendPollOperation(job);
        break;
      case "repostPoll":
        await processRepostPollOperation(job);
        break;
      case "syncTopics":
        await processSyncTopicsOperation(job);
        break;
      case "syncTopicForUser":
        await processSyncTopicForUserOperation(job);
        break;
      case "closeTopicInChats":
        await processCloseTopicInChatsOperation(job);
        break;
      case "reopenTopicInChats":
        await processReopenTopicInChatsOperation(job);
        break;
      case "renewTopicLinkages":
        await processRenewTopicLinkagesOperation(job);
        break;
      default:
        throw new Error(`Unknown admin operation: ${data.operation}`);
    }

    logger.info(
      `[WORKER] Successfully completed admin ops job ${job.id} for admin ${data.adminAlias}`
    );
  } catch (error) {
    logError(error as Error, {
      jobId: job.id,
      adminUserId: data.adminUserId,
      operation: data.operation,
    });

    // Log critical error to bot log topic for admin visibility
    await logCriticalError(
      `Worker failed to process admin operation ${data.operation} from admin ${data.adminAlias}`,
      {
        jobId: job.id,
        adminUserId: data.adminUserId,
        adminAlias: data.adminAlias,
        operation: data.operation,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("[WORKER] Failed to log admin ops error to botlog", {
        logErr,
      });
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  }
}
