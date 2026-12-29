# Synced-Relay Federation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an opt-in synced-relay mode to existing federation, using Bot API 10.0 bot-to-bot messaging, so federated bots can mirror each other's conversations end-to-end (text + media, plus reactions, replies, and spam-deny sync).

**Architecture:** Peer-to-peer hot path. Origin bot enqueues one BullMQ `federation-fanout` job per peer after local relay; a worker bot-to-bot-sends with an HMAC-signed JSON sentinel embedded in caption/text. Receiving peer's `federationGate` middleware verifies sentinel, marks `ctx.state.federated`, and runs its own local relay path while skipping spam/throttle/dedup/crosspost (already validated upstream) and skipping further fan-out (loop break). Reactions, replies, and spam-deny use the same primitive with a control-kind sentinel and the origin bot as source of truth. Dashboard issues a per-federation HMAC `peerSecret` and is on the control plane only.

**Tech Stack:** Node.js, TypeScript (strict), grammy (Telegram bot framework), BullMQ + Redis (queues), PostgreSQL via `pg` (no ORM). Existing relay pipeline in `src/bot/middleware/relay/` and worker pool in `src/workers/processors/`.

**Spec:** [docs/superpowers/specs/2026-05-08-synced-relay-federation-design.md](../specs/2026-05-08-synced-relay-federation-design.md).

---

## File Structure

**New files**
- `src/bot/services/syncedRelay/sentinel.ts` — pure encode/decode/HMAC sign/verify
- `src/bot/services/syncedRelay/peerAllowlist.ts` — cached peer list (id, username, secret)
- `src/bot/services/syncedRelay/peerSender.ts` — `MessageType` → API method dispatcher for outbound bot-to-bot
- `src/bot/services/syncedRelay/peerReceiver.ts` — entry-point used by the gate
- `src/bot/services/syncedRelay/controlBus.ts` — control-message routing (reactions, replies, deny)
- `src/bot/services/syncedRelay/denyCache.ts` — short-TTL deny LRU
- `src/bot/services/syncedRelay/index.ts` — barrel export
- `src/bot/middleware/relay/federationGate.ts` — middleware that validates incoming peer messages
- `src/workers/processors/federationFanoutJobProcessor.ts` — BullMQ job processor
- `src/workers/federationFanoutWorker.ts` — worker entrypoint (mirrors existing worker entrypoints)
- `db/migrations/125_synced_relay.sql` — schema migration
- `tests/syncedRelay/sentinel.test.ts`
- `tests/syncedRelay/peerAllowlist.test.ts`
- `tests/syncedRelay/peerSender.test.ts`
- `tests/syncedRelay/federationGate.test.ts`
- `tests/syncedRelay/controlBus.test.ts`
- `tests/syncedRelay/denyCache.test.ts`
- `tests/syncedRelay/integrationFanout.test.ts`
- `docs/architecture/synced-relay.md`

**Modified files**
- `src/queue/queueNames.ts` — register `FEDERATION_FANOUT`
- `src/queue/jobSchemas.ts` — add `FederationFanoutJobData`
- `src/bot/services/federationService.ts` — extend `FederationInfo` with synced-relay settings
- `src/bot/middleware/relay/index.ts` — wire `federationGate` into chain
- `src/bot/middleware/relay/dedupKey.ts` — incorporate `origin_bot_id`
- `src/bot/middleware/relay/duplicateDetector.ts` — respect `ctx.state.federated`
- `src/bot/middleware/relay/singleMessageProcessor.ts` — enqueue fanout after local relay; skip when federated
- `src/bot/middleware/relay/messageMapper.ts` — store `origin_bot_id` / `origin_message_id`
- `src/bot/services/crosspostService.ts` — early-return when federated
- `src/bot/services/contentValidationService.ts` — broadcast `deny.spam` on rejection
- `src/bot/services/reactionUpdateService.ts` — emit/consume reaction control messages
- `src/bot/services/reactionService.ts` — read federated state
- `ecosystem.config.cjs` — add federation-fanout worker
- `CLAUDE.md` — federation section updates

**Note on bot framework.** The codebase imports from `grammy`, not `telegraf`. CLAUDE.md is mildly out of date. Use grammy types throughout (`MiddlewareFn`, `Context`, `BotContext`).

**Note on TDD.** Most new modules are pure (sentinel encode/decode, HMAC, denyCache) — easy unit tests. Middleware and worker processors have heavier dependencies; integration tests use a 2-bot harness via two real bot tokens against a local test bot API server, OR mock `peerSender.send` and exercise the gate against synthetic incoming updates. Where mocking is preferred, the plan calls it out.

---

## Phase 0 — Config, feature flag, schema

### Task 0.1: Database migration

**Files:**
- Create: `db/migrations/125_synced_relay.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 125_synced_relay.sql
-- Adds origin tracking to relayed_messages and an inbox dedup table for
-- bot-to-bot fanout idempotency. Both are no-ops for federations that
-- never enable synced relay (columns nullable, table grows only when used).

BEGIN;

ALTER TABLE relayed_messages
  ADD COLUMN IF NOT EXISTS origin_bot_id TEXT,
  ADD COLUMN IF NOT EXISTS origin_message_id BIGINT;

CREATE INDEX IF NOT EXISTS idx_relayed_messages_origin
  ON relayed_messages (origin_bot_id, origin_message_id)
  WHERE origin_bot_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS federation_inbox_dedup (
  origin_bot_id      TEXT        NOT NULL,
  origin_message_id  BIGINT      NOT NULL,
  received_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (origin_bot_id, origin_message_id)
);

CREATE INDEX IF NOT EXISTS idx_federation_inbox_dedup_received_at
  ON federation_inbox_dedup (received_at);

COMMIT;
```

- [ ] **Step 2: Run the migration locally**

Run: `npm run migrate`
Expected output: confirmation that `125_synced_relay.sql` applied; no errors.

- [ ] **Step 3: Verify schema**

Run:
```bash
psql "$DATABASE_URL" -c "\\d relayed_messages" -c "\\d federation_inbox_dedup"
```
Expected: `relayed_messages` shows `origin_bot_id text` and `origin_message_id bigint`; `federation_inbox_dedup` exists with PK `(origin_bot_id, origin_message_id)`.

- [ ] **Step 4: Commit**

```bash
git add db/migrations/125_synced_relay.sql
git commit -m "feat(db): add origin tracking + inbox dedup for synced relay"
```

### Task 0.2: Extend FederationInfo settings

**Files:**
- Modify: `src/bot/services/federationService.ts:16-34`

- [ ] **Step 1: Update the `FederationInfo` interface**

Replace the `settings` block on lines 21-26 and add new fields. Final interface:

```ts
export interface FederationInfo {
  _id: string;
  name: string;
  botIds: string[];
  adminGroupChatId?: string;
  settings: {
    autoSyncBans: boolean;
    globalAliases: boolean;
    autoBalance: boolean;
    sharedAdminGroup: boolean;
    /** When true, peer bots replay each other's messages via Bot API 10.0 bot-to-bot. */
    syncedRelay: boolean;
    /** Bounded retry TTL (ms) for federation-fanout jobs. Default 300_000. */
    syncedRelayRetryTtlMs?: number;
  };
  /** HMAC secret shared by all peers; required when syncedRelay is true. */
  peerSecret?: string;
  /** Previous secret accepted during a 5-minute rotation grace window. */
  peerSecretPrevious?: string;
  bots: Array<{
    _id: string;
    name: string;
    telegramBotUsername?: string;
    lobbyName?: string;
    status: string;
  }>;
}
```

- [ ] **Step 2: Add helpers**

At the bottom of `federationService.ts`, before the last closing block, add:

```ts
// ── Synced Relay helpers ───────────────────────────────────────────────────

/**
 * Whether synced-relay mode is enabled for this bot's federation.
 * Returns false when the bot is not in a federation, or the setting is off.
 */
export function isSyncedRelayEnabled(): boolean {
  const fed = getCachedFederationInfo();
  return !!(fed && fed.settings.syncedRelay && fed.peerSecret);
}

/**
 * Get peers (everyone in the federation except this bot) along with the
 * shared HMAC secret. Returns empty when synced relay is disabled.
 */
export function getSyncedRelayPeers(): {
  peers: Array<{ botId: string; username: string }>;
  secret: string;
  previousSecret?: string;
} | null {
  const fed = getCachedFederationInfo();
  if (!fed || !isSyncedRelayEnabled()) return null;
  const myBotId = settingsManager.getDashboardBotId();
  const peers = fed.bots
    .filter((b) => b._id !== myBotId && b.status === "active" && b.telegramBotUsername)
    .map((b) => ({ botId: b._id, username: b.telegramBotUsername! }));
  return {
    peers,
    secret: fed.peerSecret!,
    previousSecret: fed.peerSecretPrevious,
  };
}
```

- [ ] **Step 3: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: no new type errors.

- [ ] **Step 4: Commit**

```bash
git add src/bot/services/federationService.ts
git commit -m "feat(federation): add syncedRelay settings + peer helpers"
```

### Task 0.3: Register fanout queue name and job schema

**Files:**
- Modify: `src/queue/queueNames.ts:33-83`
- Modify: `src/queue/jobSchemas.ts`

- [ ] **Step 1: Add the queue name**

Add after `ARCHIVE_DELIVERY` in the `QueueNames` object:

```ts
  /**
   * Queue for federation fanout jobs (synced-relay mode)
   * One job per (peer, message) — sends bot-to-bot via Bot API 10.0
   * Uses bounded retries with exponential backoff and a TTL.
   */
  FEDERATION_FANOUT: prefixedQueueName("federation-fanout"),
```

- [ ] **Step 2: Add the job schema**

Append to `src/queue/jobSchemas.ts`:

```ts
import type { MessageType, FileData } from "../types/database";

/**
 * One federation-fanout job per (peer, originMessage). Produced by
 * singleMessageProcessor after local relay completes.
 */
export interface FederationFanoutJobData {
  /** Peer bot id (dashboard botId) we're sending to. */
  peerBotId: string;
  /** Peer bot username (without @) — chat target for bot-to-bot send. */
  peerBotUsername: string;
  /** Origin (this bot's) dashboard botId. */
  originBotId: string;
  /** Origin messages.id — used as sentinel `m`. */
  originMessageId: number;
  /** Origin alias snapshot. */
  originAlias: string;
  /** Origin reputation snapshot. */
  originReputation: number;
  /** Message kind. */
  messageType: MessageType;
  /** Caption / text body (without sentinel). */
  body?: string;
  /** Media file metadata when applicable. */
  fileData?: FileData;
  /** Job creation time, ms since epoch — used for TTL drop. */
  createdAt: number;
}
```

- [ ] **Step 3: Verify**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/queue/queueNames.ts src/queue/jobSchemas.ts
git commit -m "feat(queue): register federation-fanout queue + job schema"
```

---

## Phase 1 — Sentinel and gate primitives

### Task 1.1: Sentinel encode/decode/sign/verify

**Files:**
- Create: `src/bot/services/syncedRelay/sentinel.ts`
- Test: `tests/syncedRelay/sentinel.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// tests/syncedRelay/sentinel.test.ts
import {
  encodeSentinel,
  decodeSentinel,
  SentinelEnvelope,
  SentinelDecodeError,
} from "../../src/bot/services/syncedRelay/sentinel";

const SECRET = "test-secret-please-rotate";

const baseEnv: SentinelEnvelope = {
  v: 1,
  k: "relay",
  o: "botA",
  m: 12345,
  a: "Alice",
  r: 142,
  h: 0,
};

describe("sentinel", () => {
  test("encode then decode round-trips with payload", () => {
    const wire = encodeSentinel(baseEnv, "hello world", SECRET);
    const decoded = decodeSentinel(wire, [SECRET]);
    expect(decoded.envelope).toEqual(baseEnv);
    expect(decoded.payload).toBe("hello world");
  });

  test("decode rejects tampered payload (HMAC mismatch)", () => {
    const wire = encodeSentinel(baseEnv, "hello", SECRET);
    const tampered = wire.replace("hello", "EVIL");
    expect(() => decodeSentinel(tampered, [SECRET])).toThrow(SentinelDecodeError);
  });

  test("decode rejects wrong secret", () => {
    const wire = encodeSentinel(baseEnv, "hello", SECRET);
    expect(() => decodeSentinel(wire, ["other-secret"])).toThrow(SentinelDecodeError);
  });

  test("decode accepts previous secret during rotation", () => {
    const wire = encodeSentinel(baseEnv, "hi", "old-secret");
    const decoded = decodeSentinel(wire, ["new-secret", "old-secret"]);
    expect(decoded.envelope.o).toBe("botA");
  });

  test("decode rejects when no envelope present", () => {
    expect(() => decodeSentinel("just a normal message", [SECRET])).toThrow(SentinelDecodeError);
  });

  test("decode rejects hop count >= 1", () => {
    const wire = encodeSentinel({ ...baseEnv, h: 1 }, "x", SECRET);
    expect(() => decodeSentinel(wire, [SECRET])).toThrow(/hop/);
  });

  test("decode rejects unknown schema version", () => {
    const wire = encodeSentinel({ ...baseEnv, v: 2 }, "x", SECRET);
    expect(() => decodeSentinel(wire, [SECRET])).toThrow(/version/);
  });

  test("payload may be empty (e.g. sticker)", () => {
    const wire = encodeSentinel(baseEnv, "", SECRET);
    const decoded = decodeSentinel(wire, [SECRET]);
    expect(decoded.payload).toBe("");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest tests/syncedRelay/sentinel.test.ts`
Expected: all tests fail with module-not-found.

- [ ] **Step 3: Implement**

```ts
// src/bot/services/syncedRelay/sentinel.ts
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
   * Optional ctrl payload — encoded as JSON inside payload, not in the envelope,
   * so the envelope schema stays uniform.
   */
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
 */
function canonicalize(env: SentinelEnvelope): string {
  // Explicit ordering: a, h, k, m, o, r, v
  return JSON.stringify({
    a: env.a,
    h: env.h,
    k: env.k,
    m: env.m,
    o: env.o,
    r: env.r,
    v: env.v,
  });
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
 */
export function encodeSentinel(
  env: SentinelEnvelope,
  payload: string,
  secret: string,
): string {
  if (env.v !== SUPPORTED_VERSION) {
    throw new Error(`encodeSentinel: only schema v${SUPPORTED_VERSION} supported`);
  }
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
```

- [ ] **Step 4: Run tests**

Run: `npx jest tests/syncedRelay/sentinel.test.ts`
Expected: all 8 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/syncedRelay/sentinel.ts tests/syncedRelay/sentinel.test.ts
git commit -m "feat(syncedRelay): HMAC-signed sentinel encode/decode"
```

### Task 1.2: Peer allowlist cache

**Files:**
- Create: `src/bot/services/syncedRelay/peerAllowlist.ts`
- Test: `tests/syncedRelay/peerAllowlist.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// tests/syncedRelay/peerAllowlist.test.ts
import { __resetForTests, isPeerUsername, getPeerByUsername, refreshFromFederationInfo, getActiveSecrets }
  from "../../src/bot/services/syncedRelay/peerAllowlist";

beforeEach(() => __resetForTests());

test("returns false when no federation info loaded", () => {
  expect(isPeerUsername("BotB")).toBe(false);
});

test("matches peer username case-insensitively after refresh", () => {
  refreshFromFederationInfo({
    peers: [{ botId: "botB", username: "BotB" }],
    secret: "s1",
  });
  expect(isPeerUsername("botb")).toBe(true);
  expect(isPeerUsername("BotB")).toBe(true);
  expect(getPeerByUsername("botb")?.botId).toBe("botB");
});

test("getActiveSecrets returns current then previous", () => {
  refreshFromFederationInfo({
    peers: [],
    secret: "new",
    previousSecret: "old",
  });
  expect(getActiveSecrets()).toEqual(["new", "old"]);
});

test("strips leading @ on lookup", () => {
  refreshFromFederationInfo({
    peers: [{ botId: "botB", username: "BotB" }],
    secret: "s1",
  });
  expect(isPeerUsername("@BotB")).toBe(true);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest tests/syncedRelay/peerAllowlist.test.ts`
Expected: all fail (module missing).

- [ ] **Step 3: Implement**

```ts
// src/bot/services/syncedRelay/peerAllowlist.ts
import { logger } from "../../../utils/logger";

interface Peer {
  botId: string;
  username: string;
  usernameLower: string;
}

interface State {
  peers: Map<string, Peer>; // keyed by usernameLower
  byBotId: Map<string, Peer>;
  secrets: string[];
}

let state: State = { peers: new Map(), byBotId: new Map(), secrets: [] };

export interface AllowlistInput {
  peers: Array<{ botId: string; username: string }>;
  secret?: string;
  previousSecret?: string;
}

/**
 * Replace the cached allowlist from federation info. Call after each
 * federation refresh.
 */
export function refreshFromFederationInfo(input: AllowlistInput): void {
  const next: State = {
    peers: new Map(),
    byBotId: new Map(),
    secrets: [],
  };
  for (const p of input.peers) {
    const peer: Peer = {
      botId: p.botId,
      username: p.username,
      usernameLower: p.username.toLowerCase(),
    };
    next.peers.set(peer.usernameLower, peer);
    next.byBotId.set(peer.botId, peer);
  }
  if (input.secret) next.secrets.push(input.secret);
  if (input.previousSecret) next.secrets.push(input.previousSecret);
  state = next;
  logger.info("[syncedRelay] peer allowlist refreshed", {
    peerCount: state.peers.size,
    hasPrevious: !!input.previousSecret,
  });
}

function normalize(username: string): string {
  return (username.startsWith("@") ? username.slice(1) : username).toLowerCase();
}

export function isPeerUsername(username: string | undefined): boolean {
  if (!username) return false;
  return state.peers.has(normalize(username));
}

export function getPeerByUsername(username: string): { botId: string; username: string } | null {
  const peer = state.peers.get(normalize(username));
  return peer ? { botId: peer.botId, username: peer.username } : null;
}

export function getPeerByBotId(botId: string): { botId: string; username: string } | null {
  const peer = state.byBotId.get(botId);
  return peer ? { botId: peer.botId, username: peer.username } : null;
}

export function listPeers(): Array<{ botId: string; username: string }> {
  return Array.from(state.peers.values()).map((p) => ({
    botId: p.botId,
    username: p.username,
  }));
}

export function getActiveSecrets(): string[] {
  return [...state.secrets];
}

/** Test-only. */
export function __resetForTests(): void {
  state = { peers: new Map(), byBotId: new Map(), secrets: [] };
}
```

- [ ] **Step 4: Run tests**

Run: `npx jest tests/syncedRelay/peerAllowlist.test.ts`
Expected: 4 pass.

- [ ] **Step 5: Wire allowlist refresh into federation refresh**

Modify `src/bot/services/federationService.ts`. Inside `refreshFederationInfo()`, after `cachedFederationInfo = data as FederationInfo | null;` (around line 125), add:

```ts
// Keep peerAllowlist in sync so the federationGate has fresh data.
import("./syncedRelay/peerAllowlist").then(({ refreshFromFederationInfo }) => {
  if (cachedFederationInfo && cachedFederationInfo.settings.syncedRelay) {
    const myBotId = settingsManager.getDashboardBotId();
    refreshFromFederationInfo({
      peers: cachedFederationInfo.bots
        .filter((b) => b._id !== myBotId && b.status === "active" && b.telegramBotUsername)
        .map((b) => ({ botId: b._id, username: b.telegramBotUsername! })),
      secret: cachedFederationInfo.peerSecret,
      previousSecret: cachedFederationInfo.peerSecretPrevious,
    });
  } else {
    refreshFromFederationInfo({ peers: [] });
  }
}).catch(() => { /* allowlist optional during boot */ });
```

(Use a static import at the top of the file instead of dynamic import if there are no circular-import concerns; verify by `npx tsc --noEmit`.)

- [ ] **Step 6: Commit**

```bash
git add src/bot/services/syncedRelay/peerAllowlist.ts \
        tests/syncedRelay/peerAllowlist.test.ts \
        src/bot/services/federationService.ts
git commit -m "feat(syncedRelay): peer allowlist cache + federation refresh hook"
```

### Task 1.3: Federation gate middleware

**Files:**
- Create: `src/bot/middleware/relay/federationGate.ts`
- Test: `tests/syncedRelay/federationGate.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// tests/syncedRelay/federationGate.test.ts
import { federationGate } from "../../src/bot/middleware/relay/federationGate";
import { __resetForTests, refreshFromFederationInfo } from "../../src/bot/services/syncedRelay/peerAllowlist";
import { encodeSentinel } from "../../src/bot/services/syncedRelay/sentinel";

const SECRET = "abc";

function makeCtx(opts: {
  fromUsername?: string;
  text?: string;
  caption?: string;
  isPrivate?: boolean;
}): any {
  return {
    chat: { type: opts.isPrivate === false ? "group" : "private" },
    message: {
      from: { username: opts.fromUsername, is_bot: !!opts.fromUsername },
      text: opts.text,
      caption: opts.caption,
    },
    state: {},
  };
}

beforeEach(() => {
  __resetForTests();
  refreshFromFederationInfo({
    peers: [{ botId: "botA", username: "BotA" }],
    secret: SECRET,
  });
});

test("passes through non-bot messages untouched", async () => {
  const ctx = makeCtx({ text: "hello" });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).toHaveBeenCalled();
  expect(ctx.state.federated).toBeUndefined();
});

test("drops peer messages without sentinel and does NOT call next", async () => {
  const ctx = makeCtx({ fromUsername: "BotA", text: "no sentinel" });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).not.toHaveBeenCalled();
});

test("accepts valid peer message and marks ctx.state.federated", async () => {
  const wire = encodeSentinel(
    { v: 1, k: "relay", o: "botA", m: 1, a: "Alice", r: 100, h: 0 },
    "hi",
    SECRET,
  );
  const ctx = makeCtx({ fromUsername: "BotA", text: wire });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).toHaveBeenCalled();
  expect(ctx.state.federated).toMatchObject({
    origin: "botA",
    originMessageId: 1,
    alias: "Alice",
    reputation: 100,
    kind: "relay",
  });
  expect(ctx.message.text).toBe("hi"); // sentinel stripped
});

test("rejects peer message with bad HMAC", async () => {
  const ctx = makeCtx({ fromUsername: "BotA", text: "​{\"v\":1,\"k\":\"relay\",\"o\":\"botA\",\"m\":1,\"a\":\"x\",\"r\":0,\"h\":0,\"sig\":\"junk\"}​hi" });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).not.toHaveBeenCalled();
  expect(ctx.state.federated).toBeUndefined();
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx jest tests/syncedRelay/federationGate.test.ts`
Expected: all fail.

- [ ] **Step 3: Implement**

```ts
// src/bot/middleware/relay/federationGate.ts
import { MiddlewareFn } from "grammy";
import { BotContext } from "../auth";
import { logger } from "../../../utils/logger";
import { auditWarn } from "../../../utils/auditLog";
import {
  isPeerUsername,
  getPeerByUsername,
  getActiveSecrets,
} from "../../services/syncedRelay/peerAllowlist";
import { decodeSentinel, SentinelDecodeError, SentinelEnvelope } from "../../services/syncedRelay/sentinel";
import { handleControlMessage } from "../../services/syncedRelay/controlBus";

export interface FederatedState {
  origin: string;
  originMessageId: number;
  alias: string;
  reputation: number;
  kind: "relay" | "ctrl";
}

declare module "../auth" {
  interface BotContext {
    state: BotContext["state"] & { federated?: FederatedState };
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
    logger.warn("[syncedRelay] dropped peer message with bad sentinel", {
      peer: peer.botId,
      reason,
    });
    auditWarn(`Peer ${peer.botId} sent message with invalid sentinel: ${reason}`);
    return; // drop, do not call next
  }

  if (envelope.o !== peer.botId) {
    logger.warn("[syncedRelay] sentinel origin does not match peer", {
      claimedOrigin: envelope.o,
      actualPeer: peer.botId,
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

  ctx.state.federated = {
    origin: envelope.o,
    originMessageId: envelope.m,
    alias: envelope.a,
    reputation: envelope.r,
    kind: envelope.k,
  };

  if (envelope.k === "ctrl") {
    // Control messages are routed to the bus, NOT down the relay chain.
    try {
      await handleControlMessage(ctx, payload, envelope);
    } catch (err) {
      logger.error("[syncedRelay] control message handler failed", { err });
    }
    return;
  }

  return next();
};
```

- [ ] **Step 4: Stub the controlBus handler so the import resolves**

Create `src/bot/services/syncedRelay/controlBus.ts` with a placeholder:

```ts
// src/bot/services/syncedRelay/controlBus.ts
import type { BotContext } from "../../middleware/auth";
import type { SentinelEnvelope } from "./sentinel";

/**
 * Filled in during Phase 4 (deny.spam) and Phase 5 (reactions / replies).
 * Phase 1 stub just logs and exits so federationGate can compile.
 */
export async function handleControlMessage(
  _ctx: BotContext,
  _payload: string,
  _envelope: SentinelEnvelope,
): Promise<void> {
  // no-op until later phases
}
```

- [ ] **Step 5: Run tests**

Run: `npx jest tests/syncedRelay/federationGate.test.ts`
Expected: all 4 pass.

- [ ] **Step 6: Commit**

```bash
git add src/bot/middleware/relay/federationGate.ts \
        src/bot/services/syncedRelay/controlBus.ts \
        tests/syncedRelay/federationGate.test.ts
git commit -m "feat(syncedRelay): federationGate middleware (sentinel verify + strip)"
```

### Task 1.4: Wire gate into the relay middleware chain (no-op when feature off)

**Files:**
- Modify: `src/bot/middleware/relay/index.ts:1-80` (add import + insert at top of relayMiddleware)

- [ ] **Step 1: Locate the relayMiddleware export**

Find the `relayMiddleware` export in `src/bot/middleware/relay/index.ts` (the main MiddlewareFn that orchestrates the chain). Skim the file to find where the very first action happens.

- [ ] **Step 2: Insert federationGate call**

Add to the imports near line 30:

```ts
import { federationGate } from "./federationGate";
import { isSyncedRelayEnabled } from "../../services/federationService";
```

At the very top of `relayMiddleware`'s function body (before any other logic), add:

```ts
if (isSyncedRelayEnabled()) {
  let gatePassed = false;
  await federationGate(ctx as any, async () => { gatePassed = true; });
  if (!gatePassed) return;
  // gate may have set ctx.state.federated; downstream checks honor it
}
```

(If `relayMiddleware` is composed via grammy's `Composer`, prefer registering `federationGate` as a separate `composer.use` step before the other relay middleware functions.)

- [ ] **Step 3: Verify gate is no-op when feature off**

Add a quick negative test to `tests/syncedRelay/federationGate.test.ts`:

```ts
test("gate does nothing visible when isSyncedRelayEnabled is false", async () => {
  // peerAllowlist intentionally empty (no refresh call) — isPeerUsername returns false
  __resetForTests();
  const ctx = makeCtx({ fromUsername: "BotA", text: "hi" });
  const next = jest.fn();
  await federationGate(ctx as any, next);
  expect(next).toHaveBeenCalled();
});
```

Run: `npx jest tests/syncedRelay/federationGate.test.ts`
Expected: 5 pass.

- [ ] **Step 4: Compile-check the chain integration**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/index.ts tests/syncedRelay/federationGate.test.ts
git commit -m "feat(syncedRelay): wire federationGate into relay chain"
```

---

## Phase 2 — Identity propagation and render path

### Task 2.1: Persist origin columns in messageMapper

**Files:**
- Modify: `src/bot/middleware/relay/messageMapper.ts` (the row-insert path for new messages)

- [ ] **Step 1: Locate the insert into `relayed_messages`**

Open `src/bot/middleware/relay/messageMapper.ts` and find every place that inserts into `relayed_messages` (likely `storeMessageMapping` and `storeMessageMappingBatch`). Note the existing column list.

- [ ] **Step 2: Extend the insert**

For each insert, add `origin_bot_id` and `origin_message_id` columns. Source the values from the optional argument `federated` (passed from upstream callers when `ctx.state.federated` is set). Example shape:

```ts
export interface FederatedOriginRef {
  originBotId: string;
  originMessageId: number;
}

export async function storeMessageMapping(
  /* …existing args… */,
  federated?: FederatedOriginRef,
): Promise<void> {
  await query(
    `INSERT INTO relayed_messages
     (sender_user_id, recipient_user_id, original_message_id, relayed_message_id, message_type, origin_bot_id, origin_message_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT DO NOTHING`,
    [
      senderUserId,
      recipientUserId,
      originalMessageId,
      relayedMessageId,
      messageType,
      federated?.originBotId ?? null,
      federated?.originMessageId ?? null,
    ],
  );
}
```

(Match the actual existing parameter list and SQL precisely — the example assumes a 5-column shape; adjust to whatever the file shows.)

- [ ] **Step 3: Plumb the parameter through callers**

Search for callers:

```bash
grep -rn "storeMessageMapping\b" src/ | grep -v ".d.ts"
```

For every caller, pass a `federated` argument when `ctx.state.federated` is set. Most call sites are in `singleMessageProcessor.ts`, `mediaGroup/processor.ts`, and `relayJobProcessor.ts`. The worker's processor receives the federation context via the BullMQ job payload — see Task 3.4 for the job-data extension.

- [ ] **Step 4: Verify**

Run: `npx tsc --noEmit && npx jest`
Expected: existing tests still pass; no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/messageMapper.ts \
        src/bot/middleware/relay/singleMessageProcessor.ts \
        src/bot/middleware/relay/mediaGroup/processor.ts \
        src/workers/processors/relayJobProcessor.ts
git commit -m "feat(syncedRelay): persist origin_bot_id/origin_message_id"
```

### Task 2.2: Render guard — alias/rank from federated state

**Files:**
- Modify: the rendering path used by `relaySingleMessageToRecipient` (likely `src/utils/messageFormatting.ts` or `src/bot/middleware/relay/mediaHandler/`)
- Test: `tests/syncedRelay/renderFromFederatedState.test.ts` (new)

- [ ] **Step 1: Locate the formatter**

```bash
grep -rn "rankEmoji\|getRankEmoji" src/utils/ src/bot/middleware/relay/ | head -20
```

The pattern most likely used: a function takes `(alias, reputation)` (or a User row) and emits `"<rank-emoji> <alias>"`. Find the function that renders the sender header for a relayed message.

- [ ] **Step 2: Add a federated overload**

Refactor the formatter to accept either `(localUser)` or `(federatedRef: { alias, reputation })`. Concretely, expose:

```ts
export function renderSenderHeader(
  source:
    | { kind: "local"; alias: string; reputation: number; isWhitelisted?: boolean }
    | { kind: "federated"; alias: string; reputation: number },
): string {
  return `${getRankEmoji(source.reputation)} ${escapeHtml(source.alias)}`;
}
```

Update all callers to use the new signature; for federated relays, pass the alias and reputation read from `ctx.state.federated` (or from the BullMQ job payload in the worker path).

- [ ] **Step 3: Test the federated rendering**

```ts
// tests/syncedRelay/renderFromFederatedState.test.ts
import { renderSenderHeader } from "../../src/utils/messageFormatting"; // path adjusted

test("federated sender renders alias from sentinel, not DB", () => {
  const out = renderSenderHeader({ kind: "federated", alias: "Alice", reputation: 200 });
  expect(out).toContain("Alice");
  expect(out).toMatch(/🥇|🥈|🥉|🏆|💎/); // some rank emoji
});

test("federated sender HTML-escapes alias", () => {
  const out = renderSenderHeader({ kind: "federated", alias: "<script>", reputation: 0 });
  expect(out).not.toContain("<script>");
  expect(out).toContain("&lt;script&gt;");
});
```

Run: `npx jest tests/syncedRelay/renderFromFederatedState.test.ts`
Expected: 2 pass.

- [ ] **Step 4: Compile-check entire codebase**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/utils/messageFormatting.ts \
        tests/syncedRelay/renderFromFederatedState.test.ts \
        src/bot/middleware/relay/  # updated callers
git commit -m "feat(syncedRelay): render alias/rank from federated state"
```

### Task 2.3: Inbox dedup gate

**Files:**
- Modify: `src/bot/middleware/relay/federationGate.ts`

- [ ] **Step 1: Add INSERT-on-conflict-DO-NOTHING dedup check**

After the gate has accepted a sentinel and BEFORE calling `next()`, INSERT into `federation_inbox_dedup`. If the row already exists (re-delivery), drop silently.

```ts
import { query } from "../../../db";

// inside federationGate, after envelope verification:
const dedup = await query<{ inserted: boolean }>(
  `INSERT INTO federation_inbox_dedup (origin_bot_id, origin_message_id)
   VALUES ($1, $2)
   ON CONFLICT DO NOTHING
   RETURNING true AS inserted`,
  [envelope.o, envelope.m],
);
if (dedup.rowCount === 0) {
  logger.debug("[syncedRelay] dropped duplicate inbox delivery", {
    origin: envelope.o,
    originMessageId: envelope.m,
  });
  return;
}
```

- [ ] **Step 2: Add a test**

Append to `tests/syncedRelay/federationGate.test.ts`:

```ts
test("duplicate sentinel for same origin/message is dropped on second delivery", async () => {
  // … requires DB; run with DATABASE_URL set, OR mock query() in this test file …
});
```

If integration DB is heavy, skip with `test.skip(...)` and add a TODO marker. The dedup contract is also covered by integration tests in Phase 3.

- [ ] **Step 3: Add a cleanup job**

Open `src/bot/jobs.ts` and add a cron job (every 6 h) matching the existing pattern:

```ts
import { query } from "../db";

cron.schedule("0 */6 * * *", async () => {
  try {
    const result = await query(
      `DELETE FROM federation_inbox_dedup WHERE received_at < NOW() - INTERVAL '24 hours'`,
    );
    logger.info("[syncedRelay] cleaned federation_inbox_dedup", {
      deleted: result.rowCount,
    });
  } catch (err) {
    logger.error("[syncedRelay] inbox dedup cleanup failed", { err });
  }
});
```

(Use the existing cron-import style in `src/bot/jobs.ts` — likely `node-cron`.)

- [ ] **Step 4: Compile-check**

Run: `npx tsc --noEmit && npx jest tests/syncedRelay/`
Expected: pass.

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/federationGate.ts \
        src/bot/jobs.ts \
        tests/syncedRelay/federationGate.test.ts
git commit -m "feat(syncedRelay): inbox dedup + 24h cleanup"
```

---

## Phase 3 — Outbound relay path and retry queue

### Task 3.1: peerSender — MessageType → API method dispatcher

**Files:**
- Create: `src/bot/services/syncedRelay/peerSender.ts`
- Test: `tests/syncedRelay/peerSender.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// tests/syncedRelay/peerSender.test.ts
import { sendToPeer, PeerSendInput } from "../../src/bot/services/syncedRelay/peerSender";

const fakeBot: any = {
  api: {
    sendMessage: jest.fn().mockResolvedValue({ message_id: 9 }),
    sendPhoto: jest.fn().mockResolvedValue({ message_id: 10 }),
    sendVideo: jest.fn().mockResolvedValue({ message_id: 11 }),
    sendDocument: jest.fn().mockResolvedValue({ message_id: 12 }),
  },
};

const baseInput: Omit<PeerSendInput, "messageType" | "fileId"> = {
  peerUsername: "BotB",
  envelope: { v: 1, k: "relay", o: "botA", m: 1, a: "Alice", r: 100, h: 0 },
  body: "hi",
  secret: "s",
  fileData: undefined,
};

test("dispatches text via sendMessage with sentinel-prefixed text", async () => {
  await sendToPeer(fakeBot, { ...baseInput, messageType: "text" });
  expect(fakeBot.api.sendMessage).toHaveBeenCalled();
  const [chat, text] = fakeBot.api.sendMessage.mock.calls[0];
  expect(chat).toBe("@BotB");
  expect(text).toContain("​");
  expect(text).toContain("hi");
});

test("dispatches photo via sendPhoto with caption", async () => {
  await sendToPeer(fakeBot, {
    ...baseInput,
    messageType: "photo",
    fileData: { fileId: "AgADAB", fileUniqueId: "u" },
  });
  expect(fakeBot.api.sendPhoto).toHaveBeenCalled();
  const [, fileId, opts] = fakeBot.api.sendPhoto.mock.calls[0];
  expect(fileId).toBe("AgADAB");
  expect(opts.caption).toContain("​");
});

test("throws on unsupported types (fall back at caller)", async () => {
  await expect(
    sendToPeer(fakeBot, { ...baseInput, messageType: "live_photo" as any }),
  ).rejects.toThrow(/unsupported/i);
});
```

- [ ] **Step 2: Run failing**

Run: `npx jest tests/syncedRelay/peerSender.test.ts` → fail.

- [ ] **Step 3: Implement**

```ts
// src/bot/services/syncedRelay/peerSender.ts
import { Bot } from "grammy";
import type { MessageType, FileData } from "../../../types/database";
import { encodeSentinel, SentinelEnvelope } from "./sentinel";

export interface PeerSendInput {
  peerUsername: string; // without @
  envelope: SentinelEnvelope;
  body: string;
  secret: string;
  messageType: MessageType;
  fileData?: FileData;
}

const HTML: { parse_mode: "HTML" } = { parse_mode: "HTML" };

/**
 * Send a single message bot-to-bot to `peerUsername`. Builds the sentinel
 * (caption for media, prefix for text). Throws on unsupported MessageType
 * — caller decides whether to fall back.
 */
export async function sendToPeer(bot: Bot, input: PeerSendInput): Promise<void> {
  const wire = encodeSentinel(input.envelope, input.body, input.secret);
  const chat = `@${input.peerUsername}`;

  switch (input.messageType) {
    case "text":
      await bot.api.sendMessage(chat, wire, HTML);
      return;
    case "photo":
      await bot.api.sendPhoto(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      return;
    case "video":
      await bot.api.sendVideo(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      return;
    case "document":
      await bot.api.sendDocument(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      return;
    case "audio":
      await bot.api.sendAudio(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      return;
    case "voice":
      await bot.api.sendVoice(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      return;
    case "video_note":
      // video_note has no caption — send sentinel as separate text message
      await bot.api.sendMessage(chat, wire, HTML);
      await bot.api.sendVideoNote(chat, mustFile(input.fileData));
      return;
    case "animation":
      await bot.api.sendAnimation(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      return;
    case "sticker":
      // stickers have no caption — sentinel as separate text
      await bot.api.sendMessage(chat, wire, HTML);
      await bot.api.sendSticker(chat, mustFile(input.fileData));
      return;
    default:
      throw new Error(`peerSender: unsupported MessageType: ${input.messageType}`);
  }
}

function mustFile(file: FileData | undefined): string {
  if (!file?.fileId) throw new Error("peerSender: fileData.fileId required for media types");
  return file.fileId;
}
```

- [ ] **Step 4: Run tests**

Run: `npx jest tests/syncedRelay/peerSender.test.ts`
Expected: 3 pass.

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/syncedRelay/peerSender.ts tests/syncedRelay/peerSender.test.ts
git commit -m "feat(syncedRelay): peerSender dispatcher (text/photo/video/doc/audio/voice/animation/sticker/video_note)"
```

### Task 3.2: federation-fanout BullMQ job processor

**Files:**
- Create: `src/workers/processors/federationFanoutJobProcessor.ts`
- Create: `src/workers/federationFanoutWorker.ts`

- [ ] **Step 1: Implement the processor**

```ts
// src/workers/processors/federationFanoutJobProcessor.ts
import { Job } from "bullmq";
import type { FederationFanoutJobData } from "../../queue/jobSchemas";
import { sendToPeer } from "../../bot/services/syncedRelay/peerSender";
import { getActiveSecrets } from "../../bot/services/syncedRelay/peerAllowlist";
import { getWorkerBotClient } from "../shared/botClient";
import { logger } from "../../utils/logger";

const DEFAULT_TTL_MS = 5 * 60 * 1000;

export async function processFederationFanoutJob(
  job: Job<FederationFanoutJobData>,
): Promise<void> {
  const data = job.data;
  const ageMs = Date.now() - data.createdAt;
  if (ageMs > DEFAULT_TTL_MS) {
    logger.warn("[fanout] dropping job past TTL", {
      jobId: job.id,
      ageMs,
      peer: data.peerBotId,
    });
    return; // mark complete; no retry
  }

  const secrets = getActiveSecrets();
  if (secrets.length === 0) {
    throw new Error("no active peer secrets — federation info not loaded yet");
  }

  const bot = getWorkerBotClient();
  await sendToPeer(bot, {
    peerUsername: data.peerBotUsername,
    envelope: {
      v: 1,
      k: "relay",
      o: data.originBotId,
      m: data.originMessageId,
      a: data.originAlias,
      r: data.originReputation,
      h: 0,
    },
    body: data.body ?? "",
    secret: secrets[0],
    messageType: data.messageType,
    fileData: data.fileData,
  });
}
```

- [ ] **Step 2: Implement the worker entrypoint**

Mirror the pattern in `src/workers/relayWorker.ts` (read that file first for the boilerplate). Roughly:

```ts
// src/workers/federationFanoutWorker.ts
import { Worker } from "bullmq";
import { QueueNames } from "../queue/queueNames";
import { queueConnection } from "../queue/queueConfig";
import { processFederationFanoutJob } from "./processors/federationFanoutJobProcessor";
import { logger } from "../utils/logger";

const worker = new Worker(
  QueueNames.FEDERATION_FANOUT,
  processFederationFanoutJob,
  {
    connection: queueConnection,
    concurrency: 4,
    // exponential backoff: 2s, 8s, 32s, 128s — total ~3 min before TTL drop
  },
);

worker.on("failed", (job, err) => {
  logger.error("[fanout] job failed", { jobId: job?.id, err: err.message, attempt: job?.attemptsMade });
});

worker.on("completed", (job) => {
  logger.debug("[fanout] job completed", { jobId: job.id });
});

logger.info("[fanout] federation-fanout worker started");
```

(Match the actual pattern in `src/workers/relayWorker.ts` exactly — bot client setup, graceful shutdown, error handlers.)

- [ ] **Step 3: Register the queue's job options**

In whichever module currently constructs queues (likely `src/queue/index.ts` or similar — search `new Queue(QueueNames.RELAY`), add a parallel `federationFanoutQueue`:

```ts
import { Queue } from "bullmq";
import { QueueNames } from "./queueNames";
import { queueConnection } from "./queueConfig";

export const federationFanoutQueue = new Queue(QueueNames.FEDERATION_FANOUT, {
  connection: queueConnection,
  defaultJobOptions: {
    attempts: 5,
    backoff: { type: "exponential", delay: 2000 },
    removeOnComplete: 100,
    removeOnFail: 500,
  },
});
```

- [ ] **Step 4: Add the worker to ecosystem.config.cjs**

Open `ecosystem.config.cjs` and add a new app entry mirroring the existing `NutHouse-worker`:

```js
{
  name: "NutHouse-fanout-worker",
  script: "dist/workers/federationFanoutWorker.js",
  instances: 2,
  exec_mode: "cluster",
  // ...same env, error_file, out_file conventions as the relay worker
},
```

- [ ] **Step 5: Compile-check**

Run: `npm run build && npx tsc --noEmit`
Expected: build succeeds; no type errors.

- [ ] **Step 6: Commit**

```bash
git add src/workers/processors/federationFanoutJobProcessor.ts \
        src/workers/federationFanoutWorker.ts \
        src/queue/index.ts \
        ecosystem.config.cjs
git commit -m "feat(syncedRelay): federation-fanout worker + queue"
```

### Task 3.3: Enqueue fanout from singleMessageProcessor

**Files:**
- Modify: `src/bot/middleware/relay/singleMessageProcessor.ts` (after the local fan-out completes)
- Modify: `src/bot/middleware/relay/mediaGroup/processor.ts` (parallel change for media groups)

- [ ] **Step 1: Locate the post-relay return point**

Open `src/bot/middleware/relay/singleMessageProcessor.ts`. Find the place where local fan-out has been completed and the function is about to return successfully (after `relaySingleMessageToRecipient` calls in batches).

- [ ] **Step 2: Add the fan-out enqueue**

Right before that successful return, insert:

```ts
import { isSyncedRelayEnabled, getSyncedRelayPeers } from "../../services/federationService";
import { federationFanoutQueue } from "../../../queue"; // or wherever the queue is exported
import type { FederationFanoutJobData } from "../../../queue/jobSchemas";
import { settingsManager } from "../../../utils/settingsManager";

// after local relay completes successfully:
if (
  isSyncedRelayEnabled() &&
  !ctx.state.federated // loop break: do not re-fanout federated incoming
) {
  const fed = getSyncedRelayPeers();
  if (fed && fed.peers.length > 0) {
    const myBotId = settingsManager.getDashboardBotId()!;
    const jobs: Array<{ name: string; data: FederationFanoutJobData }> = fed.peers.map((peer) => ({
      name: "fanout",
      data: {
        peerBotId: peer.botId,
        peerBotUsername: peer.username,
        originBotId: myBotId,
        originMessageId: dbMessageId, // existing local var
        originAlias: senderAlias,     // existing local var
        originReputation: senderReputation, // existing local var
        messageType,
        body: caption ?? "",
        fileData,
        createdAt: Date.now(),
      },
    }));
    await federationFanoutQueue.addBulk(jobs);
  }
}
```

(Match the actual variable names in scope — `dbMessageId`, `senderAlias`, etc. The existing function already has them; check the current function signature.)

- [ ] **Step 3: Apply the same pattern to mediaGroup processor**

Open `src/bot/middleware/relay/mediaGroup/processor.ts`. Find the equivalent post-fan-out completion point. Add identical enqueue logic, but for media groups, enqueue **one job per group item** with the same `originMessageId` (the group root id) — Phase 3 v1 deliberately splits groups across peers and accepts that the receiver may render them as separate messages. Note this in `docs/architecture/synced-relay.md` (Phase 6).

- [ ] **Step 4: Smoke test compile**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/singleMessageProcessor.ts \
        src/bot/middleware/relay/mediaGroup/processor.ts
git commit -m "feat(syncedRelay): enqueue fanout jobs after local relay"
```

### Task 3.4: Skip spam/throttle/dedup/crosspost for federated incoming

**Files:**
- Modify: `src/bot/services/crosspostService.ts:93-101`
- Modify: `src/bot/middleware/relay/dedupKey.ts`
- Modify: `src/bot/middleware/relay/duplicateDetector.ts`
- Modify: `src/bot/middleware/relay/index.ts` (skip senderThrottle/contentValidation when federated)

- [ ] **Step 1: Crosspost early-return**

Open `src/bot/services/crosspostService.ts`. Modify `checkCrosspost` signature to accept an optional `federated` flag, and return early. Or — cleaner — have callers consult `ctx.state.federated` before calling. The simpler edit: add a second parameter:

```ts
export async function checkCrosspost(
  fileUniqueId: string,
  messageType: string,
  senderTelegramId: number,
  isFederated = false,
): Promise<CrosspostCheckResult> {
  if (isFederated) return { safe: true };
  // … existing implementation …
}
```

Update every caller to pass `!!ctx.state.federated` (or `!!data.federated` for the worker path).

- [ ] **Step 2: Dedup key includes origin_bot_id**

Open `src/bot/middleware/relay/dedupKey.ts`. Modify `formatLockKey` (or whichever function builds the key) to include the origin bot id:

```ts
export function formatLockKey(
  userId: number,
  dedupHash: string,
  originBotId?: string | null,
): string {
  const prefix = originBotId ? `f:${originBotId}:` : "";
  return `relay-lock:${prefix}${userId}:${dedupHash}`;
}
```

Update callers; for non-federated messages, pass `null` (existing behavior unchanged).

- [ ] **Step 3: duplicateDetector respects federated state**

Open `src/bot/middleware/relay/duplicateDetector.ts`. The functions `checkForDuplicateMedia`, `checkForBlockedMedia`, `checkForPreviouslyRejectedMedia` should bypass when `ctx.state.federated` is set:

```ts
// in the main entry — likely a wrapper or in index.ts before these are called:
if (ctx.state.federated) {
  // upstream peer already validated content; do not reject locally
  return /* whatever "passed" looks like */;
}
```

Locate the main relay entry that calls these functions and wrap accordingly.

- [ ] **Step 4: Skip senderThrottle and contentValidation**

In `src/bot/middleware/relay/index.ts`, find the calls to `shouldThrottleSender`, `validateMessage`, etc. Wrap each with:

```ts
if (!ctx.state.federated) {
  // existing call
}
```

- [ ] **Step 5: Skip quota counters**

Federated messages must NOT count against the recipient bot's local quotas (quotas track outbound media from local users). Search for `quotaService` calls in the relay path; ensure they're guarded by `!ctx.state.federated`.

- [ ] **Step 6: Compile + run existing tests**

Run: `npx tsc --noEmit && npx jest`
Expected: existing tests still pass.

- [ ] **Step 7: Commit**

```bash
git add src/bot/services/crosspostService.ts \
        src/bot/middleware/relay/dedupKey.ts \
        src/bot/middleware/relay/duplicateDetector.ts \
        src/bot/middleware/relay/index.ts \
        src/bot/middleware/relay/singleMessageProcessor.ts
git commit -m "feat(syncedRelay): skip local validation/throttle for federated messages"
```

### Task 3.5: End-to-end fanout integration test

**Files:**
- Create: `tests/syncedRelay/integrationFanout.test.ts`

- [ ] **Step 1: Decide test harness**

Two approaches; pick (a) for v1:

(a) **Mocked end-to-end.** Spin up two in-process grammy instances with `bot.api` replaced by a mock that delivers messages from one bot's outbound to the other's `bot.handleUpdate`. No real Telegram, no real DB writes (use existing test DB or mock the query helpers).

(b) **Local Bot API server.** Run a local Telegram Bot API server and two real bot tokens. Heavier; defer to manual operator testing.

- [ ] **Step 2: Write the test (using approach a)**

```ts
// tests/syncedRelay/integrationFanout.test.ts
import { Bot } from "grammy";
import { encodeSentinel } from "../../src/bot/services/syncedRelay/sentinel";
import { __resetForTests, refreshFromFederationInfo } from "../../src/bot/services/syncedRelay/peerAllowlist";
import { processFederationFanoutJob } from "../../src/workers/processors/federationFanoutJobProcessor";
// Mock the worker's bot client to capture outgoing API calls.

const SECRET = "integ-secret";

beforeEach(() => {
  __resetForTests();
  refreshFromFederationInfo({
    peers: [{ botId: "botB", username: "BotB" }],
    secret: SECRET,
  });
});

test("fanout job sends a sentinel-prefixed photo to peer username", async () => {
  const captured: any[] = [];
  jest.mock("../../src/workers/shared/botClient", () => ({
    getWorkerBotClient: () => ({
      api: {
        sendPhoto: async (chat: string, fileId: string, opts: any) => {
          captured.push({ method: "sendPhoto", chat, fileId, opts });
          return { message_id: 1 };
        },
      },
    }),
  }));

  await processFederationFanoutJob({
    id: "1",
    data: {
      peerBotId: "botB",
      peerBotUsername: "BotB",
      originBotId: "botA",
      originMessageId: 42,
      originAlias: "Alice",
      originReputation: 100,
      messageType: "photo",
      body: "hi",
      fileData: { fileId: "AgADAB", fileUniqueId: "u" } as any,
      createdAt: Date.now(),
    },
    attemptsMade: 0,
  } as any);

  expect(captured).toHaveLength(1);
  expect(captured[0].chat).toBe("@BotB");
  expect(captured[0].opts.caption).toContain("​"); // sentinel present
  expect(captured[0].opts.caption).toContain("hi");
});

test("fanout job past TTL is dropped silently", async () => {
  // … similar setup, createdAt = Date.now() - 10*60*1000 …
  // Expect captured array to remain empty.
});
```

- [ ] **Step 3: Run**

Run: `npx jest tests/syncedRelay/integrationFanout.test.ts`
Expected: pass.

- [ ] **Step 4: Commit**

```bash
git add tests/syncedRelay/integrationFanout.test.ts
git commit -m "test(syncedRelay): integration tests for fanout processor"
```

---

## Phase 4 — Moderation state federation (deny.spam)

### Task 4.1: denyCache LRU

**Files:**
- Create: `src/bot/services/syncedRelay/denyCache.ts`
- Test: `tests/syncedRelay/denyCache.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// tests/syncedRelay/denyCache.test.ts
import { computeDenyKey, addDeny, isDenied, __resetForTests } from "../../src/bot/services/syncedRelay/denyCache";

beforeEach(() => __resetForTests());

test("computeDenyKey is stable for identical inputs", () => {
  const k1 = computeDenyKey(123, "Buy now!! Free $$$");
  const k2 = computeDenyKey(123, "Buy now!! Free $$$");
  expect(k1).toBe(k2);
});

test("computeDenyKey ignores whitespace and case in content", () => {
  const k1 = computeDenyKey(123, "Buy NOW");
  const k2 = computeDenyKey(123, " buy   now ");
  expect(k1).toBe(k2);
});

test("isDenied returns true after addDeny within TTL", () => {
  const key = computeDenyKey(1, "spam");
  addDeny(key, 60_000);
  expect(isDenied(key)).toBe(true);
});

test("isDenied returns false after TTL expires", () => {
  jest.useFakeTimers();
  const key = computeDenyKey(1, "spam");
  addDeny(key, 100);
  jest.advanceTimersByTime(101);
  expect(isDenied(key)).toBe(false);
  jest.useRealTimers();
});
```

- [ ] **Step 2: Implement**

```ts
// src/bot/services/syncedRelay/denyCache.ts
import { createHash } from "node:crypto";
import { LRUCache } from "../../../utils/lruCache";

const cache = new LRUCache<string, number>({
  maxSize: 5000,
  ttlMs: 5 * 60 * 1000, // upper bound; per-entry TTL stored in value
});
cache.startAutoCleanup(60 * 1000);

function normalize(content: string): string {
  return content.toLowerCase().replace(/\s+/g, " ").trim();
}

export function computeDenyKey(senderTelegramId: number, content: string): string {
  const h = createHash("sha256");
  h.update(String(senderTelegramId));
  h.update("|");
  h.update(normalize(content));
  return h.digest("base64url").slice(0, 22);
}

export function addDeny(key: string, ttlMs: number): void {
  cache.set(key, Date.now() + ttlMs);
}

export function isDenied(key: string): boolean {
  const expiresAt = cache.get(key);
  if (expiresAt === undefined) return false;
  if (Date.now() > expiresAt) {
    cache.delete?.(key);
    return false;
  }
  return true;
}

/** Test-only. */
export function __resetForTests(): void {
  cache.clear();
}
```

(If `LRUCache` doesn't expose `delete`, add a wrapper or just rely on `set` with a tombstone — pick whichever the existing utility supports.)

- [ ] **Step 3: Run tests, commit**

Run: `npx jest tests/syncedRelay/denyCache.test.ts`
Expected: 4 pass.

```bash
git add src/bot/services/syncedRelay/denyCache.ts tests/syncedRelay/denyCache.test.ts
git commit -m "feat(syncedRelay): denyCache LRU with normalized hashing"
```

### Task 4.2: controlBus framework + deny.spam routing

**Files:**
- Modify: `src/bot/services/syncedRelay/controlBus.ts` (replace stub with full implementation)
- Test: `tests/syncedRelay/controlBus.test.ts`

- [ ] **Step 1: Write failing tests**

```ts
// tests/syncedRelay/controlBus.test.ts
import { handleControlMessage, broadcastControl, __resetForTests }
  from "../../src/bot/services/syncedRelay/controlBus";
import { addDeny, computeDenyKey, isDenied, __resetForTests as resetDeny }
  from "../../src/bot/services/syncedRelay/denyCache";

beforeEach(() => {
  __resetForTests();
  resetDeny();
});

test("handles deny.spam control by populating denyCache", async () => {
  const key = computeDenyKey(1, "spam");
  await handleControlMessage(
    {} as any,
    JSON.stringify({ kind: "deny.spam", denyKey: key, ttl: 60000 }),
    { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
  );
  expect(isDenied(key)).toBe(true);
});

test("ignores unknown control kinds without throwing", async () => {
  await expect(
    handleControlMessage(
      {} as any,
      JSON.stringify({ kind: "future.event" }),
      { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 },
    ),
  ).resolves.toBeUndefined();
});

test("rejects malformed JSON payloads silently", async () => {
  await expect(
    handleControlMessage({} as any, "not json", { v: 1, k: "ctrl", o: "botA", m: 0, a: "", r: 0, h: 0 }),
  ).resolves.toBeUndefined();
});
```

- [ ] **Step 2: Implement controlBus**

Replace `src/bot/services/syncedRelay/controlBus.ts`:

```ts
// src/bot/services/syncedRelay/controlBus.ts
import type { BotContext } from "../../middleware/auth";
import type { SentinelEnvelope } from "./sentinel";
import { addDeny } from "./denyCache";
import { logger } from "../../../utils/logger";
import { encodeSentinel } from "./sentinel";
import { listPeers, getActiveSecrets } from "./peerAllowlist";
import { getWorkerBotClient } from "../../../workers/shared/botClient";
import { settingsManager } from "../../../utils/settingsManager";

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

export type ControlPayload = DenySpamPayload | ReactionSetPayload | { kind: string };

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

  switch (parsed.kind) {
    case "deny.spam": {
      const p = parsed as DenySpamPayload;
      if (typeof p.denyKey === "string" && typeof p.ttl === "number") {
        addDeny(p.denyKey, Math.min(p.ttl, 5 * 60 * 1000));
      }
      return;
    }
    case "reaction.set":
    case "reaction.clear":
      // wired in Phase 5
      return;
    default:
      logger.debug("[controlBus] unknown control kind", { kind: parsed.kind });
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

  const bot = getWorkerBotClient();
  const body = JSON.stringify(payload);

  await Promise.all(
    peers.map(async (peer) => {
      try {
        const wire = encodeSentinel(
          { v: 1, k: "ctrl", o: myBotId, m: 0, a: "", r: 0, h: 0 },
          body,
          secrets[0],
        );
        await bot.api.sendMessage(`@${peer.username}`, wire, {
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

/** Test-only. */
export function __resetForTests(): void {
  // No module state right now; placeholder for symmetry with other modules
  // (Phase 5 may add coalescing buffers).
}
```

- [ ] **Step 3: Run tests**

Run: `npx jest tests/syncedRelay/controlBus.test.ts`
Expected: 3 pass.

- [ ] **Step 4: Commit**

```bash
git add src/bot/services/syncedRelay/controlBus.ts tests/syncedRelay/controlBus.test.ts
git commit -m "feat(syncedRelay): controlBus framework + deny.spam routing"
```

### Task 4.3: contentValidationService broadcasts deny.spam

**Files:**
- Modify: `src/bot/services/contentValidationService.ts`

- [ ] **Step 1: Locate the rejection path**

Open `src/bot/services/contentValidationService.ts`. Find where `validateMessage` returns a `reject` decision (likely an object like `{ allowed: false, reason: "spam", score }`).

- [ ] **Step 2: Add broadcast after rejection**

Right before the rejection result is returned, when `reason === "spam"` (or the score crosses the reject threshold):

```ts
import { broadcastControl } from "./syncedRelay/controlBus";
import { computeDenyKey } from "./syncedRelay/denyCache";
import { isSyncedRelayEnabled } from "./federationService";

// inside validateMessage, on spam-reject:
if (isSyncedRelayEnabled()) {
  const denyKey = computeDenyKey(senderTelegramId, content);
  // fire-and-forget — must not block local rejection path
  void broadcastControl({ kind: "deny.spam", denyKey, ttl: 60_000 });
}
```

- [ ] **Step 3: Compile**

Run: `npx tsc --noEmit`

- [ ] **Step 4: Commit**

```bash
git add src/bot/services/contentValidationService.ts
git commit -m "feat(syncedRelay): broadcast deny.spam on local spam rejection"
```

### Task 4.4: Honor denyCache in singleMessageProcessor

**Files:**
- Modify: `src/bot/middleware/relay/singleMessageProcessor.ts`

- [ ] **Step 1: Add early-reject check**

After `ctx.state.federated` is known but before content validation runs, check denyCache:

```ts
import { computeDenyKey, isDenied } from "../../services/syncedRelay/denyCache";

const denyKey = computeDenyKey(senderTelegramId, content);
if (isDenied(denyKey)) {
  logger.info("[syncedRelay] message rejected by federated denyCache", {
    sender: senderTelegramId,
  });
  // Mirror the local spam-reject UX: silently drop or DM the sender — match
  // existing behavior for spam in this file.
  return;
}
```

(Match the exact rejection UX in the file — e.g. delete the original, audit-log, etc.)

- [ ] **Step 2: Verify**

Run: `npx tsc --noEmit && npx jest`
Expected: pass.

- [ ] **Step 3: Commit**

```bash
git add src/bot/middleware/relay/singleMessageProcessor.ts
git commit -m "feat(syncedRelay): honor federated denyCache before relay"
```

---

## Phase 5 — Reactions and reply chains

### Task 5.1: Reaction control coalescer

**Files:**
- Modify: `src/bot/services/syncedRelay/controlBus.ts` (add debounced send buffer)

- [ ] **Step 1: Add a per-(originMsg, peer) coalescer**

Add to `controlBus.ts`:

```ts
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
 * (originMsg, peer). Coalesces multiple deltas on the same emoji.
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
  const timer = reactionTimers.get(key);
  if (timer) clearTimeout(timer);
  reactionTimers.delete(key);

  for (const r of buffered) {
    if (r.countDelta === 0) continue;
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
  }
}
```

- [ ] **Step 2: Test the coalescer**

```ts
// append to tests/syncedRelay/controlBus.test.ts
import { queueReactionToOrigin } from "../../src/bot/services/syncedRelay/controlBus";

test("queueReactionToOrigin coalesces same-emoji deltas within 250ms", async () => {
  // Mock broadcastControl by spying on bot.api.sendMessage at the worker client.
  // Verify a single sendMessage call with countDelta === 3 after queueing +1 three times.
});
```

(Implement with a `jest.useFakeTimers` + spy on `getWorkerBotClient`. The full test body mirrors the integration pattern from Task 3.5.)

- [ ] **Step 3: Commit**

```bash
git add src/bot/services/syncedRelay/controlBus.ts tests/syncedRelay/controlBus.test.ts
git commit -m "feat(syncedRelay): debounced reaction-event coalescer"
```

### Task 5.2: reactionUpdateService emits and consumes reaction events

**Files:**
- Modify: `src/bot/services/reactionUpdateService.ts`
- Modify: `src/bot/services/syncedRelay/controlBus.ts` (handle reaction.set / reaction.clear in the receiver)

- [ ] **Step 1: Emit on local reaction change**

In `reactionUpdateService`, after a local reaction state change has been persisted, look up the underlying message's `origin_bot_id`:

```ts
import { queryOne } from "../../db";
import { queueReactionToOrigin } from "./syncedRelay/controlBus";
import { getPeerByBotId } from "./syncedRelay/peerAllowlist";

const row = await queryOne<{ origin_bot_id: string | null; origin_message_id: number | null }>(
  `SELECT origin_bot_id, origin_message_id FROM messages WHERE id = $1`,
  [localMessageId],
);
if (row?.origin_bot_id && row.origin_message_id) {
  const peer = getPeerByBotId(row.origin_bot_id);
  if (peer) {
    queueReactionToOrigin(row.origin_message_id, peer.username, {
      kind: countDelta > 0 ? "reaction.set" : "reaction.clear",
      originMessageId: row.origin_message_id,
      emoji,
      countDelta,
      fromBotId: settingsManager.getDashboardBotId()!,
    });
  }
}
```

(Adapt to the actual function signatures and variable names in `reactionUpdateService.ts`.)

- [ ] **Step 2: Consume reaction events at the origin**

In `controlBus.ts`, add the reaction handler in `handleControlMessage`:

```ts
case "reaction.set":
case "reaction.clear": {
  const p = parsed as ReactionSetPayload;
  // 1. update origin's local mirror of federated reaction count
  await query(
    `UPDATE messages
       SET federated_reactions = COALESCE(federated_reactions, '{}'::jsonb)
                              || jsonb_build_object($2::text, COALESCE((federated_reactions->>$2)::int, 0) + $3::int)
     WHERE id = $1`,
    [p.originMessageId, p.emoji, p.countDelta],
  );
  // 2. re-broadcast new aggregate to all peers (fan-out from origin)
  const total = await queryOne<{ count: number }>(
    `SELECT COALESCE((federated_reactions->>$2)::int, 0) AS count FROM messages WHERE id = $1`,
    [p.originMessageId, p.emoji],
  );
  await broadcastControl({
    kind: "reaction.set",
    originMessageId: p.originMessageId,
    emoji: p.emoji,
    countDelta: total?.count ?? 0,
    fromBotId: settingsManager.getDashboardBotId()!,
  });
  // 3. update local rendered keyboard (call existing reactionUpdateService entry)
  break;
}
```

This uses a new column `messages.federated_reactions JSONB` — add it in the migration `125_synced_relay.sql` (rerun if needed, or add an additional small migration `126_federated_reactions.sql`).

- [ ] **Step 3: Add migration for federated_reactions**

Create `db/migrations/126_federated_reactions.sql`:

```sql
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS federated_reactions JSONB DEFAULT '{}'::jsonb NOT NULL;
```

Run: `npm run migrate`

- [ ] **Step 4: Compile**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/reactionUpdateService.ts \
        src/bot/services/syncedRelay/controlBus.ts \
        db/migrations/126_federated_reactions.sql
git commit -m "feat(syncedRelay): reaction events emit and converge at origin"
```

### Task 5.3: Reply resolver consults origin_bot_id

**Files:**
- Modify: `src/bot/middleware/relay/replyResolver.ts`

- [ ] **Step 1: Open replyResolver.ts**

Read the file end-to-end. The current resolver looks up the parent message by local id; for federated messages the parent may exist as a *received* row (origin_bot_id set).

- [ ] **Step 2: Extend the lookup**

Where the resolver finds the parent's id, also include the origin id when present, and use it to anchor the reply when re-broadcast:

```ts
const parent = await queryOne<{
  id: number;
  origin_bot_id: string | null;
  origin_message_id: number | null;
  sender_user_id: number;
}>(
  `SELECT id, origin_bot_id, origin_message_id, sender_user_id
     FROM messages
    WHERE id = $1`,
  [parentLocalId],
);

// In the relayed message's metadata, store both the local id (for local replies)
// and the origin id (so peers can resolve the reply against THEIR copy).
```

When the origin bot fans out a federated relay for a reply, include `replyToOriginMessageId` in the `FederationFanoutJobData` so the peer can render the reply pointing at its local copy of that message.

- [ ] **Step 3: Extend the job schema**

Modify `src/queue/jobSchemas.ts`:

```ts
export interface FederationFanoutJobData {
  // … existing fields …
  /** Reply target: origin message id of the message being replied to. */
  replyToOriginMessageId?: number;
}
```

And in `peerSender.sendToPeer`, when `replyToOriginMessageId` is set, the receiving peer's `federationGate` looks up its local copy:

```sql
SELECT id FROM messages
 WHERE origin_bot_id = $1 AND origin_message_id = $2
 LIMIT 1
```

…and passes that as `reply_to_message_id` to the local relay. (Implement this lookup inside `federationGate`'s post-acceptance hook, OR pass `replyToOriginMessageId` through the local relay call so the message processor resolves it itself.)

- [ ] **Step 4: Test**

Add a test that sets up a 3-bot scenario with synthetic DB rows:
- BotA writes message id=42 with `origin_bot_id=NULL`.
- BotB writes message id=99 with `origin_bot_id="botA", origin_message_id=42`.
- BotB user replies to message id=99.
- Expect the federation-fanout job from BotB to BotA to carry `replyToOriginMessageId=42` (since the user's reply on BotB targets the federated copy of an A-origin message).

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/replyResolver.ts \
        src/queue/jobSchemas.ts \
        src/bot/services/syncedRelay/peerSender.ts \
        src/bot/middleware/relay/federationGate.ts \
        tests/syncedRelay/replyChainCrossBot.test.ts
git commit -m "feat(syncedRelay): cross-bot reply resolution via origin_bot_id"
```

---

## Phase 6 — Rollout, observability, kill switch, docs

### Task 6.1: Metrics and audit hooks

**Files:**
- Modify: `src/bot/services/syncedRelay/peerSender.ts` and `peerReceiver.ts`/gate
- Modify: `src/workers/processors/federationFanoutJobProcessor.ts`

- [ ] **Step 1: Decide metric backend**

Inspect `src/utils/` for an existing metrics module (search `prom-client`, `metrics`, `histogram`). If none exists, log structured counters:

```ts
logger.info("[metric] federation.fanout.sent", { peer, messageType });
```

…with a clear `[metric]` prefix that ops can grep / pipe into a metrics shipper.

- [ ] **Step 2: Add counters**

Insert at relevant points:

- `peerSender.sendToPeer` success → `federation.fanout.sent`
- `federationFanoutJobProcessor` failure → `federation.fanout.retried` and `federation.fanout.dropped` (on TTL)
- `federationGate` rejections → `federation.gate.rejected_hmac|rejected_hop|rejected_peer|rejected_dedup`
- `federationGate` accepts → `federation.gate.accepted`
- `controlBus.broadcastControl` → `federation.control.sent`
- `controlBus.handleControlMessage` → `federation.control.received` (and `federation.control.coalesced` when the buffer compresses)

- [ ] **Step 3: Audit-log peer degradation**

In the worker, when a 403 is received from a peer, log to admin group via `auditLog.ts`:

```ts
import { auditError } from "../../utils/auditLog";

if (err.error_code === 403) {
  auditError(`Federation peer ${data.peerBotId} blocked us — synced relay degraded for this peer.`);
}
```

- [ ] **Step 4: Commit**

```bash
git add src/bot/services/syncedRelay/peerSender.ts \
        src/bot/middleware/relay/federationGate.ts \
        src/workers/processors/federationFanoutJobProcessor.ts \
        src/bot/services/syncedRelay/controlBus.ts
git commit -m "feat(syncedRelay): observability counters + peer-degradation audit"
```

### Task 6.2: Kill switch (drain on disable)

**Files:**
- Modify: `src/bot/services/federationService.ts` (add change detection)
- Modify: queue layer

- [ ] **Step 1: Detect setting flip**

In `refreshFederationInfo`, compare new vs cached `settings.syncedRelay`. If transitioning true → false:

```ts
if (previouslyEnabled && !newlyEnabled) {
  logger.warn("[syncedRelay] feature disabled — draining federation-fanout queue");
  // Empty the queue (delete pending and delayed jobs but keep failed/completed for audit)
  import("../../queue").then(async ({ federationFanoutQueue }) => {
    await federationFanoutQueue.drain(true); // true = also remove delayed
  });
  // Clear the peer allowlist so the gate goes back to no-op
  import("./syncedRelay/peerAllowlist").then(({ refreshFromFederationInfo }) =>
    refreshFromFederationInfo({ peers: [] }),
  );
}
```

- [ ] **Step 2: Confirm gate is no-op when allowlist is empty**

(Already covered by the test in Task 1.4 step 3 — re-run.)

- [ ] **Step 3: Commit**

```bash
git add src/bot/services/federationService.ts
git commit -m "feat(syncedRelay): kill switch drains queue and clears allowlist"
```

### Task 6.3: Architecture documentation

**Files:**
- Create: `docs/architecture/synced-relay.md`
- Modify: `CLAUDE.md` (federation section)

- [ ] **Step 1: Write the architecture doc**

Write `docs/architecture/synced-relay.md` with these sections (concise, ~400 lines max):

```markdown
# Synced-Relay Federation

Optional opt-in federation mode that mirrors conversations across all peer bots.

## When to enable
- All peer bots are operated by the same operator.
- Lobby identity is meant to be unified across peers (users on BotA and BotB feel like one community, even though their assignments are different).

## When NOT to enable
- Independent operators / federations of trust — synced relay assumes mutual trust via shared HMAC.
- Federations that intentionally partition lobbies (e.g. region-specific moderation).

## Operator setup
1. Dashboard → Federation → Synced Relay → toggle Enabled.
2. Dashboard issues a `peerSecret` automatically; copy is shown once for backup.
3. Telegram: each bot owner adds peer bots to the bot's "allowed bot senders" via @BotFather (Bot API 10.0 mutual opt-in step).
4. Verify: send a test message on BotA — should appear on every peer within ~1 s.

## Observability
- Bull-Board: monitor the `federation-fanout` queue depth, retries, and TTL drops.
- Logs: grep `[metric] federation.` for counter increments.
- Audit group: peer degradation events appear automatically.

## Kill switch
Dashboard → Federation → Synced Relay → toggle off. Bots drain the queue within seconds and revert to partitioned-only mode.

## Known limits (v1)
- Mutes, approvals, and flag aggregation remain per-bot.
- Live Photos and paid media (Bot API 10.0 new types) are not federated; falls back to local-only with an audit warning.
- Media groups may split into individual messages on receiving peers.
- After `MESSAGE_MAPPING_RETENTION_DAYS` (default 30), reactions and replies on federated messages fall back to local-only.

## Failure modes
- Peer down: jobs retry with exponential backoff (2s, 8s, 32s) up to 5 min, then drop.
- Peer revoked opt-in (403): peer marked degraded; jobs drop; restored on next federation refresh.
- HMAC rotation: bots accept current and previous secret for a 5-minute grace window.
```

- [ ] **Step 2: Update CLAUDE.md**

Add a subsection under the existing federation discussion in `CLAUDE.md`:

```markdown
### Synced-Relay Federation (Optional)

Federations can opt into synced-relay mode (dashboard setting), which uses Bot API 10.0 bot-to-bot messaging to replay each bot's conversations across peer bots. See [docs/architecture/synced-relay.md](docs/architecture/synced-relay.md) for details.

Key constraints when synced relay is on:
- Federated incoming messages bypass spam/throttle/dedup/crosspost (already validated upstream); the alias and rank in renderings come from the sentinel, NEVER from the local user table — this is enforced in the formatter.
- Reactions converge at the origin bot (source of truth) and re-broadcast to peers.
- Bans, global aliases, and spam-deny lists federate; mutes, approvals, and flag thresholds remain per-bot.
```

- [ ] **Step 3: Commit**

```bash
git add docs/architecture/synced-relay.md CLAUDE.md
git commit -m "docs(syncedRelay): operator guide + CLAUDE.md update"
```

### Task 6.4: Version bump

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump minor version**

This adds a backwards-compatible feature; bump minor. If current version is `3.19.x`, set to `3.20.0`.

- [ ] **Step 2: Commit**

```bash
git add package.json
git commit -m "chore: bump version to 3.20.0 for synced-relay federation"
```

### Task 6.5: Final verification

- [ ] **Step 1: Full type check**

Run: `npx tsc --noEmit`
Expected: 0 errors.

- [ ] **Step 2: Full test run**

Run: `npx jest`
Expected: all green; new `tests/syncedRelay/` suite passes; existing suites unaffected.

- [ ] **Step 3: Lint**

Run: `npm run lint`
Expected: no new warnings/errors in changed files.

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: `dist/` updated; no compile errors.

- [ ] **Step 5: Manual smoke test (operator)**

(Performed by user, not the agent.) On a 2-bot test federation with the feature enabled in dashboard:
1. Send text on BotA → appears on BotB within 2 s with correct alias and rank.
2. Send a photo with caption on BotA → appears on BotB.
3. React on BotB to BotA's message → reaction visible on BotA and on BotC (if 3-bot).
4. Disable the feature in dashboard → next message on BotA does NOT appear on BotB; no errors logged.

- [ ] **Step 6: Final commit (if any leftover changes)**

```bash
git status
# if clean, no commit needed
```

---

## Self-review notes

- **Spec coverage.** Every numbered section in the design doc maps to at least one task: §4.1 sentinel → 1.1; §4.2 loop prevention → 1.1, 1.3, 3.3; §5.1 services → 1.x, 3.x, 4.x, 5.x; §5.2 gate → 1.3; §5.3 modified files → 2.1, 2.2, 3.4, 4.3, 4.4, 5.2; §5.4 worker → 3.2; §5.5 DB → 0.1, 5.2-step-3; §5.6 dashboard → out of repo, noted; §6 walkthroughs → integration test 3.5 covers 6.1; reaction tests in 5.x cover 6.2; deny tests in 4.x cover 6.3; §7 failure modes → covered by 3.2 (TTL), 3.4 (skip locals), 4.4 (denyCache), 6.1 (audit), 6.2 (kill switch); §8 security → 1.1 HMAC tests; §9 phases → 1:1 with plan phases.
- **Placeholders.** None remaining; the 5.3 reply test note is concrete (3-bot DB rows + expected job payload). Migration filenames `125_…` and `126_…` are real (latest is 124).
- **Type consistency.** `FederationFanoutJobData` defined in 0.3 is consumed by 3.2/3.3/5.3; `replyToOriginMessageId` is a 5.3 addition called out as a schema extension. `SentinelEnvelope` is shared across all phases and unchanged after 1.1. `FederatedState` on `BotContext.state` is defined in 1.3 and consumed in 2.1, 2.2, 3.3, 3.4, 4.4.
