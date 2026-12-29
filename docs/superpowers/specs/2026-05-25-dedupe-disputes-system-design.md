# Dedupe Disputes — Dedicated Review System

**Status:** Approved 2026-05-25
**Supersedes:** the "dispute creates a flag" mechanism added in cross-user dedupe Phase 2/3 ([dedupeCallbacks.ts](../../../src/bot/handlers/callbacks/dedupeCallbacks.ts), `dedupePair` branch in [flagNotificationService.ts](../../../src/bot/services/flagNotificationService.ts))

## Problem

When a user's media is blocked by cross-user dedupe and they tap "This isn't a duplicate" in the bot DM, we currently create a generic content flag. That flag:

1. Often shows no media on the dashboard. The flag's `message_id` points to the **previous** message (other user's); if that file expired or was purged, the proxy returns nothing. The **new** file is only encoded as text in the reason — for tier 1 (file_unique_id) it is never stored at all.
2. Gives moderators no context. The dashboard `FlagsTab` renders one user as "flagged" with Warn / Ban / Resolve / Dismiss buttons — but the original poster is innocent. The real question is "are these actually duplicates?" The only useful action — "whitelist the pair" — exists in the Telegram admin group but not on the dashboard.
3. Pollutes the abuse-flag queue with a fundamentally different review task.

## Goal

Move cross-user dedupe disputes out of the flag system into a dedicated **Disputes** review surface with both files, both authors, timestamps, and dedupe-specific actions.

## Non-goals

- Changing the 3-strikes-in-24h auto-flag for repeated cross-user duplicate blocks ([src/bot/middleware/relay/index.ts:558](../../../src/bot/middleware/relay/index.ts#L558)). It stays as-is, independent of disputes.
- Changing the dedupe detection logic itself (tier 0/1/2 evaluation, perceptual hashing, whitelist pair storage).
- Penalizing disputers for losing disputes. A "Warn disputer" action was considered and rejected for v1.
- Mobile-first UI overhaul of the moderation pages.

## Design

### 1. Data model

**New table `dedupe_disputes`**

| column | type | purpose |
|---|---|---|
| `id` | bigserial PK | |
| `disputer_user_id` | bigint FK → users | user who tapped "This isn't a duplicate" |
| `original_sender_user_id` | bigint FK → users | user whose earlier message was matched |
| `previous_message_id` | bigint FK → messages | the matched earlier message |
| `previous_file_id` | bigint FK → files, nullable | nullable for legacy/edge cases |
| `new_file_id` | bigint FK → files, nullable | nullable until the new file is fetched/stored |
| `tier` | smallint NOT NULL | `1` (file_unique_id) or `2` (pHash) |
| `status` | enum NOT NULL DEFAULT `'open'` | `open` / `confirmed_duplicate` / `whitelisted` / `dismissed` |
| `created_at` | timestamptz NOT NULL DEFAULT NOW() | |
| `resolved_at` | timestamptz NULL | |
| `resolved_by_user_id` | bigint FK → users, nullable | |
| `resolution_note` | text NULL | |
| `admin_notification_message_id` | bigint NULL | for edit-on-resolve |
| `admin_notification_chat_id` | text NULL | |

Indexes:
- `UNIQUE (disputer_user_id, previous_message_id)` — one user can't spam the same dispute
- `(status, created_at DESC)` — list-open query
- `(original_sender_user_id)` — future "disputes against me" view

**New table `dispute_candidates`** (short-lived, 24h TTL)

Holds the pending dispute info for **tier-1 blocks** where the new file is not stored. Written at block time so the file_id is preserved before the relay path returns.

| column | type | purpose |
|---|---|---|
| `id` | bigserial PK | small int that fits in Telegram's 64-byte callback_data |
| `telegram_file_id` | text NOT NULL | re-downloadable while it's still valid |
| `telegram_file_unique_id` | text NOT NULL | |
| `mime_type` | text NULL | |
| `media_type` | text NOT NULL | `photo` / `video` / `animation` / etc. |
| `sender_user_id` | bigint FK → users NOT NULL | the disputer (who would dispute) |
| `previous_message_id` | bigint FK → messages NOT NULL | the matched earlier message |
| `previous_file_id` | bigint FK → files, nullable | known at block time if tier 2 |
| `tier` | smallint NOT NULL | |
| `created_at` | timestamptz NOT NULL DEFAULT NOW() | |
| `expires_at` | timestamptz NOT NULL | NOW() + 24h |

A periodic sweep (existing job runner, every hour) deletes expired rows.

For **tier 2** the new file is already persisted (hashing required the bytes), so we **do not** write a candidate; we encode IDs inline in callback data.

### 2. Backend services

**`src/bot/services/disputeService.ts`** (new)
- `createDisputeFromCandidate(candidateId, disputerUserId): Promise<Dispute>` — tier 1 path. Re-downloads the file via Telegram API, persists it via the existing `findOrCreateFile` path, inserts the dispute row, deletes the candidate. Idempotent on `(disputer_user_id, previous_message_id)`.
- `createDisputeInline({disputerUserId, previousMessageId, newFileId, previousFileId, tier}): Promise<Dispute>` — tier 2 path.
- `confirmDuplicate(disputeId, modUserId, note?)`
- `whitelistDispute(disputeId, modUserId, note?)` — calls existing `addWhitelistPair(newFileId, previousFileId, modUserId)`; rejects if either file_id is null.
- `dismissDispute(disputeId, modUserId, note?)`
- `listOpenDisputes({limit, offset}): Promise<Dispute[]>` with sender/disputer alias + rank pre-joined
- `getDisputeById(id): Promise<DisputeWithDetails>` — includes message/file metadata for both sides
- `getOpenDisputeCount(): Promise<number>` — for the dashboard tab badge

**`src/bot/services/disputeNotificationService.ts`** (new, sibling of [flagNotificationService.ts](../../../src/bot/services/flagNotificationService.ts))
- Sends a notification with three inline buttons: `Confirm duplicate` / `Whitelist pair` / `Dismiss`
- Honors the **same routing settings** the flag system uses (`admin_group` / `private_topics` / `both`) so the channel choice stays consistent with operator config
- Records the resulting `message_id` + `chat_id` on the dispute for edit-on-resolve
- On resolution, edits the original notification's reply_markup to disable buttons and prepends a resolution line

**`src/bot/handlers/callbacks/dedupeCallbacks.ts`** (rewritten)
- Retire old payloads: `dedupe_dispute:<prevMsgId>` and `dedupe_dispute:<prevMsgId>:<newFid>:<prevFid>`, and `dedupe_whitelist:<a>:<b>:<flagId>`
- New user-facing payloads:
  - `dedupe_dispute:c:<candidateId>` — tier 1 (candidate-backed)
  - `dedupe_dispute:t2:<prevMsgId>:<newFid>:<prevFid>` — tier 2 (inline)
- New mod-facing payloads:
  - `dispute_confirm:<disputeId>`
  - `dispute_whitelist:<disputeId>`
  - `dispute_dismiss:<disputeId>`
- All three mod callbacks require `role_id >= 50` (mod or admin), match the existing whitelist callback's gate

**`src/bot/middleware/relay/index.ts`** (modified ~line 540-555)
- At block time, for tier 1: write a `dispute_candidate` row holding the Telegram file_id; encode the candidate id in callback data
- For tier 2: keep the inline form (we have the stored `new_file_id` already)
- Remove the `prevFileId ? long-form : short-form` ternary

**`src/bot/services/flagNotificationService.ts`** (modified)
- Remove the `dedupePair` branch (lines ~37-40 of the context interface, 88-96 of the keyboard builder)
- Remove the `FlagNotificationContext` import + field

**Strike counter**
- The existing 3-strikes auto-flag at [src/bot/middleware/relay/index.ts:558-572](../../../src/bot/middleware/relay/index.ts#L558-L572) stays unchanged. It counts **all** blocks, not just disputed ones. Reviewers whitelisting a pair does not retroactively decrement strikes — accepted simplification for v1.

### 3. Dashboard

**REST routes (server)** under `/api/disputes`:
- `GET /` — paginated list of open disputes with eager-loaded sender/disputer aliases + ranks + both file references
- `GET /:id` — single dispute with everything `DisputesTab` needs to render
- `POST /:id/confirm`, `POST /:id/whitelist`, `POST /:id/dismiss` — call the corresponding `disputeService` functions. Per [pattern_settings_writes](../../../../.claude/projects/-Users-sebastiankuprat-GitHub-AnonLobby/memory/pattern_settings_writes.md), all writes go through this HTTP API → bot service path; the dashboard never talks to Postgres directly.
- `GET /count` — open-dispute count for tab badge
- Each handler is structured per [pattern_testable_handlers](../../../../.claude/projects/-Users-sebastiankuprat-GitHub-AnonLobby/memory/pattern_testable_handlers.md): an exported `handleX(req, res)` function the router wires up, so unit tests can mock req/res without supertest.

**`dashboard/src/components/moderation/DisputesTab.tsx`** (new)

Card layout per dispute:
- Header: "Cross-user duplicate dispute · tier N · {createdAt}"
- Two-column body (stacks on mobile):
  - **Left — "Previous post"**: original sender rank+alias, sent timestamp, media preview (or "media no longer available" placeholder)
  - **Right — "New post"**: disputer rank+alias, sent timestamp, media preview (or "fetching…" while tier-1 candidate → file resolution is in flight)
- Helper text: *"The system matched these as the same media. The user on the right says they're not duplicates."*
- Action row: `Confirm duplicate` / `Whitelist pair` / `Dismiss`
- Reuse `getMediaProxyUrl(fileId)` and the existing rank/alias rendering helpers

**Tab integration**
- Add a new tab next to "Flags" in the existing moderation view (`FlagsTab` lives in the same parent)
- Tab label includes a badge with the open-dispute count (poll `/api/disputes/count` on the same interval the flag count uses)

### 4. Migration & rollout

**Migration N: schema**
- Creates `dedupe_disputes` table + enum + indexes
- Creates `dispute_candidates` table

**Migration N+1: backfill**
- Scans open `flags` whose `reason` starts with `Cross-user duplicate dispute:`
- Parses out `newFileId` / `previousFileId` via the existing regex format (`reason ~ '\(newFileId=\d+, previousFileId=\d+\)'`)
- Inserts `dedupe_disputes` rows with `tier = 2` (the dispute payload only carried file IDs for tier 2), `status = 'open'`
- Marks the originating flag `dismissed` with a `resolution_note` of "migrated to dispute #X"
- Flags without parseable file IDs (legacy tier-1 short-form disputes) are converted to dispute rows with both file IDs null and `tier = 1` — they'll render with "media no longer available" on both sides but moderators can at least see the previous message context and dismiss them

**Cleanup job**
- Add `dispute_candidate` TTL sweep to [src/bot/jobs.ts](../../../src/bot/jobs.ts), running hourly

**Version bump**
- Minor: `3.30.x` → `3.31.0` per [CLAUDE.md](../../../CLAUDE.md) — new feature, no breaking schema change for existing callers

**Tests**
- Unit: `disputeService` CRUD + state transitions
- Unit: `dispute_candidates` sweep
- Unit: rewritten dedupe callbacks — tier-1 candidate path, tier-2 inline path, all three mod actions
- Unit: REST handlers (extracted-handler pattern, mocked req/res)
- No supertest infra in this repo per [feedback_no_lint_gate](../../../../.claude/projects/-Users-sebastiankuprat-GitHub-AnonLobby/memory/feedback_no_lint_gate.md) and the testable-handlers pattern

**Manual verification (per [verify](../../../../.claude/plugins/cache/claude-plugins-official/superpowers/5.1.0/skills/verify/SKILL.md))**
- Trigger a tier-1 dup (two users sending same file) → blocked user taps dispute → candidate row exists → dashboard renders both files → whitelist → confirm: dispute row is `whitelisted`, candidate row is gone, file pair is in dedupe whitelist, admin notification is edited with resolution line
- Trigger a tier-2 dup (perceptually similar image/video) → block → dispute → dashboard renders both files inline (no candidate) → confirm duplicate → dispute row is `confirmed_duplicate`, no whitelist added
- After deploy: run backfill migration → confirm all legacy "Cross-user duplicate dispute" flags are dismissed and matched by dispute rows

## Out-of-scope / deferred

- "Disputes against me" view for users to see disputes about their content
- Reviewer accountability / disputes-per-reviewer stats
- Auto-resolution when a whitelist pair is added by some other route (rare; manual dismiss is fine)
- Penalizing disputers for losing disputes (revisit if dispute abuse appears)
- Telegram bot UX for the disputer to be notified of the resolution (currently no notification; the file just stays blocked or starts going through)

## Open questions

None at design-approval time. The reviewer-side feedback loop (does whitelisting also retro-unblock the disputer's original new file? — no, the file was rejected at the moment of upload and was never relayed; the user can re-send it now) is documented but not implemented as automatic re-relay.
