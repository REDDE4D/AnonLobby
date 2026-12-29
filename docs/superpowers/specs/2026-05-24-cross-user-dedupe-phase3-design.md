# Cross-User Dedupe Phase 3 — Video pHash + UX Polish — Design

**Date:** 2026-05-24
**Status:** Draft — pending review
**Owner:** Sebastian
**Supplements:** [2026-05-23-cross-user-dedupe-design.md](2026-05-23-cross-user-dedupe-design.md) (parent 3-phase spec; this doc captures decisions that were either left open or evolved during Phase 2 implementation)

## What Phase 3 ships

Three groups, one PR:

- **A — Video perceptual hashing**: extends Phase 2's pHash pipeline to videos, animations, and video_notes. Frame-sample with ffmpeg, hash each frame with the existing image pipeline, store as `BYTEA[]` in `files.frame_hashes`. Tier 2 lookup extended to match if *any* new frame is within Hamming threshold of *any* stored frame on a candidate.
- **B — Observability**: a dashboard widget showing the distribution of `files.phash_status` (`computed` / `pending` / `failed` / `skipped` / `NULL`). Depends on Phase 3 starting to write `'pending'` at enqueue time (a Phase 2 review followup elevated to a Phase 3 prerequisite).
- **C — Mod UX**: a "Whitelist pair" inline button on dedupe-dispute flags in the admin group, replacing the manual SQL `INSERT INTO dedupe_whitelist` that Phase 2 left as the only path.

The parent spec also lists "Redis-backed strike counter" as Phase 3 territory but the [Phase 2 handoff](../../../handoff.md) flagged it as conditional on `block_and_flag` becoming the default action. It is **not** in Phase 3 scope.

## Goals

- Catch re-encoded / trimmed / re-uploaded videos cross-user the way Phase 2 catches re-encoded images.
- Close the Phase 1 limitation: whitelisting a false-positive pair becomes a one-tap mod action, not a database query.
- Make the perceptual-hash pipeline observable enough that operators know if it's keeping up.

## Non-Goals

- Federating perceptual hashes across peer bots (each bot still hashes independently).
- Hashing videos larger than `perceptual_dedupe_max_file_mb` (default 19) — Bot API download cap, same as Phase 2.
- Aggressive video edits (significant cropping, slow-motion, drastic colour grading). Conservative Hamming threshold (8 vs 6 for images) accepts a higher miss rate to keep false positives near zero.
- `phash_status='pending'`-based requeue logic. Pending rows older than the BullMQ retry window are NOT auto-rescued; the backfill script with a `WHERE phash_status IS NULL OR phash_status = 'pending'` filter is the recovery path.

## Architecture (additive, extends Phase 2)

```
incoming media
  ├─ tier 0: per-user file_unique_id           (Phase 1)
  ├─ tier 1: cross-user file_unique_id         (Phase 1)
  └─ tier 2: cross-user perceptual hash        (Phase 2 images + Phase 3 videos)
         ⇧
         after relay creates files row:
            phash_status='pending' written before enqueue   (NEW — Phase 3 invariant)
            then enqueue PerceptualHashJob for photo/video/animation/video_note
            (else mark 'skipped')
```

### Files touched

| File | Change |
|---|---|
| `src/bot/services/perceptualHashService.ts` | Add `hashVideo(buffer): Promise<Buffer[]>` (temp file + ffmpeg frame extraction + reuse `computePhashFromGrayscale`). |
| `src/workers/processors/perceptualHashJobProcessor.ts` | Branch on `mediaType`: photos call `hashImage`+`setFilePhash`, videos call `hashVideo`+`setFileFrameHashes`. |
| `src/bot/services/mediaService.ts` | Add `setFileFrameHashes(fileId, hashes: Buffer[])`; add `findSimilarByFrameHashes(frameHashes, windowDays, threshold, excludeFileId)`. Existing `findSimilarByPerceptualHash` unchanged. |
| `src/bot/middleware/relay/duplicateDetector.ts` | Extend tier-2 gate to `messageType in {photo, video, animation, video_note}`; branch image vs video lookup. |
| `src/bot/middleware/relay/{singleMessageProcessor,mediaGroup/processor}.ts` | At enqueue: write `phash_status='pending'` first (single UPDATE), then enqueue. Non-hashable types still go straight to `'skipped'`. Extend the enqueue gate to videos/animations/video_notes. |
| `src/queue/jobSchemas.ts` | Add `mediaType` to `PerceptualHashJobData` so the worker knows which branch to take. |
| `src/utils/settingsManager.ts` | Add `getPerceptualDedupeHammingThresholdVideos`, `getPerceptualDedupeVideoFrameCount`. |
| `src/utils/settingsMeta.ts` | Surface the two video settings in `relay > duplicates`. |
| `src/bot/handlers/callbacks/dedupeCallbacks.ts` | Extend `dedupe_dispute` callback to include both file IDs in the flag's resolve keyboard. Add `dedupe_whitelist:<idA>:<idB>` callback that inserts canonical row + dismisses flag. |
| `src/bot/services/flagService.ts` (or wherever flag keyboards are rendered) | When the flag was created via dedupe dispute, add a "Whitelist pair" inline button alongside existing resolve buttons. |
| `dashboard/...` | New `GET /api/stats/phash` endpoint + a new widget on the existing Stats page rendering 5 horizontal bars. |
| `scripts/backfillPhashes.ts` | Extend SQL filter from `type = 'photo'` to `type IN ('photo','video','animation','video_note')`; add optional `TYPES=photo,video` env var to scope. Filter also accepts `'pending'` rows. |
| `package.json` | Add `fluent-ffmpeg@^2.1.3` + `@types/fluent-ffmpeg` (dev). Bump version to 3.30.0. |
| (prod runbook) | One-time `sudo apt-get install ffmpeg` on Debian 13. ~80 MB. |

No new migration. The `files.frame_hashes BYTEA[]` column already exists (Phase 1 migration 135 added it).

## Video Hashing

### `hashVideo(buffer): Promise<Buffer[]>`

1. Write `buffer` to `${os.tmpdir()}/phash-${randomUUID()}.bin` (extension irrelevant — ffmpeg sniffs).
2. `try`: probe duration with `ffprobe -v quiet -print_format json -show_format`.
3. Compute N evenly-spaced timestamps where `N = settingsManager.getPerceptualDedupeVideoFrameCount()` (default 5). Skip the very first and very last 5% of the runtime to avoid black/title frames. For a 30s vid: `[1.5, 8.25, 15, 21.75, 28.5]`.
4. For each timestamp `t`: `ffmpeg -ss <t> -i <file> -vframes 1 -f image2pipe -vcodec png -` → capture stdout → pass through existing `hashImage` (which `sharp`-decodes the PNG and computes the pHash).
5. Return `Buffer[]` of N 8-byte hashes.
6. `finally`: `unlink` the temp file. Log on unlink failure but don't throw.

**Why temp file:** ffmpeg's stdin support via fluent-ffmpeg is brittle for seekable formats (mp4 requires seek). A temp file is robust and the file is at most `perceptual_dedupe_max_file_mb` (19 MB), so disk pressure is bounded.

### Worker branching

```
if (mediaType === 'photo') {
  const hash = await hashImage(buffer);
  await setFilePhash(fileId, hash);
} else {
  // video, animation, video_note
  const frames = await hashVideo(buffer);
  await setFileFrameHashes(fileId, frames);
}
```

Both branches share the download (`downloadTelegramFile`), the size gate (`getPerceptualDedupeMaxFileMb`), and the failure path (mark `phash_status='failed'`, rethrow for BullMQ retry).

`setFileFrameHashes` writes `phash_status='computed'` plus the array; the existing partial index on `phash_status='computed'` covers both image and video rows.

### Match logic

```
findSimilarByFrameHashes(newFrames, windowDays, threshold, excludeFileId):
  SELECT id, frame_hashes, first_seen_at
  FROM files
  WHERE phash_status = 'computed'
    AND frame_hashes IS NOT NULL
    AND first_seen_at >= cutoff
  ORDER BY first_seen_at DESC
  LIMIT 10000
  →
  for each candidate:
    if candidate.id == excludeFileId: continue
    for each newFrame in newFrames:
      for each storedFrame in candidate.frame_hashes:
        if hammingDistance(newFrame, storedFrame) <= threshold:
          return candidate
  return null
```

Same `LIMIT 10000` cap as Phase 2. Worst case: 5×5=25 Hamming comparisons per candidate × 10k candidates = 250k ops × ~10ns each ≈ 2.5 ms. Cheap. (The hot path doesn't hit this — tier 2 is async-only — but the cap matters when the function eventually gets called.)

### Threshold tuning

- Default `perceptual_dedupe_hamming_threshold_videos = 8` (looser than images at 6) because video frames are noisier (compression artifacts, motion blur).
- Operators can tune via dashboard.
- Spec leaves room to raise the threshold per-frame-type later, but v1 is one global number.

## Observability Widget

### Endpoint

`GET /api/stats/phash` (dashboard backend), returns:

```json
{
  "computed": 12345,
  "pending": 23,
  "failed": 4,
  "skipped": 567,
  "null": 89,
  "total": 13028
}
```

SQL: `SELECT COALESCE(phash_status, 'null') AS status, COUNT(*) FROM files GROUP BY status`. Indexed via `idx_files_phash_status_first_seen` (partial on computed) — for non-computed states this is a seq scan but the cardinality is small relative to `total`.

### Widget

Renders on the existing `dashboard/src/pages/StatsPage.tsx` (routed at `/stats`, gated by `stats.view` permission — confirmed via `dashboard/src/App.tsx`). One panel titled **"Perceptual Hash Coverage"** with 5 horizontal bars:

```
computed  ████████████████████████████  12345  (94.8%)
pending   ▏                                23  (0.2%)
failed    ▏                                 4  (0.0%)
skipped   ██▏                              567  (4.4%)
null      ▏                                89  (0.7%)
```

No polling; refreshes on page load only. If `pending` stays high or `failed` climbs, that's a signal for the operator to investigate. The widget is read-only — no actions on it.

## Whitelist UX

### Current state (Phase 2)

- Cross-user duplicate detected → DM sender with "This isn't a duplicate" button.
- User taps → callback `dedupe_dispute:<previousMessageId>` creates a flag in the admin group with the previous message attached, reason: "Cross-user duplicate dispute…".
- Mod sees flag, mod opens psql, mod runs `INSERT INTO dedupe_whitelist (file_id_a, file_id_b, whitelisted_by_user_id) SELECT LEAST(...), GREATEST(...), <mod_id>`.

### Phase 3 state

- Cross-user duplicate detected → DM sender with "This isn't a duplicate" button. (Unchanged.)
- User taps → callback now needs BOTH file IDs (the *new* file and the *previous* file). The DM is composed at the `evaluateDuplicate` callsite, where both IDs are in scope. **Callback data:** `dedupe_dispute:<previousMessageId>:<newFileId>:<previousFileId>`. (Fits the 64-byte Telegram cap comfortably — ~36 chars with 6-digit IDs. Matches the existing `flag_ban_menu:userId:flagId` multi-part pattern.)
- The flag created in the admin group has a new "Whitelist pair" inline button alongside the existing resolve buttons (dismiss / mark resolved / etc — whatever the existing flag UX has; the new button is co-located).
- Mod taps "Whitelist pair" → callback `dedupe_whitelist:<idA>:<idB>` → INSERT canonical row into `dedupe_whitelist` (idempotent via `ON CONFLICT DO NOTHING`) → flag is dismissed → admin-group message is edited to show "Whitelisted by @<mod>" or similar audit line.
- Subsequent uploads of either side of the pair are not blocked by tier 2 (the existing `isWhitelisted` check already covers this).

The new button is gated to mods/admins (existing role check on flag callbacks).

## `phash_status='pending'` invariant

Phase 2 left this as a known limitation: rows sit at `NULL` while the BullMQ job is queued. The Phase 2 final review flagged it as a Phase 3 prerequisite for the widget.

Phase 3 writes `'pending'` at the enqueue site:

```
// In singleMessageProcessor.ts and mediaGroup/processor.ts, the block that
// today does either `markFilePhashStatus(fileId, 'skipped')` or
// `enqueuePerceptualHashJob(...)` becomes:
if (!isHashable || tooBig) {
  markFilePhashStatus(fileId, 'skipped');  // unchanged
} else {
  markFilePhashStatus(fileId, 'pending');  // NEW
  enqueuePerceptualHashJob({fileId, telegramFileId, fileSizeBytes, mediaType});
}
```

Worker transitions `pending → computed | failed`. The backfill script accepts `phash_status IS NULL OR phash_status = 'pending'` to catch stuck rows from before-this-PR + crashes during enqueue.

## Backfill

Existing `npm run backfill-phashes` extended:

- SQL filter `type = 'photo'` → `type IN ('photo', 'video', 'animation', 'video_note')`.
- `phash_status IS NULL` → `phash_status IS NULL OR phash_status = 'pending'`.
- New env var `TYPES=photo,video` (CSV) to scope when needed.

**Operator guidance** (handoff doc, not code): backfill in two stages.

1. `TYPES=photo LIMIT=5000 npm run backfill-phashes` — fast (~25-50 min for the 30-day image window).
2. `TYPES=video,animation,video_note LIMIT=5000 npm run backfill-phashes` — slow (~3-15 hr depending on lobby video activity; concurrency 2 × ~5 s/vid = ~24 vids/min).

Operator watches Bull Board for queue depth.

## Failure Modes

| Failure | Behavior |
|---|---|
| `ffmpeg` not on PATH | Worker logs once, marks all video jobs `failed`. The deploy step (`apt-get install ffmpeg`) is documented in the Phase 3 handoff and is the only one-time prerequisite. |
| Video too short for N frames | Use `Math.max(3, floor(durationSec / 2))` frames; never fewer than 3. Stored as a shorter `BYTEA[]`, matching still works (any-frame-any-frame is symmetric in count). |
| Video has no decodable frames (header-only / corrupt) | `ffprobe` either fails or returns 0 duration. Worker marks `failed`. |
| Animation in `.webp` or `.tgs` (sticker animation) | These come through as `animation`/`sticker`. Stickers are NOT in the enqueue gate (Phase 2 chose photos only; Phase 3 extends to `animation` *but not* `sticker`). |
| Concurrent backfill + live worker on the same file | Idempotent: `enqueuePerceptualHashJob` uses `phash:<fileId>` as the BullMQ job id; duplicates collapse. |
| `temp` filesystem full | `os.tmpdir()` write throws → worker marks `failed`. Add a free-space check at worker startup in a follow-up if it becomes a real failure mode. |
| Whitelist click on a flag where one of the files has been hard-deleted | `INSERT INTO dedupe_whitelist ... ON CONFLICT` will fail on the FK if either `files.id` no longer exists. Catch and show "One of the files no longer exists." in the callback answer. |

## Cost (rough)

For ~20k files/day, ~30 % videos = ~6k vid jobs/day. At ~5 s/job and concurrency 2 = ~4 min/min real-time. Well under saturation.

Storage: 5 frames × 8 bytes = 40 bytes per video pHash. 6k vids/day × 40 = ~240 KB/day. Negligible.

The unbounded backfill on day 1 is the only spike worth watching; the operator runs it explicitly per the staged guidance above.

## Testing

Pure-function tests (no DB, no ffmpeg):
- `hashVideo` is **not** pure (needs ffmpeg). Skip pure tests for it; cover via integration.

Integration tests (ffmpeg required, skip if not on PATH):
- `hashVideo` against a tiny fixture .mp4 (~64×64, 2 s, two solid-colour shots) → returns N hashes, deterministic across runs.
- Edited copy of the same fixture (trim 0.5 s off the start) → at least one frame within Hamming ≤ 8 of an original frame.
- Unrelated fixture (different content) → no frame within Hamming ≤ 8 of any original frame.

Service / DB tests (jest.mock the db):
- `setFileFrameHashes` writes the correct columns + status.
- `findSimilarByFrameHashes`: hit on any-frame-any-frame match within threshold; miss outside threshold; excludes self; honors the 10k LIMIT.

End-to-end (manual, two test accounts):
- Mirror the 6 Phase 2 scenarios but with videos:
  1. Worker consuming — send a video, see `[PHASH] fileId=N computed (5×8 bytes)`.
  2. Cross-user video re-upload → blocked.
  3. Cross-user trimmed video → blocked (threshold 8).
  4. Non-video / oversized → not blocked.
  5. Mod taps "Whitelist pair" → row inserted, flag dismissed, re-upload allowed.
  6. Disable switch → tier 2 short-circuits.

## Deploy

```
# 1. One-time on prod (Debian 13)
ssh redde4d@10.25.25.21 'sudo apt-get install -y ffmpeg'
# verify
ssh redde4d@10.25.25.21 'ffmpeg -version | head -1'

# 2. Normal deploy path (rsync dist + package.json, restart pm2)
npm install
npm run build
# … existing rsync + pm2 restart per PRODUCTION.md …

# 3. Optional backfill (run in two stages, watch Bull Board)
TYPES=photo LIMIT=5000 npm run backfill-phashes
TYPES=video,animation,video_note LIMIT=5000 npm run backfill-phashes
```

## Open Questions

None this round — Phase 2 resolved Q1, Q3 is confirmed (ffmpeg not on prod, install step documented), Q4 (block_and_flag strike-counter ceiling) stays deferred per Phase 2 handoff.

## Acceptance

- Re-encoded / trimmed video, sent cross-user, is blocked on the second sighting.
- Mod resolves a dedupe dispute with one tap; manual SQL is no longer the only path.
- Dashboard widget shows the four-state distribution at a glance, with the `'pending'` state actually populated.
- ffmpeg install is the only new prod prerequisite; everything else is rsync + restart.
