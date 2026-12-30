// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic Guards Helper
 *
 * Resolves the sender's lobby topic (when topics are enabled and the message
 * carries a thread id) and enforces the three topic-routing guards that gate
 * relay:
 *
 *   1. Closed-topic reject     — message targets a topic flagged `is_closed`.
 *   2. General-thread block     — user has synced topics but sent to General.
 *   3. Unknown-thread reject    — thread id given but no matching topic.
 *
 * Extracted verbatim from `singleMessageProcessor.ts`. The exact `ctx.reply`
 * texts, `message_thread_id` options, and early-return semantics are preserved.
 * When a guard trips, the reply is sent here and `{ rejected: true }` is
 * returned so the caller can early-return. Otherwise `{ rejected: false,
 * lobbyTopicId }` is returned with the resolved lobby topic id (or null).
 */

import { BotContext } from "../auth";
import { Message as TelegramMessage } from "grammy/types";
import { settingsManager } from "../../../utils/settingsManager";
import * as topicService from "../../services/topicService";

export interface TopicGuardResult {
  rejected: boolean;
  lobbyTopicId: number | null;
}

export async function applyTopicGuards(
  ctx: BotContext,
  msg: TelegramMessage,
  userId: number
): Promise<TopicGuardResult> {
  let lobbyTopicId: number | null = null;

  // Resolve sender's topic (if topics are enabled and message has a thread ID)
  if (settingsManager.getTopicsEnabled() && msg.message_thread_id) {
    const topic = await topicService.getTopicByThreadId(
      userId,
      msg.message_thread_id
    );
    if (topic) {
      // Reject messages to closed topics
      if (topic.is_closed) {
        await ctx.reply("This topic is currently closed.", {
          message_thread_id: msg.message_thread_id,
        });
        return { rejected: true, lobbyTopicId: null };
      }
      lobbyTopicId = topic.id;
    }
  }

  // Block messages sent to "All" / General thread when topics are synced for this user
  if (settingsManager.getTopicsEnabled() && !msg.message_thread_id) {
    const hasSyncedTopics = await topicService.userHasTopicMappings(userId);
    if (hasSyncedTopics) {
      await ctx.reply(
        "Please send your message in a specific topic, not the General thread.\n\n" +
          "If you don't see any topics, contact an admin to resync your topics."
      );
      return { rejected: true, lobbyTopicId: null };
    }
  }

  // Reject when thread_id was provided but didn't match any known topic
  if (
    settingsManager.getTopicsEnabled() &&
    msg.message_thread_id &&
    !lobbyTopicId
  ) {
    const hasSyncedTopics = await topicService.userHasTopicMappings(userId);
    if (hasSyncedTopics) {
      await ctx.reply(
        "This topic is not recognized. It may have been removed.\n" +
          "Please use one of the active topics.",
        { message_thread_id: msg.message_thread_id }
      );
      return { rejected: true, lobbyTopicId: null };
    }
  }

  return { rejected: false, lobbyTopicId };
}
