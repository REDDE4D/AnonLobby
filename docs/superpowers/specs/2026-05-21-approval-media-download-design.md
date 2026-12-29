# Approval Media Download — Design

**Date:** 2026-05-21
**Status:** Approved
**Scope:** Add admin ability to download submitted approval media from the dashboard, both per-approval and bulk across selected approvals.

## Problem

Admins reviewing pending approvals in the dashboard ([dashboard/src/components/moderation/ApprovalsTab.tsx](../../../dashboard/src/components/moderation/ApprovalsTab.tsx)) can preview media in a lightbox and download individual files one-by-one. There is no way to pull all media for an approval (or across many approvals) in a single action. Admins doing offline review or archival currently have to click each file in each lightbox.

## Goals

- One-click download of all media submitted for a single approval as a ZIP.
- Bulk download across multiple approvals selected via the existing bulk-actions bar, also as a ZIP.
- Clearly communicate which files were skipped and why (Telegram Bot API 20MB download limit).
- Reuse existing auth, audit, and media-fetch paths — no new permission level, no new rate-limit logic.

## Non-Goals

- No federation-aware peer-bot download — existing media-proxy routing (`sourceBotId` / `transferred_media`) handles cross-bot fetches already.
- No background job / queue — synchronous streaming is sufficient at expected scale (≤50 approvals per bulk request).
- No client-side streaming saver (e.g. `showSaveFilePicker`). Possible follow-up if memory pressure becomes a problem.

## Architecture

ZIP is built on the bot HTTP API, **not** the dashboard server. The bot already owns Telegram file fetches for the existing media proxy. Dashboard server remains a thin auth-aware proxy. This matches the pattern that dashboard state-changing operations always go through bot HTTP endpoints rather than reimplementing the work in the dashboard server.

```
admin browser
   │  GET /api/moderation/approvals/:id/download         (per-approval)
   │  POST /api/moderation/approvals/download {ids:[…]}  (bulk)
   ▼
dashboard server (auth + proxy passthrough, streaming)
   ▼
bot HTTP API — new handlers in src/api/routes/moderation/mediaRoutes.ts
   │   archiver.create('zip', { zlib: { level: 1 } }).pipe(res)
   │   for each approval:
   │     for each file_id: telegram.getFile → fetch → archive.append
   ▼
Telegram Bot API
```

`archiver` streams directly to `res`. Memory stays flat regardless of total bundle size.

## Endpoints

Added to [src/api/routes/moderation/mediaRoutes.ts](../../../src/api/routes/moderation/mediaRoutes.ts).

### `GET /api/moderation/approvals/:id/download`

- **Auth:** existing moderation router middleware (admin/mod, same as approve/reject).
- **Response on success:** `200`, `Content-Type: application/zip`, `Content-Disposition: attachment; filename="approval-<id>-<alias>.zip"`, streamed ZIP body.
- **Errors (before streaming starts, JSON):**
  - `404` `{ error: "Approval not found" }` if id does not exist.
  - `410` `{ error: "All files exceed Bot API 20MB limit" }` if every file in the approval is oversize (no point sending a ZIP that contains only a manifest).
  - `401`/`403` from existing middleware.

### `POST /api/moderation/approvals/download`

- **Body:** `{ ids: number[] }` — array of approval ids, max length 50.
- **Auth:** same as above.
- **Response on success:** `200`, `Content-Type: application/zip`, `Content-Disposition: attachment; filename="approvals-<YYYYMMDD-HHMMSS>.zip"`, streamed ZIP body.
- **Errors (before streaming starts, JSON):**
  - `400` `{ error: "ids required" }` if `ids` is missing or empty.
  - `400` `{ error: "Maximum 50 approvals per bulk download" }` if `ids.length > 50`.
  - `404` `{ error: "Approvals not found", missingIds: [...] }` if any id does not exist. (Strict: bulk fails if any id is bogus, since a partial bulk silently dropping ids is more confusing than a fail-fast.)
  - `401`/`403` from existing middleware.

## ZIP Structure

### Single-approval ZIP — `approval-<id>-<alias>.zip`

```
manifest.txt
01-photo.jpg
02-video.mp4
03-document-resume.pdf
…
```

### Bulk ZIP — `approvals-<YYYYMMDD-HHMMSS>.zip`

```
manifest.txt
<approval_id>-<alias>/
  01-photo.jpg
  02-video.mp4
<approval_id>-<alias>/
  01-photo.jpg
…
```

### Naming rules

- Per-file name: `<2-digit-index>-<type>[-<sanitized-originalFileName>].<ext>`.
- Extension derived from MIME (`image/jpeg` → `jpg`, `video/mp4` → `mp4`, `audio/ogg` → `ogg`, etc.). Fallback `.bin` when MIME is unknown.
- `alias` (used in folder name and filename) sanitized to `[A-Za-z0-9_-]`, max 24 chars. If empty after sanitization, fall back to `user-<telegram_id>`.
- `originalFileName` (when present, e.g. documents) sanitized the same way, max 64 chars.

### `manifest.txt`

UTF-8 plain text. Header lists totals, followed by one section per approval:

```
Bundled 2 approvals · 4 files included · 1 file skipped (oversize)

Approval #1234 — alias "nutboy" — telegram_id 123456789 — submitted 2026-05-21T14:02Z
  [OK]      01-photo.jpg            (847 KB)
  [OK]      02-video.mp4            (12.4 MB)
  [SKIPPED] document-bigfile.pdf    (38 MB — exceeds 20MB Bot API limit)

Approval #1241 — alias "otherguy" — telegram_id 987654321 — submitted 2026-05-21T15:10Z
  [OK]      01-photo.jpg            (1.2 MB)
  [OK]      02-photo.jpg            (980 KB)
```

Status markers: `[OK]`, `[SKIPPED]` (oversize), `[MISSING]` (Telegram returned 404 / file expired), `[ERROR]` (network failure after one retry).

## Error Handling

### Per-file failures — do not fail the bundle

- File >20MB → skipped, recorded as `[SKIPPED]` with size and reason.
- Telegram `getFile` returns 404 / file expired → `[MISSING]`.
- Network or timeout error → retry once with 1s backoff. If second attempt fails → `[ERROR]`.

### Bundle-level failures — fail before streaming starts

Once `res.write` has begun for the ZIP body, response cannot switch to JSON, so all validation that returns JSON must happen before the first byte of archive is written.

- Approval id(s) not found → `404` JSON (single) / `404` JSON with `missingIds` (bulk).
- Bulk `ids.length > 50` → `400` JSON.
- Single-approval case where every file is oversize → `410` JSON (avoids sending a ZIP that contains only a manifest).

### Mid-stream failures

If `archiver` emits `error` after streaming has begun, log the error, append a `STREAM-ERROR.txt` entry into the archive with the error message, and call `archive.finalize()`. The admin receives a truncated but valid ZIP that explains what went wrong.

### Concurrency

Files within one approval are fetched **sequentially**. Bulk requests process approvals **sequentially**. This keeps load inside the existing bot-wide token bucket from `fix/global-rate-limit-and-jitter` — no new rate-limit code needed.

## Audit Log

One entry per download via `src/utils/auditLog.ts`:

```ts
{
  admin_id: ctx.user.id,
  action: 'approval_media_download',
  approval_ids: number[],
  files_included: number,
  files_skipped: number,
}
```

Same pattern as approve/reject — emitted just before streaming begins, so it's recorded even if the stream later fails.

## Dashboard UI

### Per-approval button

In [dashboard/src/components/moderation/ApprovalsTab.tsx](../../../dashboard/src/components/moderation/ApprovalsTab.tsx), add a "Download" button to the per-card action row alongside Approve / Reject / Block / Delete / Transfer, with a download icon (reuse the existing `DownloadIcon` from [MediaLightbox.tsx](../../../dashboard/src/components/MediaLightbox.tsx) or extract to `icons.tsx`).

Click handler is plain navigation — browser handles the file save dialog and streams the ZIP straight to disk:

```ts
window.location.href = `/api/moderation/approvals/${id}/download`;
```

### Bulk button

In the existing bulk-actions bar in the same file, add a "Download" button next to Approve / Reject / Block / Delete / Transfer. Appears when `selectedCount > 0`.

Because `POST` can't trigger a file save via plain navigation, bulk uses a fetch + Blob helper:

```ts
async function bulkDownload(ids: number[]) {
  const res = await fetch('/api/moderation/approvals/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Download failed' }));
    // surface via existing toast / error handling
    return;
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const match = res.headers.get('content-disposition')?.match(/filename="(.+?)"/);
  a.download = match?.[1] ?? 'approvals.zip';
  a.click();
  URL.revokeObjectURL(url);
}
```

**Trade-off:** the bulk path buffers the ZIP in browser memory as a `Blob`. Realistic worst case at the 50-approval cap is roughly 50-200MB; acceptable for an admin tool. If memory pressure becomes a problem, switch to `showSaveFilePicker` streaming in a follow-up.

### Dashboard server proxy

Extend the moderation proxy in [dashboard/server/](../../../dashboard/server/) to pass through the two new routes. Required:

- Preserve streaming response — do not buffer the bot's response body.
- Preserve `Content-Type` and `Content-Disposition` headers from the bot.
- Allow JSON request body on the bulk POST (already supported by existing proxy patterns).
- Do not apply a body-size cap on the response.

## Testing

Following the repo's `pattern_testable_handlers.md` (no supertest — extract handlers, mock req/res).

### Bot side

New file `src/api/routes/moderation/mediaRoutes.test.ts` (or extend existing test file in same directory).

- `handleApprovalDownload` happy path: approval with 2 small photos → ZIP entries match expected names, manifest reports both `[OK]`, totals correct.
- Oversize file → skipped, manifest `[SKIPPED]` with reason, other files still included.
- Approval id not found → `404` JSON, no stream started.
- Single approval with all-oversize files → `410` JSON.
- `handleBulkApprovalDownload` happy path: 2 approvals with 1 file each → ZIP has 2 folders, each with 1 file, manifest has 2 sections.
- Bulk with >50 ids → `400` JSON.
- Bulk with one missing id → `404` JSON with `missingIds`, no stream started.
- Mid-stream simulated Telegram error on file 2 of 3 → manifest `[ERROR]` entry, ZIP still finalizes.

Telegram client mocked at module level (`getFile` + file fetch). `archiver` runs for real; tests parse the resulting ZIP with `unzipper` (or `yauzl`) to assert entry names, manifest content, and presence of expected files.

### Dashboard side

No new unit tests. The proxy is a thin pass-through and UI buttons are simple click → fetch / navigation; not worth a vitest for those.

### Manual smoke

1. Per-approval download on an approval with mixed photo/video — verify file names, manifest.
2. Bulk download on 3 approvals — verify folder structure, manifest section per approval.
3. Synthetic >20MB file (or seeded test data) — verify `[SKIPPED]` entry in manifest, file absent from ZIP.
4. Approval id that does not exist — verify error toast in UI, no ZIP downloaded.

## Out of Scope

- No new permission level — same auth as approve/reject.
- No queue/job — synchronous streaming.
- No federation-specific routing logic — relies on existing `sourceBotId` / `transferred_media` paths in the media proxy.
- No retry beyond the single per-file retry described in error handling.
- No client-side streaming saver — possible future improvement if memory becomes an issue.

## Version Bump

Patch version bump in [package.json](../../../package.json) per CLAUDE.md "Version Management" rule.

## Files Touched

- `src/api/routes/moderation/mediaRoutes.ts` — new handlers + register routes.
- `src/api/routes/moderation/mediaRoutes.test.ts` — new tests (or extend existing test file).
- `src/utils/auditLog.ts` — confirm `approval_media_download` action constant; add if missing.
- `dashboard/server/` — proxy passthrough for the two new routes.
- `dashboard/src/components/moderation/ApprovalsTab.tsx` — per-card "Download" button + bulk "Download" button + bulk fetch helper.
- `dashboard/src/components/moderation/icons.tsx` (or inline) — `DownloadIcon` if not already shared.
- `package.json` — version bump.
