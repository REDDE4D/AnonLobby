// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Resync Helper
 *
 * Shared self-healing logic for topic-scoped relay. When a relay attempt fails
 * because the recipient's (or sender's) forum topic thread was deleted on their
 * side (`isThreadNotFound`), this helper recreates the topic in that chat and
 * retries the relay exactly once with the new thread id.
 *
 * Extracted from `singleMessageProcessor.ts` where the identical block appeared
 * twice (once for the sender, once per recipient). Behavior is byte-identical to
 * the original inlined blocks — same guard conditions, same `[TOPIC_RESYNC]` log
 * text, same single-retry semantics.
 */

import { BotContext } from "../auth";
import { logger } from "../../../utils/logger";
import * as topicService from "../../services/topicService";

/**
 * Options for {@link resyncTopicAndRetry}.
 */
export interface ResyncTopicAndRetryOptions<T extends { isThreadNotFound?: boolean }> {
  /** The result of the initial relay attempt. */
  relayResult: T;
  /** The lobby topic id this relay was scoped to (or null). */
  lobbyTopicId: number | null;
  /** The thread id that was used for the initial attempt. */
  threadId: number | null | undefined;
  /** The chat owner whose topic needs resyncing (sender or recipient). */
  chatOwner: {
    /** DB user id of the chat owner. */
    userId: number;
    /** Telegram id of the chat owner. */
    telegramId: number;
  };
  /** Log label for [TOPIC_RESYNC] messages. */
  ownerLabel: "sender" | "recipient";
  /** Callback that re-runs the relay with the new thread id. */
  retryRelay: (newThreadId: number) => Promise<T>;
}

/**
 * Self-healing topic resync: if a relay result indicates the target thread was
 * not found, recreate the topic in the chat owner's chat and retry the relay
 * once with the freshly-created thread id.
 *
 * Returns the (possibly retried) relay result. If any guard fails (no topic,
 * thread recreation failed, etc.) the original `relayResult` is returned
 * unchanged.
 *
 * @param ctx     The bot context for Telegram API access.
 * @param options See {@link ResyncTopicAndRetryOptions}.
 */
export async function resyncTopicAndRetry<
  T extends { isThreadNotFound?: boolean }
>(
  ctx: BotContext,
  options: ResyncTopicAndRetryOptions<T>
): Promise<T> {
  const { relayResult, lobbyTopicId, threadId, chatOwner, ownerLabel, retryRelay } = options;
  if (relayResult?.isThreadNotFound && lobbyTopicId && threadId) {
    const topic = await topicService.getTopicById(lobbyTopicId);
    if (topic) {
      await topicService.deleteThreadMapping(chatOwner.userId, lobbyTopicId);
      const newThreadId = await topicService.createTopicInUserChat(
        ctx.api,
        chatOwner.telegramId,
        chatOwner.userId,
        topic
      );
      if (newThreadId) {
        logger.info(
          `[TOPIC_RESYNC] Recreated topic "${topic.name}" for ${ownerLabel} ${chatOwner.userId}, new thread_id=${newThreadId}`
        );
        return await retryRelay(newThreadId);
      }
    }
  }
  return relayResult;
}
