// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// src/bot/services/syncedRelay/controlBus.ts
import type { BotContext } from "../../middleware/auth";
import type { SentinelEnvelope } from "./sentinel";
import { addDeny } from "./denyCache";
import { logger } from "../../../utils/logger";
import { encodeSentinel } from "./sentinel";
import { listPeers, getActiveSecrets } from "./peerAllowlist";
import { getWorkerBotClient } from "../../../workers/shared/botClient";
import { settingsManager } from "../../../utils/settingsManager";
import { query, queryOne } from "../../../db";

export interface DenySpamPayload {
  kind: "deny.spam";
  denyKey: string;
  ttl: number;
}

export interface ReactionSetPayload {
  kind: "reaction.set" | "reaction.clear";
  originMessageId: number;
  emoji: string;
  countDelta: number;
  fromBotId: string;
}

/**
 * Broadcast from origin to all peers after computing the new aggregate.
 * Peers overwrite their local mirror with aggregateCount (not accumulate).
 */
export interface ReactionAggregatePayload {
  kind: "reaction.aggregate";
  originMessageId: number;
  emoji: string;
  aggregateCount: number;
}

export type ControlPayload =
  | DenySpamPayload
  | ReactionSetPayload
  | ReactionAggregatePayload
  | { kind: string };

export async function handleControlMessage(
  ctx: BotContext,
  payload: string,
  envelope: SentinelEnvelope,
): Promise<void> {
  let parsed: ControlPayload;
  try {
    parsed = JSON.parse(payload);
  } catch {
    logger.warn("[controlBus] malformed control payload", { origin: envelope.o });
    return;
  }

  logger.info("[metric] federation.control.received", { kind: (parsed as any).kind });

  switch (parsed.kind) {
    case "deny.spam": {
      const p = parsed as DenySpamPayload;
      if (typeof p.denyKey === "string" && typeof p.ttl === "number") {
        addDeny(p.denyKey, Math.min(p.ttl, 5 * 60 * 1000));
      }
      return;
    }
    case "reaction.set":
    case "reaction.clear": {
      const p = parsed as ReactionSetPayload;
      if (
        typeof p.originMessageId !== "number" ||
        typeof p.emoji !== "string" ||
        typeof p.countDelta !== "number"
      ) {
        logger.warn("[controlBus] malformed reaction payload", { parsed });
        return;
      }

      // 1. Update origin's local mirror of federated reaction counts.
      //    We clamp to 0 so retries don't produce negative counts.
      await query(
        `UPDATE messages
            SET federated_reactions =
                  COALESCE(federated_reactions, '{}'::jsonb)
                  || jsonb_build_object(
                       $2::text,
                       GREATEST(
                         0,
                         COALESCE((federated_reactions ->> $2)::int, 0) + $3::int
                       )
                     )
          WHERE id = $1`,
        [p.originMessageId, p.emoji, p.countDelta],
      );

      // 2. Fetch the new aggregate count for this emoji.
      const total = await queryOne<{ count: number }>(
        `SELECT COALESCE((federated_reactions ->> $2)::int, 0) AS count
           FROM messages
          WHERE id = $1`,
        [p.originMessageId, p.emoji],
      );

      // 3. Re-broadcast the absolute aggregate to all peers so each peer
      //    can display the correct total (overwrite, not accumulate).
      await broadcastControl({
        kind: "reaction.aggregate",
        originMessageId: p.originMessageId,
        emoji: p.emoji,
        aggregateCount: total?.count ?? 0,
      });

      logger.debug("[controlBus] processed reaction delta, re-broadcast aggregate", {
        originMessageId: p.originMessageId,
        emoji: p.emoji,
        countDelta: p.countDelta,
        newAggregate: total?.count ?? 0,
      });

      // TODO (Task 5.2 follow-up): refresh the rendered reaction keyboard on the
      // origin bot's local copy of the message by calling
      // updateAllRelayedMessagesWithReactions(). This requires access to a bot Api
      // instance here — wire in when the worker/handler context is available.

      return;
    }
    case "reaction.aggregate": {
      const p = parsed as ReactionAggregatePayload;
      if (
        typeof p.originMessageId !== "number" ||
        typeof p.emoji !== "string" ||
        typeof p.aggregateCount !== "number"
      ) {
        logger.warn("[controlBus] malformed reaction.aggregate payload", { parsed });
        return;
      }

      // Peer received the authoritative aggregate from origin — update local
      // federated_reactions mirror so local reaction display can include remote counts.
      await query(
        `UPDATE messages
            SET federated_reactions =
                  COALESCE(federated_reactions, '{}'::jsonb)
                  || jsonb_build_object($2::text, $3::int)
          WHERE id = $1`,
        [p.originMessageId, p.emoji, p.aggregateCount],
      );

      logger.debug("[controlBus] applied reaction.aggregate to local mirror", {
        originMessageId: p.originMessageId,
        emoji: p.emoji,
        aggregateCount: p.aggregateCount,
      });

      // TODO (Task 5.2 follow-up): refresh the local rendered keyboard for the
      // federated copy of this message — same as origin-side TODO above.

      return;
    }
    default:
      logger.debug("[controlBus] unknown control kind", { kind: (parsed as any).kind });
      return;
  }
}

/**
 * Broadcast a control payload to every peer in the federation. Fire-and-forget.
 * Used for deny.spam (all peers), reaction events to origin, and reply lookups.
 */
export async function broadcastControl(
  payload: ControlPayload,
  recipients?: Array<{ username: string }>,
): Promise<void> {
  const peers = recipients ?? listPeers();
  if (peers.length === 0) return;

  const secrets = getActiveSecrets();
  if (secrets.length === 0) return;

  const myBotId = settingsManager.getDashboardBotId();
  if (!myBotId) return;

  logger.info("[metric] federation.control.sent", {
    kind: (payload as any).kind,
    peerCount: peers.length,
  });

  const api = getWorkerBotClient();
  const body = JSON.stringify(payload);

  await Promise.all(
    peers.map(async (peer) => {
      try {
        const wire = encodeSentinel(
          { v: 1, k: "ctrl", o: myBotId, m: 0, a: "", r: 0, h: 0 },
          body,
          secrets[0],
        );
        await api.sendMessage(`@${peer.username}`, wire, {
          parse_mode: "HTML",
          disable_notification: true,
        } as any);
      } catch (err) {
        logger.warn("[controlBus] broadcast to peer failed", {
          peer: peer.username,
          err: (err as Error).message,
        });
      }
    }),
  );
}

// ---------------------------------------------------------------------------
// Reaction coalescer — Phase 5
// ---------------------------------------------------------------------------

interface PendingReaction {
  emoji: string;
  countDelta: number;
}

const reactionBuffer = new Map<string, PendingReaction[]>();
const reactionTimers = new Map<string, NodeJS.Timeout>();
const REACTION_DEBOUNCE_MS = 250;

function bufferKey(originMessageId: number, peerUsername: string): string {
  return `${peerUsername}:${originMessageId}`;
}

/**
 * Queue a reaction event for the origin bot, debounced 250 ms per
 * (originMsg, peer). Coalesces multiple deltas on the same emoji so that
 * rapid-fire local reactions result in a single control message to the peer.
 */
export function queueReactionToOrigin(
  originMessageId: number,
  originPeerUsername: string,
  payload: ReactionSetPayload,
): void {
  const key = bufferKey(originMessageId, originPeerUsername);
  const list = reactionBuffer.get(key) ?? [];
  // collapse: same emoji → sum deltas
  const existing = list.find((p) => p.emoji === payload.emoji);
  if (existing) {
    existing.countDelta += payload.countDelta;
  } else {
    list.push({ emoji: payload.emoji, countDelta: payload.countDelta });
  }
  reactionBuffer.set(key, list);

  // First queue for this key schedules the flush; subsequent queues within the
  // window do NOT reset the timer.
  if (reactionTimers.has(key)) return;
  reactionTimers.set(
    key,
    setTimeout(() => flushReactions(originMessageId, originPeerUsername), REACTION_DEBOUNCE_MS),
  );
}

async function flushReactions(originMessageId: number, peerUsername: string): Promise<void> {
  const key = bufferKey(originMessageId, peerUsername);
  const buffered = reactionBuffer.get(key) ?? [];
  reactionBuffer.delete(key);
  reactionTimers.delete(key);

  const nonZero = buffered.filter((r) => r.countDelta !== 0);
  if (nonZero.length > 0) {
    logger.info("[metric] federation.control.coalesced", { coalescedCount: nonZero.length });
  }

  for (const r of buffered) {
    if (r.countDelta === 0) continue;
    try {
      await broadcastControl(
        {
          kind: r.countDelta > 0 ? "reaction.set" : "reaction.clear",
          originMessageId,
          emoji: r.emoji,
          countDelta: r.countDelta,
          fromBotId: settingsManager.getDashboardBotId() ?? "",
        },
        [{ username: peerUsername }],
      );
    } catch (err) {
      logger.warn("[controlBus] flushReactions broadcast failed", {
        peer: peerUsername,
        emoji: r.emoji,
        err: (err as Error).message,
      });
    }
  }
}

/** Test-only. */
export function __resetForTests(): void {
  reactionBuffer.clear();
  for (const timer of reactionTimers.values()) {
    clearTimeout(timer);
  }
  reactionTimers.clear();
}
