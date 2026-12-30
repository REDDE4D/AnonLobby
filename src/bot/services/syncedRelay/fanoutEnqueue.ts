// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation Fanout Enqueue Helper (Task 3.3)
 *
 * After local relay completes, enqueue one federation-fanout BullMQ job per
 * peer so the federationFanoutJobProcessor can forward the message to every
 * bot in the synced-relay federation.
 *
 * This helper is called from FOUR relay paths:
 *   1. singleMessageProcessor.ts  — legacy in-process relay (queueEnabled=false)
 *   2. relayJobProcessor.ts       — worker queue path (queueEnabled=true)
 *   3. mediaGroup/processor.ts    — legacy in-process media-group relay
 *   4. mediaGroupJobProcessor.ts  — worker queue media-group relay
 *
 * Loop-break guarantee: `receivedFederated=true` is set when the message
 * arrived through the federationGate (ctx.state.federated). We never
 * re-fanout those messages, preventing infinite relay loops.
 */

import { isSyncedRelayEnabled, getSyncedRelayPeers } from "../federationService";
import { enqueueFederationFanoutJob } from "../../../queue";
import type { MessageType, FileData } from "../../../types/database";
import { settingsManager } from "../../../utils/settingsManager";
import { logger } from "../../../utils/logger";

export interface EnqueueFanoutInput {
  originMessageId: number;
  originAlias: string;
  originReputation: number;
  messageType: MessageType;
  body?: string;
  fileData?: FileData;
  /**
   * Task 5.3 — cross-bot reply resolution.
   * The origin_message_id of the parent being replied to, on its originating peer bot.
   * Undefined when the message is not a reply or the parent is not federated.
   */
  replyToOriginMessageId?: number;
  /**
   * The origin_bot_id of the bot that sent the parent message.
   * Paired with replyToOriginMessageId. Both must be set or both undefined.
   */
  replyToOriginBotId?: string;
}

/**
 * After local relay completes, enqueue one federation-fanout job per peer.
 *
 * No-op when:
 *   - `receivedFederated` is true (loop break — do not re-fanout)
 *   - synced relay is disabled in this federation
 *   - this bot has no peers, or the bot ID is not yet known
 *
 * Errors are caught and logged — a fanout failure must never mask a
 * successful local relay.
 */
export async function maybeEnqueueFederationFanout(
  input: EnqueueFanoutInput,
  receivedFederated: boolean,
): Promise<void> {
  // Loop-break: messages received from a peer must not be re-fanned out
  if (receivedFederated) return;

  if (!isSyncedRelayEnabled()) return;

  const fed = getSyncedRelayPeers();
  if (!fed || fed.peers.length === 0) return;

  const myBotId = settingsManager.getDashboardBotId();
  if (!myBotId) {
    logger.warn("[syncedRelay/fanout] getDashboardBotId() returned null — skipping fanout");
    return;
  }

  try {
    await Promise.all(
      fed.peers.map((peer) =>
        enqueueFederationFanoutJob({
          peerBotId: peer.botId,
          peerBotUsername: peer.username,
          originBotId: myBotId,
          originMessageId: input.originMessageId,
          originAlias: input.originAlias,
          originReputation: input.originReputation,
          messageType: input.messageType,
          body: input.body,
          fileData: input.fileData,
          createdAt: Date.now(),
          replyToOriginMessageId: input.replyToOriginMessageId,
          replyToOriginBotId: input.replyToOriginBotId,
        }),
      ),
    );
    logger.debug(
      `[syncedRelay/fanout] enqueued fanout for message ${input.originMessageId} to ${fed.peers.length} peer(s)`,
    );
  } catch (err) {
    // Do not throw — local relay already succeeded
    logger.error("[syncedRelay/fanout] failed to enqueue federation fanout job(s)", {
      originMessageId: input.originMessageId,
      peerCount: fed.peers.length,
      error: err,
    });
  }
}
