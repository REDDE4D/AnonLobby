/**
 * Message Processor
 * Handles lobby notification and message deletion operations
 */

import { Job } from "bullmq";
import { AdminOpsJobData } from "../../../queue/jobSchemas";
import { getWorkerBotClient } from "../../shared/botClient";
import { getAllUsers } from "../../../bot/services/user";
import { logger } from "../../../utils/logger";
import { sendMessageRateLimited } from "../../../bot/services/rateLimit";
import { settingsManager } from "../../../utils/settingsManager";
import { formatDeletedMessagePlaceholder } from "../../../utils/telegram";
import { query } from "../../../db";
import {
  processBatched,
  RELAY_BATCH_SIZE,
  PARALLEL_BATCHES,
} from "../../../bot/middleware/relay/relayOrchestrator";

/**
 * Process lobby notification operation
 * Sends a notification message to all active lobby members
 */
export async function processLobbyNotificationOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.lobbyMessage) {
    throw new Error("Lobby message is required");
  }

  const message = data.data.lobbyMessage;

  try {
    logger.info(
      `Processing lobby notification from admin ${data.adminAlias} (${data.adminUserId})`
    );

    // Get all users
    const users = await getAllUsers();

    // Filter to active users (have alias, not banned, approved)
    const activeUsers = users.filter((u) => u.alias && !u.is_banned && u.is_approved);

    logger.info(`Sending lobby notification to ${activeUsers.length} active users`);

    let sentCount = 0;
    let failCount = 0;

    // Use batched processing for efficient delivery
    const results = await processBatched(
      activeUsers,
      RELAY_BATCH_SIZE,
      async (user) => {
        await sendMessageRateLimited(telegram, user.telegram_id, message, {
          parse_mode: "HTML",
        });
      },
      (batchNumber, totalBatches) => {
        // Progress logging
        logger.info(
          `Lobby notification progress: batch ${batchNumber}/${totalBatches}`
        );
      },
      PARALLEL_BATCHES
    );

    // Count successes and failures
    results.forEach((result) => {
      if (result.status === "fulfilled") {
        sentCount++;
      } else {
        failCount++;
        logger.debug(`Failed to send lobby notification`, {
          error: result.reason,
        });
      }
    });

    logger.info(
      `Lobby notification complete: ${sentCount}/${activeUsers.length} successful, ${failCount} failed`
    );

    // Send completion notification to admin if they have a chat ID
    if (data.adminChatId) {
      try {
        await telegram.sendMessage(
          data.adminChatId,
          `✅ <b>Lobby Notification Sent</b>\n\n` +
            `Successfully delivered to ${sentCount}/${activeUsers.length} users.\n` +
            (failCount > 0 ? `Failed: ${failCount} users` : ""),
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to send completion message to admin", { error });
      }
    }
  } catch (error) {
    logger.error("Error sending lobby notification", { error });

    // Try to notify admin of failure
    if (data.adminChatId) {
      try {
        await telegram.sendMessage(
          data.adminChatId,
          "❌ An error occurred while sending the lobby notification. Check the logs for details.",
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.error("Failed to send error message to admin", { sendError });
      }
    }

    throw error;
  }
}

/**
 * Process delete message operation
 * Replaces or deletes a message from all recipients who received it
 * - Text messages: replaced with deletion notice
 * - Media messages: replaced with deleted placeholder image if configured
 * - Non-editable media (stickers, voice, video notes): deleted
 * - Fallback: delete if edit fails or no image configured
 */
export async function processDeleteMessageOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.messageDbId && !data.data?.messageDbIds) {
    throw new Error("Message DB ID(s) are required");
  }

  // Support both single message and media group deletion
  const messageDbIds = data.data.messageDbIds || [data.data.messageDbId!];
  // senderTelegramId is optional - when not provided (e.g., bulk purge), skip sender deletion
  const senderTelegramId = data.data.senderTelegramId;
  const reason = data.data.reason;

  try {
    logger.info(
      `Processing delete message operation for ${messageDbIds.length} message(s) by admin ${data.adminAlias}`,
      { messageDbIds }
    );

    // Get settings and message info
    const deletedImageFileId = settingsManager.getDeletedMessageImageFileId();

    // Get message type from database (use first message for media groups)
    const messageResult = await query<{ type: string }>(
      `SELECT type FROM messages WHERE id = $1`,
      [messageDbIds[0]]
    );

    if (messageResult.rows.length === 0) {
      throw new Error(`Message ${messageDbIds[0]} not found in database`);
    }

    const messageType = messageResult.rows[0].type;

    // Verify message is still marked as deleted before processing
    const verifyDeleted = await query<{ is_deleted: boolean }>(
      `SELECT is_deleted FROM messages WHERE id = $1`,
      [messageDbIds[0]]
    );

    if (verifyDeleted.rows.length === 0) {
      throw new Error(`Message ${messageDbIds[0]} not found during deletion verification`);
    }

    if (!verifyDeleted.rows[0].is_deleted) {
      logger.warn(
        `Message ${messageDbIds[0]} is no longer marked as deleted, skipping Telegram deletion`,
        { jobId: job.id, messageDbIds }
      );

      // Send notification to admin that deletion was skipped
      if (data.adminChatId && data.statusMessageId) {
        await telegram.editMessageText(
          data.adminChatId,
          data.statusMessageId,
          undefined,
          `⚠️ <b>Deletion Skipped</b>\n\nMessage ${messageDbIds[0]} is no longer marked as deleted. The deletion job was cancelled.`,
          { parse_mode: "HTML" }
        );
      } else if (data.adminChatId) {
        await telegram.sendMessage(
          data.adminChatId,
          `⚠️ <b>Deletion Skipped</b>\n\nMessage ${messageDbIds[0]} is no longer marked as deleted. The deletion job was cancelled.`,
          { parse_mode: "HTML" }
        );
      }

      return; // Job succeeds but doesn't delete from Telegram
    }

    logger.info(
      `Verified message ${messageDbIds[0]} is marked as deleted, proceeding with Telegram deletion`
    );

    // Determine strategy based on message type and configuration
    const isText = messageType === "text";
    const isNonEditable = ["sticker", "voice", "video_note"].includes(messageType);
    const hasImage = deletedImageFileId !== null && deletedImageFileId !== 'null';
    const isMediaGroup = messageDbIds.length > 1;

    let strategy: "replace_text" | "replace_caption" | "delete";
    if (!hasImage) {
      strategy = "delete"; // No image configured, fall back to deletion
    } else if (isMediaGroup) {
      // Telegram doesn't allow editing individual media items in a media group (album)
      // to become standalone messages, so we must delete the entire group
      strategy = "delete";
    } else if (isText) {
      strategy = "replace_text";
    } else if (isNonEditable) {
      strategy = "delete"; // Can't edit these message types
    } else {
      strategy = "replace_caption"; // Photo, video, document, audio, animation
    }

    logger.info(
      `Using strategy "${strategy}" for message type "${messageType}" (has image: ${hasImage}, is media group: ${isMediaGroup})`
    );

    // Format placeholder text
    const placeholder = formatDeletedMessagePlaceholder(reason);

    // Get all relayed message IDs from database (handles both single and media group)
    // CHANGED: Added JOIN to verify messages are actually deleted
    const relayedMessages = await query<{
      recipient_telegram_id: number;
      telegram_message_id: number;
    }>(
      `SELECT u.telegram_id as recipient_telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       JOIN messages m ON m.id = rm.message_id
       WHERE rm.message_id = ANY($1)
         AND m.is_deleted = TRUE`,
      [messageDbIds]
    );

    logger.info(
      `Found ${relayedMessages.rows.length} relayed messages to process`
    );

    let replacedCount = 0;
    let deletedCount = 0;
    let failedCount = 0;

    // Process each recipient's message
    for (const relayed of relayedMessages.rows) {
      try {
        if (strategy === "replace_text") {
          // Edit text message
          await telegram.editMessageText(
            relayed.recipient_telegram_id,
            relayed.telegram_message_id,
            undefined,
            placeholder,
            { parse_mode: "HTML" }
          );
          replacedCount++;
        } else if (strategy === "replace_caption") {
          // Replace media with deleted placeholder image
          await telegram.editMessageMedia(
            relayed.recipient_telegram_id,
            relayed.telegram_message_id,
            undefined,
            {
              type: "photo",
              media: deletedImageFileId!,
              caption: placeholder,
              parse_mode: "HTML",
            }
          );
          replacedCount++;
        } else {
          // Delete message
          await telegram.deleteMessage(
            relayed.recipient_telegram_id,
            relayed.telegram_message_id
          );
          deletedCount++;
        }

        // Small delay every 10 operations to avoid rate limiting
        if ((replacedCount + deletedCount) % 10 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }

        // Progress update every 50 operations
        if ((replacedCount + deletedCount) % 50 === 0) {
          logger.info(
            `Progress: ${replacedCount} replaced, ${deletedCount} deleted (${relayedMessages.rows.length} total)`
          );
        }
      } catch (error) {
        // Edit failed, try delete as fallback
        if (strategy !== "delete") {
          try {
            await telegram.deleteMessage(
              relayed.recipient_telegram_id,
              relayed.telegram_message_id
            );
            deletedCount++;
            logger.debug(
              `Edit failed for recipient ${relayed.recipient_telegram_id}, deleted as fallback`
            );
          } catch (deleteError) {
            failedCount++;
            logger.debug(
              `Both edit and delete failed for recipient ${relayed.recipient_telegram_id}`,
              { error, deleteError }
            );
          }
        } else {
          failedCount++;
          logger.debug(
            `Failed to delete message from recipient ${relayed.recipient_telegram_id}`,
            { error }
          );
        }
      }
    }

    // Also replace/delete sender's original messages (handles media groups)
    // Skip this step for bulk purge operations where senderTelegramId is not provided
    if (senderTelegramId) {
      const senderMessages = await query<{ original_message_id: number }>(
        `SELECT original_message_id FROM messages WHERE id = ANY($1)`,
        [messageDbIds]
      );

      if (senderMessages.rows.length > 0) {
        for (const senderMessage of senderMessages.rows) {
          try {
            if (strategy === "replace_text") {
              await telegram.editMessageText(
                senderTelegramId,
                senderMessage.original_message_id,
                undefined,
                placeholder,
                { parse_mode: "HTML" }
              );
            } else if (strategy === "replace_caption") {
              await telegram.editMessageMedia(
                senderTelegramId,
                senderMessage.original_message_id,
                undefined,
                {
                  type: "photo",
                  media: deletedImageFileId!,
                  caption: placeholder,
                  parse_mode: "HTML",
                }
              );
            } else {
              await telegram.deleteMessage(
                senderTelegramId,
                senderMessage.original_message_id
              );
            }
          } catch (error) {
            // Try delete as fallback
            if (strategy !== "delete") {
              try {
                await telegram.deleteMessage(
                  senderTelegramId,
                  senderMessage.original_message_id
                );
              } catch (deleteError) {
                logger.debug("Failed to replace/delete message from sender", { error, deleteError });
              }
            } else {
              logger.debug("Failed to delete message from sender", { error });
            }
          }
        }
        logger.info(`Processed ${senderMessages.rows.length} original message(s) for sender`);
      }
    }

    logger.info(
      `Message deletion complete: ${replacedCount} replaced, ${deletedCount} deleted, ${failedCount} failed (${relayedMessages.rows.length} total)`
    );

    // Update the status message with completion results
    if (data.adminChatId && data.statusMessageId) {
      try {
        // Calculate processing duration
        const duration = Date.now() - job.timestamp;
        const durationSeconds = Math.round(duration / 1000);
        const durationDisplay = durationSeconds < 60
          ? `${durationSeconds}s`
          : `${Math.floor(durationSeconds / 60)}m ${durationSeconds % 60}s`;

        const totalRecipients = relayedMessages.rows.length;
        const successCount = replacedCount + deletedCount;

        // Build completion message
        let statusMessage = `✅ <b>Message Deletion Complete</b>\n\n`;
        statusMessage += `📤 From: ${data.data?.senderAlias || "Unknown"}\n`;
        statusMessage += `⏱️ Completed in ${durationDisplay}\n\n`;

        // Show breakdown
        if (replacedCount > 0) {
          statusMessage += `✏️ Replaced: ${replacedCount}/${totalRecipients} chats\n`;
        }
        if (deletedCount > 0) {
          statusMessage += `🗑️ Deleted: ${deletedCount}/${totalRecipients} chats\n`;
        }
        if (failedCount > 0) {
          statusMessage += `⚠️ Failed: ${failedCount}/${totalRecipients} chats\n\n`;
          statusMessage += `<i>Note: Failures often occur for messages older than 48 hours or users who blocked the bot.</i>`;
        }

        // Summary line - shows actual success count
        if (failedCount === 0) {
          statusMessage += `\n✨ <b>${successCount}/${totalRecipients} messages successfully deleted</b>`;
        } else {
          statusMessage += `\n📊 <b>${successCount}/${totalRecipients} messages deleted (${failedCount} failed)</b>`;
        }

        // EDIT the original message instead of sending a new one
        await telegram.editMessageText(
          data.adminChatId,
          data.statusMessageId,
          undefined,
          statusMessage,
          { parse_mode: "HTML" }
        );

        logger.info(
          `Updated admin status message with deletion results: ${successCount}/${totalRecipients} successful`
        );
      } catch (error) {
        logger.error("Failed to update status message", { error });

        // Fallback: Send a new message if editing fails
        try {
          await telegram.sendMessage(
            data.adminChatId,
            `✅ Deletion complete: ${replacedCount + deletedCount}/${relayedMessages.rows.length} successful, ${failedCount} failed`,
            { parse_mode: "HTML" }
          );
        } catch (sendError) {
          logger.error("Failed to send fallback completion message", { sendError });
        }
      }
    } else if (data.adminChatId) {
      // Legacy support: If no statusMessageId, send new message (backwards compatibility)
      logger.warn("No statusMessageId provided, sending new completion message instead of editing");

      const successCount = replacedCount + deletedCount;
      try {
        await telegram.sendMessage(
          data.adminChatId,
          `✅ <b>Deletion Complete</b>\n\n${successCount}/${relayedMessages.rows.length} messages deleted, ${failedCount} failed`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to send completion message to admin", { error });
      }
    }
  } catch (error) {
    logger.error("Error deleting message", { error });

    // Try to notify admin of failure
    if (data.adminChatId) {
      try {
        await telegram.sendMessage(
          data.adminChatId,
          "❌ An error occurred while deleting the message. Some messages may have been processed.",
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.error("Failed to send error message to admin", { sendError });
      }
    }

    throw error;
  }
}
