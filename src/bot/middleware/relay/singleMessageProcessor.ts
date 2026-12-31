// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Single Message Processor Module
 *
 * Handles processing and relaying of single messages (text or single media items)
 * including reply chain tracking and batch relay operations.
 *
 * Delegates to:
 * - `userProgressTracker.ts` for batching rapid media upload progress messages
 * - `replyResolver.ts` for resolving reply chains with retry-based mapping lookup
 */

import { BotContext } from "../auth";
import { Message as TelegramMessage } from "grammy/types";
import { MessageType } from "../../../types/database";
import {
  storeMessage,
  extractFileData,
} from "../../services/mediaService";
import { generateDedupKey } from "./dedupKey";
import { getRecipientsForRelay } from "../../services/user";
import { getRankEmoji } from "../../services/rankService";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { logger, logError } from "../../../utils/logger";
import { logCriticalError } from "../../../utils/auditLog";
import { settingsManager } from "../../../utils/settingsManager";
import { roleCache } from "../../services/roleService";
import {
  getRelayedMessageId,
  getRelayedMessageIdsBatch,
  storeMessageMapping,
  addMappingToCache,
  addMappingsToCacheBatch,
} from "./messageMapper";
import { enqueueMessageMappingPersistJob } from "../../../queue";
import { maybeEnqueueFederationFanout } from "../../services/syncedRelay/fanoutEnqueue";
import { query } from "../../../db";
import {
  updateUserQuota,
  canSendTextMessage,
  checkUserMessagePermission,
} from "./quotaManager";
import { sendApprovalRequest } from "./approvalFlow";
import {
  relaySingleMessageToRecipient,
  relaySenderSingleMessage,
} from "./mediaHandler/index";
import {
  processBatched,
  RELAY_BATCH_SIZE,
  PARALLEL_BATCHES,
} from "./relayOrchestrator";
import {
  removeDeactivatedUsers,
  countDeactivatedRelays,
  markUserAsBlockedImmediate,
} from "./deactivatedUserHandler";
import { getBlockedUsersFromList } from "../../../utils/blockedUsersCache";
import * as dynamicSettings from "../../../utils/dynamicSettings";
import { enqueueRelayJob } from "../../../queue";
import * as topicService from "../../services/topicService";
import {
  UserProgressTracker,
  userProgressTrackers,
  SINGLE_MEDIA_BATCH_WINDOW_MS,
  finalizeUserProgress,
} from "./userProgressTracker";
import { resolveReplyChain } from "./replyResolver";
import {
  getChainRootForMessage,
  getChainParticipants,
} from "../../services/chainParticipantsService";
import { reorderForConversation } from "./conversationBoost";
import { applyTopicGuards } from "./topicGuards";
import { enqueuePerceptualDedupe } from "./perceptualDedupe";
import { resyncTopicAndRetry } from "./topicResync";
import { deleteRelayProgressMessage } from "../../../utils/relayProgress";

/**
 * Handle single message (text or single media, including media group items)
 */
export async function handleSingleMessage(
  ctx: BotContext,
  msg: TelegramMessage,
  messageType: MessageType
) {
  const user = ctx.dbUser!;
  let confirmationMessageId: number | undefined;
  let progressHandedOff = false;

  logger.info(
    `[HANDLE_SINGLE] START: user=${user.id}, type=${messageType}, initial_count=${user.initial_media_count}`
  );

  try {
    // Resolve reply chain (retry-based mapping lookup with quoted fallback)
    const replyResolution = await resolveReplyChain(msg, user.id, user.telegram_id);
    const { replyToMessageId, repliedToAlias, quotedMessagePrefix } = replyResolution;

    // Resolve sender's topic and enforce topic-routing guards (closed-topic
    // reject / General-thread block / unknown-thread reject). When a guard
    // trips, the reply is sent inside the helper and we early-return here.
    const topicGuard = await applyTopicGuards(ctx, msg, user.id);
    if (topicGuard.rejected) {
      return;
    }
    const lobbyTopicId: number | null = topicGuard.lobbyTopicId;

    // Store message in DB with file data and reply info
    const fileData = extractFileData(msg);
    const caption =
      ("caption" in msg && msg.caption) ||
      ("text" in msg && msg.text) ||
      undefined;
    const dbMessage = await storeMessage(
      user.id,
      msg.message_id,
      messageType,
      caption,
      undefined,
      replyToMessageId,
      repliedToAlias,
      fileData,
      lobbyTopicId
    );
    logger.debug(`Stored message ${dbMessage.id} for user ${user.id}`);

    // Cross-user dedupe phase 2/3: enqueue async perceptual-hash compute for
    // newly-stored image/video files. Non-hashable media (and oversized) get
    // marked 'skipped' so tier 2 lookups never consider them as candidates.
    if (dbMessage.file_id && fileData && settingsManager.getPerceptualDedupeEnabled()) {
      await enqueuePerceptualDedupe(dbMessage.file_id, fileData, messageType);
    }

    // Generate deduplication key (hybrid: file-level for media, message-level for text)
    // This key is used for Redis locking and BullMQ job ID to prevent duplicate processing
    const dedupKey = generateDedupKey(
      user.id,
      dbMessage.id,
      messageType,
      fileData?.file_unique_id
    );
    logger.info(
      `[RELAY] Generated dedup key: ${dedupKey} (type: ${messageType}, userId: ${user.id})`
    );

    // Delete original message immediately after storing to prevent duplicates
    // We have all the data we need (file_id, caption, etc.) stored in the database
    const { deleteMessageWithRetry } = await import("../../../utils/telegram");
    const deleteResult = await deleteMessageWithRetry(
      ctx.api,
      ctx.chat!.id,
      msg.message_id
    );

    if (deleteResult.success) {
      logger.debug(
        `Deleted original message ${msg.message_id} from user ${user.id} (early delete)`
      );
    } else {
      logger.warn(
        `Could not delete message ${msg.message_id} early: ${
          deleteResult.isPermanent ? "permanent error" : "temporary error"
        }`,
        { error: deleteResult.error }
      );
    }

    // Send immediate confirmation or update existing progress tracker.
    if (messageType !== "text") {
      const now = Date.now();
      const existingTracker = userProgressTrackers.get(user.id);

      if (existingTracker && now - existingTracker.lastUpdateTime < SINGLE_MEDIA_BATCH_WINDOW_MS) {
        clearTimeout(existingTracker.timeout);
        existingTracker.itemCount++;
        existingTracker.lastUpdateTime = now;
        confirmationMessageId = existingTracker.progressMessageId;

        try {
          await ctx.api.editMessageText(
            ctx.chat!.id,
            confirmationMessageId,
            `📤 Uploading ${existingTracker.itemCount} media items...`
          );
        } catch (error) {
          const err = error as any;
          const description = err?.description ?? err?.response?.description ?? err?.message ?? "";
          // The previous job may have finished already. Start a fresh tracker
          // only for this new upload, before handing its ID to the worker.
          if (description.includes("message to edit not found") || description.includes("message not found")) {
            userProgressTrackers.delete(user.id);
            confirmationMessageId = undefined;
          } else {
            logger.debug("Failed to update progress message", { error });
          }
        }

        if (confirmationMessageId !== undefined) {
          existingTracker.timeout = setTimeout(() => {
            if (userProgressTrackers.get(user.id) === existingTracker) {
              void finalizeUserProgress(user.id, ctx.chat!.id, ctx.api);
            }
          }, SINGLE_MEDIA_BATCH_WINDOW_MS);
        }
      } else if (existingTracker) {
        // Finalize an expired tracker rather than cancelling its pending edit.
        await finalizeUserProgress(user.id, ctx.chat!.id, ctx.api);
      }

      if (confirmationMessageId === undefined) {
        try {
          const confirmMsg = await ctx.api.sendMessage(ctx.chat!.id, "📤 Uploading media...");
          confirmationMessageId = confirmMsg.message_id;

          const tracker: UserProgressTracker = {
            progressMessageId: confirmMsg.message_id,
            itemCount: 1,
            lastUpdateTime: Date.now(),
            jobIds: [],
            timeout: setTimeout(() => {
              if (userProgressTrackers.get(user.id) === tracker) {
                void finalizeUserProgress(user.id, ctx.chat!.id, ctx.api);
              }
            }, SINGLE_MEDIA_BATCH_WINDOW_MS),
          };
          userProgressTrackers.set(user.id, tracker);
        } catch (error) {
          logger.warn("Failed to send media upload confirmation", { error });
        }
      }
    } else {
      // For text: brief checkmark that auto-deletes
      try {
        const confirmMsg = await ctx.api.sendMessage(ctx.chat!.id, "✓");
        setTimeout(async () => {
          try {
            await ctx.api.deleteMessage(ctx.chat!.id, confirmMsg.message_id);
          } catch (e) {
            // Ignore deletion errors
          }
        }, 2000);
      } catch (e) {
        logger.warn(`Failed to send text confirmation: ${e}`);
      }
    }

    // Update quotas and check for approval.
    // Federated incoming messages skip all local quota logic — the origin bot already
    // incremented its own counters and validated the sender's approval state.
    if (!(ctx as any).state?.federated) {
      const currentInitialCount = user.initial_media_count;
      const quotaResult = await updateUserQuota(
        ctx,
        user.id,
        messageType,
        currentInitialCount
      );

      // Handle initial quota collection for media
      if (!quotaResult.shouldContinue) {
        // Message already deleted early, no need to delete again
        if (quotaResult.rejectionReason) {
          // Media type was rejected during initial collection
          await sendMessageRateLimited(
            ctx.api,
            ctx.chat!.id,
            quotaResult.rejectionReason,
            { parse_mode: "HTML" }
          );
          return;
        } else if (quotaResult.shouldSendApproval && quotaResult.allInitialMediaIds) {
          // User just completed onboarding (alias + initial media quota).
          // Confirm any pending invite reservation so it counts toward the
          // inviter's max_uses. No-op if the user didn't arrive via invite.
          const { confirmInviteReservation } = await import(
            "../../services/invitationService"
          );
          await confirmInviteReservation(user.id);

          await sendApprovalRequest(ctx, user, quotaResult.allInitialMediaIds);
          return;
        } else if (quotaResult.newCount !== undefined) {
          await sendMessageRateLimited(
            ctx.api,
            ctx.chat!.id,
            `📸 Media ${
              quotaResult.newCount
            }/${settingsManager.getInitialMediaRequirement()} collected.\n` +
              `Send ${
                settingsManager.getInitialMediaRequirement() -
                quotaResult.newCount
              } more to complete initial requirement.`,
            { parse_mode: "HTML" }
          );
          return;
        }
      }

      // Check if user can send text messages (non-media only)
      if (messageType === "text" && !canSendTextMessage(ctx)) {
        logger.debug(
          `User ${user.id} tried to send text before completing initial quota`
        );
        await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
          `⚠️ <b>Initial Requirement Not Met</b>\n\n` +
            `You need to send ${settingsManager.getInitialMediaRequirement()} media items (photos, videos, etc.) before you can send text messages.\n` +
            `Current progress: ${
              user.initial_media_count
            }/${settingsManager.getInitialMediaRequirement()}`,
          { parse_mode: "HTML" }
        );
        return;
      }
    }

    // Check if user has permission to send messages
    const permissionError = await checkUserMessagePermission(user.id);
    if (permissionError) {
      await sendMessageRateLimited(
        ctx.api,
        ctx.chat!.id,
        permissionError.message,
        {
          parse_mode: "HTML",
          ...(permissionError.replyMarkup && { reply_markup: permissionError.replyMarkup }),
        }
      );
      return;
    }

    // FEATURE FLAG: Queue-based relay (if enabled)
    if (dynamicSettings.getQueueEnabled()) {
      logger.info(
        `[QUEUE] Enqueueing relay job for user ${user.id}, message ${dbMessage.id}`
      );

      try {
        // Extract file data for media messages
        const fileData =
          messageType !== "text" ? extractFileData(msg) || undefined : undefined;

        // Enqueue relay job
        const enqueueResult = await enqueueRelayJob({
          userId: user.id,
          chatId: ctx.chat!.id,
          dbMessageId: dbMessage.id,
          messageType,
          caption: messageType === "text" ? (msg as any).text : (msg as any).caption,
          fileData,
          replyToMessageId,
          repliedToAlias,
          quotedMessagePrefix,
          // TODO(Phase 3.x): extend job schema to carry federated alias/reputation so
          // workers can source senderAlias/senderReputation from the sentinel envelope
          // when processing federated messages. For now, workers always use local user data.
          senderAlias: user.alias!,
          dedupKey, // NEW: Add dedup key for Redis locking and job ID
          senderRoleId: user.role_id,
          senderIsWhitelisted: user.is_whitelisted,
          senderReputation: user.reputation,
          effectId: (msg as any).effect_id || undefined,
          showCaptionAboveMedia: (msg as any).show_caption_above_media || undefined,
          topicId: lobbyTopicId,
          createdAt: Date.now(),
          progressMessageId: messageType !== "text" ? confirmationMessageId : undefined,
        });

        if (!enqueueResult.success) {
          // Rate limit exceeded
          if (enqueueResult.rateLimit && !enqueueResult.rateLimit.allowed) {
            await sendMessageRateLimited(
              ctx.api,
              ctx.chat!.id,
              `⚠️ <b>Slow Down</b>\n\n${enqueueResult.rateLimit.reason}`,
              { parse_mode: "HTML" }
            );
            return;
          }

          // Other enqueue error
          throw new Error(
            enqueueResult.error || "Failed to enqueue relay job"
          );
        }

        logger.info(
          `[QUEUE] Successfully enqueued job ${enqueueResult.jobId} for user ${user.id}`
        );

        // Add job ID to tracker for batch display
        if (confirmationMessageId && messageType !== "text") {
          const tracker = userProgressTrackers.get(user.id);
          if (tracker?.progressMessageId === confirmationMessageId && enqueueResult.jobId) {
            tracker.jobIds.push(enqueueResult.jobId);
            logger.debug(
              `[USER_PROGRESS] Added job ${enqueueResult.jobId} to tracker for user ${user.id}`
            );
          }
        }

        // The worker now owns cleanup of the exact status message ID.
        progressHandedOff = true;

        // Done - relay will happen in background via worker
        // The timeout will finalize the progress message when no more items arrive
        return;
      } catch (error) {
        logger.error(
          `[QUEUE] Failed to enqueue relay job for user ${user.id}:`,
          error
        );

        // Fall back to direct relay on queue failure
        logger.warn(
          `[QUEUE] Falling back to direct relay for user ${user.id} due to queue error`
        );
        // Continue to legacy relay logic below
      }
    }

    // LEGACY: Direct relay (if queue disabled or queue failed).
    // We own cleanup in finally instead of handing the status to a worker.
    if (confirmationMessageId !== undefined &&
        userProgressTrackers.get(user.id)?.progressMessageId === confirmationMessageId) {
      await finalizeUserProgress(user.id, ctx.chat!.id, ctx.api);
    }

    // Get recipients (topic filtering applied inside when lobbyTopicId is set)
    let recipients = await getRecipientsForRelay(user.id, lobbyTopicId ?? undefined);

    // Conversation boost: if this is a reply, pull other recent participants
    // in the chain to the front of their role tier. Pure post-cache reorder —
    // the recipient cache from getRecipientsForRelay is preserved.
    if (replyToMessageId) {
      try {
        const chainRootId = await getChainRootForMessage(replyToMessageId);
        if (chainRootId !== null) {
          const participants = await getChainParticipants(chainRootId, user.id);
          if (participants.size > 0) {
            recipients = reorderForConversation(recipients, participants);
            logger.debug(
              `[RELAY] Conversation boost applied: chain_root=${chainRootId}, ` +
                `participants=${participants.size}, sender=${user.id}`
            );
          }
        }
      } catch (err) {
        // Boost is best-effort — never fail the relay because of it.
        logger.warn('[RELAY] Conversation boost failed; continuing with normal order', {
          error: err,
          replyToMessageId,
          userId: user.id,
        });
      }
    }

    // Pre-fetch recipient thread IDs for topic-scoped relay (fetch-only, no lazy creation)
    // Missing mappings are handled by skipping those recipients — background sync fills gaps
    let recipientThreadMap: Map<number, number> | undefined;
    if (lobbyTopicId && settingsManager.getTopicsEnabled()) {
      recipientThreadMap = await topicService.getThreadIdsForRecipients(
        recipients.map((r) => r.id),
        lobbyTopicId
      );
    }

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
          `[RELAY] Filtered ${blockedUserIds.size} blocked users from recipient list ` +
            `(${originalCount} → ${recipients.length})`
        );
      }
    }

    // Task 2.2: Federated override — when ctx.state.federated is present, source
    // alias and reputation from the sentinel envelope instead of the local user row.
    // The local user row is used as fallback for all non-federated messages.
    // NOTE: Worker processors (relayJobProcessor, mediaGroupJobProcessor) do NOT yet
    // receive federated state — the job schema extension is deferred to Phase 3.x.
    // The queue enqueue below (config.queueEnabled branch) still uses user.alias / user.reputation
    // because workers are not yet plumbed for federated. TODO(Phase 3.x): extend job schema.
    const fed = (ctx as any).state?.federated as
      | { alias: string; reputation: number }
      | undefined;

    const senderAlias = fed?.alias ?? user.alias!;
    const senderReputation = fed?.reputation ?? user.reputation;

    const rankEmoji = getRankEmoji(senderReputation);

    // For very large audiences, send immediate acknowledgment
    let statusMessageId: number | undefined = undefined;
    if (recipients.length > 200) {
      try {
        const statusMsg = await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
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

    // Batch fetch reply message IDs for all recipients (eliminates N+1 queries)
    let replyMessageIdMap = new Map<number, number>();
    if (replyToMessageId) {
      replyMessageIdMap = await getRelayedMessageIdsBatch(
        replyToMessageId,
        recipients.map((r) => r.id)
      );

      const missingCount = recipients.length - replyMessageIdMap.size;
      if (missingCount > 0) {
        logger.warn(
          `[RELAY] ${missingCount}/${recipients.length} recipients missing reply message ID - ` +
            `they may not have received the original message (user ${user.id} replying to message ${replyToMessageId})`
        );
      } else {
        logger.debug(
          `[RELAY] Batch fetched ${replyMessageIdMap.size} reply message IDs for ${recipients.length} recipients`
        );
      }
    }

    // ===== SENDER-FIRST RELAY =====
    // Relay to sender BEFORE recipients for instant feedback
    try {
      let senderReplyToMessageId: number | undefined = undefined;
      let senderQuotedPrefix: string | undefined = undefined;
      if (replyToMessageId) {
        const relayedMsgId = await getRelayedMessageId(replyToMessageId, user.id);
        if (relayedMsgId) {
          senderReplyToMessageId = relayedMsgId;
        } else if (quotedMessagePrefix) {
          senderQuotedPrefix = quotedMessagePrefix;
          logger.debug(
            `[RELAY] Sender ${user.id} missing reply message ID for original message ${replyToMessageId} - using quoted fallback`
          );
        }
      }

      // Look up (or lazily create) sender's thread ID for topic-scoped relay
      const senderThreadId = lobbyTopicId
        ? await topicService.ensureThreadIdForRecipient(ctx.api, user.telegram_id, user.id, lobbyTopicId)
        : undefined;

      const senderProtectContent = settingsManager.shouldProtectContent(undefined, user.is_whitelisted, user.role_id);
      let senderMsg = await relaySenderSingleMessage({
        ctx,
        msg: msg as any,
        messageType,
        rankEmoji,
        alias: senderAlias,
        replyToAlias: repliedToAlias,
        replyToMessageId: senderReplyToMessageId,
        roleId: user.role_id,
        isWhitelisted: user.is_whitelisted,
        quotedMessagePrefix: senderQuotedPrefix,
        reputation: senderReputation,
        messageId: dbMessage.id,
        protectContent: senderProtectContent,
        messageThreadId: senderThreadId ?? undefined,
      });

      // Self-healing: if sender's topic thread was deleted, recreate and retry once
      senderMsg = await resyncTopicAndRetry(ctx, {
        relayResult: senderMsg,
        lobbyTopicId,
        threadId: senderThreadId,
        chatOwner: { userId: user.id, telegramId: user.telegram_id },
        ownerLabel: "sender",
        retryRelay: (newThreadId) =>
          relaySenderSingleMessage({
            ctx, msg: msg as any, messageType, rankEmoji, alias: senderAlias,
            replyToAlias: repliedToAlias, replyToMessageId: senderReplyToMessageId,
            roleId: user.role_id, isWhitelisted: user.is_whitelisted,
            quotedMessagePrefix: senderQuotedPrefix, reputation: senderReputation,
            messageId: dbMessage.id, protectContent: senderProtectContent,
            messageThreadId: newThreadId,
          }),
      });

      if (senderMsg && senderMsg.message && senderMsg.message.message_id) {
        await addMappingToCache(user.telegram_id, senderMsg.message.message_id, dbMessage.id);
        await storeMessageMapping(
          user.telegram_id,
          senderMsg.message.message_id,
          dbMessage.id,
          user.id,
          (ctx as any).state?.federated
            ? { originBotId: (ctx as any).state.federated.origin, originMessageId: (ctx as any).state.federated.originMessageId }
            : undefined
        );
      }

      // Delete status message now that sender has their relayed message
      if (statusMessageId) {
        try {
          await ctx.api.deleteMessage(ctx.chat!.id, statusMessageId);
          statusMessageId = undefined; // Prevent double-deletion later
        } catch (e) {
          // Ignore deletion errors
        }
      }
    } catch (senderRelayError) {
      // Log but don't fail - recipient relay should still proceed
      logger.error("Failed to relay message to sender (sender-first)", {
        userId: user.id,
        error: senderRelayError,
      });
    }

    // Relay to all recipients using batched processing for scalability
    logger.info(
      `[RELAY] Starting relay to ${recipients.length} recipients for user ${user.id}`
    );

    // Track deactivated users for removal
    const deactivatedUserTelegramIds: number[] = [];

    const relayResults = await processBatched(
      recipients,
      RELAY_BATCH_SIZE,
      async (recipient) => {
        try {
          // Use pre-fetched reply message ID from batch query
          const recipientReplyToMessageId = replyToMessageId
            ? replyMessageIdMap.get(recipient.id)
            : undefined;

          // If recipient doesn't have the original message, use quoted fallback
          // This happens when:
          // 1. Recipient blocked the original sender (never received the message)
          // 2. Partial relay failure (mapping not stored for this recipient)
          // 3. Recipient joined after the original message was sent
          let quotedPrefixForRecipient: string | undefined = undefined;
          if (replyToMessageId && !recipientReplyToMessageId && quotedMessagePrefix) {
            quotedPrefixForRecipient = quotedMessagePrefix;
            logger.debug(
              `[RELAY] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${replyToMessageId} - using quoted fallback`
            );
          } else if (replyToMessageId && !recipientReplyToMessageId) {
            logger.debug(
              `[RELAY] Recipient ${recipient.id} (${recipient.alias}) missing reply message ID for original message ${replyToMessageId}`
            );
          }

          logger.debug("[RATING] About to relay message to recipient", {
            messageId: dbMessage.id,
            recipientId: recipient.id,
            recipientTelegramId: recipient.telegram_id,
            messageType,
          });

          // Look up recipient's thread ID for topic-scoped relay.
          // When the recipient has no thread mapping (e.g. their chat returned
          // BOT_FORUM_CREATE_FORBIDDEN during sync), fall back to delivering in
          // their main chat without a message_thread_id rather than dropping
          // the message entirely.
          const recipientThreadId = recipientThreadMap?.get(recipient.id);
          if (lobbyTopicId && recipientThreadMap && recipientThreadId === undefined) {
            logger.debug(
              `[RELAY] Recipient ${recipient.id} (${recipient.alias}) has no thread mapping for topic ${lobbyTopicId} — delivering to main chat`
            );
          }

          const recipientProtectContent = settingsManager.shouldProtectContent(undefined, recipient.is_whitelisted, recipient.role_id);
          // Clickable alias link for recipients with view_user_info permission
          const identityLinkEnabled = settingsManager.getOrDefault("relay_identity_link_enabled", false);
          const recipientSenderTelegramId = identityLinkEnabled && roleCache.hasPermission(recipient.role_id, "view_user_info")
            ? user.telegram_id : undefined;
          let relayResult = await relaySingleMessageToRecipient({
            ctx,
            recipientTelegramId: recipient.telegram_id,
            msg: msg as any,
            messageType,
            rankEmoji,
            alias: senderAlias,
            replyToAlias: repliedToAlias,
            replyToMessageId: recipientReplyToMessageId,
            roleId: user.role_id,
            isWhitelisted: user.is_whitelisted,
            quotedMessagePrefix: quotedPrefixForRecipient,
            reputation: senderReputation,
            messageId: dbMessage.id,
            protectContent: recipientProtectContent,
            messageThreadId: recipientThreadId,
            senderTelegramId: recipientSenderTelegramId,
          });

          // Check if user is deactivated/blocked
          if (relayResult.isDeactivated && relayResult.recipientTelegramId) {
            // Mark as blocked in Redis IMMEDIATELY so other concurrent operations skip this user
            await markUserAsBlockedImmediate(relayResult.recipientTelegramId);
            deactivatedUserTelegramIds.push(relayResult.recipientTelegramId);
            return { success: false, isDeactivated: true, mapping: null };
          }

          // Self-healing: if recipient's topic thread was deleted, recreate and retry once
          relayResult = await resyncTopicAndRetry(ctx, {
            relayResult,
            lobbyTopicId,
            threadId: recipientThreadId,
            chatOwner: { userId: recipient.id, telegramId: recipient.telegram_id },
            ownerLabel: "recipient",
            retryRelay: (newThreadId) =>
              relaySingleMessageToRecipient({
                ctx, recipientTelegramId: recipient.telegram_id, msg: msg as any,
                messageType, rankEmoji, alias: senderAlias, replyToAlias: repliedToAlias,
                replyToMessageId: recipientReplyToMessageId, roleId: user.role_id,
                isWhitelisted: user.is_whitelisted, quotedMessagePrefix: quotedPrefixForRecipient,
                reputation: senderReputation, messageId: dbMessage.id,
                protectContent: recipientProtectContent, messageThreadId: newThreadId,
                senderTelegramId: recipientSenderTelegramId,
              }),
          });

          const relayedMsg = relayResult.message;
          // Return mapping data for batch insert (don't store yet)
          if (relayedMsg && relayedMsg.message_id) {
            return {
              success: true,
              isDeactivated: false,
              mapping: {
                recipientTelegramId: recipient.telegram_id,
                relayedMessageId: relayedMsg.message_id,
                originalMessageDbId: dbMessage.id,
                recipientUserId: recipient.id,
              },
            };
          } else {
            // Track failed relay for user notification
            logger.error("Failed to relay message to recipient", {
              senderId: user.id,
              senderAlias: user.alias,
              recipientId: recipient.id,
              recipientTelegramId: recipient.telegram_id,
              messageType,
            });
            return { success: false, isDeactivated: false, mapping: null };
          }
        } catch (error) {
          logger.error("Failed to relay message to recipient", {
            senderId: user.id,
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
            `[RELAY] Progress: batch ${batchNum}/${totalBatches} completed for user ${user.id}`
          );
        }
      },
      PARALLEL_BATCHES
    );

    // OPTIMISTIC CACHE + WRITE-BEHIND PERSISTENCE:
    // 1. Collect all successful mappings
    // 2. Write to Redis cache in batch (shared across all processes - instant availability)
    // 3. Enqueue async job for PostgreSQL persistence (write-behind pattern)
    const mappingsToCache: Array<{
      recipientTelegramId: number;
      relayedMessageId: number;
      originalMessageDbId: number;
    }> = [];
    const mappingsToPersist: Array<{
      messageId: number;
      recipientUserId: number;
      telegramMessageId: number;
    }> = [];

    for (const result of relayResults) {
      if (result.status === "fulfilled" && result.value.mapping !== null) {
        const mapping = result.value.mapping;

        // Collect for Redis cache
        mappingsToCache.push({
          recipientTelegramId: mapping.recipientTelegramId,
          relayedMessageId: mapping.relayedMessageId,
          originalMessageDbId: mapping.originalMessageDbId,
        });

        // Collect for PostgreSQL persistence
        mappingsToPersist.push({
          messageId: mapping.originalMessageDbId,
          recipientUserId: mapping.recipientUserId,
          telegramMessageId: mapping.relayedMessageId,
        });
      }
    }

    // Batch write to Redis cache (fast, shared across all processes)
    if (mappingsToCache.length > 0) {
      await addMappingsToCacheBatch(mappingsToCache);
    }

    // Enqueue async job for PostgreSQL persistence (write-behind pattern)
    if (mappingsToPersist.length > 0) {
      await enqueueMessageMappingPersistJob({
        mappings: mappingsToPersist,
        createdAt: Date.now(),
      });
    }

    logger.info(
      `[RELAY] Cached ${mappingsToCache.length} mappings to Redis, enqueued ${mappingsToPersist.length} for DB persistence`
    );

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
      `[RELAY] Completed relay: ${successfulRelays}/${recipients.length} recipients (${failedRelays} failed, ${deactivatedRelays} deactivated) for user ${user.id}`
    );

    // Delete status message if it wasn't already deleted after sender relay
    if (statusMessageId) {
      try {
        await ctx.api.deleteMessage(ctx.chat!.id, statusMessageId);
      } catch (e) {
        // Ignore deletion errors
      }
    }

    // Only notify about significant failures (more than 5% of recipients)
    // Most failures are temporary network/API issues that resolve themselves
    // Deactivated users are automatically removed and don't count
    const activeRecipientCount = recipients.length - deactivatedRelays;
    const failureRate =
      activeRecipientCount > 0 ? failedRelays / activeRecipientCount : 0;

    if (failedRelays > 0 && (failedRelays >= 10 || failureRate > 0.05)) {
      try {
        await sendMessageRateLimited(
          ctx.api,
          ctx.chat!.id,
          `⚠️ <b>Some Delivery Issues</b>\n\nYour message was sent to ${
            recipients.length - failedRelays - deactivatedRelays
          }/${activeRecipientCount} active recipients. ${failedRelays} delivery(ies) had issues (likely temporary). This has been logged for review.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify user about relay failures", {
          userId: user.id,
          error,
        });
      }
    }

    // NOTE: Sender relay already completed before recipient relay (sender-first pattern)

    // Task 3.3 — federation fanout: after local relay succeeds, enqueue one
    // federation-fanout job per peer so federated lobbies receive the message.
    // receivedFederated=true when this message arrived via the federation gate
    // (loop-break: do not re-fanout messages we received from a peer).

    // Task 5.3 — cross-bot reply resolution: if this message is a reply to a
    // federated parent, look up the parent's origin_bot_id / origin_message_id
    // from relayed_messages so peers can resolve the correct local mirror.
    let replyToOriginMessageId: number | undefined;
    let replyToOriginBotId: string | undefined;
    if (replyToMessageId) {
      try {
        const parentOriginResult = await query(
          `SELECT DISTINCT origin_bot_id, origin_message_id
           FROM relayed_messages
           WHERE message_id = $1
             AND origin_bot_id IS NOT NULL
           LIMIT 1`,
          [replyToMessageId]
        );
        if (parentOriginResult.rows.length > 0) {
          const row = parentOriginResult.rows[0];
          replyToOriginBotId = row.origin_bot_id as string;
          replyToOriginMessageId = Number(row.origin_message_id);
          logger.debug(
            `[syncedRelay/fanout] Reply resolves to federated parent: ` +
            `origin_bot_id=${replyToOriginBotId}, origin_message_id=${replyToOriginMessageId}`
          );
        }
      } catch (err) {
        // Best-effort — a lookup failure must not block fanout
        logger.warn("[syncedRelay/fanout] Failed to look up federated parent origin ref", {
          replyToMessageId,
          error: err,
        });
      }
    }

    await maybeEnqueueFederationFanout(
      {
        originMessageId: dbMessage.id,
        originAlias: senderAlias,
        originReputation: senderReputation,
        messageType,
        body: caption,
        fileData: fileData ?? undefined,
        replyToOriginMessageId,
        replyToOriginBotId,
      },
      !!(ctx as any).state?.federated,
    ).catch((err) => {
      // Already caught inside helper, but double-guard here just in case
      logger.error("[relay] maybeEnqueueFederationFanout threw unexpectedly", { err });
    });
  } catch (error) {
    logError(error as Error, { userId: user.id });

    // Log critical error to bot log topic for admin visibility
    await logCriticalError(
      `Failed to relay message from user ${user.id} (${user.alias})`,
      {
        userId: user.id,
        userAlias: user.alias,
        messageType,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("Failed to log relay error to botlog", { logErr });
    });

    // Notify user that relay failed
    try {
      await sendMessageRateLimited(
        ctx.api,
        ctx.chat!.id,
        `❌ <b>Message Relay Failed</b>\n\n` +
          `There was an error processing your message. This has been logged for review.\n\n` +
          `Please try again in a moment.`,
        { parse_mode: "HTML" }
      );
    } catch (notifyError) {
      logger.error("Failed to notify user about relay error", { notifyError });
    }
  } finally {
    // Includes direct relay, onboarding/permission exits and enqueue rejection.
    if (!progressHandedOff && confirmationMessageId !== undefined) {
      const tracker = userProgressTrackers.get(user.id);
      if (tracker?.progressMessageId === confirmationMessageId) {
        clearTimeout(tracker.timeout);
        userProgressTrackers.delete(user.id);
      }
      await deleteRelayProgressMessage(ctx.api, ctx.chat!.id, confirmationMessageId);
    }
  }
}
