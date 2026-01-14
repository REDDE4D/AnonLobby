/**
 * Media Group Relay Module
 *
 * Handles relay orchestration for media groups including recipient filtering,
 * batching, message mapping, and delivery coordination.
 */

import { BotContext } from "../../auth";
import { Message as TelegramMessage, Telegram } from "telegraf/types";
import { MessageType, User } from "../../../../types/database";
import { getMessageById } from "../../../services/mediaService";
import { getUserById, getRecipientsForRelay } from "../../../services/user";
import { getRankEmoji } from "../../../services/rankService";
import { sendMessageRateLimited } from "../../../services/rateLimit";
import { logger } from "../../../../utils/logger";
import { withTimeout } from "../../../../utils/time";
import {
  getOriginalMessageId,
  getRelayedMessageId,
  getRelayedMessageIdsBatch,
  storeMessageMappingBatch,
} from "../messageMapper";
import { relayMediaGroupToRecipient } from "../mediaHandler/index";
import {
  processBatched,
  RELAY_BATCH_SIZE,
  PARALLEL_BATCHES,
} from "../relayOrchestrator";
import {
  removeDeactivatedUsers,
  countDeactivatedRelays,
  markUserAsBlockedImmediate,
} from "../deactivatedUserHandler";
import { getBlockedUsersFromList } from "../../../../utils/blockedUsersCache";

/**
 * Relay media group to all recipients
 * Handles batching, message mapping, and deactivated user cleanup
 */
export async function relayMediaGroupToUsers(
  minimalCtx: BotContext,
  messages: TelegramMessage[],
  messageType: MessageType,
  user: User,
  dbMessageIds: number[],
  telegram: Telegram,
  chatId: number,
  mediaGroupId: string
) {
  // Get recipients and relay
  let recipients = await getRecipientsForRelay(user.id);

  // Filter out users who are already marked as blocked in Redis cache
  // This prevents race conditions where multiple concurrent operations try to send to blocked users
  if (recipients.length > 0) {
    const blockedUserIds = await getBlockedUsersFromList(
      recipients.map((r) => r.telegram_id)
    );
    if (blockedUserIds.size > 0) {
      const originalCount = recipients.length;
      recipients = recipients.filter(
        (r) => !blockedUserIds.has(r.telegram_id)
      );
      logger.info(
        `[MEDIA_GROUP] Filtered ${blockedUserIds.size} blocked users from recipient list ` +
          `(${originalCount} → ${recipients.length})`
      );
    }
  }

  const rankEmoji = getRankEmoji(user.reputation);

  // For very large audiences, send immediate acknowledgment
  let statusMessageId: number | undefined = undefined;
  if (recipients.length > 200) {
    try {
      const statusMsg = await sendMessageRateLimited(
        telegram as any,
        chatId,
        `📤 <b>Sending to ${recipients.length} users...</b>\n\nThis may take a moment.`,
        { parse_mode: "HTML" }
      );
      if (statusMsg && "message_id" in statusMsg) {
        statusMessageId = statusMsg.message_id;
      }
    } catch (e) {
      // Ignore if acknowledgment fails
    }
  }

  // Get reply info from first message
  let repliedToAlias: string | undefined = undefined;
  const firstMsg = messages[0];
  if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
    const originalDbMessageId = await getOriginalMessageId(
      user.telegram_id,
      firstMsg.reply_to_message.message_id,
      user.id
    );
    if (originalDbMessageId) {
      const originalMessage = await getMessageById(originalDbMessageId);
      if (originalMessage) {
        const originalSender = await getUserById(
          originalMessage.sender_user_id
        );
        if (originalSender) {
          repliedToAlias = originalSender.alias || undefined;
        }
      }
    }
  }

  // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
  let replyMessageIdMap = new Map<number, number>();
  let originalReplyDbMessageId: number | undefined = undefined;
  if (repliedToAlias) {
    const firstMsg = messages[0];
    if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
      originalReplyDbMessageId = await getOriginalMessageId(
        user.telegram_id,
        firstMsg.reply_to_message.message_id,
        user.id
      );
      if (originalReplyDbMessageId) {
        replyMessageIdMap = await getRelayedMessageIdsBatch(
          originalReplyDbMessageId,
          recipients.map((r) => r.id)
        );

        const missingCount = recipients.length - replyMessageIdMap.size;
        if (missingCount > 0) {
          logger.warn(
            `[MEDIA_GROUP] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
              `they may not have received the original message (user ${user.id} replying to message ${originalReplyDbMessageId}, media group ${mediaGroupId})`
          );
        } else {
          logger.debug(
            `[MEDIA_GROUP] Batch fetched ${replyMessageIdMap.size} reply message IDs for ${recipients.length} recipients`
          );
        }
      }
    }
  }

  // Relay to all recipients as media group using batched processing
  let failedRelays = 0;
  const startTime = Date.now();

  logger.info(
    `[MEDIA_GROUP] Starting relay to ${recipients.length} recipients for media group ${mediaGroupId}`
  );

  // Wrap relay operations with timeout protection (3 minutes)
  // Track deactivated users for removal
  const deactivatedUserTelegramIds: number[] = [];
  // CHANGED: Accumulate mappings for progressive storage
  const allMappings: any[] = [];
  const chunkSize = 50;

  const relayResults = await withTimeout(
    processBatched(
      recipients,
      RELAY_BATCH_SIZE,
      async (recipient) => {
        try {
          // Use pre-fetched reply message ID from batch query
          const recipientReplyToMessageId = originalReplyDbMessageId
            ? replyMessageIdMap.get(recipient.id)
            : undefined;

          // Log when a recipient is missing the reply link
          if (originalReplyDbMessageId && !recipientReplyToMessageId) {
            logger.debug(
              `[MEDIA_GROUP] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${originalReplyDbMessageId}`
            );
          }

          const relayResult = await relayMediaGroupToRecipient(
            minimalCtx,
            recipient.telegram_id,
            messages as any,
            messageType,
            rankEmoji,
            user.alias!,
            1, // album number (simplified)
            repliedToAlias,
            recipientReplyToMessageId,
            undefined, // use default retries
            user.role,
            user.reputation,
            dbMessageIds // Pass message IDs for rating buttons
          );

          // Check if user is deactivated/blocked
          if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
            // Mark as blocked in Redis IMMEDIATELY so other concurrent operations skip this user
            await markUserAsBlockedImmediate(relayResult.recipientTelegramId);
            deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
            return { success: false, isDeactivated: true };
          }

          const relayedMessages = relayResult.message;
          if (
            relayedMessages &&
            Array.isArray(relayedMessages) &&
            relayedMessages.length > 0
          ) {
            // Collect mappings for progressive batch insert
            for (
              let i = 0;
              i < relayedMessages.length && i < dbMessageIds.length;
              i++
            ) {
              // Validate message_id before storing to prevent null constraint violation
              if (relayedMessages[i]?.message_id) {
                allMappings.push({
                  recipientTelegramId: recipient.telegram_id,
                  relayedMessageId: relayedMessages[i].message_id,
                  originalMessageDbId: dbMessageIds[i],
                  recipientUserId: recipient.id,
                });

                // CHANGED: Store in chunks to make mappings available sooner
                if (allMappings.length >= chunkSize) {
                  await storeMessageMappingBatch(allMappings);
                  logger.debug(
                    `Progressively stored ${allMappings.length} media group mappings`
                  );
                  allMappings.length = 0; // Clear array
                }
              } else {
                logger.warn(
                  `[MEDIA_GROUP] Skipping message mapping - invalid message_id`,
                  {
                    recipientId: recipient.id,
                    index: i,
                    relayedMessage: relayedMessages[i],
                  }
                );
              }
            }

            // Store button message mapping if present (will be last item in array)
            // Button message is mapped to first DB message ID (represents the album)
            if (relayedMessages.length > dbMessageIds.length) {
              const buttonMessage = relayedMessages[relayedMessages.length - 1];
              if (buttonMessage?.message_id) {
                allMappings.push({
                  recipientTelegramId: recipient.telegram_id,
                  relayedMessageId: buttonMessage.message_id,
                  originalMessageDbId: dbMessageIds[0], // Map to first message (album)
                  recipientUserId: recipient.id,
                });
                logger.debug(
                  `[MEDIA_GROUP] Stored button message mapping for album`,
                  {
                    recipientId: recipient.id,
                    buttonMessageId: buttonMessage.message_id,
                    albumMessageId: dbMessageIds[0],
                  }
                );
              }
            }

            return { success: true, isDeactivated: false };
          } else {
            return { success: false, isDeactivated: false };
          }
        } catch (error) {
          logger.error("Failed to relay media group to recipient", {
            recipientId: recipient.id,
            error,
          });
          return { success: false, isDeactivated: false };
        }
      },
      (batchNum, totalBatches) => {
        // Log progress for large relays
        if (totalBatches > 5) {
          logger.info(
            `[MEDIA_GROUP] Progress: batch ${batchNum}/${totalBatches} completed for media group ${mediaGroupId}`
          );
        }
      },
      PARALLEL_BATCHES
    ),
    180000, // 3 minute timeout
    `Media group relay to recipients timed out for ${mediaGroupId}`
  );

  // CHANGED: Store remaining mappings after processing completes
  if (allMappings.length > 0) {
    await storeMessageMappingBatch(allMappings);
    logger.debug(
      `Stored ${allMappings.length} remaining media group mappings after relay`
    );
  }

  // Separate deactivated users from actual failures
  const deactivatedRelays = countDeactivatedRelays(relayResults as any);

  // Only count non-deactivated failures as actual failures
  // Note: Most "failures" are temporary network/API issues that don't need user notification
  failedRelays = relayResults.filter(
    (r) =>
      r.status === "rejected" ||
      (r.status === "fulfilled" && !r.value.success && !r.value.isDeactivated)
  ).length;

  // Remove deactivated users from database
  await removeDeactivatedUsers(deactivatedUserTelegramIds);

  const duration = Date.now() - startTime;
  logger.info(
    `[MEDIA_GROUP] Completed relay to ${recipients.length} recipients in ${duration}ms (${failedRelays} failed, ${deactivatedRelays} deactivated) for media group ${mediaGroupId}`
  );

  // Delete status message if it was sent
  if (statusMessageId) {
    try {
      await (telegram as any).deleteMessage(chatId, statusMessageId);
    } catch (e) {
      // Ignore deletion errors
    }
  }

  // Relay back to sender
  let senderReplyToMessageId: number | undefined = undefined;
  if (repliedToAlias) {
    const firstMsg = messages[0];
    if ("reply_to_message" in firstMsg && firstMsg.reply_to_message) {
      const originalDbMessageId = await getOriginalMessageId(
        user.telegram_id,
        firstMsg.reply_to_message.message_id,
        user.id
      );
      if (originalDbMessageId) {
        const relayedMsgId = await getRelayedMessageId(
          originalDbMessageId,
          user.id
        );
        if (relayedMsgId) {
          senderReplyToMessageId = relayedMsgId;
        }
      }
    }
  }

  const senderResult = await relayMediaGroupToRecipient(
    minimalCtx,
    user.telegram_id,
    messages as any,
    messageType,
    rankEmoji,
    user.alias!,
    1,
    repliedToAlias,
    senderReplyToMessageId,
    undefined, // use default retries
    user.role,
    user.reputation,
    dbMessageIds // Pass message IDs for rating buttons
  );

  const senderMessages = senderResult.message;
  if (
    senderMessages &&
    Array.isArray(senderMessages) &&
    senderMessages.length > 0
  ) {
    // Collect sender mappings for batch insert
    const senderMappings = [];
    for (
      let i = 0;
      i < senderMessages.length && i < dbMessageIds.length;
      i++
    ) {
      // Validate message_id before storing to prevent null constraint violation
      if (senderMessages[i]?.message_id) {
        senderMappings.push({
          recipientTelegramId: user.telegram_id,
          relayedMessageId: senderMessages[i].message_id,
          originalMessageDbId: dbMessageIds[i],
          recipientUserId: user.id,
        });
      } else {
        logger.warn(
          `[MEDIA_GROUP] Skipping sender message mapping - invalid message_id`,
          {
            userId: user.id,
            index: i,
            senderMessage: senderMessages[i],
          }
        );
      }
    }

    // Store button message mapping if present (will be last item in array)
    // Button message is mapped to first DB message ID (represents the album)
    if (senderMessages.length > dbMessageIds.length) {
      const buttonMessage = senderMessages[senderMessages.length - 1];
      if (buttonMessage?.message_id) {
        senderMappings.push({
          recipientTelegramId: user.telegram_id,
          relayedMessageId: buttonMessage.message_id,
          originalMessageDbId: dbMessageIds[0], // Map to first message (album)
          recipientUserId: user.id,
        });
        logger.debug(
          `[MEDIA_GROUP] Stored sender button message mapping for album`,
          {
            userId: user.id,
            buttonMessageId: buttonMessage.message_id,
            albumMessageId: dbMessageIds[0],
          }
        );
      }
    }

    // Batch store all sender mappings
    if (senderMappings.length > 0) {
      await storeMessageMappingBatch(senderMappings);
    }
  }

  // Confirmation already sent as each item was received

  // Only notify about significant failures (more than 5% of recipients)
  // Most failures are temporary network/API issues that resolve themselves
  // Deactivated users are automatically removed and don't count
  const activeRecipientCount = recipients.length - deactivatedRelays;
  const failureRate =
    activeRecipientCount > 0 ? failedRelays / activeRecipientCount : 0;

  if (failedRelays > 0 && (failedRelays >= 10 || failureRate > 0.05)) {
    await sendMessageRateLimited(
      telegram as any,
      chatId,
      `⚠️ <b>Some Delivery Issues</b>\n\nYour message was sent to ${
        recipients.length - failedRelays - deactivatedRelays
      }/${activeRecipientCount} active recipients. ${failedRelays} delivery(ies) had issues (likely temporary). This has been logged for review.`,
      { parse_mode: "HTML" }
    );
  }
}
