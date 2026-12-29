# Synced-Relay Federation — Design

**Date:** 2026-05-08
**Status:** Design (approved for plan-writing)
**Scope:** Optional, opt-in cross-bot message relay built on Telegram Bot API 10.0's bot-to-bot messaging primitive. Augments — does not replace — today's partitioned federation.

---

## 1. Background

AnonLobby is an anonymous 1:1-relay Telegram bot. Today's federation feature partitions users across N federated bots; each bot runs an independent lobby. Bans, global aliases, and crosspost detection are federated via a dashboard control plane; conversations, reactions, replies, approvals, and moderation state are not.

Bot API 10.0 (released 2026-05-08) adds a bot-to-bot messaging primitive: with mutual opt-in, BotA can `sendMessage` / `sendPhoto` / `sendMediaGroup` / etc. directly to BotB by username. BotB receives a normal incoming update with a fresh `file_id` valid for its own token. This unlocks **synced-relay federation**: federated bots can replay each other's conversations so users in any peer's lobby see the same messages, even though users remain partitioned across bots.

This document specifies an optional, off-by-default mode. Federations that just want partitioned users (the current model) are completely unaffected.

## 2. Goals & non-goals

**Goals (v1)**
- Federate text and media (photo, video, audio, voice, document, animation, sticker, media-group) across peer bots in a federation that opts in.
- Preserve origin alias and rank in renderings on every peer.
- Prevent loops between peers under any single component failure.
- Federate **bans** (already done), **aliases** (already done), and **spam-rejection deny lists** (new).
- Sync reactions and resolve reply chains across bots, with the origin bot as the source of truth.
- Coexist with existing crosspost detection without false positives.
- Preserve local relay latency: federation fan-out must never block the origin bot's local users.

**Non-goals (v1, deferred to v2 or later)**
- Cross-bot mute enforcement.
- Cross-bot approval queue / shared mod queue.
- Cross-bot flag aggregation (3-flag auto-hide is per-bot).
- Live Photos and paid media (new in API 10.0): detected and falls back to local-only relay with an audit warning.
- Multi-hop topologies. Federation is a flat star at v1.

## 3. Operator model

The deploying operator owns and operates all peer bots. Mutual opt-in across peers is operationally trivial; the dashboard issues a per-federation shared HMAC secret and an explicit peer allowlist. No third-party trust model is implied or supported.

## 4. Architecture overview

Synced-relay federation introduces three new paths alongside the existing local relay:

1. **Federation relay path.** When the origin bot's local relay completes, it enqueues one BullMQ job per peer. A dedicated worker pool sends bot-to-bot messages directly to each peer using API 10.0. Each peer recognizes a federation **sentinel** in the caption / text and runs its own local relay path — without re-federating.
2. **Control-message path.** Reactions, reply-anchor lookups, and federated-deny notices travel as bot-to-bot **silent text messages** with a JSON envelope. Same sentinel framing, different `kind`.
3. **Dashboard control plane (extended).** Per-federation `syncedRelay` setting; issuance and rotation of the shared `peerSecret`; peer allowlist refresh. **Not on the hot path** — synced relay continues to operate (modulo new peers) if the dashboard is briefly unavailable.

### 4.1 Sentinel envelope

Every cross-bot message — content or control — begins with a zero-width-character-wrapped JSON envelope:

```
​{"v":1,"k":"relay"|"ctrl","o":"<botId>","m":<originMsgId>,"a":"<alias>","r":<rep>,"h":<hop>,"sig":"<hmac>"}​<original payload>
```

| Field | Meaning |
| --- | --- |
| `v` | Schema version. v1 = `1`. |
| `k` | Kind: `"relay"` (replays an origin-user message) or `"ctrl"` (control event with a `kind` sub-field). |
| `o` | Origin bot id (dashboard botId, not Telegram numeric id). |
| `m` | Origin `messages.id`. |
| `a` | Origin alias (string, 3–24 chars). |
| `r` | Origin reputation (number; rank emoji derived locally). |
| `h` | Hop count. Origin sends `0`. Receiver rejects `≥1`. |
| `sig` | HMAC-SHA256 of the canonicalized envelope (excluding `sig`) using the federation's shared secret. |

For media, the envelope rides in the caption. For text, it prefixes the body. Receivers strip it before re-relaying locally. The zero-width-space wrappers make the envelope invisible to humans if anything ever leaks through to a user-facing render.

### 4.2 Loop prevention (defense in depth)

Three independent guards; any one would prevent a loop:

1. **Hop count.** Sentinel `h` field. Origin sends `h:0`; receiver rejects `h≥1`.
2. **`ctx.state.federated` flag.** A message processed via the federation gate is marked; `singleMessageProcessor` skips fan-out for marked messages.
3. **Peer allowlist + HMAC.** `from.username` must match a known peer; the sentinel's `sig` must verify against the federation's shared secret.

## 5. Components

New code lives under `src/bot/services/syncedRelay/` to keep the feature isolated and easy to audit.

### 5.1 New services

- `syncedRelay/sentinel.ts` — pure encode / decode / HMAC-sign / verify. No I/O.
- `syncedRelay/peerSender.ts` — given an outgoing message and a peer list, builds and dispatches K−1 bot-to-bot calls. Maps `MessageType` → API method (sendPhoto, sendVideo, sendDocument, sendAnimation, sendVoice, sendAudio, sendSticker, sendMediaGroup, sendMessage).
- `syncedRelay/peerReceiver.ts` — entry point invoked from middleware when an incoming update carries a federation sentinel. Validates HMAC, hop count, peer-allowlist; routes to local-relay-as-peer or to control handlers.
- `syncedRelay/controlBus.ts` — encode / decode / route control kinds: `reaction.set`, `reaction.clear`, `reply.lookup`, `reply.lookupResponse`, `deny.spam`. Coalesces reaction events with a 250 ms debounce keyed by `(origin_msg, peer)`.
- `syncedRelay/peerAllowlist.ts` — caches the federation peer list (bot ids, usernames, shared secret) from the dashboard; the receiver uses this to verify `from.username` matches a known peer before honoring sentinels.
- `syncedRelay/denyCache.ts` — short-TTL LRU of `(sender_telegram_id, content_hash)` tuples flagged as spam by any peer in the last 60 s.

### 5.2 New middleware

- `src/bot/middleware/relay/federationGate.ts` — runs **before** `singleMessageProcessor`. Two responsibilities:
  1. Incoming message is from a peer bot AND has a valid sentinel → strip the sentinel; set `ctx.state.federated = { origin, originMsgId, alias, rank }`; insert into `federation_inbox_dedup`; let through.
  2. Incoming message is from a peer bot WITHOUT a valid sentinel → drop and audit-log (peer leakage / signature mismatch).

When `syncedRelay.enabled === false` for the federation, the gate is a no-op.

### 5.3 Modified files

- `src/bot/middleware/relay/singleMessageProcessor.ts` — after successful local fan-out, if feature is on AND `ctx.state.federated` is unset, enqueue one `federation-fanout` BullMQ job per peer. If `ctx.state.federated` is set, skip fan-out (loop break #2).
- `src/bot/middleware/relay/duplicateDetector.ts`, `src/bot/middleware/relay/dedupKey.ts` — incorporate `origin_bot_id` so a message arriving via federation isn't deduped against the origin's local copy.
- `src/bot/services/crosspostService.ts` — early return `{ safe: true }` when `ctx.state.federated` is truthy. Original-source messages still go through normal crosspost detection.
- `src/bot/services/reactionUpdateService.ts` — emit `reaction.set` / `reaction.clear` control messages to the origin bot when reactions change on a federated message; consume incoming reaction control messages and apply them to the local mirror row.
- `src/bot/services/contentValidationService.ts` — when a message is rejected as spam, broadcast `deny.spam` to peers (fire-and-forget, 60 s TTL).
- `src/bot/services/federationService.ts` — extend `FederationInfo.settings` with `syncedRelay: boolean` and `peerSecret: string` (HMAC key, dashboard-issued). Extend `bots[]` entries with `telegramBotUsername` (already present) and a verified flag for allowlist consumption.

### 5.4 Workers

- `src/workers/processors/federationFanoutJobProcessor.ts` (new) — consumes `federation-fanout` jobs; calls `peerSender`. On transient failure (network, 429, 5xx) retries with exponential backoff (2 s, 8 s, 32 s) up to a 5 min TTL, then drops with an audit log entry.

### 5.5 Database

New migration `db/migrations/0XX_synced_relay.sql`:

- `relayed_messages` adds:
  - `origin_bot_id TEXT NULL`
  - `origin_message_id BIGINT NULL`
  - Index on `(origin_bot_id, origin_message_id)` for reply / reaction routing.
  - NULL for purely local messages; populated for messages received via federation.
- New table `federation_inbox_dedup`:
  - `(origin_bot_id TEXT NOT NULL, origin_message_id BIGINT NOT NULL, received_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(), PRIMARY KEY (origin_bot_id, origin_message_id))`.
  - INSERT ON CONFLICT DO NOTHING; if conflict, drop (a peer may retry the same fan-out job; we must not double-relay locally).
  - Cleanup job every 6 h, matching the existing `relayed_messages` cleanup pattern, with a configurable retention (default 24 h — much shorter than message-mapping retention since this is purely an idempotency cache).

### 5.6 Dashboard (out of this repo's scope, listed for visibility)

- New federation setting `syncedRelay: { enabled: boolean, peerSecret: string, allowedHops: number, retryTtlMs: number }` with sensible defaults (`enabled:false, allowedHops:0, retryTtlMs:300000`).
- Endpoints to issue and rotate `peerSecret`. Rotation must be handled gracefully: bots accept either current or previous secret for a 5 min grace window.
- Federation-info response extends to include the active `peerSecret` and the verified peer list.

## 6. Data flow walkthroughs

### 6.1 Text/media originated on BotA (federation: BotA, BotB, BotC)

1. User Alice DMs BotA with a photo + caption "hi".
2. `relayMiddleware` runs the normal pipeline: spam check, throttle, dedup, quota — all local.
3. `singleMessageProcessor` deletes Alice's original, inserts the `messages` row (`origin_bot_id=NULL`), and fans out to BotA's local recipients with the rendered "🥈 Alice: hi" caption.
4. After local fan-out succeeds, processor enqueues two `federation-fanout` jobs: `{peer: BotB, msgRow}` and `{peer: BotC, msgRow}`.
5. `federationFanoutJobProcessor` picks up each job. `peerSender` builds the sentinel `{v:1,k:"relay",o:"botA",m:<msgRow.id>,a:"Alice",r:142,h:0,sig:...}`, picks the right Bot API 10.0 method by `MessageType` (`sendPhoto`), with `chat=@BotB_username`, caption = sentinel + "hi".
6. BotB's webhook fires with an incoming message from `@BotA_username`. `federationGate`:
   - Sees `from.username` is a known peer → parses sentinel → verifies HMAC → checks `h===0` → strips the sentinel → sets `ctx.state.federated`.
   - INSERTs into `federation_inbox_dedup` (idempotency for retries).
7. The message continues through the relay pipeline, but spam / throttle / quota / crosspost all bypass when `ctx.state.federated` is set. `singleMessageProcessor` writes a `messages` row with `origin_bot_id="botA", origin_message_id=...` and fans out to BotB's local recipients with "🥈 Alice: hi" (alias and rank from the sentinel, **not** from BotB's local user table — Alice doesn't exist there).
8. `singleMessageProcessor` sees `ctx.state.federated` is set → does NOT enqueue further fan-out (loop break).
9. BotC: same as 6–8 in parallel.

### 6.2 Reaction added on BotC to a message Alice originated on BotA

1. BotC user Carol adds 🔥 on her local copy of Alice's photo. `reactionUpdateService` writes the local reaction row.
2. The local row's `messages.origin_bot_id="botA"` → service knows this is a federated message → emits `controlBus.send` `{k:"ctrl", kind:"reaction.set", originBot:"botA", originMsgId:..., emoji:"🔥", count_delta:+1, fromBot:"botC"}`.
3. controlBus debounces 250 ms then sends as a silent text message **to BotA only**. Origin is the source of truth; BotB and BotC do not exchange directly.
4. BotA's `federationGate` recognizes the control sentinel → routes to `controlBus.handle` → updates BotA's local mirror of the federated reaction count → broadcasts the new aggregate to BotB and BotC (one round-trip; fan-out from origin).
5. Each bot updates its rendered reaction display on its local copy.

This origin-as-source-of-truth model avoids three-way reconciliation. Cost: one extra hop (Carol's reaction does BotC → BotA → {BotB, BotC}). Acceptable for v1.

### 6.3 Spam rejection on BotA

1. Alice sends a message to BotA that scores 75 (above reject threshold). `contentValidationService` rejects.
2. Service computes `denyKey = hash(sender_telegram_id || normalized_content)` and emits `controlBus.send` `{k:"ctrl", kind:"deny.spam", denyKey, ttl:60000}` to all peers.
3. Each peer's controlBus handler inserts into `denyCache` (LRU, 60 s TTL).
4. Subsequent messages on any peer with the same `denyKey` (same Telegram id and normalized content) are rejected without re-running spam scoring. Coordinated senders using different Telegram accounts on different peers are NOT caught by `denyKey` alone — that's a documented v1 limit.

## 7. Failure modes and edge cases

### 7.1 Per-peer failure handling

- `federation-fanout` queue, one job per `(peer, message)`. Job TTL 5 min; backoff 2 s, 8 s, 32 s. After TTL: drop, audit-log, increment `federation.fanout.dropped` counter.
- Telegram 429 on a peer: respect retry-after, requeue.
- Telegram 403 (peer blocked us / opt-in revoked): mark peer as degraded in `peerAllowlist` cache; audit-log; drop subsequent jobs to that peer until the next dashboard refresh.
- Local relay path is **never blocked** by federation fan-out: jobs are enqueued *after* local fan-out succeeds; an async worker pool processes them.

### 7.2 Idempotency

- Telegram may deliver the same fan-out twice if our job retries succeed but the ack is lost. `federation_inbox_dedup` (PK on origin_bot_id + origin_message_id) handles this.
- Reaction control messages are debounce-coalesced on the SEND side; on RECEIVE side, idempotent via `(origin_msg, peer, emoji, count)` last-write-wins.

### 7.3 Identity-table absence

A federated message references an alias and rank that have no local user row. The render path must take alias and rank from `ctx.state.federated`, never from the DB, for federated messages. **This is the single highest-risk bug we could ship** — it's easy to default to "look up alias by `sender_user_id`" out of habit. The formatter must guard: if `origin_bot_id` is set, alias must come from sentinel.

### 7.4 Retention and cleanup interaction

- `relayed_messages` cleanup (every 6 h, retention `MESSAGE_MAPPING_RETENTION_DAYS` default 30 d) applies uniformly to federated messages. After cleanup, reactions/replies on federated messages silently fall back to local-only behavior. Documented limit.
- `federation_inbox_dedup` has its own much-shorter retention (default 24 h) — this is purely an idempotency cache, not a message log.

### 7.5 Crosspost interaction

`crosspostService.checkCrosspost` returns `{ safe: true }` immediately when `ctx.state.federated` is truthy. Original-source messages still go through normal crosspost detection. crosspostService's threat model (a user manually posting the same media to multiple peer bots) is unchanged for non-federated messages.

### 7.6 Performance bounds

- Each origin message → K−1 outbound bot-to-bot calls + local fan-out. For K=4 peers and 100 local recipients per peer: origin bot does 3 bot-to-bot calls and 100 local sends; each peer does 100 local sends. Total Telegram API calls: 3 + 4 × 100 = 403. Local fan-out batching (75 / batch, 3 parallel) is unchanged; bot-to-bot fan-out runs through 3 BullMQ workers.
- Reaction control messages with 250 ms debounce per `(origin_msg, peer)`: worst-case 4 events / sec / message / peer. For 100 hot messages with active reactors, ~400 silent text messages / sec across the federation — well within Telegram bot limits.

## 8. Security

- **Peer authentication.** HMAC-SHA256 over the canonicalized envelope using the federation's `peerSecret`. A peer-allowlisted bot username alone is insufficient to forge messages from another peer.
- **Secret rotation.** Bots accept current or previous `peerSecret` for a 5 min grace window.
- **Sentinel injection by users.** Users can write zero-width chars + JSON in their messages. Defense: `from.username` must be in the peer allowlist before the gate parses for sentinels at all. A normal user message can't have `from.username` matching a peer bot.
- **Replay attacks.** Idempotency via `federation_inbox_dedup` PK; a replayed valid sentinel is dropped silently.
- **Denial of service from a compromised peer.** Per-peer rate limits + audit alerts on sudden volume spikes; operator can flip `syncedRelay.enabled` to drain and revert to partitioned mode.

## 9. Phased rollout

Six phases, each independently testable and revertable.

### Phase 0 — Config & feature flag (no behavior change)
- DB migration: `relayed_messages` columns + `federation_inbox_dedup` table.
- Dashboard: `syncedRelay.enabled` (default false) + `peerSecret` issuance.
- `federationService.FederationInfo.settings.syncedRelay` extension.
- New `peerAllowlist` cache wired to refresh alongside existing federation-info refresh.
- Smoke test: feature off → zero behavior change.

### Phase 1 — Sentinel & loop prevention primitives
- `syncedRelay/sentinel.ts` with unit tests.
- `federationGate` middleware: detects sentinels on incoming, rejects bad HMAC / bad hop / unknown peer; sets `ctx.state.federated`.
- Wire gate into the middleware chain *before* `singleMessageProcessor`. Gate is a no-op when feature flag is off.
- No outbound fan-out yet. Test: manually craft a sentinel-bearing message → verify gate detects / strips / marks it.

### Phase 2 — Identity propagation & render path
- Render guard in the message formatter: if `origin_bot_id` set OR `ctx.state.federated`, alias / rank MUST come from sentinel.
- Update `messages` writes to populate `origin_bot_id` / `origin_message_id` from `ctx.state.federated`.
- Test: with a synthetic federated message inserted directly into DB, local fan-out renders correctly with alias / rank not present in any local user row.

### Phase 3 — Outbound relay path & retry queue
- `peerSender.ts` (`MessageType` → API method mapping; bot-to-bot calls).
- `federation-fanout` BullMQ queue + `federationFanoutJobProcessor.ts`.
- `singleMessageProcessor` enqueues fan-out jobs after local relay (only when feature on AND `ctx.state.federated` unset).
- `crosspostService` early-return when `ctx.state.federated` set.
- Update `dedupKey` and `duplicateDetector` to incorporate `origin_bot_id`.
- End-to-end test: enable on a 2-bot federation; send text + photo + media group on BotA → BotB renders both. Verify retry on simulated peer outage.

### Phase 4 — Moderation state federation (`deny.spam`)
- `controlBus.ts` framework (control sentinel kind `ctrl`).
- `denyCache` LRU.
- `contentValidationService` broadcasts `deny.spam` on rejection; receivers populate denyCache.
- `singleMessageProcessor` consults denyCache before relay.
- Test: spam-trigger message on BotA → identical content from same telegram id rejected on BotB within 60 s.

### Phase 5 — Reactions & reply chains
- Origin-as-source-of-truth reaction routing (controlBus kinds `reaction.set` / `reaction.clear`).
- 250 ms reaction debounce on send side.
- Reply resolver consults `(origin_bot_id, origin_message_id)` to find the right local copy.
- Test: 3-bot federation; reactions added on BotB and BotC converge on BotA's local copy and re-broadcast; replies anchored to a federated message resolve correctly on the bot the reply was sent from.

### Phase 6 — Rollout & observability
- Metrics: `federation.fanout.{enqueued,sent,retried,dropped}`, `federation.gate.{accepted,rejected_hmac,rejected_hop,rejected_peer}`, `federation.control.{sent,received,coalesced}`.
- Audit-log: peer degradation, sentinel verification failures.
- Internal kill-switch: dashboard toggle to flip `syncedRelay.enabled` off without redeploying — drains the fan-out queue and reverts to partitioned mode.
- Documentation: update `CLAUDE.md` federation section and add `docs/architecture/synced-relay.md`.
- Stage in one federation, monitor a week, then enable in others.

## 10. Open questions deferred to implementation

These are intentionally not decided here; each is bounded enough to settle inside its phase.

- **Exact canonicalization scheme for HMAC.** JSON Canonical Form (RFC 8785) vs a stable key-sorted serializer. Phase 1.
- **MediaGroup federation atomicity.** A media group is multiple Telegram messages with a shared `media_group_id`. We must federate them atomically or accept group splitting. Phase 3 defines exact semantics.
- **Reaction debounce granularity.** 250 ms is a starting point; may need tuning under load. Phase 5.
- **`deny.spam` denyKey hash function and normalization.** Phase 4.

## 11. Documents updated by this work

- `CLAUDE.md` — federation section gains a synced-relay subsection.
- `docs/architecture/synced-relay.md` — new file documenting operator setup, kill-switch, observability dashboards.
- `db/migrations/0XX_synced_relay.sql` — new migration.
- `.env.example` — no new required vars; `peerSecret` lives in dashboard config, not env.
