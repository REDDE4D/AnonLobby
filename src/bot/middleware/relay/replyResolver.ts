// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Reply Resolver Module
 *
 * Handles resolution of reply chains when a user replies to a relayed message.
 * Performs retry-based mapping lookup to handle race conditions with batch storage,
 * and prepares quoted fallback text when the original mapping cannot be found.
 */

import { Message as TelegramMessage } from "grammy/types";
import { MessageType } from "../../../types/database";
import {
  getMessageById,
  getMessageType,
} from "../../services/mediaService";
import { getUserById } from "../../services/user";
import { getRankEmoji } from "../../services/rankService";
import { logger } from "../../../utils/logger";
import {
  formatQuotedMessage,
  parseRelayedMessageHeader,
} from "../../../utils/messageFormatting";
import { getOriginalMessageId } from "./messageMapper";

/**
 * Result of resolving a reply chain
 */
export interface ReplyResolutionResult {
  /** Database ID of the original message being replied to */
  replyToMessageId: number | undefined;
  /** Alias of the user who sent the original message */
  repliedToAlias: string | undefined;
  /** Formatted quote prefix for fallback display */
  quotedMessagePrefix: string | undefined;
}

/**
 * Retry delays for mapping lookup (in milliseconds).
 * More aggressive delays to handle large relays that can take 30-60 seconds.
 * Total wait: up to 6.7 seconds across 5 retries.
 */
const RETRY_DELAYS = [200, 500, 1000, 2000, 3000];
const MAX_RETRIES = RETRY_DELAYS.length;

/**
 * Resolve a reply chain for a message that is replying to another relayed message.
 *
 * Uses retry logic to handle the race condition where mappings are batch-stored
 * AFTER relay completes, creating a timing window where fast replies might not
 * find the mapping yet.
 *
 * Falls back to parsing the relayed message header directly if the mapping
 * cannot be found after retries.
 *
 * @param msg - The incoming Telegram message
 * @param userId - Database user ID of the sender
 * @param telegramId - Telegram user ID of the sender
 * @returns Resolution result with reply info, or all-undefined if not a reply
 */
export async function resolveReplyChain(
  msg: TelegramMessage,
  userId: number,
  telegramId: number
): Promise<ReplyResolutionResult> {
  const emptyResult: ReplyResolutionResult = {
    replyToMessageId: undefined,
    repliedToAlias: undefined,
    quotedMessagePrefix: undefined,
  };

  // DEBUG: Log reply_to_message detection
  const hasReplyProperty = "reply_to_message" in msg;
  const replyValue = (msg as any).reply_to_message;
  logger.info(`[REPLY_DEBUG] Checking for reply: hasProperty=${hasReplyProperty}, value=${replyValue ? 'present' : 'missing'}, msgId=${msg.message_id}`);
  if (replyValue) {
    logger.info(`[REPLY_DEBUG] reply_to_message details: message_id=${replyValue.message_id}, from=${JSON.stringify(replyValue.from)}`);
  }

  if (!("reply_to_message" in msg) || !msg.reply_to_message) {
    return emptyResult;
  }

  // Attempt to find the original message mapping with retries
  const originalDbMessageId = await lookupOriginalMessageWithRetries(
    telegramId,
    msg.reply_to_message.message_id,
    userId
  );

  if (originalDbMessageId) {
    return resolveFromMapping(originalDbMessageId);
  }

  // FALLBACK: Could not find reply mapping after retries
  logger.warn(
    `Reply mapping not found after ${MAX_RETRIES} retries, using quoted fallback ` +
      `for user ${userId} replying to telegram_msg_id ${msg.reply_to_message.message_id}`
  );

  return resolveFromMessageContent(msg.reply_to_message);
}

/**
 * Look up the original database message ID with retry logic.
 *
 * Retries with exponential backoff to handle the race condition where
 * batch-stored mappings may not be available immediately after relay.
 */
async function lookupOriginalMessageWithRetries(
  telegramId: number,
  replyToTelegramMessageId: number,
  userId: number
): Promise<number | undefined> {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const originalDbMessageId = await getOriginalMessageId(
      telegramId,
      replyToTelegramMessageId,
      userId
    );

    if (originalDbMessageId) {
      return originalDbMessageId;
    }

    if (attempt < MAX_RETRIES - 1) {
      // Wait before retry with exponential backoff
      await new Promise((resolve) =>
        setTimeout(resolve, RETRY_DELAYS[attempt])
      );
      logger.debug(
        `Retry ${attempt + 1}/${MAX_RETRIES} for reply mapping lookup - user ${
          userId
        } replying to telegram_msg_id ${replyToTelegramMessageId}`
      );
    }
  }

  return undefined;
}

/**
 * Resolve reply information from a successful mapping lookup.
 * Fetches the original message and sender to build the reply context.
 */
async function resolveFromMapping(
  originalDbMessageId: number
): Promise<ReplyResolutionResult> {
  const originalMessage = await getMessageById(originalDbMessageId);
  if (!originalMessage) {
    return {
      replyToMessageId: undefined,
      repliedToAlias: undefined,
      quotedMessagePrefix: undefined,
    };
  }

  const originalSender = await getUserById(originalMessage.sender_user_id);
  if (!originalSender) {
    return {
      replyToMessageId: undefined,
      repliedToAlias: undefined,
      quotedMessagePrefix: undefined,
    };
  }

  const repliedToAlias = originalSender.alias || undefined;
  logger.debug(
    `Reply detected: replying to message ${originalDbMessageId} from ${repliedToAlias}`
  );

  // Always prepare fallback quote in case some recipients don't have the original
  // (e.g., they blocked the sender, or partial relay failure)
  const quotedMessagePrefix = formatQuotedMessage({
    senderAlias: originalSender.alias || "Unknown",
    senderRankEmoji: getRankEmoji(originalSender.reputation),
    messageType: originalMessage.type,
    content: originalMessage.caption || undefined,
  });

  return {
    replyToMessageId: originalDbMessageId,
    repliedToAlias,
    quotedMessagePrefix,
  };
}

/**
 * Resolve reply information by parsing the content of the relayed message directly.
 * Used as a fallback when the mapping lookup fails after all retries.
 *
 * This happens when:
 * 1. User replied extremely fast (race condition with batch storage)
 * 2. Mapping was never stored (partial batch failure)
 * 3. Cache evicted and DB lookup failed
 */
function resolveFromMessageContent(
  replyMsg: TelegramMessage
): ReplyResolutionResult {
  if (!("text" in replyMsg || "caption" in replyMsg)) {
    return {
      replyToMessageId: undefined,
      repliedToAlias: undefined,
      quotedMessagePrefix: undefined,
    };
  }

  const content =
    ("text" in replyMsg ? replyMsg.text : (replyMsg as any).caption) || "";

  // Parse the relayed message format to extract alias/rank
  // Format is usually: "[emoji] Alias\n\n[content]"
  const parsed = parseRelayedMessageHeader(content);

  const quotedMessagePrefix = formatQuotedMessage({
    senderAlias: parsed.alias || "Unknown",
    senderRankEmoji: parsed.emoji || "",
    messageType:
      getMessageType({ message: replyMsg } as any) || ("text" as MessageType),
    content: parsed.content,
  });

  logger.info(
    `Using fallback quote for reply: alias=${parsed.alias}, emoji=${parsed.emoji}`
  );

  return {
    replyToMessageId: undefined,
    repliedToAlias: undefined,
    quotedMessagePrefix,
  };
}
