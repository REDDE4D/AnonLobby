// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Main Relay Middleware Module
 *
 * Orchestrates the message relay system by coordinating between
 * all specialized modules (message mapping, quota management, approval flow, etc.)
 */

import { MiddlewareFn } from "grammy";
import { BotContext } from "../auth";
import { getMessageType, extractFileData } from "../../services/mediaService";
import {
  checkUserRateLimit,
  sendMessageRateLimited,
} from "../../services/rateLimit";
import { validateMessage } from "../../services/contentValidationService";
import { logger, logError } from "../../../utils/logger";
import { config } from "../../../utils/config";
import { withTimeout, TimeoutError } from "../../../utils/time";
import { settingsManager } from "../../../utils/settingsManager";
import { getUserRole } from "../../services/roleService";
import {
  isInFederation,
  isKnownUser,
  addKnownUser,
  checkUserAssignment,
  isSyncedRelayEnabled,
} from "../../services/federationService";
import { broadcastControl } from "../../services/syncedRelay/controlBus";
import { computeDenyKey, isDenied } from "../../services/syncedRelay/denyCache";
import { escapeHtml } from "../../../utils/telegram";

// Import modular components
import {
  processingMessages,
  enforceProcessingMessagesLimit,
} from "./relayOrchestrator";
import { containsLinks, canPostLinks } from "./linkFilter";
import { containsUsernames, canPostUsernames } from "./usernameFilter";
import {
  handleMediaGroupItem,
  clearMediaGroupState,
} from "./mediaGroup";
import { handleSingleMessage } from "./singleMessageProcessor";
import { isForwardedFromBot, evaluateDuplicate } from "./duplicateDetector";
import { checkForBlockedMedia, checkForPreviouslyRejectedMedia } from "./duplicateDetector";
import {
  hasMetInitialQuota,
  incrementInitialMediaCount,
  incrementWeeklyMediaCount,
} from "../../services/quotaService";
import { LRUCache } from "../../../utils/lruCache";
import {
  queueSenderMessage,
  shouldThrottleSender,
  processSenderQueue,
  getSenderQueueStats,
} from "./senderThrottle";

/** Human-readable labels for restriction error messages */
const MEDIA_TYPE_LABELS: Partial<Record<string, string>> = {
  photo: "Photos",
  video: "Videos",
  audio: "Audio/Music",
  voice: "Voice messages",
  video_note: "Video notes",
  document: "Documents/Files",
  sticker: "Stickers",
  animation: "GIFs",
};

/**
 * Tracks cross-user duplicate strikes per user, for the `block_and_flag` action.
 * Resets on restart — acceptable for a heuristic. 24h TTL via LRU eviction.
 */
const crossUserDuplicateStrikes = new LRUCache<number, number[]>({
  maxSize: 10_000,
  ttlMs: 24 * 60 * 60 * 1000,
});
crossUserDuplicateStrikes.startAutoCleanup();

function recordCrossUserStrike(userId: number): number {
  const now = Date.now();
  const cutoff = now - 24 * 60 * 60 * 1000;
  const recent = (crossUserDuplicateStrikes.get(userId) || []).filter((t) => t >= cutoff);
  recent.push(now);
  crossUserDuplicateStrikes.set(userId, recent);
  return recent.length;
}

/**
 * Main relay middleware - handles all incoming messages and relays them to the lobby
 *
 * CRITICAL: This middleware is positioned LAST in the chain to ensure commands and callbacks
 * are ALWAYS prioritized over message relaying. This keeps the bot responsive to admin commands
 * even during high message volume.
 *
 * Middleware chain order (src/bot/index.ts):
 * 1. privateOnlyMiddleware
 * 2. authMiddleware
 * 3. checkBannedMiddleware
 * 4. commandsHandler          <- Commands processed here (terminal, don't call next())
 * 5. moderationHandler        <- Moderation commands processed here (terminal)
 * 6. callbacksHandler         <- Button callbacks processed here (terminal)
 * 7. settingsTextHandler      <- Settings text input processed here
 * 8. moderationTextHandler    <- Moderation text input processed here
 * 9. requireAliasMiddleware
 * 10. relayMiddleware         <- Only reached if no earlier handler matched
 *
 * CRITICAL: Wrapped with configurable timeout to prevent exceeding Telegraf's handler timeout.
 * This prevents "Promise timed out" errors when relaying to many users.
 */
export const relayMiddleware: MiddlewareFn<BotContext> = async (ctx, next) => {
  // federationGate runs as its own middleware step in setup.ts, registered
  // BEFORE requireAliasMiddleware.  By the time we arrive here, peer messages
  // either never reached this point (gate dropped them) or already have
  // ctx.state.federated set.  No re-invocation of the gate is needed.

  // Skip if not authenticated or no alias set
  if (!ctx.dbUser || !ctx.dbUser.alias) {
    return next();
  }

  // PRIORITY #1: Skip all non-message updates (ensures callbacks/commands stay responsive)
  // This includes: callback_query, inline_query, chosen_inline_result, edited_message, etc.
  if (!ctx.message) {
    return next();
  }

  // PRIORITY #2: Skip messages from group chats (admin/mod group messages should not be relayed)
  // This includes admin group forum topic messages
  if (ctx.chat?.type !== "private") {
    return next();
  }

  // Safe to capture here: the guard above ensures ctx.chat is a private chat
  const chatId = ctx.chat.id;
  const msg = ctx.message;

  // PRIORITY #3: Skip commands (redundant safety check - commands are already handled upstream)
  if ("text" in msg && msg.text && msg.text.startsWith("/")) {
    return next();
  }

  // PRIORITY #4: Federation assignment check — ensure user belongs to this bot.
  // Without this, users who exist on multiple federated bots (e.g., from before
  // federation was set up) can submit media and trigger approval requests on the
  // wrong bot. Uses knownUserIds cache so the dashboard HTTP call only happens
  // once per user per bot instance lifetime.
  if (isInFederation() && !isKnownUser(ctx.dbUser.telegram_id)) {
    try {
      const assignment = await checkUserAssignment(ctx.dbUser.telegram_id);
      const myBotId = settingsManager.getDashboardBotId();

      if (
        assignment.status === "assigned" &&
        assignment.assignedBotId &&
        assignment.assignedBotId !== myBotId &&
        assignment.botUsername
      ) {
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          `🔀 <b>Wrong Bot</b>\n\n` +
            `You are assigned to a different lobby instance.\n\n` +
            `Please use @${escapeHtml(assignment.botUsername)} instead.`,
          { parse_mode: "HTML" },
        );
        return;
      }

      if (assignment.status === "banned") {
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          `🚫 <b>Access Denied</b>\n\nYou have been banned from this lobby network.`,
          { parse_mode: "HTML" },
        );
        return;
      }

      // User is assigned to this bot — cache it
      addKnownUser(ctx.dbUser.telegram_id);
    } catch (error) {
      // Fail open but do NOT cache — recheck next message
      logger.warn("[Federation] Relay federation check failed, allowing message", { error });
    }
  }

  // Create unique message identifier
  const messageKey = `${ctx.dbUser.telegram_id}:${msg.message_id}`;

  // Check if we're already processing this exact message (duplicate protection)
  if (processingMessages.has(messageKey)) {
    logger.warn(
      `[RELAY] Already processing message ${messageKey}, skipping duplicate`
    );
    return;
  }

  // Enforce size limit to prevent memory exhaustion (force cleanup oldest 10% if at capacity)
  enforceProcessingMessagesLimit();

  // Mark message as being processed with timestamp
  processingMessages.set(messageKey, Date.now());

  try {
    // Wrap the entire relay process with timeout protection
    // Self-hosted Bot API: 7 minutes (needs to download/upload media)
    // Official API: 3.5 minutes (uses file_id, faster)
    const timeoutMs = config.messageRelayTimeoutMs;
    await withTimeout(
      relayMessageWithHandling(ctx, msg),
      timeoutMs,
      `Message relay timed out after ${timeoutMs / 1000} seconds for user ${
        ctx.dbUser.id
      }`
    );
  } catch (error) {
    if (error instanceof TimeoutError) {
      // Handle timeout specifically
      logger.error(
        `[RELAY] Message processing timeout for user ${ctx.dbUser.id}`,
        {
          error: error.message,
          userId: ctx.dbUser.id,
          username: ctx.dbUser.username,
          messageType: getMessageType(ctx),
        }
      );

      try {
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Processing Timeout</b>\n\n" +
            "Your message took too long to process due to high server load. " +
            "It may have been partially delivered. Please contact support if you continue experiencing issues.",
          { parse_mode: "HTML" }
        );
      } catch (replyError) {
        logger.error("Failed to send timeout notification", {
          error: replyError,
        });
      }
    } else {
      // Handle other errors
      logError(error as Error, { userId: ctx.dbUser.id });
      try {
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠ An error occurred while processing your message."
        );
      } catch (replyError) {
        logger.error("Failed to send error notification", {
          error: replyError,
        });
      }
    }
  } finally {
    // Always clean up processing flag
    processingMessages.delete(messageKey);
  }

  // Note: We don't call next() here because relay middleware is terminal
  // The message has been fully handled at this point
};

/**
 * Internal relay message handling (separated for timeout wrapping)
 */
async function relayMessageWithHandling(
  ctx: BotContext,
  msg: any
): Promise<void> {
  const messageType = getMessageType(ctx);
  if (!messageType) {
    return;
  }

  const userId = ctx.dbUser!.id;
  // Safe: this function is only called from relayMiddleware which guards for private chat
  const chatId = ctx.chat!.id;

  // Check maintenance mode - block all messages for regular users
  // Roles with bypass_maintenance can bypass maintenance mode
  const maintenanceMode = settingsManager.getMaintenanceMode();
  if (maintenanceMode) {
    const isBypassAllowed = getUserRole(ctx.dbUser!)?.bypass_maintenance ?? false;

    if (!isBypassAllowed) {
      const reason = settingsManager.getMaintenanceReason();
      const endTime = settingsManager.getMaintenanceEndTime();

      let message = '🛠️ <b>Maintenance Mode Active</b>\n\n';
      message += `${reason || 'System maintenance in progress.'}\n\n`;

      if (endTime) {
        const remaining = Math.max(0, endTime.getTime() - Date.now());
        const minutes = Math.ceil(remaining / 60000);

        if (minutes > 0) {
          if (minutes >= 60) {
            const hours = Math.floor(minutes / 60);
            const mins = minutes % 60;
            message += `⏱️ Expected duration: ${hours}h ${mins}m\n`;
          } else {
            message += `⏱️ Expected duration: ${minutes} minute${minutes !== 1 ? 's' : ''}\n`;
          }
          message += `🕐 Expected end: ${endTime.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`;
        } else {
          message += `⏱️ Maintenance ending soon...`;
        }
      } else {
        message += '⏱️ Duration: Indefinite';
      }

      message += '\n\n<i>Please try again later.</i>';

      await sendMessageRateLimited(ctx.api, chatId, message, { parse_mode: 'HTML' });
      return;
    }

    // Privileged role bypass - log for audit
    const roleName = getUserRole(ctx.dbUser!)?.name ?? ctx.dbUser!.role;
    logger.info(`[Maintenance] ${roleName} ${ctx.dbUser!.alias} bypassed maintenance mode`);
  }

  // Check global content restrictions
  const canBypass =
    (getUserRole(ctx.dbUser!)?.bypass_content_restrictions ?? false) ||
    ctx.dbUser!.is_whitelisted;

  if (!canBypass) {
    if (settingsManager.getMessagesRestricted() && messageType === "text") {
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        "🔒 <b>Messages Restricted</b>\n\n" +
          "Text messages are currently restricted by administrators. " +
          "Only whitelisted users can send messages at this time.",
        { parse_mode: "HTML" }
      );
      return;
    }

    if (messageType !== "text" && settingsManager.isMediaTypeRestricted(messageType)) {
      const label = MEDIA_TYPE_LABELS[messageType] || "This media type";
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        `🔒 <b>${label} Restricted</b>\n\n` +
          `${label} ${label === "This media type" ? "is" : "are"} currently restricted by administrators. ` +
          "Only whitelisted users can send this type of content at this time.",
        { parse_mode: "HTML" }
      );
      return;
    }
  }

  // Log incoming message details for debugging
  const hasReplyToMessage = "reply_to_message" in msg && !!(msg as any).reply_to_message;
  logger.info(
    `[RELAY] Incoming message: user=${userId}, type=${messageType}, ` +
      `hasMediaGroupId=${"media_group_id" in msg}, ` +
      `mediaGroupId=${(msg as any).media_group_id || "none"}, ` +
      `messageId=${msg.message_id}, ` +
      `hasReplyTo=${hasReplyToMessage}${hasReplyToMessage ? `, replyToMsgId=${(msg as any).reply_to_message.message_id}` : ""}`
  );

  // Check if sender should be throttled (has pending messages in queue)
  // Skip throttling for media groups - they have their own buffering logic
  // Skip throttling for federated incoming — already rate-limited by the origin bot.
  const isMediaGroup = "media_group_id" in msg && msg.media_group_id;
  if (!isMediaGroup && !(ctx as any).state?.federated && shouldThrottleSender(userId)) {
    logger.info(`[RELAY] Sender ${userId} is being throttled, queuing message`);

    // Queue this message for later processing
    const queued = queueSenderMessage(ctx, msg, messageType);

    if (!queued) {
      // Queue is full - notify user
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        "⚠️ <b>Too Many Messages</b>\n\n" +
          "You're sending messages too quickly. Please slow down and try again.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Provide immediate feedback - message is queued
    const stats = getSenderQueueStats(userId);
    if (stats && stats.queueLength > 0) {
      try {
        const feedbackMsg = await ctx.api.sendMessage(
          chatId,
          `📬 <b>Message Queued</b>\n\n` +
          `Position in queue: ${stats.queueLength}\n` +
          `Estimated relay time: ${Math.round(stats.queueLength * 0.5)} seconds`,
          { parse_mode: "HTML" }
        );

        // Delete feedback after 10 seconds (increased from 3s for better visibility)
        setTimeout(async () => {
          try {
            await ctx.api.deleteMessage(
              chatId,
              feedbackMsg.message_id
            );
          } catch (e) {
            // Ignore deletion errors
          }
        }, 10000);
      } catch (e) {
        logger.warn("Failed to send queue feedback", { error: e });
      }
    }

    // Start processing the queue (will process this and any other queued messages)
    // This runs in the background - don't await
    processSenderQueue(userId, handleSingleMessage).catch((error) => {
      logger.error(
        `[SENDER_THROTTLE] Error processing queue for user ${userId}`,
        { error }
      );
    });

    return;
  }

  // The following content checks are bypassed for federated incoming messages —
  // the origin bot already validated links, usernames, and forwarded-from-bot state.
  if (!(ctx as any).state?.federated) {
    // Check for links in message text or caption
    const messageText =
      ("text" in msg && msg.text) || ("caption" in msg && msg.caption) || "";
    if (containsLinks(messageText) && !canPostLinks(ctx.dbUser!)) {
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        "⚠️ <b>Links Not Allowed</b>\n\n" +
          "Only moderators and administrators can post links in the lobby.\n" +
          "Please remove any URLs from your message.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check for usernames in message text or caption (if blocking enabled)
    if (settingsManager.getUsernameBlockingEnabled()) {
      const messageText =
        ("text" in msg && msg.text) || ("caption" in msg && msg.caption) || "";
      const messageEntities =
        ("entities" in msg && msg.entities) ||
        ("caption_entities" in msg && msg.caption_entities) ||
        undefined;

      if (
        containsUsernames(messageText, messageEntities) &&
        !canPostUsernames(ctx.dbUser!)
      ) {
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Usernames Not Allowed</b>\n\n" +
            "Only moderators and administrators can post Telegram usernames (@username) in the lobby.\n" +
            "Please remove any usernames from your message.",
          { parse_mode: "HTML" }
        );
        return;
      }
    }

    // Reject messages forwarded from the bot itself
    if (isForwardedFromBot(ctx, msg)) {
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        "⚠️ <b>Forwarded Message Rejected</b>\n\n" +
          "You cannot forward messages from this bot back to the lobby.",
        { parse_mode: "HTML" }
      );
      return;
    }
  }

  // Check if media is globally blocked by admin
  // Skip for federated incoming — the origin bot already performed content checks.
  if (!(ctx as any).state?.federated) {
    const isBlocked = await checkForBlockedMedia(msg, messageType);
    if (isBlocked) {
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        "❌ This media has been blocked by moderators.",
        { parse_mode: "HTML" }
      );

      logger.info("User attempted to send blocked media", {
        userId: ctx.dbUser!.id,
        alias: ctx.dbUser!.alias,
        messageType,
      });

      return;
    }

    // Tiered duplicate evaluator: tier 0 (self) + tier 1 (cross-user file_unique_id).
    const dupResult = await evaluateDuplicate(
      ctx.dbUser!.id,
      msg,
      messageType
    );
    if (dupResult) {
      const isTier0 = dupResult.tier === 0;
      const action = dupResult.action;

      // User-facing DM. Tier 0 keeps the legacy "you already sent this"
      // copy; tier 1+ uses a neutral message that doesn't expose which tier
      // caught them (cheat-aiding signal).
      if (isTier0) {
        const windowMinutes = settingsManager.getDuplicateDetectionWindowMinutes();
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Duplicate Media Detected</b>\n\n" +
            `You already sent this exact media within the last ${windowMinutes} minute${windowMinutes !== 1 ? "s" : ""}.\n` +
            "Please wait before sending it again.",
          { parse_mode: "HTML" }
        );
      } else {
        // Build the dispute callback payload. Two shapes:
        //   tier 2 (file already stored): inline IDs — `dedupe_dispute:t2:<prevMsg>:<newFid>:<prevFid>`
        //   tier 1 (file not stored): persist a short-lived candidate row and pass its ID
        const prevFid = (dupResult as { previousFileId?: number }).previousFileId;
        const newFidInline = (dupResult as { newFileId?: number }).newFileId;
        let disputeCallback: string;

        if (dupResult.tier === 2 && prevFid && newFidInline) {
          // Tier 2 with both IDs available — encode inline, no candidate row needed.
          disputeCallback = `dedupe_dispute:t2:${dupResult.previousMessageId}:${newFidInline}:${prevFid}`;
        } else {
          // Tier 1 (or tier 2 without an inline new_file_id): persist a candidate.
          const fileData = extractFileData(msg);
          const { createDisputeCandidate } = await import(
            "../../services/disputeService"
          );
          const candidateId = await createDisputeCandidate({
            telegramFileId: fileData?.file_id ?? "",
            telegramFileUniqueId: fileData?.file_unique_id ?? "",
            mimeType: fileData?.mime_type ?? null,
            mediaType: messageType,
            senderUserId: ctx.dbUser!.id,
            previousMessageId: dupResult.previousMessageId,
            previousFileId: prevFid ?? null,
            tier: dupResult.tier === 2 ? 2 : 1,
          });
          disputeCallback = `dedupe_dispute:c:${candidateId}`;
        }

        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Duplicate Media Detected</b>\n\n" +
            "This media was already shared in the lobby recently.",
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [[
                { text: "This isn't a duplicate", callback_data: disputeCallback },
              ]],
            },
          }
        );

        // Strike-counter + auto-flag for block_and_flag (preserved from existing code).
        if (action === "block_and_flag") {
          const strikeCount = recordCrossUserStrike(ctx.dbUser!.id);
          if (strikeCount >= 3) {
            try {
              const { createFlag } = await import("../../services/flagService");
              await createFlag(
                ctx.dbUser!.id,
                dupResult.previousMessageId,
                `3 cross-user duplicate strikes in 24h (user_id=${ctx.dbUser!.id}, alias=${ctx.dbUser!.alias})`
              );
            } catch (err) {
              logError(err as Error, { action: "flag-on-cross-user-duplicate" });
            }
          }
        }
      }

      // Quota crediting:
      //   tier 0 (self-dupe): never credit — preserves current behavior.
      //   tier 1 + silent_block: credit (the "soft" action; user gets credit
      //     for the attempt even though we won't relay).
      //   tier 1 + block_no_quota / block_and_flag: do not credit.
      if (!isTier0 && action === "silent_block") {
        try {
          if (!hasMetInitialQuota(ctx.dbUser!)) {
            await incrementInitialMediaCount(ctx.dbUser!.id, 1);
          } else {
            await incrementWeeklyMediaCount(ctx.dbUser!.id, 1);
          }
        } catch (err) {
          logError(err as Error, { action: "quota-credit-on-silent-block" });
        }
      }

      logger.info("Duplicate media blocked", {
        userId: ctx.dbUser!.id,
        alias: ctx.dbUser!.alias,
        tier: dupResult.tier,
        action,
        previousMessageId: dupResult.previousMessageId,
        quotaCredited: !isTier0 && action === "silent_block",
        messageType,
      });

      return;
    }

    // Check if re-applying user is trying to re-submit previously rejected media
    if (!hasMetInitialQuota(ctx.dbUser!)) {
      const wasPreviouslyRejected = await checkForPreviouslyRejectedMedia(
        ctx.dbUser!.id,
        msg,
        messageType
      );
      if (wasPreviouslyRejected) {
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Previously Submitted Media</b>\n\n" +
            "This media was part of a previous rejected application.\n" +
            "Please submit different photos or videos.",
          { parse_mode: "HTML" }
        );
        return;
      }
    }
  }

  // denyCache check — honor federated spam-deny decisions before running the local validator.
  // Applies to non-federated messages only: if a peer already broadcast deny.spam for this
  // (sender, content) pair, reject here with the same UX as a local spam rejection.
  if (!(ctx as any).state?.federated) {
    const denyContent: string =
      (msg as any).text ?? (msg as any).caption ?? "";
    if (denyContent) {
      const denyKey = computeDenyKey(ctx.dbUser!.telegram_id, denyContent);
      if (isDenied(denyKey)) {
        logger.info("[syncedRelay] message rejected by federated denyCache", {
          sender: ctx.dbUser!.telegram_id,
          userId: ctx.dbUser!.id,
        });
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          `⚠️ <b>Message Rejected</b>\n\n` +
            `⚠️ <b>Spam Detection</b>\n\nYour message was flagged as potential spam by the federation.\n\n` +
            `<i>If you believe this is a mistake, please contact an admin.</i>\n\n` +
            "Please modify your message and try again.",
          { parse_mode: "HTML" }
        );
        return;
      }
    }
  }

  // Validate message content (spam detection, length limits, file validation)
  // Skip for federated incoming — the origin bot already ran content validation.
  // Skip for media-group items here — handleMediaGroupItem runs validation atomically
  // for the whole album so a single failing item doesn't leave the rest as a
  // partial album with holes (see commit history: "items vanish into the void").
  const isMediaGroupForValidation =
    "media_group_id" in msg && (msg as any).media_group_id;
  if (!(ctx as any).state?.federated && !isMediaGroupForValidation) {
    const validationResult = validateMessage(msg as any);
    if (!validationResult.isValid) {
      logger.warn("Message failed content validation", {
        userId: ctx.dbUser!.id,
        alias: ctx.dbUser!.alias,
        reason: validationResult.reason,
        severity: validationResult.severity,
      });

      // Broadcast deny.spam to federation peers so they can reject the same content
      // from the same sender if it arrives via the federated relay path.
      // Only for actual spam rejections — NOT for length/file-type/repeated-chars.
      if (validationResult.isSpam && isSyncedRelayEnabled()) {
        const content: string =
          (msg as any).text ?? (msg as any).caption ?? "";
        if (content) {
          const denyKey = computeDenyKey(ctx.dbUser!.telegram_id, content);
          void broadcastControl({ kind: "deny.spam", denyKey, ttl: 60_000 });
        }
      }

      await sendMessageRateLimited(
        ctx.api,
        chatId,
        `⚠️ <b>Message Rejected</b>\n\n${validationResult.reason}\n\n` +
          "Please modify your message and try again.",
        { parse_mode: "HTML" }
      );
      return;
    }
  }

  // Check for media groups (albums)
  if ("media_group_id" in msg && msg.media_group_id) {
    logger.info(
      `[RELAY] Media group item detected: mediaGroupId=${
        msg.media_group_id
      }, user=${ctx.dbUser!.id}, type=${messageType}`
    );
    // Media groups are buffered and rate limit is checked when the group is processed
    await handleMediaGroupItem(ctx, msg, messageType, msg.media_group_id);
    return;
  } else {
    logger.info(
      `[RELAY] Single message (no media_group_id): user=${
        ctx.dbUser!.id
      }, type=${messageType}`
    );
  }

  // Check user-level rate limiting (anti-spam) for single messages
  // Skip for federated incoming — already rate-limited by the origin bot.
  if (!(ctx as any).state?.federated) {
    const rateLimitCheck = checkUserRateLimit(ctx.dbUser!.id);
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

      await sendMessageRateLimited(ctx.api, chatId, message, {
        parse_mode: "HTML",
      });
      return;
    }
  }

  // Handle single message (text or single media)
  await handleSingleMessage(ctx, msg, messageType);
}

/**
 * Clear all relay state (for emergency recovery)
 * Clears processing message tracking and media group buffers
 */
export function clearAllRelayState(): void {
  processingMessages.clear();
  clearMediaGroupState();
  logger.info(
    "[RELAY] All relay state cleared (processingMessages, processingMediaGroups, mediaGroupBuffers)"
  );
}
