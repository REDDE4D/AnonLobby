/**
 * Media Group Processing Module
 *
 * Handles core processing logic for media groups including buffering,
 * assembly, validation, and coordination with quota and approval systems.
 */

import { BotContext } from "../../auth";
import { Message as TelegramMessage } from "grammy/types";
import { Api } from "grammy";
import { MessageType, User } from "../../../../types/database";
import {
  storeMessage,
  extractFileData,
  getMessageById,
} from "../../../services/mediaService";
import { getUserById } from "../../../services/user";
import {
  checkUserRateLimit,
  sendMessageRateLimited,
} from "../../../services/rateLimit";
import { logger, logError } from "../../../../utils/logger";
import { config } from "../../../../utils/config";
import { settingsManager } from "../../../../utils/settingsManager";
import { withTimeout, TimeoutError } from "../../../../utils/time";
import { parseRelayedMessageHeader } from "../../../../utils/messageFormatting";
import { getOriginalMessageId } from "../messageMapper";
import { updateUserQuota, checkUserMessagePermission } from "../quotaManager";
import { sendApprovalRequest } from "../approvalFlow";
import { enqueueMediaGroupRelayJob } from "../../../../queue";
import {
  mediaGroupBuffers,
  processingMediaGroups,
  mediaGroupLocks,
  lockTimestamps,
} from "./buffer";
import { relayMediaGroupToUsers } from "./relay";
import * as topicService from "../../../services/topicService";

/**
 * Helper to delete messages with batched error logging
 * Reduces log spam when many deletions fail
 */
async function deleteMessagesWithBatchedLogging(
  telegram: Api,
  chatId: number,
  messages: TelegramMessage[]
): Promise<void> {
  const results = await Promise.allSettled(
    messages.map((msg) =>
      telegram.deleteMessage(chatId, msg.message_id)
    )
  );

  // Count and batch log failures instead of individual logging
  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length > 0) {
    logger.warn(
      `[MEDIA_GROUP] Failed to delete ${failures.length}/${messages.length} messages`,
      {
        chatId,
        totalMessages: messages.length,
        failures: failures.length,
        // Only log first few errors to avoid spam
        sampleErrors: failures.slice(0, 3).map((r) => {
          if (r.status === "rejected") {
            return r.reason instanceof Error ? r.reason.message : String(r.reason);
          }
          return null;
        }),
      }
    );
  }
}

/**
 * Send or update progress message showing upload count
 * @returns message_id of the progress message, or undefined if failed
 */
async function sendOrUpdateProgressMessage(
  telegram: Api,
  chatId: number,
  itemCount: number,
  existingMessageId?: number
): Promise<number | undefined> {
  const progressText = `📤 Uploading media... (${itemCount} item${
    itemCount !== 1 ? "s" : ""
  })`;

  try {
    if (existingMessageId) {
      // Edit existing message
      await telegram.editMessageText(
        chatId,
        existingMessageId,
        progressText
      );
      return existingMessageId;
    } else {
      // Send new message
      const msg = await telegram.sendMessage(chatId, progressText);
      return msg.message_id;
    }
  } catch (error) {
    const err = error as any;

    // Handle "message is not modified" error (content is identical)
    if (
      err?.description?.includes("message is not modified") ||
      err?.description?.includes("not modified")
    ) {
      return existingMessageId;
    }

    // Handle "message to edit not found" error
    if (
      err?.description?.includes("message to edit not found") ||
      err?.description?.includes("message not found")
    ) {
      logger.warn(
        `Progress message ${existingMessageId} not found, sending new one`
      );
      try {
        const msg = await telegram.sendMessage(chatId, progressText);
        return msg.message_id;
      } catch (fallbackError) {
        logger.error("Failed to send fallback progress message", {
          fallbackError,
        });
        return undefined;
      }
    }

    logger.error("Failed to update progress message", { error, existingMessageId });
    return existingMessageId;
  }
}

/**
 * Send final "PROCESSING" message with job ID
 */
async function sendProcessingMessage(
  telegram: Api,
  chatId: number,
  itemCount: number,
  jobId?: string,
  progressMessageId?: number
): Promise<void> {
  const queueInfo = jobId ? `\nQueue: #${jobId}` : "";
  const mediaText = itemCount === 1 ? "Media" : `${itemCount} Media`;
  const finalText = `✅ ${mediaText} received - PROCESSING please wait${queueInfo}`;

  try {
    if (progressMessageId) {
      // Try to edit the existing progress message
      await telegram.editMessageText(
        chatId,
        progressMessageId,
        finalText
      );
    } else {
      // Send new message if no progress message exists
      await telegram.sendMessage(chatId, finalText);
    }
  } catch (error) {
    const err = error as any;
    // If edit fails, send a new message
    if (
      err?.description?.includes("message to edit not found") ||
      err?.description?.includes("message not found")
    ) {
      logger.warn("Progress message not found, sending new processing message");
      try {
        await telegram.sendMessage(chatId, finalText);
      } catch (fallbackError) {
        logger.error("Failed to send processing message", { fallbackError });
      }
    } else {
      logger.error("Failed to send processing message", { error });
    }
  }
}

/**
 * Handle media group item - buffer items and send as group
 */
export async function handleMediaGroupItem(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType,
  mediaGroupId: string
) {
  const user = ctx.dbUser!;

  // Wait for any existing lock on this media group to prevent race conditions
  const existingLock = mediaGroupLocks.get(mediaGroupId);
  if (existingLock) {
    await existingLock;
  }

  // Create a new lock for this operation
  let resolveLock: () => void;
  const lockPromise = new Promise<void>((resolve) => {
    resolveLock = resolve;
  });
  mediaGroupLocks.set(mediaGroupId, lockPromise);
  lockTimestamps.set(mediaGroupId, Date.now()); // Track creation time for cleanup

  try {
    // Check if this is a reply to another message
    let replyToMessageId: number | undefined = undefined;
    let repliedToAlias: string | undefined = undefined;
    // NOTE: quotedMessagePrefix not used for media groups - reply info is stored in DB messages
    // and handled through relayMediaGroupToRecipient function
    // let quotedMessagePrefix: string | undefined = undefined;

    // DEBUG: Log reply_to_message detection for media groups
    const hasReplyProperty = "reply_to_message" in msg;
    const replyValue = (msg as any).reply_to_message;
    logger.info(`[REPLY_DEBUG_MG] Checking for reply: hasProperty=${hasReplyProperty}, value=${replyValue ? 'present' : 'missing'}, msgId=${msg.message_id}, mediaGroupId=${mediaGroupId}`);
    if (replyValue) {
      logger.info(`[REPLY_DEBUG_MG] reply_to_message details: message_id=${replyValue.message_id}, from=${JSON.stringify(replyValue.from)}`);
    }

    if ("reply_to_message" in msg && msg.reply_to_message) {
      // Retry logic to handle race condition with batch storage
      // CHANGED: Match single message retry timing for consistency
      const maxRetries = 5; // Increased from 3
      const retryDelays = [200, 500, 1000, 2000, 3000]; // Total 6.7 seconds (was 800ms)
      let originalDbMessageId: number | undefined;

      for (let attempt = 0; attempt < maxRetries; attempt++) {
        originalDbMessageId = await getOriginalMessageId(
          user.telegram_id,
          msg.reply_to_message.message_id,
          user.id
        );

        if (originalDbMessageId) {
          break; // Found it!
        }

        if (attempt < maxRetries - 1) {
          // Wait before retry with exponential backoff
          await new Promise((resolve) =>
            setTimeout(resolve, retryDelays[attempt])
          );
          logger.debug(
            `[MEDIA_GROUP] Retry ${attempt + 1}/${maxRetries} for reply mapping lookup - user ${
              user.id
            } replying to telegram_msg_id ${msg.reply_to_message.message_id}`
          );
        }
      }

      if (originalDbMessageId) {
        // Found the mapping - fetch original message and sender
        const originalMessage = await getMessageById(originalDbMessageId);
        if (originalMessage) {
          const originalSender = await getUserById(
            originalMessage.sender_user_id
          );
          if (originalSender) {
            replyToMessageId = originalDbMessageId;
            repliedToAlias = originalSender.alias || undefined;
            // NOTE: Media groups don't need quotedMessagePrefix - reply info is in DB
          }
        }
      } else {
        // FALLBACK: Could not find reply mapping after retries
        logger.warn(
          `[MEDIA_GROUP] Reply mapping not found after ${maxRetries} retries, using quoted fallback ` +
            `for user ${user.id} replying to telegram_msg_id ${msg.reply_to_message.message_id}`
        );

        // Try to extract info from the reply_to_message directly
        const replyMsg = msg.reply_to_message;
        if ("text" in replyMsg || "caption" in replyMsg) {
          const content =
            ("text" in replyMsg ? replyMsg.text : replyMsg.caption) || "";

          // Parse the relayed message format to extract alias/rank
          const parsed = parseRelayedMessageHeader(content);

          // NOTE: Media groups don't use quotedMessagePrefix in relay
          // The retry logic above will help find the mapping in most cases

          logger.info(
            `[MEDIA_GROUP] Reply mapping not found - relay will proceed without reply link: alias=${parsed.alias}, emoji=${parsed.emoji}`
          );
        }
      }
    }

    // Resolve topic. For follow-up items in an album we INHERIT the topic decided
    // by the first accepted item — skipping the per-item rejection paths. Telegram
    // can deliver album items with inconsistent or missing message_thread_id, and
    // running the topic-not-recognized / general-thread checks per item caused
    // items 2..N to be silently dropped, leaving only the first image in the lobby.
    let lobbyTopicId: number | null = null;
    const existingBufferForTopic = mediaGroupBuffers.get(mediaGroupId);
    const inheritFromExistingBuffer =
      !!existingBufferForTopic &&
      existingBufferForTopic.userId === user.id &&
      !existingBufferForTopic.isProcessing;

    if (inheritFromExistingBuffer) {
      lobbyTopicId = existingBufferForTopic!.topicId ?? null;
    } else if (settingsManager.getTopicsEnabled()) {
      if (msg.message_thread_id) {
        const topic = await topicService.getTopicByThreadId(user.id, msg.message_thread_id);
        if (topic) {
          if (topic.is_closed) {
            await ctx.reply("This topic is currently closed.", {
              message_thread_id: msg.message_thread_id,
            });
            return;
          }
          lobbyTopicId = topic.id;
        }
      }

      if (!msg.message_thread_id) {
        const hasSyncedTopics = await topicService.userHasTopicMappings(user.id);
        if (hasSyncedTopics) {
          await ctx.reply(
            "Please send your message in a specific topic, not the General thread.\n\n" +
            "If you don't see any topics, contact an admin to resync your topics."
          );
          return;
        }
      }

      if (msg.message_thread_id && !lobbyTopicId) {
        const hasSyncedTopics = await topicService.userHasTopicMappings(user.id);
        if (hasSyncedTopics) {
          await ctx.reply(
            "This topic is not recognized. It may have been removed.\n" +
            "Please use one of the active topics.",
            { message_thread_id: msg.message_thread_id }
          );
          return;
        }
      }
    }

    // Store message in DB
    const fileData = extractFileData(msg);
    const caption = ("caption" in msg && msg.caption) || undefined;
    const dbMessage = await storeMessage(
      user.id,
      msg.message_id,
      messageType,
      caption,
      mediaGroupId,
      replyToMessageId,
      repliedToAlias,
      fileData,
      lobbyTopicId
    );

    // Get or create buffer for this media group
    let buffer = mediaGroupBuffers.get(mediaGroupId);

    if (!buffer) {
      // Create new buffer with telegram instance to avoid stale context
      buffer = {
        messages: [],
        messageType,
        userId: user.id,
        dbMessageIds: [],
        telegram: ctx.api as any,
        chatId: ctx.chat!.id,
        isProcessing: false,
        cancelled: false,
        itemCount: 0,
        progressMessageId: undefined,
        topicId: lobbyTopicId,
        timeout: setTimeout(() => {
          // Check cancellation flag to prevent memory leak from stale promise chains
          const currentBuffer = mediaGroupBuffers.get(mediaGroupId);
          if (!currentBuffer || currentBuffer.cancelled) {
            logger.debug(
              `[MEDIA_GROUP] Timeout callback cancelled for ${mediaGroupId}`
            );
            return;
          }

          // Wrap in try-catch to prevent unhandled promise rejections
          processMediaGroup(mediaGroupId).catch((error) => {
            logger.error(
              `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
              { error }
            );

            // Notify user about failure
            const failedBuffer = mediaGroupBuffers.get(mediaGroupId);
            if (failedBuffer && !failedBuffer.cancelled) {
              sendMessageRateLimited(
                failedBuffer.telegram as any,
                failedBuffer.chatId,
                "❌ Failed to process your media group. Please try sending again.",
                { parse_mode: "HTML" }
              ).catch((notifyError) =>
                logger.error(
                  "Failed to notify user about media group failure",
                  {
                    notifyError,
                  }
                )
              );
            }

            // Clean up buffer and processing flag on error
            mediaGroupBuffers.delete(mediaGroupId);
            processingMediaGroups.delete(mediaGroupId);
          });
        }, 3000), // 3 second timeout to handle large batches
      };
      mediaGroupBuffers.set(mediaGroupId, buffer);
      logger.info(
        `[MEDIA_GROUP] Created buffer for ${mediaGroupId} (user ${user.id})`
      );
    } else {
      // Validate media group ownership to prevent ID collision
      if (buffer.userId !== user.id) {
        logger.error(
          `[MEDIA_GROUP] Media group ID collision detected: ${mediaGroupId}`,
          {
            bufferUserId: buffer.userId,
            currentUserId: user.id,
            bufferUserAlias: user.alias,
          }
        );

        // Delete stale buffer and create new one
        mediaGroupBuffers.delete(mediaGroupId);

        // Create new buffer for current user
        buffer = {
          messages: [],
          messageType,
          userId: user.id,
          dbMessageIds: [],
          telegram: ctx.api as any,
          chatId: ctx.chat!.id,
          isProcessing: false,
          cancelled: false,
          itemCount: 0,
          progressMessageId: undefined,
          topicId: lobbyTopicId,
          timeout: setTimeout(() => {
            // Check cancellation flag to prevent memory leak from stale promise chains
            const currentBuffer = mediaGroupBuffers.get(mediaGroupId);
            if (!currentBuffer || currentBuffer.cancelled) {
              logger.debug(
                `[MEDIA_GROUP] Timeout callback cancelled for ${mediaGroupId}`
              );
              return;
            }

            processMediaGroup(mediaGroupId).catch((error) => {
              logger.error(
                `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
                { error }
              );

              // Notify user about failure
              const failedBuffer = mediaGroupBuffers.get(mediaGroupId);
              if (failedBuffer && !failedBuffer.cancelled) {
                sendMessageRateLimited(
                  failedBuffer.telegram as any,
                  failedBuffer.chatId,
                  "❌ Failed to process your media group. Please try sending again.",
                  { parse_mode: "HTML" }
                ).catch((notifyError) =>
                  logger.error(
                    "Failed to notify user about media group failure",
                    { notifyError }
                  )
                );
              }

              mediaGroupBuffers.delete(mediaGroupId);
              processingMediaGroups.delete(mediaGroupId);
            });
          }, 3000),
        };
        mediaGroupBuffers.set(mediaGroupId, buffer);
        logger.info(
          `[MEDIA_GROUP] Created new buffer after collision for ${mediaGroupId} (user ${user.id})`
        );
      } else {
        // Only update timeout if not already processing
        if (!buffer.isProcessing) {
          clearTimeout(buffer.timeout);
          buffer.cancelled = false; // Reset cancellation flag for new timeout
          buffer.timeout = setTimeout(() => {
            // Check cancellation flag to prevent memory leak from stale promise chains
            const currentBuffer = mediaGroupBuffers.get(mediaGroupId);
            if (!currentBuffer || currentBuffer.cancelled) {
              logger.debug(
                `[MEDIA_GROUP] Timeout callback cancelled for ${mediaGroupId}`
              );
              return;
            }

            // Wrap in try-catch to prevent unhandled promise rejections
            processMediaGroup(mediaGroupId).catch((error) => {
              logger.error(
                `[MEDIA_GROUP] Error processing media group ${mediaGroupId}`,
                { error }
              );

              // Notify user about failure
              const failedBuffer = mediaGroupBuffers.get(mediaGroupId);
              if (failedBuffer && !failedBuffer.cancelled) {
                sendMessageRateLimited(
                  failedBuffer.telegram as any,
                  failedBuffer.chatId,
                  "❌ Failed to process your media group. Please try sending again.",
                  { parse_mode: "HTML" }
                ).catch((notifyError) =>
                  logger.error(
                    "Failed to notify user about media group failure",
                    { notifyError }
                  )
                );
              }

              // Clean up buffer and processing flag on error
              mediaGroupBuffers.delete(mediaGroupId);
              processingMediaGroups.delete(mediaGroupId);
            });
          }, 3000); // 3 second timeout to handle large batches
        } else {
          logger.debug(
            `[MEDIA_GROUP] Buffer ${mediaGroupId} is already processing, not resetting timeout`
          );
        }
      }
    }

    // Check media group size limit BEFORE adding to buffer
    const maxSize = config.maxMediaGroupSize;
    if (buffer!.messages.length >= maxSize) {
      await sendMessageRateLimited(
        ctx.api,
        ctx.chat!.id,
        `⚠️ <b>Media Group Too Large</b>\n\n` +
          `This media group has reached the maximum size of ${maxSize} items. ` +
          `Additional items will be rejected. Please send media in smaller batches.`,
        { parse_mode: "HTML" }
      );
      logger.warn(
        `[MEDIA_GROUP] Group ${mediaGroupId} exceeded size limit (${
          buffer!.messages.length
        }/${maxSize}), rejecting item`
      );
      return;
    }

    // Check rate limit for EACH media item being buffered
    const rateLimitCheck = checkUserRateLimit(user.id);
    if (!rateLimitCheck.allowed) {
      let message = `⚠️ <b>Rate Limit Exceeded</b>\n\n${rateLimitCheck.reason}`;

      // Add block expiry information if auto-blocked
      if (rateLimitCheck.autoBlocked && rateLimitCheck.blockExpiresAt) {
        const timeRemaining =
          rateLimitCheck.blockExpiresAt.getTime() - Date.now();
        const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));
        message += `\n\n<i>Your messages will automatically be unblocked in ${minutesRemaining} minute${
          minutesRemaining !== 1 ? "s" : ""
        }.</i>`;
      }

      await sendMessageRateLimited(ctx.api, ctx.chat!.id, message, {
        parse_mode: "HTML",
      });
      logger.warn(
        `[MEDIA_GROUP] Rate limit exceeded for user ${user.id} while buffering media group item`
      );
      return;
    }

    // Add to buffer
    buffer!.messages.push(msg);
    buffer!.dbMessageIds.push(dbMessage.id);

    logger.info(
      `[MEDIA_GROUP] Buffered message ${msg.message_id} for ${mediaGroupId} (${
        buffer!.messages.length
      } items)`
    );

    // Update or send progress message showing item count
    buffer!.itemCount = buffer!.messages.length;
    const updatedMessageId = await sendOrUpdateProgressMessage(
      ctx.api as any,
      ctx.chat!.id,
      buffer!.itemCount,
      buffer!.progressMessageId
    );

    // Store the message ID for future updates
    if (updatedMessageId) {
      buffer!.progressMessageId = updatedMessageId;
    }

    logger.debug(
      `[MEDIA_GROUP] Updated progress: ${buffer!.itemCount} items for ${mediaGroupId}`
    );
  } finally {
    // Always release the lock
    resolveLock!();
    mediaGroupLocks.delete(mediaGroupId);
    lockTimestamps.delete(mediaGroupId); // Clean up timestamp tracking
  }
}

/**
 * Process a complete media group after timeout with timeout protection
 */
export async function processMediaGroup(mediaGroupId: string) {
  const buffer = mediaGroupBuffers.get(mediaGroupId);

  if (!buffer) {
    logger.warn(`[MEDIA_GROUP] Buffer not found for ${mediaGroupId}`);
    return;
  }

  // Rate limiting is now checked per-item during buffering (see handleMediaGroupItem)
  // No need to check again here

  // CHANGED: Make media group check atomic with verification
  // Check if already processing (race condition protection)
  if (buffer.isProcessing || processingMediaGroups.has(mediaGroupId)) {
    logger.warn(
      `[MEDIA_GROUP] Already processing ${mediaGroupId}, skipping duplicate`
    );
    return;
  }

  // Double-check after first check (paranoid verification)
  if (processingMediaGroups.has(mediaGroupId)) {
    logger.warn(`[MEDIA_GROUP] Race detected for ${mediaGroupId}, skipping`);
    return;
  }

  // Mark as processing atomically
  buffer.isProcessing = true;
  processingMediaGroups.add(mediaGroupId);

  // Verify after set (paranoid verification)
  if (!processingMediaGroups.has(mediaGroupId)) {
    logger.error(
      `[MEDIA_GROUP] Race condition: media group not in set after add for ${mediaGroupId}`
    );
    buffer.isProcessing = false;
    return;
  }

  // Remove from buffers
  mediaGroupBuffers.delete(mediaGroupId);

  const { messages, messageType, userId, dbMessageIds, telegram, chatId, topicId } =
    buffer;

  // Fetch fresh user data from DB instead of using stale ctx
  const user = await getUserById(userId);
  if (!user) {
    logger.error(
      `[MEDIA_GROUP] User ${userId} not found when processing media group ${mediaGroupId}`
    );
    return;
  }

  logger.info(
    `[MEDIA_GROUP] Processing ${messages.length} items for ${mediaGroupId}`
  );

  try {
    // Wrap the entire processing logic with timeout protection (120 seconds)
    await withTimeout(
      processMediaGroupInternal({
        messages,
        messageType,
        userId,
        user,
        dbMessageIds,
        telegram,
        chatId,
        mediaGroupId,
        itemCount: buffer.itemCount,
        progressMessageId: buffer.progressMessageId,
        topicId,
      }),
      120000, // 2 minute timeout
      `Media group processing timed out for ${mediaGroupId}`
    );
  } catch (error) {
    if (error instanceof TimeoutError) {
      logger.error(
        `[MEDIA_GROUP] Timeout processing media group ${mediaGroupId}`,
        { error: error.message, userId, messageCount: messages.length }
      );
      // Notify user about timeout
      try {
        await sendMessageRateLimited(
          telegram as any,
          chatId,
          "⚠️ <b>Processing Timeout</b>\n\n" +
            "Your media group took too long to process. Please try again with fewer items or contact support.",
          { parse_mode: "HTML" }
        );
      } catch (e) {
        logger.error("Failed to send timeout notification", { error: e });
      }
    } else {
      logError(error as Error, { userId, mediaGroupId });
    }
  } finally {
    // Always clean up processing flag
    processingMediaGroups.delete(mediaGroupId);
  }
}

/**
 * Internal media group processing logic (separated for timeout wrapping)
 */
interface MediaGroupProcessParams {
  messages: TelegramMessage[];
  messageType: MessageType;
  userId: number;
  user: User;
  dbMessageIds: number[];
  telegram: Api;
  chatId: number;
  mediaGroupId: string;
  itemCount: number;
  progressMessageId?: number;
  topicId?: number | null;
}

async function processMediaGroupInternal(params: MediaGroupProcessParams) {
  const {
    messages, messageType, userId, user, dbMessageIds,
    telegram, chatId, mediaGroupId, itemCount, progressMessageId, topicId,
  } = params;
  try {
    // Create minimal context object for functions that need it
    const minimalCtx = {
      api: telegram,
      chat: { id: chatId },
      dbUser: user, // Add dbUser property that quotaManager requires
      reply: async (text: string, extra?: Record<string, unknown>) => {
        return await sendMessageRateLimited(
          telegram,
          chatId,
          text,
          extra
        );
      },
      deleteMessage: async (messageId: number) => {
        return await telegram.deleteMessage(chatId, messageId);
      },
    } as any as BotContext;

    // Update quotas
    const currentInitialCount = user.initial_media_count;
    const quotaResult = await updateUserQuota(
      minimalCtx,
      userId,
      messageType,
      currentInitialCount,
      messages.length
    );

    // Handle initial quota collection BEFORE deleting messages
    if (!quotaResult.shouldContinue) {
      // Delete original messages with batched error logging
      await deleteMessagesWithBatchedLogging(telegram as any, chatId, messages);

      if (quotaResult.rejectionReason) {
        // Media type was rejected during initial collection
        await sendMessageRateLimited(
          telegram as any,
          chatId,
          quotaResult.rejectionReason,
          { parse_mode: "HTML" }
        );
      } else if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
        await sendApprovalRequest(
          minimalCtx,
          user,
          quotaResult.allInitialMediaIds
        );
      } else if (quotaResult.newCount !== undefined) {
        await sendMessageRateLimited(
          telegram as any,
          chatId,
          `📸 Media ${
            quotaResult.newCount
          }/${settingsManager.getInitialMediaRequirement()} collected.\n` +
            `Send ${
              settingsManager.getInitialMediaRequirement() -
              quotaResult.newCount
            } more to complete initial requirement.`,
          { parse_mode: "HTML" }
        );
      }
      return;
    }

    // Check permissions BEFORE deleting messages
    const permissionError = await checkUserMessagePermission(userId);
    if (permissionError) {
      // Delete original messages with batched error logging
      await deleteMessagesWithBatchedLogging(telegram as any, chatId, messages);

      await sendMessageRateLimited(telegram as any, chatId, permissionError.message, {
        parse_mode: "HTML",
        ...(permissionError.replyMarkup && { reply_markup: permissionError.replyMarkup }),
      });
      return;
    }

    // Delete original messages after all checks pass with batched error logging
    await deleteMessagesWithBatchedLogging(telegram as any, chatId, messages);

    // FEATURE FLAG: Queue-based relay (if enabled)
    if (config.queueEnabled) {
      logger.info(
        `[QUEUE] Enqueueing media group relay job for user ${userId}, media group ${mediaGroupId} (${messages.length} items)`
      );

      try {
        // Generate deduplication key for media group
        // Format: media_group_id__user_id (media group-level dedup)
        // NOTE: Using __ instead of : because BullMQ doesn't allow colons in job IDs
        const dedupKey = `${mediaGroupId}__${userId}`;
        logger.info(
          `[RELAY] Generated media group dedup key: ${dedupKey} (userId: ${userId}, items: ${dbMessageIds.length})`
        );

        // Enqueue media group relay job
        const enqueueResult = await enqueueMediaGroupRelayJob({
          userId,
          chatId,
          mediaGroupId,
          messageIds: dbMessageIds,
          senderAlias: user.alias!,
          senderRoleId: user.role_id,
          senderIsWhitelisted: user.is_whitelisted,
          senderReputation: user.reputation,
          topicId: topicId,
          createdAt: Date.now(),
          dedupKey, // Add dedup key for Redis locking and job ID
        });

        if (!enqueueResult.success) {
          // Rate limit exceeded
          if (enqueueResult.rateLimit && !enqueueResult.rateLimit.allowed) {
            await sendMessageRateLimited(
              telegram as any,
              chatId,
              `⚠️ <b>Slow Down</b>\n\n${enqueueResult.rateLimit.reason}`,
              { parse_mode: "HTML" }
            );
            return;
          }

          // Other enqueue error
          throw new Error(
            enqueueResult.error || "Failed to enqueue media group relay job"
          );
        }

        logger.info(
          `[QUEUE] Successfully enqueued media group job ${enqueueResult.jobId} for user ${userId}`
        );

        // Show processing message with queue ID
        await sendProcessingMessage(
          telegram as any,
          chatId,
          itemCount,
          enqueueResult.jobId,
          progressMessageId
        );

        // Done - relay will happen in background via worker
        return;
      } catch (error) {
        logger.error(
          `[QUEUE] Failed to enqueue media group relay job for user ${userId}:`,
          error
        );

        // Fall back to direct relay on queue failure
        logger.warn(
          `[QUEUE] Falling back to direct relay for user ${userId} due to queue error`
        );
        // Continue to legacy relay logic below
      }
    }

    // LEGACY: Direct relay (if queue disabled or queue failed)
    // Show processing message without queue ID
    await sendProcessingMessage(
      telegram as any,
      chatId,
      itemCount,
      undefined, // No job ID in legacy mode
      progressMessageId
    );

    // Recover reply target (if any) from the first stored DB message — the
    // buffer path doesn't carry this through, so we read it back from the row
    // populated in handleMediaGroupItem.
    const firstStored = dbMessageIds[0]
      ? await getMessageById(dbMessageIds[0])
      : null;
    const replyToMessageId = firstStored?.reply_to_message_id ?? undefined;

    await relayMediaGroupToUsers(
      minimalCtx,
      messages,
      messageType,
      user,
      dbMessageIds,
      telegram,
      chatId,
      mediaGroupId,
      topicId,
      replyToMessageId
    );
  } catch (error) {
    logError(error as Error, { userId, mediaGroupId });
  }
}
