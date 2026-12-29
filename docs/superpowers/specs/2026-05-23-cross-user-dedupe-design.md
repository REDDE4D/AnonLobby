# Cross-User & Perceptual Dedupe — Design

**Date:** 2026-05-23
**Status:** Draft — pending review
**Owner:** Sebastian

## Problem

The existing duplicate detection in [src/bot/middleware/relay/duplicateDetector.ts](../../../src/bot/middleware/relay/duplicateDetector.ts) and [src/bot/services/mediaService.ts](../../../src/bot/services/mediaService.ts#L417-L458) is **per-sender only**. The SQL `WHERE m.sender_user_id = $1` clause means user A re-posting user B's content from an hour ago is invisible to the check. Users routinely exploit this by forwarding/re-uploading content that was just shared by someone else.

Two distinct failure modes are roughly equally common:

1. **Lazy re-forwards** — user saves another user's relayed message and re-sends, or forwards the relayed message back into the bot. Telegram's `file_unique_id` is unchanged, but the per-user filter hides it.
2. **Re-encodes / re-uploads** — user downloads, screen-records, trims, or runs the file through any re-encoding pipeline before re-uploading. New `file_unique_id`. Invisible even to a cross-user `file_unique_id` check.

A working solution must address both.

## Goals

- Catch (1) immediately at relay time, with a cheap SQL lookup.
- Catch (2) for both images and videos via perceptual hashing, accepting that the *first* sighting of a re-encoded file slips through (we have nothing to compare it to until it's hashed).
- Run lobby-wide and federation-wide when synced-relay is on, so a duplicate that originated on a peer bot is still caught.
- Stay configurable per bot: enable/disable each tier, tune windows, choose the action taken on a hit.
- Provide a mod escape hatch for false positives.

## Non-Goals

- Catching duplicates of files larger than the Bot API 20MB download cap. Per [project memory](../../../../.claude/projects/-Users-sebastiankuprat-GitHub-AnonLobby/memory/project_no_selfhosted_botapi.md), self-hosted Bot API is gone, so we cannot download files >20MB for hashing. These will be marked `phash_status='skipped'` and will only be protected by tier 1.
- Heavy near-duplicate detection (drastically cropped, slow-mo'd, or substantially edited content). Conservative Hamming thresholds keep false-positives near zero at the cost of missing aggressive edits.
- Federating perceptual hashes across peer bots. Each bot hashes its own copies independently.

## Architecture

### Three-tier dedupe pipeline

The check runs at the same call site as today — [src/bot/middleware/relay/index.ts:487](../../../src/bot/middleware/relay/index.ts#L487) — but replaces the single `checkForDuplicateMedia` call with a tiered evaluator that short-circuits on first hit:

```
incoming media
  ├─ tier 0: per-user file_unique_id lookup (existing, unchanged)
  ├─ tier 1: cross-user file_unique_id lookup (NEW, sync, 1 SQL)
  ├─ tier 2: cross-user perceptual-hash lookup (NEW, sync, brute-force Hamming)
  ├─ (enqueue perceptual-hash compute job for the new file)
  └─ proceed to relay
```

- **Tier 0** stays exactly as-is. No behavior change for self-dedupe.
- **Tier 1** is a synchronous SQL query against `messages` joined with `files`, no `sender_user_id` filter, scoped to the configured window.
- **Tier 2** is a synchronous lookup against already-computed `phash` rows. Brute-force Hamming distance in Node over the candidate window (the candidate set is small enough — see §"Cost").
- The **compute job** for the new file is fire-and-forget; it runs in a BullMQ worker and populates `files.phash` so the *next* sighting can be caught.

### Where the new logic lives

| File | Change |
|---|---|
| `src/bot/middleware/relay/duplicateDetector.ts` | Refactor `checkForDuplicateMedia` to call a new `evaluateDuplicate(userId, msg, messageType): DuplicateResult` that runs all tiers and returns `{ tier, action, previousMessageId } \| null`. |
| `src/bot/services/mediaService.ts` | Add `checkCrossUserDuplicateFile(fileUniqueId, windowDays)` and `findSimilarByPerceptualHash(hash, frameHashes, mediaType, threshold, windowDays)`. Existing `checkDuplicateFile` stays. |
| `src/bot/services/perceptualHashService.ts` | NEW. `hashImage(buffer): Buffer`, `hashVideo(filePath, frameCount): Buffer[]`, `hammingDistance(a, b): number`. |
| `src/workers/processors/perceptualHashJobProcessor.ts` | NEW. Consumes `perceptualHashJob`. Downloads file via Bot API `getFile`, computes hash, updates `files` row. |
| `src/queue/jobSchemas.ts` | Add `PerceptualHashJobData = { fileId: number; mediaType: 'photo' \| 'video' \| 'animation' \| 'video_note' }`. |
| `src/queue/queueConfig.ts` | Add queue + worker config for the new job. Concurrency 2. Timeout 60s. 1 retry. |
| `src/bot/middleware/relay/index.ts` | Update the call site at L487 to use `evaluateDuplicate` and dispatch on the returned action. Enqueue compute job after successful relay (in the same place `files` rows are created). |
| `src/bot/services/dedupeWhitelistService.ts` | NEW. CRUD on `dedupe_whitelist(file_id_a, file_id_b)`. |
| `src/bot/handlers/callbacks/user/` | NEW callback handler for "this isn't a duplicate" button → creates flag + whitelist row. |
| `src/utils/settingsManager.ts` + `src/utils/settingsMeta.ts` | Add typed getters for the 9 new settings. |
| `db/migrations/<N>_cross_user_dedupe.sql` | Schema changes (see §"Schema"). |
| `db/migrations/<N+1>_seed_dedupe_settings.sql` | Seed default values into `bot_settings`. |

## Schema

One additive migration. No backfills required (existing rows get `phash_status=NULL` which is treated as "not yet enqueued"; a one-shot enqueue script can be run separately).

```sql
-- Migration: cross_user_dedupe

ALTER TABLE files
  ADD COLUMN phash BYTEA,
  ADD COLUMN frame_hashes BYTEA[],
  ADD COLUMN phash_status TEXT
    CHECK (phash_status IN ('pending','computed','failed','skipped')),
  ADD COLUMN phash_computed_at TIMESTAMP WITH TIME ZONE;

-- Tier 2 lookup uses this to scan only computed hashes in the window.
-- Note: files table uses first_seen_at (NOT created_at) — see migration 046.
CREATE INDEX idx_files_phash_status_first_seen
  ON files(phash_status, first_seen_at DESC)
  WHERE phash_status = 'computed';

-- Tier 1 lookup uses this to find recent messages by file_id
CREATE INDEX idx_messages_file_created_active
  ON messages(file_id, created_at DESC)
  WHERE is_deleted = FALSE OR is_deleted IS NULL;

-- False-positive escape hatch
CREATE TABLE dedupe_whitelist (
  id SERIAL PRIMARY KEY,
  file_id_a INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  file_id_b INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  whitelisted_by_user_id BIGINT REFERENCES users(id),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK (file_id_a < file_id_b),
  UNIQUE (file_id_a, file_id_b)
);
```

The `CHECK (file_id_a < file_id_b)` enforces a canonical ordering so we only ever insert one row per pair regardless of which file is "new" and which is "old."

### New `bot_settings` rows (all live-editable)

| key | category | type | default | range | requires restart |
|---|---|---|---|---|---|
| `cross_user_duplicate_enabled` | relay | boolean | `true` | — | no |
| `cross_user_duplicate_window_days` | relay | number | `30` | 0-365 (0 = forever) | no |
| `cross_user_duplicate_action` | relay | text | `silent_block` | `silent_block` \| `block_no_quota` \| `block_and_flag` | no |
| `perceptual_dedupe_enabled` | relay | boolean | `true` | — | no |
| `perceptual_dedupe_window_days` | relay | number | `30` | 0-365 | no |
| `perceptual_dedupe_hamming_threshold_images` | relay | number | `6` | 0-32 | no |
| `perceptual_dedupe_hamming_threshold_videos` | relay | number | `8` | 0-32 | no |
| `perceptual_dedupe_video_frame_count` | relay | number | `5` | 3-10 | no |
| `perceptual_dedupe_max_file_mb` | relay | number | `19` | 1-19 | no |

All writes go through the canonical settings API per [memory](../../../../.claude/projects/-Users-sebastiankuprat-GitHub-AnonLobby/memory/pattern_settings_writes.md).

## Perceptual Hashing

### Images

In-process pHash computed with `sharp` (already a transitive dep — verify at implementation time):

1. Load → grayscale → resize to 32×32.
2. Compute 2D DCT (inline; ~30 lines of math).
3. Take the 8×8 low-frequency block (excluding DC).
4. Threshold against the median → 64-bit hash → store as `BYTEA` (8 bytes).

**No new system dependencies.** Cost: ~50-200ms per image.

We deliberately do not depend on `imghash` (unmaintained) or `phash` (native compile, fragile). Inline DCT is small and well-understood.

### Videos

Frame sampling via `fluent-ffmpeg` + the ffmpeg binary on the worker host:

1. Use `ffprobe` to get duration.
2. Compute `N` evenly-spaced timestamps (`N = perceptual_dedupe_video_frame_count`, default 5; e.g. for a 30s video: 5s, 12s, 18s, 24s, 27s).
3. Extract each frame as PNG → pipe through the same image hashing pipeline.
4. Store as `BYTEA[]` (an array of 8-byte hashes).

**New system dependency:** ffmpeg binary on the worker host. The implementation plan should verify this is already present on prod (the bot already handles video metadata elsewhere — needs check) or add it to the deploy runbook.

### Matching

```
imageMatch(newHash) =
  exists file f where
    f.phash_status = 'computed'
    AND f.created_at >= now() - cross_user_dedupe_window_days
    AND hammingDistance(f.phash, newHash) <= threshold_images
    AND (f.id, newFileId) NOT IN dedupe_whitelist
```

For videos, we match if **any** new frame is within threshold of **any** stored frame in any candidate file. This is a 5×5 = 25 comparisons per candidate file. Still fast.

### The 20MB ceiling

The Bot API caps download at 20MB. Files larger than `perceptual_dedupe_max_file_mb` (default 19, leaving headroom):

- The `perceptualHashJob` worker skips them: marks `phash_status='skipped'`, logs once.
- Tier 2 lookups never find them as candidates (the index is filtered to `phash_status='computed'`).
- **They are still protected by tier 1** — if someone forwards the exact same large file, tier 1 catches it.

This is the explicit tradeoff for the no-self-hosted-Bot-API constraint. It's documented in the user-facing `/settings` help text for `perceptual_dedupe_max_file_mb` so operators understand the gap.

## Federation Behavior

Per [synced-relay docs](../../architecture/synced-relay.md) and [CLAUDE.md](../../../CLAUDE.md):

- Federated incoming messages land in the local `messages` and `files` tables (with sentinel sender alias/rank). **Verify during Phase 1 implementation:** if federated incoming messages do NOT populate `files`, then tier 1's SQL needs to UNION over `relayed_messages` with `origin_bot_id IS NOT NULL` joined to whatever file-metadata table holds federated file IDs. This must be confirmed before writing the tier 1 query.
- Tier 1's new SQL has no `sender_user_id` filter, so it naturally catches federated content (assuming the above verification holds).
- Tier 2 is intrinsically federation-aware: the `perceptualHashJob` runs on every `files` row regardless of whether the sender was local or federated.
- **No new federation messages.** Hashes are not gossiped across peers. Each bot independently computes hashes for files it has seen. The tradeoff: a duplicate posted on peer X then peer Y is only caught at peer Y if peer Y has independently received and hashed peer X's version (which it does, via synced-relay's replay mechanism).

## Action on Duplicate

Single setting `cross_user_duplicate_action` controls behavior across tier 1 *and* tier 2 (a hit is a hit; we don't expose which tier caught it to avoid handing users a cheat signal).

| value | relay | quota counted | mod flag |
|---|---|---|---|
| `silent_block` (default) | blocked, sender DM'd | yes (current behavior preserved) | no |
| `block_no_quota` | blocked, sender DM'd | **no** — neither initial nor weekly counters increment | no |
| `block_and_flag` | blocked, sender DM'd | **no** | yes, on 3rd hit in rolling 24h window |

The sender DM is identical in all cases and identical to the existing per-user duplicate DM:

> ⚠️ **Duplicate Media Detected**
> This media was already shared in the lobby recently.
> [Button: This isn't a duplicate]

The button creates a low-priority flag for mods with both the new file and the matched file attached. Mod actions: dismiss flag (no change), or whitelist the pair (writes `dedupe_whitelist` row, future lookups skip this pair in both directions).

### Tier 0 unchanged

Per-user dedupe (tier 0) keeps its current DM ("you already sent this") and its current behavior. It does not honor `cross_user_duplicate_action` because the cheat dynamic is different (self-dupe is usually accidental).

## Failure Modes

| Failure | Behavior |
|---|---|
| `getFile` fails (Telegram returns 404, file expired) | Worker marks `phash_status='failed'`. One retry. Then never retried. File is invisible to tier 2 but still protected by tier 1. |
| File > 19MB | Worker marks `phash_status='skipped'`. Never enqueued again. Invisible to tier 2 forever. |
| pHash computation throws or hangs | BullMQ job timeout (60s) → mark `failed`. |
| ffmpeg binary missing on worker host | Worker logs once, marks all video jobs `failed`. Operators must install ffmpeg; surfaced via an admin-group log message on first failure. |
| Settings flag flipped off mid-flight | Tier check returns early; in-flight compute jobs still complete (the data is useful if the flag is re-enabled later). |
| `phash_status='pending'` rows backlog | Compute queue depth is observable via existing BullMQ dashboard. Concurrency 2 should keep up at expected throughput; raise if backlog grows. |

## Cost Analysis

Assuming a typical lobby of ~1000 active users × ~20 media/day = ~20k files/day, with a 30-day window:

- **Tier 1 SQL:** indexed lookup on `messages(file_id, created_at)`. <5ms. Negligible.
- **Tier 2 candidate set:** ~600k files in the window. 8-byte Hamming brute force in Node ≈ ~10ns per comparison = ~6ms wall-clock. Add 25× multiplier for video frame combinatorics = ~150ms worst case. Still acceptable inline; if it becomes hot, switch to a bk-tree (out of scope for v1).
- **Hash compute:** images ~50-200ms; videos ~2-10s. With concurrency 2 and 20k/day = ~1 every 4s, easily handled. Peak bursts absorbed by BullMQ.
- **DB growth:** `phash` is 8 bytes, `frame_hashes` up to 80 bytes per video. 20k files/day × ~50 bytes avg = ~1MB/day. Trivial.

## Testing Strategy

Per [no-mock-DB feedback](../../../../.claude/projects/-Users-sebastiankuprat-GitHub-AnonLobby/memory/feedback_no_lint_gate.md) and [testable handlers pattern](../../../../.claude/projects/-Users-sebastiankuprat-GitHub-AnonLobby/memory/pattern_testable_handlers.md):

**Pure-function unit tests (no DB):**
- DCT correctness against fixture images with known hashes.
- Hamming distance: identical → 0, fully inverted → 64, edge cases.
- Video frame-timestamp computation: durations of 1s, 30s, 1h with frame counts 3, 5, 10.

**Service tests (real DB via transaction rollback):**
- Tier 1: two users, same `file_unique_id` within window → caught; outside window → allowed; with `cross_user_duplicate_enabled=false` → allowed.
- Tier 2: image with known phash + new image at Hamming distance 5 (threshold 6) → caught; distance 7 → allowed.
- Whitelist: pair in `dedupe_whitelist` → not caught even at distance 0.
- Action dispatch: each of the three `cross_user_duplicate_action` values produces the expected (blocked / quota-counted / flagged) outcome.
- Federated content: row with sentinel sender → still considered a candidate.

**Integration test:**
- Full relay middleware path with two users sending the same `file_unique_id` → first relayed, second blocked, second user DM'd.

**Manual test plan** (in implementation plan):
- Send a video, forward the relayed copy back from a second account → tier 1 hit.
- Send a screenshot, edit (crop 10% off the edges) → tier 2 hit (image).
- Send a video, trim 1s off the start → tier 2 hit (video).
- Send the same video re-uploaded by a second account → tier 2 hit.
- Files > 19MB → no tier-2 protection, only tier 1 (document this as expected).

## Phasing

Single spec, three implementation phases. Each phase is independently shippable.

### Phase 1: Cross-user exact-match (tier 1)

- Migration: schema additions for `files.phash*` columns (unused this phase, but added now to avoid a second migration) + `dedupe_whitelist` table + indexes.
- Migration: seed all 9 new settings.
- `mediaService.checkCrossUserDuplicateFile` + integration into `evaluateDuplicate`.
- Three action modes (`silent_block` / `block_no_quota` / `block_and_flag`).
- DM with "This isn't a duplicate" button + whitelist write path.
- Settings wiring (`settingsManager`, `settingsMeta`, dashboard UI).
- Tests for tier 1, actions, whitelist.

**Acceptance:** User A posts user B's exact file (same `file_unique_id`) within the window → blocked. The example failure mode from the user is resolved.

### Phase 2: Image perceptual hashing (tier 2 for images)

- `perceptualHashService.hashImage` + inline DCT.
- `perceptualHashJobProcessor` (images only — videos rejected with `phash_status='skipped'` for now).
- Tier 2 lookup added to `evaluateDuplicate`, gated to image media types.
- Enqueue compute job from `singleMessageProcessor` after `files` row creation.
- Backfill script (optional, run-once): enqueue compute jobs for all existing image `files` rows within the window.
- Tests for hashing, matching, threshold tuning.

**Acceptance:** Image edited or re-encoded (Hamming ≤ 6) → blocked on second sighting.

### Phase 3: Video perceptual hashing + UX polish

- ffmpeg binary verification / install on worker hosts.
- `perceptualHashService.hashVideo` + frame extraction.
- Worker handles video jobs.
- Tier 2 lookup extended to videos (per-frame comparison).
- False-positive flag UX surfaced in admin dashboard.
- Stability monitoring: dashboard widget for `phash_status` distribution (`computed` / `pending` / `failed` / `skipped`).

**Acceptance:** Re-encoded or trimmed video → blocked on second sighting. False-positive rate < 1% measured against a 1-week sample of flagged-as-not-duplicate reports.

## Open Questions (resolve at implementation time, not now)

1. ~~Does federated incoming content actually populate the local `files` table, or only `relayed_messages`?~~ **RESOLVED (2026-05-23): (A) — federation is auto-covered.** `storeMessage` is called unconditionally at `singleMessageProcessor.ts:140`, before the federated-skip gate at line 287. The peer bot sends media using the origin `file_id`; Telegram's API returns the same globally-stable `file_unique_id` to the receiving bot, so the local `files` row carries the matching identifier. No UNION over `relayed_messages` is needed for tier 1.
2. Is `sharp` actually already in the dependency tree, or only transitively? Affects whether Phase 2 adds a direct dep.
3. Is ffmpeg already installed on the production worker host? Affects Phase 3 deploy runbook.
4. Should the `block_and_flag` threshold (3 hits in 24h) itself be a setting, or hardcoded for v1? Default to hardcoded; revisit after Phase 1 ships.
