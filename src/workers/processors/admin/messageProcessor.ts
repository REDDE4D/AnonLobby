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

    // Filter to active users (have alias, not banned)
    const activeUsers = users.filter((u) => u.alias && !u.is_banned);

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

  if ((!data.data?.messageDbId && !data.data?.messageDbIds) || !data.data?.senderTelegramId) {
    throw new Error("Message DB ID(s) and sender Telegram ID are required");
  }

  // Support both single message and media group deletion
  const messageDbIds = data.data.messageDbIds || [data.data.messageDbId!];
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

    // Determine strategy based on message type and configuration
    const isText = messageType === "text";
    const isNonEditable = ["sticker", "voice", "video_note"].includes(messageType);
    const hasImage = deletedImageFileId !== null && deletedImageFileId !== 'null';

    let strategy: "replace_text" | "replace_caption" | "delete";
    if (!hasImage) {
      strategy = "delete"; // No image configured, fall back to deletion
    } else if (isText) {
      strategy = "replace_text";
    } else if (isNonEditable) {
      strategy = "delete"; // Can't edit these message types
    } else {
      strategy = "replace_caption"; // Photo, video, document, audio, animation
    }

    logger.info(
      `Using strategy "${strategy}" for message type "${messageType}" (has image: ${hasImage})`
    );

    // Format placeholder text
    const placeholder = formatDeletedMessagePlaceholder(reason);

    // Get all relayed message IDs from database (handles both single and media group)
    const relayedMessages = await query<{
      recipient_telegram_id: number;
      telegram_message_id: number;
    }>(
      `SELECT u.telegram_id as recipient_telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = ANY($1)`,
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

    logger.info(
      `Message deletion complete: ${replacedCount} replaced, ${deletedCount} deleted, ${failedCount} failed (${relayedMessages.rows.length} total)`
    );

    // Send completion notification to admin
    if (data.adminChatId) {
      try {
        let statusMessage = `✅ <b>Message Deleted</b>\n\n`;

        if (replacedCount > 0) {
          statusMessage += `Replaced in ${replacedCount}/${relayedMessages.rows.length} chats\n`;
        }
        if (deletedCount > 0) {
          statusMessage += `Deleted from ${deletedCount}/${relayedMessages.rows.length} chats\n`;
        }
        if (failedCount > 0) {
          statusMessage += `Failed: ${failedCount} chats`;
        }

        await telegram.sendMessage(
          data.adminChatId,
          statusMessage,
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
