// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { createHmac, timingSafeEqual } from "node:crypto";

export type SentinelKind = "relay" | "ctrl";

export interface SentinelEnvelope {
  /** Schema version — current = 1. */
  v: number;
  /** Kind of sentinel. */
  k: SentinelKind;
  /** Origin dashboard botId. */
  o: string;
  /** Origin messages.id. */
  m: number;
  /** Origin alias snapshot (for relay) or empty (for ctrl). */
  a: string;
  /** Origin reputation snapshot. */
  r: number;
  /** Hop count. Origin sends 0; receiver rejects >=1. */
  h: number;
  /**
   * Task 5.3 — cross-bot reply resolution.
   * `rOM` = replyToOriginMessageId: the origin_message_id of the parent being replied to.
   * `rOB` = replyToOriginBotId: the origin_bot_id of the bot that sent the parent.
   * Both are optional and absent when the message is not a reply to a federated message.
   * When present, the receiving peer queries relayed_messages for its local mirror of the parent.
   */
  rOM?: number;
  /** replyToOriginBotId — see rOM above. */
  rOB?: string;
}

export class SentinelDecodeError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = "SentinelDecodeError";
  }
}

const ZWS = "​"; // zero-width space — visually invisible delimiter
const SUPPORTED_VERSION = 1;

/**
 * Canonicalize the envelope as a stable JSON string for HMAC computation.
 * Keys are emitted in fixed alphabetical order; the `sig` field is omitted.
 * Optional fields (rOM, rOB) are included when present so HMAC covers the full
 * reply-resolution context; they are omitted entirely when absent (not serialized
 * as null/undefined) for backward compatibility with older senders that don't set them.
 */
function canonicalize(env: SentinelEnvelope): string {
  // Build the canonical object with required fields in alphabetical order.
  // Optional reply fields rOB / rOM are appended only when defined, preserving
  // alphabetical order (rOB < rOM).
  const base: Record<string, unknown> = {
    a: env.a,
    h: env.h,
    k: env.k,
    m: env.m,
    o: env.o,
    r: env.r,
  };
  if (env.rOB !== undefined) base.rOB = env.rOB;
  if (env.rOM !== undefined) base.rOM = env.rOM;
  base.v = env.v;
  return JSON.stringify(base);
}

function sign(env: SentinelEnvelope, payload: string, secret: string): string {
  const h = createHmac("sha256", secret);
  h.update(canonicalize(env));
  h.update("\n");
  h.update(payload);
  return h.digest("base64url");
}

/**
 * Build the wire form: ZWS + JSON({...env, sig}) + ZWS + payload.
 * Note: encode does NOT validate `v` — the decoder enforces version
 * compatibility, which keeps test fixtures simple.
 */
export function encodeSentinel(
  env: SentinelEnvelope,
  payload: string,
  secret: string,
): string {
  const sig = sign(env, payload, secret);
  const json = JSON.stringify({ ...env, sig });
  return `${ZWS}${json}${ZWS}${payload}`;
}

/**
 * Parse and verify the wire form. `secrets` is the ordered list of acceptable
 * secrets — pass [current, previous] to support rotation grace windows.
 *
 * Throws SentinelDecodeError on any failure (no envelope, bad JSON, version,
 * hop, signature mismatch).
 */
export function decodeSentinel(
  wire: string,
  secrets: string[],
): { envelope: SentinelEnvelope; payload: string } {
  if (!wire.startsWith(ZWS)) {
    throw new SentinelDecodeError("no sentinel prefix");
  }
  const second = wire.indexOf(ZWS, 1);
  if (second < 2) {
    throw new SentinelDecodeError("malformed sentinel delimiters");
  }
  const json = wire.slice(1, second);
  const payload = wire.slice(second + 1);

  let parsed: SentinelEnvelope & { sig?: string };
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SentinelDecodeError("envelope is not valid JSON");
  }

  if (parsed.v !== SUPPORTED_VERSION) {
    throw new SentinelDecodeError(`unsupported schema version ${parsed.v}`);
  }
  if (parsed.h !== 0) {
    throw new SentinelDecodeError(`hop count must be 0, got ${parsed.h}`);
  }
  if (!parsed.sig || typeof parsed.sig !== "string") {
    throw new SentinelDecodeError("missing sig");
  }

  const env: SentinelEnvelope = {
    v: parsed.v,
    k: parsed.k,
    o: parsed.o,
    m: parsed.m,
    a: parsed.a,
    r: parsed.r,
    h: parsed.h,
    // Task 5.3 — optional reply fields (absent in older wire formats)
    ...(parsed.rOM !== undefined && { rOM: parsed.rOM }),
    ...(parsed.rOB !== undefined && { rOB: parsed.rOB }),
  };

  const sigBuf = Buffer.from(parsed.sig, "base64url");
  let valid = false;
  for (const secret of secrets) {
    const expected = Buffer.from(sign(env, payload, secret), "base64url");
    if (sigBuf.length === expected.length && timingSafeEqual(sigBuf, expected)) {
      valid = true;
      break;
    }
  }
  if (!valid) {
    throw new SentinelDecodeError("HMAC mismatch");
  }

  return { envelope: env, payload };
}
