/**
 * Relay Job Processor
 *
 * Processes relay jobs enqueued by the main bot.
 * This module contains the extracted relay logic that was previously
 * executed directly in singleMessageProcessor.ts.
 *
 * Key differences from main bot:
 * - No BotContext (ctx) - worker creates minimal context
 * - Message reconstructed from database instead of Telegram update
 * - All validation already done by main bot
 */

import { Job } from "bullmq";
import { RelayJobData } from "../../queue/jobSchemas";
import { getWorkerBotClient } from "../shared/botClient";
import {
  getRecipientsForRelay,
  getUserById,
} from "../../bot/services/user";
import { getRankEmoji } from "../../bot/services/rankService";
import {
  getMessageById,
  getFileDataForMessage,
} from "../../bot/services/mediaService";
import {
  getRelayedMessageIdsBatch,
  storeMessageMapping,
  storeMessageMappingBatch,
} from "../../bot/middleware/relay/messageMapper";
import {
  relaySingleMessageToRecipient,
  relaySenderSingleMessage,
} from "../../bot/middleware/relay/mediaHandler/index";
import {
  processBatched,
  RELAY_BATCH_SIZE,
  PARALLEL_BATCHES,
} from "../../bot/middleware/relay/relayOrchestrator";
import {
  removeDeactivatedUsers,
  countDeactivatedRelays,
} from "../../bot/middleware/relay/deactivatedUserHandler";
import { logger, logError } from "../../utils/logger";
import { logCriticalError } from "../../utils/auditLog";

/**
 * Process a relay job
 *
 * @param job - BullMQ job containing RelayJobData
 */
export async function processRelayJob(job: Job<RelayJobData>): Promise<void> {
  const data = job.data;

  logger.info(
    `[WORKER] Processing relay job ${job.id} for user ${data.userId}, message ${data.dbMessageId}`
  );

  try {
    // Get user from database (for logging/error handling)
    const user = await getUserById(data.userId);
    if (!user) {
      throw new Error(`User ${data.userId} not found in database`);
    }

    // Check if user is banned (prevents relay if user was banned after job was enqueued)
    if (user.is_banned) {
      logger.info(
        `[WORKER] User ${data.userId} (${user.alias}) is banned, skipping relay job ${job.id}`
      );
      return;
    }

    // Get message from database
    const dbMessage = await getMessageById(data.dbMessageId);
    if (!dbMessage) {
      throw new Error(`Message ${data.dbMessageId} not found in database`);
    }

    // Get Telegram API client
    const telegram = getWorkerBotClient();

    // Get recipients (applies current block list, not stale)
    const recipients = await getRecipientsForRelay(data.userId);

    if (recipients.length === 0) {
      logger.info(
        `[WORKER] No recipients for user ${data.userId} (everyone blocked or no active users)`
      );
      return;
    }

    // Calculate rank emoji from reputation
    const rankEmoji = getRankEmoji(data.senderReputation);

    logger.info(
      `[WORKER] Relaying to ${recipients.length} recipients for user ${data.userId}`
    );

    // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
    let replyMessageIdMap = new Map<number, number>();
    if (data.replyToMessageId) {
      replyMessageIdMap = await getRelayedMessageIdsBatch(
        data.replyToMessageId,
        recipients.map((r) => r.id)
      );

      const missingCount = recipients.length - replyMessageIdMap.size;
      if (missingCount > 0) {
        logger.warn(
          `[WORKER] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
            `they may not have received the original message (user ${data.userId} replying to message ${data.replyToMessageId})`
        );
      }
    }

    // Get file data - prefer from job data, fallback to database
    let fileData = data.fileData;
    if (!fileData && data.messageType !== "text") {
      // Fetch from files table if not in job data
      fileData = (await getFileDataForMessage(dbMessage)) || undefined;
    }

    // Reconstruct message object from database file_data
    // The worker doesn't have the original Telegram update, so we create a minimal message object
    const reconstructedMessage = reconstructMessageFromDb(
      dbMessage,
      data.messageType,
      data.caption,
      fileData
    );

    // Track deactivated users for removal
    const deactivatedUserTelegramIds: number[] = [];

    // Relay to all recipients using batched processing
    const relayResults = await processBatched(
      recipients,
      RELAY_BATCH_SIZE,
      async (recipient) => {
        try {
          // Use pre-fetched reply message ID from batch query
          const recipientReplyToMessageId = data.replyToMessageId
            ? replyMessageIdMap.get(recipient.id)
            : undefined;

          // If recipient doesn't have the original message, use quoted fallback
          let quotedPrefixForRecipient: string | undefined = undefined;
          if (
            data.replyToMessageId &&
            !recipientReplyToMessageId &&
            data.quotedMessagePrefix
          ) {
            quotedPrefixForRecipient = data.quotedMessagePrefix;
          }

          // Create minimal context for relay function
          const minimalCtx = {
            telegram,
            chat: { id: data.chatId },
          };

          const relayResult = await relaySingleMessageToRecipient(
            minimalCtx as any,
            recipient.telegram_id,
            reconstructedMessage as any,
            data.messageType,
            rankEmoji,
            data.senderAlias,
            data.repliedToAlias,
            recipientReplyToMessageId,
            undefined, // use default retries
            data.senderRole,
            data.senderIsWhitelisted,
            quotedPrefixForRecipient
          );

          // Check if user is deactivated
          if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
            deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
            return { success: false, isDeactivated: true, mapping: null };
          }

          const relayedMsg = relayResult.message;

          // Return mapping data for batch insert
          if (relayedMsg && relayedMsg.message_id) {
            return {
              success: true,
              isDeactivated: false,
              mapping: {
                recipientTelegramId: recipient.telegram_id,
                relayedMessageId: relayedMsg.message_id,
                originalMessageDbId: data.dbMessageId,
                recipientUserId: recipient.id,
              },
            };
          } else {
            logger.error("[WORKER] Failed to relay message to recipient", {
              senderId: data.userId,
              senderAlias: data.senderAlias,
              recipientId: recipient.id,
              recipientTelegramId: recipient.telegram_id,
              messageType: data.messageType,
            });
            return { success: false, isDeactivated: false, mapping: null };
          }
        } catch (error) {
          logger.error("[WORKER] Failed to relay message to recipient", {
            senderId: data.userId,
            recipientId: recipient.id,
            error,
          });
          return { success: false, isDeactivated: false, mapping: null };
        }
      },
      (batchNum, totalBatches) => {
        // Log progress for large relays
        if (totalBatches > 5) {
          logger.info(
            `[WORKER] Progress: batch ${batchNum}/${totalBatches} completed for user ${data.userId}`
          );
        }
      },
      PARALLEL_BATCHES
    );

    // Batch store all message mappings at once (50x faster than individual stores)
    const mappingsToStore = [];
    for (const result of relayResults) {
      if (result.status === "fulfilled" && result.value.mapping !== null) {
        mappingsToStore.push(result.value.mapping);
      }
    }

    if (mappingsToStore.length > 0) {
      await storeMessageMappingBatch(mappingsToStore);
      logger.debug(
        `[WORKER] Batch stored ${mappingsToStore.length} message mappings`
      );
    }

    // Remove deactivated users from database
    await removeDeactivatedUsers(deactivatedUserTelegramIds);

    const successfulRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "fulfilled" && r.value.success
    ).length;

    // Count deactivated users separately
    const deactivatedRelays = countDeactivatedRelays(relayResults as any);

    // Only count non-deactivated failures as actual failures
    const failedRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)
    ).length;

    logger.info(
      `[WORKER] Completed relay: ${successfulRelays}/${recipients.length} recipients ` +
        `(${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${data.userId}`
    );

    // Relay back to sender
    const minimalCtx = {
      telegram,
      chat: { id: data.chatId },
      dbUser: user, // Required by relaySenderSingleMessage
    };

    // Get sender's reply message ID if this is a reply
    let senderReplyToMessageId: number | undefined = undefined;
    let senderQuotedPrefix: string | undefined = undefined;
    if (data.replyToMessageId) {
      const relayedMsgId = await getRelayedMessageIdsBatch(
        data.replyToMessageId,
        [data.userId]
      );
      const senderMsgId = relayedMsgId.get(data.userId);
      if (senderMsgId) {
        senderReplyToMessageId = senderMsgId;
      } else if (data.quotedMessagePrefix) {
        // Sender doesn't have the reply link either - use quoted fallback
        senderQuotedPrefix = data.quotedMessagePrefix;
      }
    }

    const senderMsg = await relaySenderSingleMessage(
      minimalCtx as any,
      reconstructedMessage,
      data.messageType,
      rankEmoji,
      data.senderAlias,
      data.repliedToAlias,
      senderReplyToMessageId,
      data.senderRole,
      data.senderIsWhitelisted,
      senderQuotedPrefix
    );

    if (senderMsg && senderMsg.message_id) {
      await storeMessageMapping(
        data.chatId, // sender's telegram_id
        senderMsg.message_id,
        data.dbMessageId,
        data.userId
      );
    }

    logger.info(
      `[WORKER] Successfully completed relay job ${job.id} for user ${data.userId}`
    );
  } catch (error) {
    logError(error as Error, {
      jobId: job.id,
      userId: data.userId,
      dbMessageId: data.dbMessageId,
    });

    // Log critical error to bot log topic for admin visibility
    await logCriticalError(
      `Worker failed to relay message from user ${data.userId} (${data.senderAlias})`,
      {
        jobId: job.id,
        userId: data.userId,
        userAlias: data.senderAlias,
        messageType: data.messageType,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("[WORKER] Failed to log relay error to botlog", { logErr });
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  }
}

/**
 * Reconstruct a Telegram message object from database data
 *
 * The worker doesn't have access to the original Telegram update,
 * so we create a minimal message object from the stored data.
 *
 * @param dbMessage - Database message record
 * @param messageType - Message type
 * @param caption - Message caption or text
 * @param fileData - File metadata (for media messages)
 * @returns Minimal message object compatible with relay functions
 */
function reconstructMessageFromDb(
  dbMessage: any,
  messageType: string,
  caption: string | undefined,
  fileData: any
): any {
  const baseMessage = {
    message_id: dbMessage.original_message_id,
    date: Math.floor(new Date(dbMessage.created_at).getTime() / 1000),
    chat: { id: 0, type: "private" }, // Placeholder, not used in relay
  };

  // Text message
  if (messageType === "text") {
    return {
      ...baseMessage,
      text: caption || "",
    };
  }

  // Media message - reconstruct from file_data
  const mediaMessage = {
    ...baseMessage,
    caption,
  };

  // Add media-specific fields based on type
  switch (messageType) {
    case "photo":
      return {
        ...mediaMessage,
        photo: fileData ? [fileData] : [],
      };
    case "video":
      return {
        ...mediaMessage,
        video: fileData || {},
      };
    case "document":
      return {
        ...mediaMessage,
        document: fileData || {},
      };
    case "audio":
      return {
        ...mediaMessage,
        audio: fileData || {},
      };
    case "voice":
      return {
        ...mediaMessage,
        voice: fileData || {},
      };
    case "animation":
      return {
        ...mediaMessage,
        animation: fileData || {},
      };
    case "sticker":
      return {
        ...mediaMessage,
        sticker: fileData || {},
      };
    case "video_note":
      return {
        ...mediaMessage,
        video_note: fileData || {},
      };
    default:
      logger.warn(`[WORKER] Unknown message type: ${messageType}`);
      return mediaMessage;
  }
}
