// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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

import { Job, DelayedError } from "bullmq";
import { RelayJobData } from "../../queue/jobSchemas";
import { query } from "../../db";
import { getWorkerBotClient } from "../shared/botClient";
import {
  getRecipientsForRelay,
  getUserById,
} from "../../bot/services/user";
import { getRankEmoji } from "../../bot/services/rankService";
import {
  getMessageById,
  getFileDataForMessage,
  isMessageDeleted,
} from "../../bot/services/mediaService";
import {
  getRelayedMessageIdsBatch,
  storeMessageMapping,
  storeMessageMappingBatch,
  addMappingToCache,
  addMappingsToCacheBatch,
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
  markUserAsBlockedImmediate,
} from "../../bot/middleware/relay/deactivatedUserHandler";
import { getBlockedUsersFromList } from "../../utils/blockedUsersCache";
import { logger, logError } from "../../utils/logger";
import { logCriticalError } from "../../utils/auditLog";
import { acquireRedisLock, releaseRedisLock } from "../../utils/redisLock";
import { formatLockKey } from "../../bot/middleware/relay/dedupKey";
import { settingsManager } from "../../utils/settingsManager";
import { roleCache } from "../../bot/services/roleService";
import * as topicService from "../../bot/services/topicService";
import { isCrosspostEnabled, isCheckedType, checkCrosspost } from "../../bot/services/crosspostService";
import { blockMedia } from "../../bot/services/blockedMediaService";
import { maybeEnqueueFederationFanout } from "../../bot/services/syncedRelay/fanoutEnqueue";

/**
 * Process a relay job
 *
 * @param job - BullMQ job containing RelayJobData
 */
export async function processRelayJob(job: Job<RelayJobData>, token?: string): Promise<void> {
  const data = job.data;

  logger.info(
    `[WORKER] Processing relay job ${job.id} for user ${data.userId}, message ${data.dbMessageId}, dedupKey: ${data.dedupKey}, attempt ${job.attemptsMade + 1}/${job.opts.attempts}`
  );

  // Log job metadata for debugging
  logger.debug(
    `[WORKER] Job metadata: timestamp=${job.timestamp}, processedOn=${job.processedOn}, finishedOn=${job.finishedOn}`
  );

  // Check maintenance mode - pause job processing until maintenance ends
  // Jobs are delayed, not canceled, so they will resume after maintenance
  const maintenanceMode = settingsManager.getMaintenanceMode();
  if (maintenanceMode) {
    logger.info(
      `[WORKER] Maintenance mode active, delaying job ${job.id} for 2 minutes`
    );
    // Re-queue job with 2-minute delay so it will be retried after maintenance
    // IMPORTANT: Must pass token and throw DelayedError so BullMQ knows the job
    // was intentionally delayed (otherwise it conflicts with internal lifecycle)
    await job.moveToDelayed(Date.now() + 120000, token);
    throw new DelayedError();
  }

  // Get dedup key and lock key from job data
  // For federated incoming jobs (data.originBotId set), include the origin in the lock
  // key to avoid false-positive collisions with the same dedupKey from a local sender.
  const dedupKey = data.dedupKey;
  const lockKey = formatLockKey(dedupKey, data.originBotId ?? null);
  const workerId = job.id as string;

  // Track if we acquired the lock (for cleanup in finally block)
  let lockAcquired = false;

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

    // Check if user is approved (prevents relay if user somehow got a job enqueued without approval)
    if (!user.is_approved) {
      logger.info(
        `[WORKER] User ${data.userId} (${user.alias}) is not approved, skipping relay job ${job.id}`
      );
      return;
    }

    // Get message from database
    const dbMessage = await getMessageById(data.dbMessageId);
    if (!dbMessage) {
      throw new Error(`Message ${data.dbMessageId} not found in database`);
    }

    // Check if message is marked as deleted (prevents relay of deleted messages)
    if (dbMessage.is_deleted) {
      logger.info(
        `[WORKER] Message ${data.dbMessageId} is marked as deleted, skipping relay job ${job.id}`
      );
      return; // Job succeeds but doesn't relay
    }

    // Crosspost detection check (only for opted-in bots with checked media types)
    // Skip for federated incoming messages — the origin bot already validated them.
    if (!data.originBotId && isCrosspostEnabled() && dbMessage.type && isCheckedType(dbMessage.type)) {
      const fileData = await getFileDataForMessage(dbMessage);
      const fileUniqueId = fileData?.file_unique_id;

      if (fileUniqueId) {
        const crosspostResult = await checkCrosspost(
          fileUniqueId,
          dbMessage.type,
          user.telegram_id,
          !!data.originBotId,
        );

        if (!crosspostResult.safe) {
          logger.warn(
            `[WORKER] Crosspost detected for file ${fileUniqueId} by user ${user.alias} (${user.telegram_id}) - ` +
            `matched on ${crosspostResult.matchedBots?.length ?? 0} other bot(s), skipping relay`
          );
          try {
            await blockMedia(fileUniqueId, user.id, "Crosspost detected - auto-blocked");
          } catch (blockError) {
            logger.error("[WORKER] Failed to block crossposted media locally", { blockError, fileUniqueId });
          }
          return; // Skip relay
        }
      }
    }

    // LAYER 3: REDIS DISTRIBUTED LOCK
    // Acquire distributed lock (atomic, sub-millisecond latency)
    // This prevents race conditions across multiple workers
    lockAcquired = await acquireRedisLock(lockKey, 900, workerId);

    if (!lockAcquired) {
      logger.info(
        `[WORKER] Skipping - lock held by another worker: ${dedupKey} (job: ${job.id})`
      );
      return; // Another worker processing, skip gracefully
    }

    logger.info(
      `[WORKER] Acquired Redis lock: ${dedupKey} (worker: ${workerId}, ttl: 900s)`
    );

    // RESUME-AWARE DEDUP: load every recipient that already has a mapping for
    // this message so a retried job re-delivers ONLY to the users who didn't
    // get it the first time. The previous all-or-nothing skip caused duplicates
    // to all users when relays were interrupted before the final DB write — we
    // now persist mappings per batch (see onBatchResolved below).
    const alreadyDeliveredResult = await query(
      `SELECT DISTINCT recipient_user_id FROM relayed_messages WHERE message_id = $1`,
      [data.dbMessageId]
    );
    const alreadyDeliveredUserIds = new Set<number>(
      alreadyDeliveredResult.rows.map((r: any) => Number(r.recipient_user_id))
    );
    const senderAlreadyDelivered = alreadyDeliveredUserIds.has(data.userId);

    if (alreadyDeliveredUserIds.size > 0) {
      logger.info(
        `[WORKER] Message ${data.dbMessageId} resuming: ${alreadyDeliveredUserIds.size} users already delivered (sender included: ${senderAlreadyDelivered})`
      );
    }

    // Get Telegram API client
    const telegram = getWorkerBotClient();

    // Get recipients (applies current block list, not stale; topic filtering if applicable)
    let recipients = await getRecipientsForRelay(data.userId, data.topicId ?? undefined);

    // Drop recipients that already received this message on a previous attempt
    if (alreadyDeliveredUserIds.size > 0 && recipients.length > 0) {
      const beforeCount = recipients.length;
      recipients = recipients.filter((r) => !alreadyDeliveredUserIds.has(r.id));
      const skipped = beforeCount - recipients.length;
      if (skipped > 0) {
        logger.info(
          `[WORKER] Message ${data.dbMessageId} retry: skipping ${skipped} already-delivered recipients (${beforeCount} → ${recipients.length})`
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
          `[WORKER] Filtered ${blockedUserIds.size} blocked users from recipient list ` +
            `(${originalCount} → ${recipients.length})`
        );
      }
    }

    // Update job progress (fire-and-forget to prevent Redis blips from aborting relay)
    job.updateProgress({
      stage: 'recipients_loaded',
      recipientCount: recipients.length,
      progress: 10,
    }).catch((err) => {
      logger.warn('[WORKER] Failed to update job progress (recipients_loaded)', { err: err.message });
    });

    if (recipients.length === 0) {
      logger.info(
        `[WORKER] No recipients for user ${data.userId} (everyone blocked or no active users)`
      );
      return;
    }

    // Calculate rank emoji from reputation.
    // TODO(Phase 3.x): when federated messages are enqueued, extend RelayJobData to carry
    // federated alias/reputation so this worker can source them from the sentinel envelope
    // rather than from the local user row. For now, data.senderReputation / data.senderAlias
    // always reflect the local sender and federated messages are not relayed via workers.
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

    // Update progress before starting relay (fire-and-forget)
    job.updateProgress({
      stage: 'starting_relay',
      recipientCount: recipients.length,
      progress: 20,
    }).catch((err) => {
      logger.warn('[WORKER] Failed to update job progress (starting_relay)', { err: err.message });
    });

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
      fileData,
      data.effectId,
      data.showCaptionAboveMedia
    );

    // ===== SENDER-FIRST RELAY =====
    // Relay to sender BEFORE recipients for instant feedback. Skipped on retry
    // when the sender's mapping already exists in the DB so retries don't
    // re-deliver a duplicate copy to the sender.
    if (senderAlreadyDelivered) {
      logger.info(
        `[WORKER] Skipping sender-first relay for message ${data.dbMessageId}: sender mapping already in DB (retry)`
      );
    }
    if (!senderAlreadyDelivered) try {
      const minimalCtxForSender = {
        api: telegram,
        chat: { id: data.chatId },
        dbUser: user,
      };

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
          senderQuotedPrefix = data.quotedMessagePrefix;
        }
      }

      // Look up (or lazily create) sender's thread ID for topic-scoped relay
      const senderThreadId = data.topicId
        ? await topicService.ensureThreadIdForRecipient(telegram, data.chatId, data.userId, data.topicId)
        : undefined;

      const senderProtectContent = settingsManager.shouldProtectContent(undefined, data.senderIsWhitelisted, data.senderRoleId);
      let senderMsg = await relaySenderSingleMessage({
        ctx: minimalCtxForSender as any,
        msg: reconstructedMessage as any,
        messageType: data.messageType,
        rankEmoji,
        alias: data.senderAlias,
        replyToAlias: data.repliedToAlias,
        replyToMessageId: senderReplyToMessageId,
        roleId: data.senderRoleId,
        isWhitelisted: data.senderIsWhitelisted,
        quotedMessagePrefix: senderQuotedPrefix,
        reputation: data.senderReputation,
        messageId: data.dbMessageId,
        protectContent: senderProtectContent,
        messageThreadId: senderThreadId ?? undefined,
      });

      // Self-healing: if sender's topic thread was deleted, recreate and retry once
      if (senderMsg?.isThreadNotFound && data.topicId && senderThreadId) {
        const topic = await topicService.getTopicById(data.topicId);
        if (topic) {
          await topicService.deleteThreadMapping(data.userId, data.topicId);
          const newThreadId = await topicService.createTopicInUserChat(telegram, data.chatId, data.userId, topic);
          if (newThreadId) {
            logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for sender ${data.userId} (worker), new thread_id=${newThreadId}`);
            senderMsg = await relaySenderSingleMessage({
              ctx: minimalCtxForSender as any, msg: reconstructedMessage as any,
              messageType: data.messageType, rankEmoji, alias: data.senderAlias,
              replyToAlias: data.repliedToAlias, replyToMessageId: senderReplyToMessageId,
              roleId: data.senderRoleId, isWhitelisted: data.senderIsWhitelisted,
              quotedMessagePrefix: senderQuotedPrefix, reputation: data.senderReputation,
              messageId: data.dbMessageId, protectContent: senderProtectContent,
              messageThreadId: newThreadId,
            });
          }
        }
      }

      if (senderMsg && senderMsg.message && senderMsg.message.message_id) {
        await addMappingToCache(
          data.chatId,
          senderMsg.message.message_id,
          data.dbMessageId
        );
        // TODO(syncedRelay/Phase3): pass federated origin ref once FederationFanoutJobData
        // carries origin_bot_id / origin_message_id through the job schema (Task 3.x).
        await storeMessageMapping(
          data.chatId,
          senderMsg.message.message_id,
          data.dbMessageId,
          data.userId
        );
      }
    } catch (senderRelayError) {
      // Log but don't fail - recipient relay should still proceed
      logger.error("[WORKER] Failed to relay message to sender (sender-first)", {
        userId: data.userId,
        error: senderRelayError,
      });
    }

    // Track deactivated users for removal
    const deactivatedUserTelegramIds: number[] = [];

    // Track completed batches for progress updates
    let completedBatches = 0;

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
            api: telegram,
            chat: { id: data.chatId },
          };

          // Look up recipient's thread ID for topic-scoped relay
          const recipientThreadId = recipientThreadMap?.get(recipient.id);

          const recipientProtectContent = settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
          // Clickable alias link for recipients with view_user_info permission
          const identityLinkEnabled = settingsManager.getOrDefault("relay_identity_link_enabled", false);
          const recipientSenderTelegramId = identityLinkEnabled && roleCache.hasPermission(recipient.role_id, "view_user_info")
            ? data.chatId : undefined;
          let relayResult = await relaySingleMessageToRecipient({
            ctx: minimalCtx as any,
            recipientTelegramId: recipient.telegram_id,
            msg: reconstructedMessage as any,
            messageType: data.messageType,
            rankEmoji,
            alias: data.senderAlias,
            replyToAlias: data.repliedToAlias,
            replyToMessageId: recipientReplyToMessageId,
            roleId: data.senderRoleId,
            isWhitelisted: data.senderIsWhitelisted,
            quotedMessagePrefix: quotedPrefixForRecipient,
            reputation: data.senderReputation,
            messageId: data.dbMessageId,
            protectContent: recipientProtectContent,
            messageThreadId: recipientThreadId,
            senderTelegramId: recipientSenderTelegramId,
          });

          // Check if user is deactivated/blocked
          if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
            // Mark as blocked in Redis IMMEDIATELY so other concurrent jobs skip this user
            await markUserAsBlockedImmediate(relayResult.recipientTelegramId);
            deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
            return { success: false, isDeactivated: true, mapping: null };
          }

          // Self-healing: if recipient's topic thread was deleted, recreate and retry once
          if (relayResult.isThreadNotFound && data.topicId && recipientThreadId) {
            const topic = await topicService.getTopicById(data.topicId);
            if (topic) {
              await topicService.deleteThreadMapping(recipient.id, data.topicId);
              const newThreadId = await topicService.createTopicInUserChat(telegram, recipient.telegram_id, recipient.id, topic);
              if (newThreadId) {
                logger.info(`[TOPIC_RESYNC] Recreated topic "${topic.name}" for recipient ${recipient.id} (worker), new thread_id=${newThreadId}`);
                relayResult = await relaySingleMessageToRecipient({
                  ctx: minimalCtx as any, recipientTelegramId: recipient.telegram_id,
                  msg: reconstructedMessage as any, messageType: data.messageType,
                  rankEmoji, alias: data.senderAlias, replyToAlias: data.repliedToAlias,
                  replyToMessageId: recipientReplyToMessageId, roleId: data.senderRoleId,
                  isWhitelisted: data.senderIsWhitelisted, quotedMessagePrefix: quotedPrefixForRecipient,
                  reputation: data.senderReputation, messageId: data.dbMessageId,
                  protectContent: recipientProtectContent, messageThreadId: newThreadId,
                  senderTelegramId: recipientSenderTelegramId,
                });
              }
            }
          }

          const relayedMsg = relayResult.message;

          // Return the mapping; it is cached in batch (Redis pipeline) by the
          // onBatchResolved callback below, so mod commands work as soon as the
          // recipient's batch resolves — without one awaited Redis round trip
          // per recipient in the fan-out loop.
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
        completedBatches++;

        // Update job progress to prevent stalling during long relay operations
        // Progress goes from 20% (start) to 80% (relay complete)
        const relayProgress = 20 + Math.floor((completedBatches / totalBatches) * 60);

        // Fire-and-forget progress update (non-blocking to avoid slowing down relay)
        job.updateProgress({
          stage: 'relaying',
          completedBatches,
          totalBatches,
          progress: relayProgress,
        }).catch((err) => {
          logger.error('[WORKER] Failed to update job progress', { err });
        });

        // Log progress for large relays
        if (totalBatches > 5) {
          logger.info(
            `[WORKER] Progress: batch ${batchNum}/${totalBatches} completed for user ${data.userId} (${relayProgress}%)`
          );
        }
      },
      PARALLEL_BATCHES,
      // Check if message was deleted mid-relay (admin used /delete)
      async () => {
        if (await isMessageDeleted(data.dbMessageId)) {
          logger.info(
            `[WORKER] Message ${data.dbMessageId} was deleted mid-relay, stopping remaining batches`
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
          if (result.status === "fulfilled" && result.value.mapping !== null) {
            batchMappings.push(result.value.mapping);
          }
        }
        if (batchMappings.length > 0) {
          // Populate the shared cache (Redis pipeline + local LRU) for this
          // batch so mod actions work immediately, then persist to Postgres.
          await addMappingsToCacheBatch(batchMappings);
          // TODO(syncedRelay/Phase3): pass federated origin ref once FederationFanoutJobData
          // carries origin_bot_id / origin_message_id through the job schema (Task 3.x).
          await storeMessageMappingBatch(batchMappings);
        }
      }
    );

    // Mappings are persisted progressively per batch (see onBatchResolved above),
    // so the final DB write is no longer needed.

    // Update progress after storing mappings (fire-and-forget)
    job.updateProgress({
      stage: 'mappings_stored',
      progress: 85,
    }).catch((err) => {
      logger.warn('[WORKER] Failed to update job progress (mappings_stored)', { err: err.message });
    });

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

    // Delete the user-facing "✅ Media received - PROCESSING please wait"
    // progress message now that delivery is complete. For batched single-media
    // uploads multiple jobs share the same progressMessageId — the first
    // worker to finish wins; subsequent deletes return "message not found"
    // which we ignore.
    if (data.progressMessageId) {
      try {
        await telegram.deleteMessage(data.chatId, data.progressMessageId);
      } catch (err: any) {
        const description = err?.description ?? err?.response?.description ?? "";
        if (!description.includes("message to delete not found") && !description.includes("message not found")) {
          logger.debug("[WORKER] Failed to delete progress message", {
            chatId: data.chatId,
            progressMessageId: data.progressMessageId,
            error: err?.message ?? err,
          });
        }
      }
    }

    // NOTE: Sender relay already completed before recipient relay (sender-first pattern)

    // Task 3.3 — federation fanout: after local relay succeeds, enqueue one
    // federation-fanout job per peer.
    //
    // Loop-break: `data.originBotId` is set when this job was enqueued while
    // processing a federated incoming message (the legacy/gate path set it).
    // In that case we must NOT re-fanout. When undefined, this is a local
    // message and we should fanout.

    // Task 5.3 — cross-bot reply resolution: if this message is a reply to a
    // federated parent, look up the parent's origin_bot_id / origin_message_id
    // from relayed_messages so peers can resolve the correct local mirror.
    let replyToOriginMessageId: number | undefined;
    let replyToOriginBotId: string | undefined;
    if (data.replyToMessageId) {
      try {
        const parentOriginResult = await query(
          `SELECT DISTINCT origin_bot_id, origin_message_id
           FROM relayed_messages
           WHERE message_id = $1
             AND origin_bot_id IS NOT NULL
           LIMIT 1`,
          [data.replyToMessageId]
        );
        if (parentOriginResult.rows.length > 0) {
          const row = parentOriginResult.rows[0];
          replyToOriginBotId = row.origin_bot_id as string;
          replyToOriginMessageId = Number(row.origin_message_id);
          logger.debug(
            `[WORKER/syncedRelay/fanout] Reply resolves to federated parent: ` +
            `origin_bot_id=${replyToOriginBotId}, origin_message_id=${replyToOriginMessageId}`
          );
        }
      } catch (err) {
        // Best-effort — a lookup failure must not block fanout
        logger.warn("[WORKER/syncedRelay/fanout] Failed to look up federated parent origin ref", {
          replyToMessageId: data.replyToMessageId,
          error: err,
        });
      }
    }

    await maybeEnqueueFederationFanout(
      {
        originMessageId: data.dbMessageId,
        originAlias: data.senderAlias,
        originReputation: data.senderReputation,
        messageType: data.messageType,
        body: data.caption,
        fileData: fileData,
        replyToOriginMessageId,
        replyToOriginBotId,
      },
      /* receivedFederated */ !!data.originBotId,
    ).catch((err) => {
      logger.error("[WORKER] maybeEnqueueFederationFanout threw unexpectedly", { err });
    });

    // Final progress update before completion (fire-and-forget)
    job.updateProgress({
      stage: 'completed',
      progress: 100,
    }).catch((err) => {
      logger.warn('[WORKER] Failed to update job progress (completed)', { err: err.message });
    });

    logger.info(
      `[WORKER] Successfully completed relay job ${job.id} for user ${data.userId} (dedupKey: ${dedupKey})`
    );
  } catch (error) {
    logError(error as Error, {
      jobId: job.id,
      userId: data.userId,
      dbMessageId: data.dbMessageId,
      dedupKey,
    });

    // Log critical error to bot log topic for admin visibility
    await logCriticalError(
      `Worker failed to relay message from user ${data.userId} (${data.senderAlias})`,
      {
        jobId: job.id,
        userId: data.userId,
        userAlias: data.senderAlias,
        messageType: data.messageType,
        dedupKey,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("[WORKER] Failed to log relay error to botlog", { logErr });
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  } finally {
    // CRITICAL: Always release lock, even on error
    // This prevents deadlocks if worker crashes or job fails
    if (lockAcquired) {
      await releaseRedisLock(lockKey, workerId);
      logger.debug(`[WORKER] Released Redis lock: ${dedupKey} (worker: ${workerId})`);
    }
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
  fileData: any,
  effectId?: string,
  showCaptionAboveMedia?: boolean
): any {
  const baseMessage = {
    message_id: dbMessage.original_message_id,
    date: Math.floor(new Date(dbMessage.created_at).getTime() / 1000),
    chat: { id: 0, type: "private" }, // Placeholder, not used in relay
    ...(effectId && { effect_id: effectId }),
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
    ...(showCaptionAboveMedia && { show_caption_above_media: true }),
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
