# Archived Users: Bulk Restore + Per-Page Setting

**Date:** 2026-04-24
**Scope:** [dashboard/src/pages/users/ArchivedUsersTab.tsx](../../../dashboard/src/pages/users/ArchivedUsersTab.tsx), [src/api/routes/users/archiveRoutes.ts](../../../src/api/routes/users/archiveRoutes.ts), [dashboard/src/api/userApi.ts](../../../dashboard/src/api/userApi.ts)

## Summary

Two small additions to the Archived Users tab in the dashboard:

1. A "rows per page" dropdown (20 / 50 / 100), mirroring the existing pattern in `ActiveUsersTab`.
2. Multi-select with a bulk-restore action, backed by a new `POST /api/users/archived/bulk-restore` endpoint.

## Motivation

Admins frequently review archived users in batches (especially after quota sweeps). The current UI forces them to restore one row at a time with a separate confirm modal per user, and the page size is fixed at 20 which requires excessive pagination when scanning large reason-filtered sets.

## Part 1: Per-Page Setting

### UI

- Add a `<select>` next to the existing Reason filter in the filters row.
- Options: `20 / page`, `50 / page`, `100 / page`.
- Default: `20` (matches current hardcoded behaviour).

### State

- URL param name: `archivedPerPage` (namespaced to avoid colliding with `ActiveUsersTab`'s `perPage`).
- Read via `parseInt(searchParams.get('archivedPerPage') || '20')`.
- Writing `20` clears the param (to keep URLs clean when at default), matching `ActiveUsersTab`'s idiom.
- Changing `archivedPerPage` resets `archivedPage` to `1`.

### Wiring

- Pass `limit: perPage` into the existing `getArchivedUsers({...})` call (already accepts `limit`).
- Add `perPage` to the react-query `queryKey` so cache invalidation is correct.

No server changes. No new files.

## Part 2: Bulk Restore

### Backend

**New route:** `POST /api/users/archived/bulk-restore` in [archiveRoutes.ts](../../../src/api/routes/users/archiveRoutes.ts).

- **Auth:** `requireAdmin` (same as single restore).
- **Body:** `{ archiveIds: number[] }`.
- **Validation:**
  - `archiveIds` is a non-empty array.
  - All entries are positive integers.
  - `archiveIds.length <= 100` — reject with `400` otherwise.
- **Processing:**
  - **No outer DB transaction** — each restoration is independent and best-effort. One user failing (e.g., telegram_id conflict with a currently-active user, missing archive row) must not roll back successful ones.
  - Extract the per-user restoration code currently inlined in the single-restore handler (fetch `archived_users` row → build `archivedUserData` → call `restoreArchivedUserByAdmin` → best-effort Telegram notify + `syncTopicsIfEnabled`) into a local helper `restoreOneArchivedUser(archiveId, adminId)` inside `archiveRoutes.ts`. Call it from both the single and bulk routes.
  - Loop IDs sequentially (simpler reasoning, predictable DB load, no concurrent-restore races); if needed later, a small `Promise.allSettled` batch size can be introduced — YAGNI for now.
  - Catch per-user errors, log via `logger.warn`, and continue.
- **Response:**
  ```json
  {
    "success": true,
    "restoredCount": 7,
    "failedCount": 1,
    "results": [
      { "archiveId": 101, "success": true },
      { "archiveId": 102, "success": false, "error": "Archived user not found" }
    ]
  }
  ```

**Auditing:** `restoreArchivedUserByAdmin` already logs per-user. No new audit-log code.

### Client API

Add to [userApi.ts](../../../dashboard/src/api/userApi.ts):

```ts
export async function bulkRestoreArchivedUsers(archiveIds: number[]): Promise<{
  success: boolean;
  restoredCount: number;
  failedCount: number;
  results: { archiveId: number; success: boolean; error?: string }[];
}>
```

Also re-export from `api/client.ts` to match the existing barrel pattern.

### UI: Selection

Implemented **locally in `ArchivedUsersTab`** — no changes to the shared `DataTable` component.

- **State:** `const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())`.
- **Leading column:** add a `columns` entry at index 0 with a row checkbox:
  - `render`: `<input type="checkbox" checked={selectedIds.has(user.archiveId)} onClick={(e) => e.stopPropagation()} onChange={...} />` — `stopPropagation` is required because `DataTable`'s `onRowClick` navigates to the detail page.
  - `headerRender`: a tri-state checkbox that selects/deselects all rows on the **current page only** (indeterminate when some but not all rows are selected).
- **Reset rules:** clear `selectedIds` in a `useEffect` whose deps are `[page, perPage, reason, search, sortField, sortDirection]`. Don't persist selection across pages or filters — too easy to accidentally restore users you can no longer see.

### UI: Bulk Action Bar

- When `selectedIds.size > 0`, render a sticky bar above the `DataTable` (inside the same card stack):
  - Left: `N user(s) selected`.
  - Right: `[Restore selected]` (primary) and `[Clear]` (secondary).
- Bar uses the same visual treatment as the existing filter card (glass panel, 2xl rounded).

### UI: Confirm Modal

Reuse the existing `showRestoreConfirm` modal with a `bulk` branch:

- Title: `Restore Users` (plural when bulk).
- Body: `Are you sure you want to restore N user(s)? They will be added back to the lobby with their previous reputation.`
- Warning panel: unchanged copy ("they will be immediately approved and can start using the lobby again").
- Confirm button label: `Restoring...` while pending, else `Restore N Users`.

### UI: Post-Restore Feedback

- After the bulk mutation resolves:
  - If `failedCount === 0`: close modal, clear selection, invalidate `['archived-users']`. No toast required (the list refresh is feedback enough; matches current single-restore behaviour).
  - If `failedCount > 0`: close the modal but show an inline banner at the top of the tab: `Restored X of Y users. Z failed.` with an expandable `<details>` listing `archiveId: error` pairs. Banner is dismissible. Dismisses automatically on next filter/page change.

## Explicitly Out of Scope (YAGNI)

- "Select across all pages" — only the currently visible page is selectable.
- Persisting selection in URL or localStorage.
- Bulk cancel-cooldown or other bulk moderation ops — restore only.
- Changes to the shared `DataTable` component. If a second page ever needs selection, extract then.
- Parallelising restores on the server. Sequential is fine for ≤100 rows.

## Testing Plan

Manual, since the repo has no test suite:

1. Per-page: change dropdown, confirm URL updates and list reloads; reload the page and verify perPage persists via URL.
2. Selection: check a row → action bar appears; check header → all current-page rows selected; change page → selection clears.
3. Bulk restore happy path: select 3 users, confirm, verify all 3 disappear from the list and appear as active users.
4. Bulk restore partial failure: manually trigger one failure (e.g., an archive_id with a telegram_id already present in `users`) and verify the failure banner renders with the correct IDs.
5. Row click still navigates to the archived-user detail page (checkbox `stopPropagation` is working).
6. Single restore path still works (regression check on the extracted helper).
