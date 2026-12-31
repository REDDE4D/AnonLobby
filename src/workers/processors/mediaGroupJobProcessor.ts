// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Media Group Job Processor
 *
 * Processes media group (album) relay jobs enqueued by the main bot.
 * Handles relay of multiple media items sent together as an album.
 */

import { Job, DelayedError } from "bullmq";
import { MediaGroupRelayJobData } from "../../queue/jobSchemas";
import { query } from "../../db";
import { getWorkerBotClient } from "../shared/botClient";
import { deleteRelayProgressMessage } from "../../utils/relayProgress";
import {
  getRecipientsForRelay,
  getUserById,
} from "../../bot/services/user";
import { getRankEmoji } from "../../bot/services/rankService";
import { getMessageById, isMessageDeleted } from "../../bot/services/mediaService";
import {
  getRelayedMessageIdsBatch,
  storeMessageMappingBatch,
  addMappingsToCacheBatch,
} from "../../bot/middleware/relay/messageMapper";
import { relayMediaGroupToRecipient } from "../../bot/middleware/relay/mediaHandler/index";
import {
  processBatched,
  RELAY_BATCH_SIZE,
  PARALLEL_BATCHES,
} from "../../bot/middleware/relay/relayOrchestrator";
import {
  removeDeactivatedUsers,
  countDeactivatedRelays,
  markUserAsBlockedImmediate,
} from "../../bot/middleware/relay/deactivatedUserHandler";
import { getBlockedUsersFromList } from "../../utils/blockedUsersCache";
import { logger, logError, logAlbumEvent } from "../../utils/logger";
import { logCriticalError } from "../../utils/auditLog";
import { acquireRedisLock, releaseRedisLock } from "../../utils/redisLock";
import { formatLockKey } from "../../bot/middleware/relay/dedupKey";
import { settingsManager } from "../../utils/settingsManager";
import { roleCache } from "../../bot/services/roleService";
import * as topicService from "../../bot/services/topicService";
import { maybeEnqueueFederationFanout } from "../../bot/services/syncedRelay/fanoutEnqueue";

/**
 * Process a media group relay job
 *
 * @param job - BullMQ job containing MediaGroupRelayJobData
 */
export async function processMediaGroupJob(
  job: Job<MediaGroupRelayJobData>,
  token?: string
): Promise<void> {
  const data = job.data;

  logger.info(
    `[WORKER] Processing media group relay job ${job.id} for user ${data.userId}, media group ${data.mediaGroupId}, dedupKey: ${data.dedupKey} (${data.messageIds.length} items)`
  );

  // Check maintenance mode - pause job processing until maintenance ends
  // Jobs are delayed, not canceled, so they will resume after maintenance
  const maintenanceMode = settingsManager.getMaintenanceMode();
  if (maintenanceMode) {
    logger.info(
      `[WORKER] Maintenance mode active, delaying media group job ${job.id} for 2 minutes`
    );
    // Re-queue job with 2-minute delay so it will be retried after maintenance
    // IMPORTANT: Must pass token and throw DelayedError so BullMQ knows the job
    // was intentionally delayed (otherwise it conflicts with internal lifecycle)
    await job.moveToDelayed(Date.now() + 120000, token);
    throw new DelayedError();
  }

  // Get dedup key and lock key from job data
  const dedupKey = data.dedupKey;
  const lockKey = formatLockKey(dedupKey);
  const workerId = job.id as string;

  // Track if we acquired the lock (for cleanup in finally block)
  let lockAcquired = false;
  let relayFailed = false;
  let progressCleanupAttempted = false;

  try {
    // Get user from database
    const user = await getUserById(data.userId);
    if (!user) {
      throw new Error(`User ${data.userId} not found in database`);
    }

    // Get all messages in the media group from database
    const messages = await Promise.all(
      data.messageIds.map((id: number) => getMessageById(id))
    );

    // Filter out any null messages
    const validMessages = messages.filter((msg: any) => msg !== null);
    if (validMessages.length === 0) {
      throw new Error(
        `No valid messages found for media group ${data.mediaGroupId}`
      );
    }

    // LAYER 3: REDIS DISTRIBUTED LOCK
    // Acquire distributed lock (atomic, sub-millisecond latency)
    // This prevents race conditions across multiple workers
    lockAcquired = await acquireRedisLock(lockKey, 900, workerId);

    if (!lockAcquired) {
      logger.info(
        `[WORKER] Skipping media group - lock held by another worker: ${dedupKey} (job: ${job.id})`
      );
      return; // Another worker processing, skip gracefully
    }

    logger.info(
      `[WORKER] Acquired Redis lock for media group: ${dedupKey} (worker: ${workerId}, ttl: 900s)`
    );

    // RESUME-AWARE DEDUP: load every recipient that already has a mapping for any
    // of these messages so a retried job re-delivers ONLY to the users who didn't
    // get the album the first time. The previous all-or-nothing skip caused the
    // opposite failure mode (duplicate delivery to all 1000+ users) when relays
    // were interrupted before the final batch DB write. We now persist mappings
    // per batch (see onBatchResolved below) so this set is always accurate.
    const alreadyDeliveredResult = await query(
      `SELECT DISTINCT recipient_user_id FROM relayed_messages WHERE message_id = ANY($1)`,
      [data.messageIds]
    );
    const alreadyDeliveredUserIds = new Set<number>(
      alreadyDeliveredResult.rows.map((r: any) => Number(r.recipient_user_id))
    );
    const senderAlreadyDelivered = alreadyDeliveredUserIds.has(data.userId);

    if (alreadyDeliveredUserIds.size > 0) {
      logger.info(
        `[WORKER] Media group ${data.mediaGroupId} resuming: ${alreadyDeliveredUserIds.size} users already delivered (sender included: ${senderAlreadyDelivered})`
      );
    }

    if (validMessages.length !== data.messageIds.length) {
      const missingIds: number[] = [];
      data.messageIds.forEach((id, idx) => {
        if (messages[idx] === null) missingIds.push(id);
      });
      logger.warn(
        `[WORKER] Some messages missing for media group ${data.mediaGroupId}: ` +
          `expected ${data.messageIds.length}, got ${validMessages.length}, missingIds=[${missingIds.join(",")}]`
      );
    }
    logAlbumEvent("worker:received", {
      mgid: data.mediaGroupId,
      userId: data.userId,
      requestedIds: data.messageIds,
      requestedCount: data.messageIds.length,
      validCount: validMessages.length,
      types: validMessages.map((m: any) => m?.type),
      topicId: data.topicId ?? null,
    });

    // Get Telegram API client
    const telegram = getWorkerBotClient();

    // Get recipients (applies current block list; topic filtering if applicable)
    let recipients = await getRecipientsForRelay(data.userId, data.topicId ?? undefined);

    // Drop recipients that already received this album on a previous attempt
    if (alreadyDeliveredUserIds.size > 0 && recipients.length > 0) {
      const beforeCount = recipients.length;
      recipients = recipients.filter((r) => !alreadyDeliveredUserIds.has(r.id));
      const skipped = beforeCount - recipients.length;
      if (skipped > 0) {
        logger.info(
          `[WORKER] Media group ${data.mediaGroupId} retry: skipping ${skipped} already-delivered recipients (${beforeCount} → ${recipients.length})`
        );
      }
    }

    // Pre-fetch recipient thread IDs for topic-scoped relay (fetch-only, no lazy creation)
    let recipientThreadMap: Map<number, number> | undefined;
    if (data.topicId && settingsManager.getTopicsEnabled()) {
      recipientThreadMap = await topicService.getThreadIdsForRecipients(
        recipients.map((r) => r.id),
        data.topicId
      );
    }

    // Filter out users who are already marked as blocked in Redis cache
    // This prevents race conditions where multiple concurrent jobs try to send to blocked users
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
          `[WORKER] Filtered ${blockedUserIds.size} blocked users from media group recipient list ` +
            `(${originalCount} → ${recipients.length})`
        );
      }
    }

    if (recipients.length === 0) {
      logger.info(
        `[WORKER] No recipients for user ${data.userId} (everyone blocked or no active users)`
      );
      return;
    }

    // Calculate rank emoji from reputation.
    // TODO(Phase 3.x): when federated messages are enqueued, extend MediaGroupRelayJobData
    // to carry federated alias/reputation so this worker can source them from the sentinel
    // envelope rather than the local user row. For now, data.senderReputation / data.senderAlias
    // always reflect the local sender and federated messages are not relayed via workers.
    const rankEmoji = getRankEmoji(data.senderReputation);

    logger.info(
      `[WORKER] Relaying media group to ${recipients.length} recipients for user ${data.userId}`
    );

    // Get reply info from first message (if any)
    let repliedToAlias: string | undefined = undefined;
    let originalReplyDbMessageId: number | undefined = undefined;
    const firstMsg = validMessages[0];

    if (firstMsg && firstMsg.reply_to_message_id) {
      originalReplyDbMessageId = firstMsg.reply_to_message_id;
      const originalMessage = await getMessageById(originalReplyDbMessageId!);
      if (originalMessage) {
        const originalSender = await getUserById(originalMessage.sender_user_id);
        if (originalSender) {
          repliedToAlias = originalSender.alias || undefined;
        }
      }
    }

    // Batch fetch reply message IDs for all recipients
    let replyMessageIdMap = new Map<number, number>();
    if (originalReplyDbMessageId) {
      replyMessageIdMap = await getRelayedMessageIdsBatch(
        originalReplyDbMessageId,
        recipients.map((r) => r.id)
      );

      const missingCount = recipients.length - replyMessageIdMap.size;
      if (missingCount > 0) {
        logger.warn(
          `[WORKER] ${missingCount}/${recipients.length} recipients missing reply message ID for media group`
        );
      }
    }

    // Reconstruct Telegram message objects from database
    const reconstructedMessages = validMessages.map((dbMsg: any) =>
      reconstructMessageFromDb(dbMsg)
    );

    // Get message type from first message
    const messageType = validMessages[0]!.type;

    // ===== SENDER-FIRST RELAY =====
    // Relay to sender BEFORE recipients for instant feedback. Skipped on retry if
    // the sender's mapping already exists in the DB — otherwise the sender ends
    // up with a duplicate copy of the album every time the job retries.
    if (senderAlreadyDelivered) {
      logger.info(
        `[WORKER] Skipping sender-first relay for media group ${data.mediaGroupId}: sender mapping already in DB (retry)`
      );
    }
    if (!senderAlreadyDelivered) try {
      const senderUser = await getUserById(data.userId);
      if (senderUser) {
        if (reconstructedMessages.length > 0) {
          // Look up (or lazily create) sender's thread ID for topic-scoped relay
          const senderThreadId = data.topicId
            ? await topicService.ensureThreadIdForRecipient(telegram, data.chatId, data.userId, data.topicId)
            : undefined;

          const senderProtectContent = settingsManager.shouldProtectContent(undefined, data.senderIsWhitelisted, data.senderRoleId);
          let senderRelayResult = await relayMediaGroupToRecipient(
            { api: telegram, chat: { id: data.chatId } } as any,
            senderUser.telegram_id,
            reconstructedMessages as any,
            messageType,
            getRankEmoji(data.senderReputation),
            data.senderAlias,
            1,
            repliedToAlias,
            undefined, // no reply message ID for simplicity (same as original)
            undefined,
            data.senderRoleId,
            data.senderReputation,
            data.messageIds,
            senderProtectContent,
            senderThreadId ?? undefined
          );

          // Self-healing: if sender's topic thread was deleted, recreate and retry once
          if (senderRelayResult.isThreadNotFound && data.topicId && senderThreadId) {
            const topic = await topicService.getTopicById(data.topicId);
            if (topic) {
              await topicService.deleteThreadMapping(data.userId, data.topicId);
              const newThreadId = await topicService.createTopicInUserChat(telegram, senderUser.telegram_id, data.userId, topic);
              if (newThreadId) {
                logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for sender ${data.userId} (worker media group), new thread_id=${newThreadId}`);
                senderRelayResult = await relayMediaGroupToRecipient(
                  { api: telegram, chat: { id: data.chatId } } as any,
                  senderUser.telegram_id, reconstructedMessages as any, messageType,
                  getRankEmoji(data.senderReputation), data.senderAlias, 1, repliedToAlias,
                  undefined, undefined, data.senderRoleId, data.senderReputation,
                  data.messageIds, senderProtectContent, newThreadId
                );
              }
            }
          }

          const senderMessages = senderRelayResult.message;
          if (
            senderMessages &&
            Array.isArray(senderMessages) &&
            senderMessages.length > 0
          ) {
            const senderMappings = [];
            for (let i = 0; i < senderMessages.length && i < data.messageIds.length; i++) {
              if (senderMessages[i]?.message_id) {
                senderMappings.push({
                  recipientTelegramId: senderUser.telegram_id,
                  relayedMessageId: senderMessages[i].message_id,
                  originalMessageDbId: data.messageIds[i],
                  recipientUserId: senderUser.id,
                });
              }
            }

            if (senderMappings.length > 0) {
              await addMappingsToCacheBatch(senderMappings);
              // TODO(syncedRelay/Phase3): pass federated origin ref once FederationFanoutJobData
              // carries origin_bot_id / origin_message_id through the job schema (Task 3.x).
              await storeMessageMappingBatch(senderMappings);
            }
          }
        }
      }
    } catch (senderRelayError) {
      // Log but don't fail - recipient relay should still proceed
      logger.error(
        "[WORKER] Failed to relay media group to sender (sender-first)",
        { userId: data.userId, mediaGroupId: data.mediaGroupId, senderRelayError }
      );
    }

    // Track deactivated users
    const deactivatedUserTelegramIds: number[] = [];

    // Relay to all recipients using batched processing
    const relayResults = await processBatched(
      recipients,
      RELAY_BATCH_SIZE,
      async (recipient) => {
        try {
          // Use pre-fetched reply message ID
          const recipientReplyToMessageId = originalReplyDbMessageId
            ? replyMessageIdMap.get(recipient.id)
            : undefined;

          // Create minimal context for relay function
          const minimalCtx = {
            api: telegram,
            chat: { id: data.chatId },
            dbUser: user, // Required by relay functions
          };

          // Look up recipient's thread ID for topic-scoped relay
          const recipientThreadId = recipientThreadMap?.get(recipient.id);

          const recipientProtectContent = settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
          // Clickable alias link for recipients with view_user_info permission
          const identityLinkEnabled = settingsManager.getOrDefault("relay_identity_link_enabled", false);
          const recipientSenderTelegramId = identityLinkEnabled && roleCache.hasPermission(recipient.role_id, "view_user_info")
            ? data.chatId : undefined;
          let relayResult = await relayMediaGroupToRecipient(
            minimalCtx as any,
            recipient.telegram_id,
            reconstructedMessages,
            messageType,
            rankEmoji,
            data.senderAlias || "Unknown",
            1, // album number (simplified)
            repliedToAlias,
            recipientReplyToMessageId,
            undefined, // use default retries
            data.senderRoleId,
            data.senderReputation,
            data.messageIds, // Pass message IDs for rating buttons
            recipientProtectContent,
            recipientThreadId,
            recipientSenderTelegramId
          );

          // Check if user is deactivated/blocked
          if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
            // Mark as blocked in Redis IMMEDIATELY so other concurrent jobs skip this user
            await markUserAsBlockedImmediate(relayResult.recipientTelegramId);
            deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
            return { success: false, isDeactivated: true, mappings: [] };
          }

          // Self-healing: if recipient's topic thread was deleted, recreate and retry once
          if (relayResult.isThreadNotFound && data.topicId && recipientThreadId) {
            const topic = await topicService.getTopicById(data.topicId);
            if (topic) {
              await topicService.deleteThreadMapping(recipient.id, data.topicId);
              const newThreadId = await topicService.createTopicInUserChat(telegram, recipient.telegram_id, recipient.id, topic);
              if (newThreadId) {
                logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for recipient ${recipient.id} (worker media group), new thread_id=${newThreadId}`);
                relayResult = await relayMediaGroupToRecipient(
                  minimalCtx as any, recipient.telegram_id, reconstructedMessages, messageType,
                  rankEmoji, data.senderAlias || "Unknown", 1, repliedToAlias,
                  recipientReplyToMessageId, undefined, data.senderRoleId,
                  data.senderReputation, data.messageIds, recipientProtectContent, newThreadId,
                  recipientSenderTelegramId
                );
              }
            }
          }

          // relayMediaGroupToRecipient returns an ARRAY of messages
          const relayedMessages = relayResult.message;

          // Return mappings for all messages in the group
          // Telegram sends media groups as separate messages with sequential IDs
          if (relayedMessages && Array.isArray(relayedMessages) && relayedMessages.length > 0) {
            const mappings = [];

            // Map each relayed message to its corresponding database message
            for (let i = 0; i < relayedMessages.length && i < data.messageIds.length; i++) {
              if (relayedMessages[i] && relayedMessages[i].message_id) {
                mappings.push({
                  recipientTelegramId: recipient.telegram_id,
                  relayedMessageId: relayedMessages[i].message_id,
                  originalMessageDbId: data.messageIds[i],
                  recipientUserId: recipient.id,
                });
              }
            }

            if (mappings.length > 0) {
              // Cache mappings IMMEDIATELY so mod commands work right away
              await addMappingsToCacheBatch(mappings);

              return {
                success: true,
                isDeactivated: false,
                mappings,
              };
            }
          }

          // If we got here, relay failed or returned invalid data
          logger.error("[WORKER] Failed to relay media group to recipient", {
            senderId: data.userId,
            senderAlias: data.senderAlias,
            recipientId: recipient.id,
            recipientTelegramId: recipient.telegram_id,
            relayedMessages: relayedMessages,
            isArray: Array.isArray(relayedMessages),
            length: Array.isArray(relayedMessages) ? relayedMessages.length : 0,
          });
          return { success: false, isDeactivated: false, mappings: [] };
        } catch (error) {
          logger.error("[WORKER] Failed to relay media group to recipient", {
            senderId: data.userId,
            recipientId: recipient.id,
            error,
          });
          return { success: false, isDeactivated: false, mappings: [] };
        }
      },
      (batchNum, totalBatches) => {
        // Log progress for large relays
        if (totalBatches > 5) {
          logger.info(
            `[WORKER] Media group progress: batch ${batchNum}/${totalBatches} completed for user ${data.userId}`
          );
        }
      },
      PARALLEL_BATCHES,
      // Check if any message in the group was deleted mid-relay (admin used /delete)
      async () => {
        if (await isMessageDeleted(data.messageIds[0])) {
          logger.info(
            `[WORKER] Media group ${data.mediaGroupId} was deleted mid-relay, stopping remaining batches`
          );
          return true;
        }
        return false;
      },
      // Persist this batch's mappings to DB before moving on. If the worker dies
      // or BullMQ retries the job, the resume-aware dedup at the top of this
      // function reads these rows and skips the recipients we already covered.
      async (batchResults) => {
        const batchMappings: Array<{
          recipientTelegramId: number;
          relayedMessageId: number;
          originalMessageDbId: number;
          recipientUserId: number;
        }> = [];
        for (const result of batchResults) {
          if (result.status === "fulfilled" && result.value.mappings.length > 0) {
            batchMappings.push(...result.value.mappings);
          }
        }
        if (batchMappings.length > 0) {
          // TODO(syncedRelay/Phase3): pass federated origin ref once FederationFanoutJobData
          // carries origin_bot_id / origin_message_id through the job schema (Task 3.x).
          await storeMessageMappingBatch(batchMappings);
        }
      }
    );

    // Mappings are persisted progressively per batch (see onBatchResolved above),
    // so the final DB write is no longer needed.

    // Remove deactivated users
    await removeDeactivatedUsers(deactivatedUserTelegramIds);

    const successfulRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "fulfilled" && r.value.success
    ).length;

    const deactivatedRelays = countDeactivatedRelays(relayResults as any);

    const failedRelays = relayResults.filter(
      (r: PromiseSettledResult<any>) =>
        r.status === "rejected" ||
        (r.status === "fulfilled" &&
          !r.value.success &&
          !r.value.isDeactivated)
    ).length;

    logger.info(
      `[WORKER] Completed media group relay: ${successfulRelays}/${recipients.length} recipients ` +
        `(${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${data.userId}`
    );

    // Local delivery is finished. Remove the status before any federation
    // bookkeeping, which can take longer and does not need a local status.
    await deleteRelayProgressMessage(telegram, data.chatId, data.progressMessageId);
    progressCleanupAttempted = true;

    // NOTE: Sender relay already completed before recipient relay (sender-first pattern)

    // Task 3.3 — federation fanout for media groups (worker queue path).
    // Enqueue ONE fanout job per group item. The peer receives items as
    // individual messages (split-on-receive, v1 limitation).
    //
    // Loop-break: MediaGroupRelayJobData does not yet carry an originBotId
    // field (media-group jobs are never enqueued by the federationGate path —
    // federated messages arrive as single messages). For safety, only fanout
    // when the job was not created with a federation origin. Since the field
    // doesn't exist on the schema yet, this is always false (safe default).
    //
    // TODO(Phase 3.x): extend MediaGroupRelayJobData with originBotId and
    // wire it through when/if federated media groups are supported.
    const receivedFederated = false; // safe default until schema extended
    for (const msgId of data.messageIds) {
      // Retrieve the DB message to get caption/body for the first item
      const dbMsg = await getMessageById(msgId).catch(() => null);
      await maybeEnqueueFederationFanout(
        {
          originMessageId: msgId,
          originAlias: data.senderAlias,
          originReputation: data.senderReputation,
          messageType: (dbMsg?.type ?? messageType) as any,
          body: dbMsg?.caption ?? undefined,
          fileData: undefined, // fanout processor fetches file_id from DB via messages table
        },
        receivedFederated,
      ).catch((err) => {
        logger.error("[WORKER] maybeEnqueueFederationFanout threw unexpectedly", { err, msgId });
      });
    }
  } catch (error) {
    relayFailed = true;
    logError(error as Error, {
      jobId: job.id,
      userId: data.userId,
      mediaGroupId: data.mediaGroupId,
      dedupKey,
    });

    // Log critical error to bot log topic
    await logCriticalError(
      `Worker failed to relay media group from user ${data.userId} (${data.senderAlias})`,
      {
        jobId: job.id,
        userId: data.userId,
        userAlias: data.senderAlias,
        mediaGroupId: data.mediaGroupId,
        dedupKey,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("[WORKER] Failed to log media group relay error to botlog", {
        logErr,
      });
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  } finally {
    // CRITICAL: Always release lock, even on error
    // This prevents deadlocks if worker crashes or job fails
    if (lockAcquired) {
      await releaseRedisLock(lockKey, workerId);
      logger.debug(`[WORKER] Released Redis lock for media group: ${dedupKey} (worker: ${workerId})`);
    }

    // Successful jobs (including skipped/no-recipient jobs) and exhausted
    // retries must not leave the sender's status behind. Keep it during retries.
    if (!progressCleanupAttempted && data.progressMessageId !== undefined &&
        (!relayFailed || job.attemptsMade + 1 >= (job.opts.attempts || 1))) {
      await deleteRelayProgressMessage(getWorkerBotClient(), data.chatId, data.progressMessageId);
    }
  }
}

/**
 * Reconstruct a Telegram message object from database data
 */
function reconstructMessageFromDb(dbMessage: any): any {
  const fileData = dbMessage.file_data;
  const messageType = dbMessage.type;

  const baseMessage = {
    message_id: dbMessage.original_message_id,
    date: Math.floor(new Date(dbMessage.created_at).getTime() / 1000),
    chat: { id: 0, type: "private" },
    caption: dbMessage.caption,
  };

  // Add media-specific fields
  switch (messageType) {
    case "photo":
      return {
        ...baseMessage,
        photo: fileData ? [fileData] : [],
      };
    case "video":
      return {
        ...baseMessage,
        video: fileData || {},
      };
    case "document":
      return {
        ...baseMessage,
        document: fileData || {},
      };
    default:
      logger.warn(`[WORKER] Unknown message type in media group: ${messageType}`);
      return baseMessage;
  }
}
