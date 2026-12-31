// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
import { logger, logError, logAlbumEvent } from "../../../../utils/logger";
import { config } from "../../../../utils/config";
import * as dynamicSettings from "../../../../utils/dynamicSettings";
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
  MediaGroupBuffer,
} from "./buffer";
import { relayMediaGroupToUsers } from "./relay";
import { maybeEnqueueFederationFanout } from "../../../services/syncedRelay/fanoutEnqueue";
import * as topicService from "../../../services/topicService";
import { validateMessage } from "../../../services/contentValidationService";
import { LRUCache } from "../../../../utils/lruCache";
import { isSyncedRelayEnabled } from "../../../services/federationService";
import { broadcastControl } from "../../../services/syncedRelay/controlBus";
import { computeDenyKey } from "../../../services/syncedRelay/denyCache";
import { deleteRelayProgressMessage } from "../../../../utils/relayProgress";
import {
  deleteMessagesWithBatchedLogging,
  sendOrUpdateProgressMessage,
  sendProcessingMessage,
} from "./progressMessages";

/**
 * Tracks media groups that already had one item fail content validation.
 * Used to drop all subsequent items in the same album silently so the user
 * sees exactly one rejection message instead of one per item, and to prevent
 * a partial album from being relayed with holes.
 *
 * Key: mediaGroupId, Value: rejection reason (kept for diagnostics)
 * TTL: 10 minutes — albums never span this long; the LRU just bounds memory.
 */
const rejectedMediaGroups = new LRUCache<string, string>({
  maxSize: 500,
  ttlMs: 10 * 60 * 1000,
});
rejectedMediaGroups.startAutoCleanup(60 * 1000);

/**
 * Arm the album debounce timeout for a media group.
 *
 * Telegram delivers album items as separate updates with no "last item" signal,
 * so each incoming item clears and re-arms this timeout; the callback fires ~3s
 * after the LAST item arrives, letting a multi-item album relay as one group
 * instead of N orphaned singles. The callback bails if the live buffer was
 * cancelled (set on delete/evict) to avoid stale promise chains, then hands off
 * to processMediaGroup with error handling + user notification on failure.
 */
function armMediaGroupTimeout(mediaGroupId: string): NodeJS.Timeout {
  return setTimeout(() => {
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
          logger.error("Failed to notify user about media group failure", {
            notifyError,
          })
        );
      }

      // Clean up buffer and processing flag on error
      mediaGroupBuffers.delete(mediaGroupId);
      processingMediaGroups.delete(mediaGroupId);
    });
  }, 3000); // 3 second timeout to handle large batches
}

/**
 * Create a fresh media-group buffer entry with its debounce timeout armed.
 *
 * Builds the full buffer object for the first item of a new album (or the first
 * item after a media-group-ID collision discarded the old buffer). The buffer
 * accumulates messages/dbMessageIds; the armed timeout (see armMediaGroupTimeout)
 * fires ~3s after the last item to process the group.
 */
function createMediaGroupBuffer(
  mediaGroupId: string,
  ctx: BotContext,
  messageType: MessageType,
  userId: number,
  topicId: number | null
): MediaGroupBuffer {
  return {
    messages: [],
    messageType,
    userId,
    dbMessageIds: [],
    telegram: ctx.api as any,
    chatId: ctx.chat!.id,
    isProcessing: false,
    cancelled: false,
    itemCount: 0,
    progressMessageId: undefined,
    topicId,
    timeout: armMediaGroupTimeout(mediaGroupId),
  };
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
    // Atomic content validation for the album as a whole.
    // The relay middleware skips validateMessage for media-group items because
    // running it per-item caused partial albums: one item failed (e.g. oversize
    // file, spam caption) while its siblings buffered and relayed without it.
    // We validate here under the per-mediaGroupId lock and poison the whole
    // album on first failure — subsequent items silently drop, and any items
    // already buffered are discarded.
    if (!(ctx as any).state?.federated) {
      if (rejectedMediaGroups.has(mediaGroupId)) {
        // Album already poisoned — drop the user's original silently and exit.
        logAlbumEvent("drop:already-poisoned", {
          mgid: mediaGroupId,
          msgId: msg.message_id,
          userId: user.id,
          reason: rejectedMediaGroups.get(mediaGroupId),
        });
        try {
          await ctx.api.deleteMessage(ctx.chat!.id, msg.message_id);
        } catch {
          // Best-effort: user may have already deleted it.
        }
        return;
      }

      const validationResult = validateMessage(msg as any);
      if (!validationResult.isValid) {
        const bufferAtRejection = mediaGroupBuffers.get(mediaGroupId);
        logAlbumEvent("rejected", {
          mgid: mediaGroupId,
          msgId: msg.message_id,
          userId: user.id,
          alias: user.alias,
          reason: validationResult.reason,
          severity: validationResult.severity,
          isSpam: validationResult.isSpam ?? false,
          alreadyBuffered: bufferAtRejection?.messages.length ?? 0,
          messageType,
          hasCaption: !!("caption" in msg && (msg as any).caption),
        });
        logger.warn("Media group item failed content validation", {
          userId: user.id,
          alias: user.alias,
          mediaGroupId,
          reason: validationResult.reason,
          severity: validationResult.severity,
        });

        rejectedMediaGroups.set(mediaGroupId, validationResult.reason ?? "rejected");

        // Federated spam-deny broadcast — same trigger as single-message path.
        if (validationResult.isSpam && isSyncedRelayEnabled()) {
          const content: string =
            (msg as any).text ?? (msg as any).caption ?? "";
          if (content) {
            const denyKey = computeDenyKey(user.telegram_id, content);
            void broadcastControl({ kind: "deny.spam", denyKey, ttl: 60_000 });
          }
        }

        // Tear down any items that already buffered for this album so we don't
        // relay a partial group. Delete their original Telegram messages too,
        // since we never reached the buffer's own delete pass.
        const buffer = mediaGroupBuffers.get(mediaGroupId);
        if (buffer && buffer.userId === user.id && !buffer.isProcessing) {
          clearTimeout(buffer.timeout);
          buffer.cancelled = true;
          mediaGroupBuffers.delete(mediaGroupId);

          if (buffer.messages.length > 0) {
            await deleteMessagesWithBatchedLogging(
              ctx.api as any,
              ctx.chat!.id,
              buffer.messages
            );
          }
          if (buffer.progressMessageId) {
            try {
              await ctx.api.deleteMessage(ctx.chat!.id, buffer.progressMessageId);
            } catch {
              // Best-effort: progress message may already be gone.
            }
          }
        }

        // Delete this item's original message too.
        try {
          await ctx.api.deleteMessage(ctx.chat!.id, msg.message_id);
        } catch {
          // Best-effort.
        }

        await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
          `⚠️ <b>Album Rejected</b>\n\n${validationResult.reason}\n\n` +
            "Please modify your album and try again.",
          { parse_mode: "HTML" }
        );
        return;
      }
    }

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

    logAlbumEvent("item", {
      mgid: mediaGroupId,
      msgId: msg.message_id,
      userId: user.id,
      messageType,
      threadId: (msg as any).message_thread_id ?? null,
      bufferExists: !!existingBufferForTopic,
      bufferOwnerMatch: existingBufferForTopic?.userId === user.id,
      bufferProcessing: existingBufferForTopic?.isProcessing ?? false,
      inherit: inheritFromExistingBuffer,
      bufferTopicId: existingBufferForTopic?.topicId ?? null,
      hasCaption: !!("caption" in msg && (msg as any).caption),
    });

    if (inheritFromExistingBuffer) {
      lobbyTopicId = existingBufferForTopic!.topicId ?? null;
    } else if (settingsManager.getTopicsEnabled()) {
      if (msg.message_thread_id) {
        const topic = await topicService.getTopicByThreadId(user.id, msg.message_thread_id);
        if (topic) {
          if (topic.is_closed) {
            logAlbumEvent("drop:topic-closed", {
              mgid: mediaGroupId,
              msgId: msg.message_id,
              userId: user.id,
              topicId: topic.id,
            });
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
          logAlbumEvent("drop:general-thread", {
            mgid: mediaGroupId,
            msgId: msg.message_id,
            userId: user.id,
          });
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
          logAlbumEvent("drop:thread-unknown", {
            mgid: mediaGroupId,
            msgId: msg.message_id,
            userId: user.id,
            threadId: msg.message_thread_id,
          });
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

    // Cross-user dedupe phase 2/3: enqueue async perceptual-hash compute for
    // newly-stored image/video files. Non-hashable media (and oversized) get
    // marked 'skipped' so tier 2 lookups never consider them as candidates.
    if (dbMessage.file_id && fileData && settingsManager.getPerceptualDedupeEnabled()) {
      const isHashable =
        messageType === "photo" ||
        messageType === "video" ||
        messageType === "animation" ||
        messageType === "video_note";
      const maxBytes = settingsManager.getPerceptualDedupeMaxFileMb() * 1024 * 1024;
      const tooBig =
        typeof fileData.file_size === "number" && fileData.file_size > maxBytes;

      const { markFilePhashStatus } = await import("../../../services/mediaService");
      if (!isHashable || tooBig) {
        markFilePhashStatus(dbMessage.file_id, "skipped").catch((err) =>
          logger.warn(
            `[PHASH] markFilePhashStatus(skipped) failed for fileId=${dbMessage.file_id}: ${err?.message}`
          )
        );
      } else {
        // Mark pending synchronously BEFORE enqueue so the row's state is never
        // ambiguous (NULL = not-yet-enqueued; 'pending' = job in queue). Errors
        // here aren't fatal — the worker writes the terminal state.
        markFilePhashStatus(dbMessage.file_id, "pending").catch((err) =>
          logger.warn(
            `[PHASH] markFilePhashStatus(pending) failed for fileId=${dbMessage.file_id}: ${err?.message}`
          )
        );
        const { enqueuePerceptualHashJob } = await import("../../../../queue");
        enqueuePerceptualHashJob({
          fileId: dbMessage.file_id,
          telegramFileId: fileData.file_id,
          fileSizeBytes: fileData.file_size,
          mediaType: messageType as "photo" | "video" | "animation" | "video_note",
        }).catch((err) =>
          logger.warn(
            `[PHASH] enqueue failed for fileId=${dbMessage.file_id}: ${err?.message}`
          )
        );
      }
    }

    // Get or create buffer for this media group.
    // WHY buffer: Telegram delivers album items as separate updates with no
    // "last item" signal. We collect items under one mediaGroupId and only
    // process once the debounce timeout below (reset on each new item) fires —
    // that quiet window is what lets a multi-item album relay as one group
    // instead of N orphaned singles.
    let buffer = mediaGroupBuffers.get(mediaGroupId);

    if (!buffer) {
      // Create new buffer with telegram instance to avoid stale context
      buffer = createMediaGroupBuffer(
        mediaGroupId,
        ctx,
        messageType,
        user.id,
        lobbyTopicId
      );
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
        buffer = createMediaGroupBuffer(
          mediaGroupId,
          ctx,
          messageType,
          user.id,
          lobbyTopicId
        );
        mediaGroupBuffers.set(mediaGroupId, buffer);
        logger.info(
          `[MEDIA_GROUP] Created new buffer after collision for ${mediaGroupId} (user ${user.id})`
        );
      } else {
        // Only update timeout if not already processing
        if (!buffer.isProcessing) {
          clearTimeout(buffer.timeout);
          buffer.cancelled = false; // Reset cancellation flag for new timeout
          buffer.timeout = armMediaGroupTimeout(mediaGroupId);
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
    const previousMessageId = buffer!.progressMessageId;
    const updatedMessageId = await sendOrUpdateProgressMessage(
      ctx.api as any,
      ctx.chat!.id,
      buffer!.itemCount,
      previousMessageId
    );

    // The debounce may have handed this buffer to the worker while the API
    // request was in flight. A newly created ID in that case is not owned by
    // the queued job, so clean it up rather than storing it on a retired buffer.
    if (updatedMessageId !== undefined) {
      if (buffer!.cancelled || buffer!.isProcessing) {
        if (updatedMessageId !== previousMessageId) {
          await deleteRelayProgressMessage(ctx.api, ctx.chat!.id, updatedMessageId);
        }
      } else {
        buffer!.progressMessageId = updatedMessageId;
      }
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
    logAlbumEvent("process:no-buffer", { mgid: mediaGroupId });
    logger.warn(`[MEDIA_GROUP] Buffer not found for ${mediaGroupId}`);
    return;
  }

  logAlbumEvent("process:start", {
    mgid: mediaGroupId,
    userId: buffer.userId,
    bufferedCount: buffer.messages.length,
    dbMessageIdCount: buffer.dbMessageIds.length,
    topicId: buffer.topicId ?? null,
    isProcessing: buffer.isProcessing,
    aligned: buffer.messages.length === buffer.dbMessageIds.length,
  });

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

  try {
    // Fetch fresh user data from DB instead of using stale ctx.
    const user = await getUserById(userId);
    if (!user) {
      logger.error(
        `[MEDIA_GROUP] User ${userId} not found when processing media group ${mediaGroupId}`
      );
      await deleteRelayProgressMessage(telegram, chatId, buffer.progressMessageId);
      return;
    }

    logger.info(
      `[MEDIA_GROUP] Processing ${messages.length} items for ${mediaGroupId}`
    );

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
    await deleteRelayProgressMessage(telegram, chatId, buffer.progressMessageId);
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
  let progressHandedOff = false;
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
        const { confirmInviteReservation } = await import(
          "../../../services/invitationService"
        );
        await confirmInviteReservation(user.id);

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
    if (dynamicSettings.getQueueEnabled()) {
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
          progressMessageId,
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

        progressHandedOff = true;

        // Edit only the original progress message with the queue ID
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

    // Task 3.3 — federation fanout for media groups (legacy in-process path).
    // We enqueue ONE fanout job per group item using the root dbMessageId so
    // the receiving peer can relay each item individually. This is the v1
    // split-on-receive approach: the peer receives items as separate messages.
    // NOTE: Media groups received via the federation gate arrive as individual
    // single messages (the group structure is not preserved cross-bot), so
    // ctx.state.federated is the correct loop-break guard here.
    //
    // TODO(v2): Consider forwarding group metadata to preserve album structure
    // across federation peers.
    const fedState = (minimalCtx as any).state?.federated;
    const firstDbMsgId = dbMessageIds[0];
    if (firstDbMsgId !== undefined) {
      // Extract body from the first message (caption of first item in group)
      const firstMsg = messages[0];
      const body = firstMsg
        ? ("caption" in firstMsg ? (firstMsg as any).caption : undefined) ?? undefined
        : undefined;

      for (const dbMsgId of dbMessageIds) {
        await maybeEnqueueFederationFanout(
          {
            originMessageId: dbMsgId,
            originAlias: user.alias ?? "",
            originReputation: user.reputation,
            messageType,
            // Only attach body to the first item; subsequent items carry no caption
            body: dbMsgId === firstDbMsgId ? body : undefined,
            fileData: undefined, // file_id not available in buffer path; fanout processor fetches from DB
          },
          !!fedState,
        ).catch((err) => {
          logger.error("[mediaGroup/legacy] maybeEnqueueFederationFanout threw unexpectedly", { err, dbMsgId });
        });
      }
    }
  } catch (error) {
    logError(error as Error, { userId, mediaGroupId });
  } finally {
    if (!progressHandedOff) {
      await deleteRelayProgressMessage(telegram, chatId, progressMessageId);
    }
  }
}
