// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { shouldIgnoreMessageDeleteError } from "../../../../utils/telegram";
import { approvalMediaMessages } from "../shared/helpers";
import * as dynamicSettings from '../../../../utils/dynamicSettings';

export async function cleanupApprovalMedia(
  ctx: BotContext,
  approvalId: number
): Promise<void> {
  // Get admin group chat ID from dynamic settings
  const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
  if (!adminGroupChatId) {
    logger.warn(`[CLEANUP] Admin group not configured, skipping cleanup for approval ${approvalId}`);
    return;
  }
  const chatId = parseInt(adminGroupChatId, 10);

  // Track successfully deleted messages for database cleanup
  const successfullyDeleted: number[] = [];
  let totalDeleted = 0;
  let totalFailed = 0;

  // NOTE: We do NOT delete the approval notification message (with approve/reject buttons)
  // This is kept in the topic as an audit trail of the approval/rejection decision

  // Delete ONLY the preview media messages (header + media group shown when clicking "View Media")
  let previewMessageIds = approvalMediaMessages.get(approvalId);

  logger.info(
    `[CLEANUP DEBUG] Starting cleanup for approval ${approvalId}. ` +
    `Cache lookup result: ${previewMessageIds ? `${previewMessageIds.length} messages found` : 'NO MESSAGES FOUND IN CACHE'}`
  );

  // If cache is empty, try to get messages from database (fallback for bot restarts or cache evictions)
  if (!previewMessageIds || previewMessageIds.length === 0) {
    logger.info(`[CLEANUP] Cache empty, falling back to database lookup for approval ${approvalId}...`);

    // Always query by approval_id column across ALL topics (most reliable method)
    // This works regardless of whether messages were saved with approvalTopicId, threadId, or topic_id=0
    const { query } = await import("../../../../db/index");
    const result = await query(
      `SELECT message_id FROM topic_messages
       WHERE chat_id = $1 AND approval_id = $2
       ORDER BY created_at ASC`,
      [chatId, approvalId]
    );
    previewMessageIds = result.rows.map((row: any) => row.message_id);

    logger.info(
      `[CLEANUP] Database lookup by approvalId returned ${previewMessageIds.length} messages. ` +
      (previewMessageIds.length > 0 ? `Message IDs: [${previewMessageIds.join(', ')}]` : 'View Media was never clicked.')
    );
  }

  if (previewMessageIds && previewMessageIds.length > 0) {
    logger.info(
      `[CLEANUP] Attempting to delete ${previewMessageIds.length} preview media messages for approval ${approvalId}. ` +
      `Message IDs: [${previewMessageIds.join(', ')}]`
    );

    for (const messageId of previewMessageIds) {
      try {
        logger.debug(`[CLEANUP] Deleting message ${messageId} from chat ${chatId}...`);
        await ctx.api.deleteMessage(chatId, messageId);
        successfullyDeleted.push(messageId);
        totalDeleted++;
        logger.info(`[CLEANUP] ✅ Successfully deleted preview media message ${messageId} from approval ${approvalId}`);
      } catch (error) {
        // Message already deleted is not a failure - it's acceptable
        if (shouldIgnoreMessageDeleteError(error)) {
          logger.debug(
            `[CLEANUP] Message ${messageId} already deleted (acceptable)`,
            { messageId, chatId, approvalId }
          );
          continue; // Don't increment totalFailed for this case
        }

        // Other errors are critical failures
        const errorCode = (error as any)?.response?.error_code;
        const errorDescription = (error as any)?.response?.description || '';
        totalFailed++;
        logger.warn(
          `[CLEANUP] ❌ Failed to delete preview message ${messageId} from chat ${chatId}`,
          {
            error: error instanceof Error ? error.message : String(error),
            errorCode,
            errorDescription,
            messageId,
            chatId,
            approvalId,
          }
        );
      }
    }

    // Remove from cache after attempting deletion
    approvalMediaMessages.delete(approvalId);
    logger.info(
      `[CLEANUP] Removed approval ${approvalId} from approvalMediaMessages cache. ` +
      `Deletion results: ${totalDeleted} succeeded, ${totalFailed} failed`
    );
  }

  // Remove from topic_messages table if using approval topic
  const approvalTopicIdStr = dynamicSettings.getApprovalTopicId();
  if (approvalTopicIdStr && successfullyDeleted.length > 0) {
    const approvalTopicId = parseInt(approvalTopicIdStr, 10);
    try {
      logger.debug(`[CLEANUP] Deleting ${successfullyDeleted.length} messages from topic_messages table...`);
      const { deleteTopicMessages } = await import("../../../../db/index");
      await deleteTopicMessages(chatId, approvalTopicId, successfullyDeleted);
      logger.info(`[CLEANUP] ✅ Deleted ${successfullyDeleted.length} messages from topic_messages database table`);
    } catch (error) {
      logger.error("[CLEANUP] ❌ Failed to delete topic messages from database", {
        error,
        approvalId,
        count: successfullyDeleted.length,
      });
    }
  }

  if (totalDeleted > 0) {
    logger.info(
      `[CLEANUP] ✅ Cleanup complete for approval ${approvalId}: ${totalDeleted} messages deleted, ${totalFailed} failed`
    );
  } else if (previewMessageIds && previewMessageIds.length > 0) {
    logger.error(
      `[CLEANUP] ❌ CRITICAL: Cleanup for approval ${approvalId} found ${previewMessageIds.length} messages but failed to delete ANY of them!`,
      {
        approvalId,
        chatId,
        messageCount: previewMessageIds.length,
        messageIds: previewMessageIds,
      }
    );
  } else {
    logger.info(
      `[CLEANUP] No messages to cleanup for approval ${approvalId}. ` +
      `This likely means "View Media" was never clicked, which is normal.`
    );
  }
}
