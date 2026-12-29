# Clear Duplicate-Detection Data — Design

**Date:** 2026-06-03
**Status:** Approved (pending spec review)

## Problem

When the operator switches the lobby to a new Telegram bot token, they want a way to
give duplicate detection a **clean slate** — the new bot should treat all media as
never-seen, with zero dedup memory carried over.

Note for context: Telegram's `file_unique_id` is identical across bot tokens for the
same physical file, so the existing hash data would technically still detect duplicates
after a token switch. This feature exists because the operator wants a deliberate fresh
start on migration, not because the old data is invalid.

## Goal

A single, admin-only, deliberate action that wipes all duplicate-detection memory
(tiers 0/1/2) while leaving message history, reply chains, and the admin media
blocklist intact.

## Scope

**Wiped:**
- `files` — file metadata, `file_unique_id` (tier 0/1 exact match), `phash` /
  `frame_hashes` (tier 2 perceptual).
- `dedupe_disputes` — open/closed cross-user duplicate disputes.
- `dispute_candidates` — short-lived tier-1 dispute candidates.
- `dedupe_whitelist` — false-positive pair exceptions.

**Kept (intentionally):**
- `blocked_media` — the admin content blocklist is a deliberate moderation decision,
  not dedup memory, and must survive a bot switch.
- `messages` — message history is preserved. The wipe only nulls the `file_id` link
  (see FK behavior below).

## Key constraint: how the wipe stays safe

The dedup queries (`checkDuplicateFile`, `checkCrossUserDuplicateFile` in
`src/bot/services/mediaService.ts`) all do:

```sql
SELECT m.* FROM messages m JOIN files f ON m.file_id = f.id WHERE f.file_unique_id = $1 ...
```

The relevant foreign keys (verified in migrations):
- `messages.file_id → files(id) ON DELETE SET NULL` (migration 046)
- `dedupe_whitelist.file_id_a/b → files(id) ON DELETE CASCADE` (migration 135)
- `dedupe_disputes.previous_file_id/new_file_id → files(id) ON DELETE SET NULL` (136)
- `dispute_candidates.previous_file_id → files(id) ON DELETE SET NULL` (136)
- `moderation_evidence.file_id → files(id) ON DELETE SET NULL` (113)

Therefore **`DELETE FROM files`** is safe: it sets `messages.file_id` to NULL (history
text, reply mappings, stats rows all remain), and the dedup JOIN then matches nothing →
genuine clean slate for tiers 0/1, while the deleted `phash`/`frame_hashes` reset tier 2.

> **CRITICAL:** Use `DELETE FROM files`, **never** `TRUNCATE`. `TRUNCATE` ignores
> `ON DELETE SET NULL` and would require `CASCADE` into `messages`, destroying history.

## Architecture

Three units, each with a single purpose, plus audit + versioning.

### 1. Service — `src/bot/services/dedupeAdminService.ts`

```ts
export interface ClearDedupeResult {
  files: number;
  disputes: number;
  candidates: number;
  whitelist: number;
}

export async function clearDedupeData(): Promise<ClearDedupeResult>;
```

Runs one transaction (using the existing `transaction()` helper in
`src/db/transactions.ts`). Order respects FKs and captures `rowCount` per statement:

```sql
DELETE FROM dispute_candidates;   -- references messages + files
DELETE FROM dedupe_disputes;      -- references messages + files
DELETE FROM dedupe_whitelist;     -- explicit (also cascades from files delete)
DELETE FROM files;                -- ON DELETE SET NULL nulls messages.file_id
```

Returns the deleted counts. Does **not** touch `blocked_media`.

**Performance note:** `DELETE FROM files` fires the SET-NULL cascade across `messages`,
so on a large production DB this is a heavier one-time operation. Acceptable for a
migration event. No in-memory dedup cache exists to invalidate (dedup reads hit the DB
directly), so no cache busting is needed.

### 2. API endpoint — `POST /api/moderation/dedupe/clear`

- New router `src/api/routes/moderation/dedupeRoutes.ts`, mounted in
  `src/api/routes/moderation/index.ts` under `/dedupe`.
- **Admin-only.** The moderation index applies `requireMod` globally; this route adds
  `requireAdmin` (from `src/api/middleware/roleMiddleware.ts`) on top, because the wipe
  is destructive.
- Handler extracted as `handleClearDedupe(req, res)` (per repo's testable-handler
  pattern, mirroring `disputeRoutes.ts`) so it is unit-testable with mocked req/res.
- Actor id resolved from `req.user?.id` (same pattern as `disputeRoutes.ts`).
- On success: calls `clearDedupeData()`, writes an audit-log entry, returns
  `200 { cleared: ClearDedupeResult }`. On failure: logs via `logger.error` and returns
  `500 { error: "Failed to clear dedupe data" }`.

### 3. Dashboard UI

- New API client fn in `dashboard/src/api/moderationApi.ts`:
  `clearDedupeData(): Promise<{ cleared: ClearDedupeResult }>` →
  `getBotApi().post('/moderation/dedupe/clear')`.
- A **Danger Zone** card co-located with the existing `PhashStatusWidget` on
  `dashboard/src/pages/StatsPage.tsx` (the page where dedup health already lives).
  Rendered only for admins (UI role check, defense-in-depth alongside the API guard).
- Button → confirm modal that explicitly names what is wiped (files + all hashes,
  disputes, candidates, whitelist) and states that `blocked_media` and message history
  are **kept**, and that the action is irreversible. On confirm → calls the client fn,
  shows the returned per-table counts on success or an error toast on failure, and
  refreshes the `PhashStatusWidget`.

### 4. Audit logging

In the API handler, after a successful wipe, call `auditAdminAction` from
`src/utils/auditLog.ts` (it's an admin-initiated action) recording the acting admin id
and the per-table deleted counts, so the admin group has a record of the migration wipe.
The exact signature will be matched to `auditAdminAction`'s definition during
implementation.

### 5. Versioning

Bump `package.json` from `3.32.3` to **`3.33.0`** (minor — backwards-compatible new
feature), per the repo's version-management rule.

## Data flow

```
Admin clicks "Clear duplicate-detection data" (StatsPage Danger Zone, admin-only)
  → confirm modal (names scope, warns irreversible)
  → POST /api/moderation/dedupe/clear  [requireAuthOrApiKey → requireMod → requireAdmin]
  → handleClearDedupe(req, res)
      → clearDedupeData()  [single transaction: delete candidates, disputes, whitelist, files]
      → auditAdminAction(...)  [admin group log]
      → 200 { cleared: {files, disputes, candidates, whitelist} }
  → UI shows counts, refreshes PhashStatusWidget
```

## Error handling

- Service: the whole wipe is one transaction — any statement error rolls back the entire
  operation (no partial wipe). The error propagates to the handler.
- Handler: try/catch → `logger.error` + `500 { error }`. Fail-closed: on error nothing is
  reported as cleared.
- UI: non-2xx → error toast, no count display, widget not refreshed.

## Testing

- Unit-test `handleClearDedupe` with mocked req/res and a mocked `clearDedupeData`:
  1. success path returns `200` with the `cleared` payload and calls the audit helper;
  2. error path (service throws) returns `500` and logs.
- Verify the build with `npm run build` (tsc -b project build mode) for both the bot and
  the dashboard — **not** `npm run lint` (repo lint config is known-broken).
- No DB integration test harness exists; the transaction SQL is reviewed against the
  verified FK behavior above rather than executed in CI.

## Out of scope / not doing

- The reversible "dedup epoch" approach (rejected — operator wants a true clean slate).
- Clearing `blocked_media` (kept by design).
- Draining queued perceptual-hash jobs: jobs that reference now-deleted file ids fail
  harmlessly (file lookup returns null); no special handling added.
- Any per-bot-token keying of hash data (hashes remain federation-global by design).
```