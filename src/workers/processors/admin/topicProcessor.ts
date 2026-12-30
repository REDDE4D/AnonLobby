// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Processor
 * Clears all messages from a specific topic
 */

import { Job } from "bullmq";
import { AdminOpsJobData } from "../../../queue/jobSchemas";
import { getWorkerBotClient } from "../../shared/botClient";
import { logger } from "../../../utils/logger";
import * as dynamicSettings from '../../../utils/dynamicSettings';
import { getTopicMessages, deleteTopicMessages } from "../../../db";
import { delay } from "../../../utils/time";

/**
 * Process clear topic operation
 * Clears all messages from a specific topic
 */
export async function processClearTopicOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.topicId || !data.data?.topicType) {
    throw new Error("Topic ID and type are required");
  }

  const topicId = data.data.topicId;
  const topicType = data.data.topicType;

  try {
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    if (!adminGroupChatId) {
      await telegram.sendMessage(
        data.adminChatId,
        "❌ Cannot clear topic - admin group chat ID is not configured.",
        { parse_mode: "HTML" }
      );
      return;
    }
    const chatId = parseInt(adminGroupChatId, 10);

    // Get chat to verify it's a forum
    const chat = await telegram.getChat(chatId);
    if (!("is_forum" in chat) || !chat.is_forum) {
      throw new Error("Admin group is not a forum/supergroup with topics");
    }

    // Get all message IDs
    const messageIds = await getTopicMessages(chatId, topicId);

    if (messageIds.length === 0) {
      await telegram.sendMessage(
        data.adminChatId,
        `✅ No messages found in ${topicType} topic or all messages are too old.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    logger.info(
      `Found ${messageIds.length} messages in ${topicType} topic to delete`,
      { topicId }
    );

    // Send status message
    const statusMsg = await telegram.sendMessage(
      chatId,
      `🧹 Deleting ${messageIds.length} messages from ${topicType} topic...\n\nNote: Only messages less than 48 hours old can be deleted.`,
      { message_thread_id: topicId }
    );

    const successfullyDeleted: number[] = [];
    const failedToDelete: number[] = [];

    const DELETION_BATCH_DELAY_MS = 100;

    // Attempt to delete each message
    for (const messageId of messageIds) {
      try {
        await telegram.deleteMessage(chatId, messageId);
        successfullyDeleted.push(messageId);

        // Rate limit: small delay after every 10 deletions
        if (successfullyDeleted.length % 10 === 0) {
          await delay(DELETION_BATCH_DELAY_MS);
        }
      } catch (error) {
        failedToDelete.push(messageId);
        logger.debug(`Failed to delete message ${messageId}`, { error });
      }
    }

    // Delete status message
    try {
      await telegram.deleteMessage(chatId, statusMsg.message_id);
    } catch (error) {
      // Ignore
    }

    // Remove successfully deleted messages from database
    if (successfullyDeleted.length > 0) {
      await deleteTopicMessages(chatId, topicId, successfullyDeleted);
    }

    // Send result to admin
    let resultMessage = `✅ <b>${
      topicType.charAt(0).toUpperCase() + topicType.slice(1)
    } Topic Cleared</b>\n\n`;
    resultMessage += `Successfully deleted ${successfullyDeleted.length} message(s).`;
    if (failedToDelete.length > 0) {
      resultMessage += `\n\n⚠️ Failed to delete ${failedToDelete.length} message(s) (likely older than 48 hours).`;
    }

    await telegram.sendMessage(data.adminChatId, resultMessage, {
      parse_mode: "HTML",
    });

    logger.info(`Admin ${data.adminAlias} cleared ${topicType} topic`, {
      deletedCount: successfullyDeleted.length,
      failedCount: failedToDelete.length,
    });
  } catch (error) {
    logger.error(`Error clearing ${topicType} topic`, { error });

    try {
      await telegram.sendMessage(
        data.adminChatId,
        `❌ An error occurred while clearing the ${topicType} topic.\nSome messages may have been deleted.`,
        { parse_mode: "HTML" }
      );
    } catch (sendError) {
      logger.error("Failed to send error message to admin", { sendError });
    }

    throw error;
  }
}
