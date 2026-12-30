// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// src/bot/middleware/relay/federationGate.ts
import { MiddlewareFn } from "grammy";
import { BotContext } from "../auth";
import { logger } from "../../../utils/logger";
import { sendAuditLog } from "../../../utils/auditLog";
import {
  isPeerUsername,
  getPeerByUsername,
  getActiveSecrets,
} from "../../services/syncedRelay/peerAllowlist";
import { decodeSentinel, SentinelDecodeError, SentinelEnvelope } from "../../services/syncedRelay/sentinel";
import { handleControlMessage } from "../../services/syncedRelay/controlBus";
import { query } from "../../../db";

export interface FederatedState {
  origin: string;
  originMessageId: number;
  alias: string;
  reputation: number;
  kind: "relay" | "ctrl";
  /**
   * Task 5.3 — cross-bot reply resolution.
   * When the federated message is a reply to another federated message,
   * these carry the origin_bot_id and origin_message_id of the parent so
   * the receiving relay can look up its local mirror and render the reply correctly.
   * Both are absent when the incoming message is not a reply to a federated parent.
   */
  replyToOriginBotId?: string;
  replyToOriginMessageId?: number;
}

declare module "../auth" {
  interface BotContext {
    state?: { federated?: FederatedState; [key: string]: any };
  }
}

/**
 * Runs BEFORE singleMessageProcessor. If an incoming update is from a
 * peer bot in our federation:
 *   - Valid sentinel → strip, mark ctx.state.federated, fall through.
 *   - Missing or bad sentinel → drop (do NOT call next), audit-log.
 * Non-peer messages pass through untouched.
 */
export const federationGate: MiddlewareFn<BotContext> = async (ctx, next) => {
  const fromUsername = ctx.message?.from?.username;
  if (!fromUsername || !ctx.message?.from?.is_bot) {
    return next();
  }
  if (!isPeerUsername(fromUsername)) {
    return next(); // Some other bot — let the rest of the chain decide
  }

  const peer = getPeerByUsername(fromUsername)!;
  const secrets = getActiveSecrets();
  const body =
    typeof ctx.message.text === "string"
      ? ctx.message.text
      : typeof ctx.message.caption === "string"
        ? ctx.message.caption
        : "";

  let envelope: SentinelEnvelope;
  let payload: string;
  try {
    const decoded = decodeSentinel(body, secrets);
    envelope = decoded.envelope;
    payload = decoded.payload;
  } catch (err) {
    const reason = err instanceof SentinelDecodeError ? err.message : "unknown";
    logger.warn("[metric] federation.gate.rejected_hmac", {
      peer: peer.botId,
      reason,
    });
    sendAuditLog(`Peer ${peer.botId} sent message with invalid sentinel: ${reason}`).catch(() => {
      // best-effort audit; do not rethrow
    });
    return; // drop, do not call next
  }

  if (envelope.o !== peer.botId) {
    logger.warn("[metric] federation.gate.rejected_peer", {
      claimedOrigin: envelope.o,
      actualPeer: peer.botId,
    });
    return;
  }

  // Dedup gate: drop duplicate deliveries of the same federated message.
  // INSERT ... ON CONFLICT DO NOTHING returns rowCount=0 if the row already
  // existed, meaning this is a retry from the peer — safe to discard.
  const dedup = await query(
    `INSERT INTO federation_inbox_dedup (origin_bot_id, origin_message_id)
     VALUES ($1, $2)
     ON CONFLICT DO NOTHING
     RETURNING true AS inserted`,
    [envelope.o, envelope.m],
  );
  if (dedup.rowCount === 0) {
    logger.warn("[metric] federation.gate.rejected_dedup", {
      origin: envelope.o,
      originMessageId: envelope.m,
    });
    return;
  }

  // Strip the sentinel from the user-visible body so downstream rendering
  // sees the original payload.
  if (typeof ctx.message.text === "string") {
    (ctx.message as any).text = payload;
  } else if (typeof ctx.message.caption === "string") {
    (ctx.message as any).caption = payload;
  }

  (ctx as any).state = (ctx as any).state ?? {};
  (ctx as any).state.federated = {
    origin: envelope.o,
    originMessageId: envelope.m,
    alias: envelope.a,
    reputation: envelope.r,
    kind: envelope.k,
    // Task 5.3 — cross-bot reply resolution fields (optional)
    ...(envelope.rOB !== undefined && { replyToOriginBotId: envelope.rOB }),
    ...(envelope.rOM !== undefined && { replyToOriginMessageId: envelope.rOM }),
  } satisfies FederatedState;

  if (envelope.k === "ctrl") {
    // Control messages are routed to the bus, NOT down the relay chain.
    try {
      await handleControlMessage(ctx, payload, envelope);
    } catch (err) {
      logger.error("[syncedRelay] control message handler failed", { err });
    }
    return;
  }

  logger.info("[metric] federation.gate.accepted", { origin: envelope.o });

  return next();
};
