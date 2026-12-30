// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { config } from "../../../utils/config";
import * as dynamicSettings from '../../../utils/dynamicSettings';
import { logger } from "../../../utils/logger";
import { delay } from "../../../utils/time";
import { safeAnswerCallback, safeEditMessageText } from "./shared/helpers";
import { DELETION_BATCH_DELAY_MS } from "./shared/constants";

export const topicCleanupCallbacks = new Composer<BotContext>();

/**
 * Confirm clear bot log topic (queued)
 */
topicCleanupCallbacks.callbackQuery("confirm_clear_botlog", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  try {
    const { enqueueAdminOpsJob } = await import("../../../queue");

    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "clearTopic",
      data: {
        topicId: parseInt(dynamicSettings.getBotLogTopicId()!, 10),
        topicType: "botlog",
      },
      createdAt: Date.now(),
    });

    if (result.success) {
      await safeEditMessageText(
        ctx,
        `✅ <b>Clear Bot Log - Job Queued</b>\n\n` +
          `Your request has been queued for processing.\n\n` +
          `Job ID: <code>${result.jobId}</code>\n\n` +
          `The bot log topic will be cleared shortly.`,
        { parse_mode: "HTML" }
      );

      await safeAnswerCallback(ctx, "✅ Job queued");
      logger.info(`Admin ${user.alias} queued clear bot log`, {
        jobId: result.jobId,
      });
    } else {
      throw new Error(result.error || "Failed to enqueue job");
    }
  } catch (error) {
    logger.error("Error enqueueing clear bot log job", {
      error,
      userId: user.id,
    });
    await safeEditMessageText(
      ctx,
      "❌ An error occurred while queueing the operation.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Confirm clear approvals topic
 */
topicCleanupCallbacks.callbackQuery("confirm_clear_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await safeEditMessageText(ctx, "🔄 Clearing approvals topic...", {
    parse_mode: "HTML",
  });

  try {
    const deletedCount = await clearTopicMessages(ctx, parseInt(dynamicSettings.getApprovalTopicId()!, 10));

    await safeEditMessageText(
      ctx,
      `✅ <b>Approvals Topic Cleared</b>\n\n` +
        `Successfully deleted ${deletedCount} message(s) from the approvals topic.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "✅ Approvals cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared approvals topic`, {
      deletedCount,
    });
  } catch (error) {
    logger.error("Error clearing approvals topic", { error, userId: user.id });
    await safeEditMessageText(
      ctx,
      "❌ An error occurred while clearing the approvals topic.\n" +
        "Some messages may have been deleted.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Confirm clear audit log topic
 */
topicCleanupCallbacks.callbackQuery("confirm_clear_audit", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await safeEditMessageText(ctx, "🔄 Clearing audit log topic...", {
    parse_mode: "HTML",
  });

  try {
    const deletedCount = await clearTopicMessages(ctx, parseInt(dynamicSettings.getAuditLogTopicId()!, 10));

    await safeEditMessageText(
      ctx,
      `✅ <b>Audit Log Cleared</b>\n\n` +
        `Successfully deleted ${deletedCount} message(s) from the audit log topic.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "✅ Audit log cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared audit log topic`, {
      deletedCount,
    });
  } catch (error) {
    logger.error("Error clearing audit log topic", { error, userId: user.id });
    await safeEditMessageText(
      ctx,
      "❌ An error occurred while clearing the audit log topic.\n" +
        "Some messages may have been deleted.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Confirm clear flag topic
 */
topicCleanupCallbacks.callbackQuery("confirm_clear_flag", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await safeEditMessageText(ctx, "🔄 Clearing flag topic...", {
    parse_mode: "HTML",
  });

  try {
    const deletedCount = await clearTopicMessages(ctx, parseInt(dynamicSettings.getFlagTopicId()!, 10));

    await safeEditMessageText(
      ctx,
      `✅ <b>Flag Topic Cleared</b>\n\n` +
        `Successfully deleted ${deletedCount} message(s) from the flag topic.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "✅ Flags cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared flag topic`, {
      deletedCount,
    });
  } catch (error) {
    logger.error("Error clearing flag topic", { error, userId: user.id });
    await safeEditMessageText(
      ctx,
      "❌ An error occurred while clearing the flag topic.\n" +
        "Some messages may have been deleted.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Helper function to clear all messages in a topic
 * Uses database to track which messages belong to the topic
 * Can only delete messages less than 48 hours old
 */
async function clearTopicMessages(
  ctx: BotContext,
  topicId: number
): Promise<number> {
  const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
  if (!adminGroupChatId) {
    logger.warn("Admin group not configured, cannot clear topic messages");
    return 0;
  }
  const chatId = parseInt(adminGroupChatId, 10);
  let totalDeleted = 0;

  try {
    // Get chat to verify it's a forum
    const chat = await ctx.api.getChat(chatId);

    if (!("is_forum" in chat) || !chat.is_forum) {
      throw new Error("Admin group is not a forum/supergroup with topics");
    }

    // Import database functions
    const { getTopicMessages, deleteTopicMessages } = await import(
      "../../../db/index"
    );

    // Get all message IDs from the database that are < 48 hours old
    const messageIds = await getTopicMessages(chatId, topicId);

    if (messageIds.length === 0) {
      logger.info("No messages found in topic or all messages are too old", {
        topicId,
      });
      return 0;
    }

    logger.info(
      `Found ${messageIds.length} messages in topic to attempt deletion`,
      { topicId }
    );

    // Send a status message
    const statusMsg = await ctx.api.sendMessage(
      chatId,
      `🧹 Deleting ${messageIds.length} messages from topic...\n\nNote: Only messages less than 48 hours old can be deleted.`,
      { message_thread_id: topicId }
    );

    const successfullyDeleted: number[] = [];
    const failedToDelete: number[] = [];

    // Attempt to delete each message
    for (const messageId of messageIds) {
      try {
        await ctx.api.deleteMessage(chatId, messageId);
        successfullyDeleted.push(messageId);
        totalDeleted++;

        // Small delay every 10 deletions to avoid rate limiting
        if (totalDeleted % 10 === 0) {
          await delay(DELETION_BATCH_DELAY_MS);
        }

        // Progress update every 50 successful deletions
        if (totalDeleted % 50 === 0) {
          try {
            await ctx.api.editMessageText(
              chatId,
              statusMsg.message_id,
              `🧹 Deleted ${totalDeleted}/${messageIds.length} messages...`
            );
          } catch {
            // Ignore edit errors
          }
        }
      } catch (error: unknown) {
        // Message deletion failed - could be too old, already deleted, or no permission
        failedToDelete.push(messageId);
      }

      // Small delay every 20 attempts to avoid rate limiting
      if ((successfullyDeleted.length + failedToDelete.length) % 20 === 0) {
        await delay(50);
      }
    }

    // Delete the status message
    await ctx.api.deleteMessage(chatId, statusMsg.message_id);

    // Remove successfully deleted messages from the database
    if (successfullyDeleted.length > 0) {
      await deleteTopicMessages(chatId, topicId, successfullyDeleted);
    }

    logger.info(
      `Cleared topic ${topicId}: deleted ${totalDeleted} messages, failed ${failedToDelete.length}`,
      {
        totalAttempted: messageIds.length,
        successful: totalDeleted,
        failed: failedToDelete.length,
      }
    );

    return totalDeleted;
  } catch (error) {
    logger.error("Error clearing topic messages", { error, topicId });
    throw error;
  }
}
