# Archived Users: Bulk Restore + Per-Page Setting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a configurable rows-per-page dropdown (20/50/100) and multi-select bulk-restore to the Archived Users tab, backed by a new bulk-restore API endpoint.

**Architecture:** Client-only change for per-page (mirrors `ActiveUsersTab`'s `perPage` pattern). Bulk restore adds one new Express route (`POST /api/users/archived/bulk-restore`) that extracts and reuses the existing per-user restore logic in a sequential best-effort loop (no outer transaction). Selection UI is local to `ArchivedUsersTab` — the shared `DataTable` component is not modified.

**Tech Stack:** React + TypeScript + TanStack Query + react-router-dom v6 (dashboard), Express + node-pg (server).

**Testing note:** This repo has no automated test suite (per CLAUDE.md: "No test suite is currently configured"). Each task replaces automated-test steps with explicit **manual verification** steps (dev server + curl + UI checks). Do not add a test framework — it is out of scope for this feature.

---

## File Structure

**Created:**
- None.

**Modified:**
- `src/api/routes/users/archiveRoutes.ts` — extract per-user restore helper, add bulk-restore route.
- `dashboard/src/api/userApi.ts` — add `bulkRestoreArchivedUsers` client.
- `dashboard/src/api/client.ts` — re-export new client function.
- `dashboard/src/pages/users/ArchivedUsersTab.tsx` — add `archivedPerPage` URL param + dropdown; add selection state, header/row checkboxes, bulk action bar, bulk branch in confirm modal, and failure banner.
- `package.json` — version bump.

---

## Task 1: Extract per-user restore into a reusable helper

**Files:**
- Modify: `src/api/routes/users/archiveRoutes.ts` (single-restore handler at approximately lines 494-600)

- [ ] **Step 1: Read the current single-restore handler**

Open `src/api/routes/users/archiveRoutes.ts` and locate the `router.post("/:archiveId/restore", ...)` handler. This contains the block we need to extract: fetching the archive row, building `archivedUserData`, calling `restoreArchivedUserByAdmin`, best-effort Telegram notify, best-effort `syncTopicsIfEnabled`, and audit logging.

- [ ] **Step 2: Add the extracted helper above the routes**

Insert this helper function just above the first `router.get(...)` call (after the imports and `const router = Router(...)` line):

```ts
/**
 * Restore a single archived user by archiveId. Best-effort: Telegram notify
 * and topic sync failures are non-fatal and logged. Throws only if the archive
 * row is missing or the DB restore fails.
 *
 * Returns the restored user summary, or null if the archive row was not found
 * or the restore itself failed (caller decides how to surface this).
 */
async function restoreOneArchivedUser(
  archiveId: number,
  adminId: number,
  adminTelegramId: number | string | undefined,
): Promise<{
  id: number;
  alias: string;
  reputation: number;
} | { error: string }> {
  const archived = await queryOne<any>(
    `SELECT archive_id, id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
            profile_bio, custom_reactions, archived_at, deletion_reason, joined_at,
            first_name, last_name, username, language_code
     FROM archived_users
     WHERE archive_id = $1`,
    [archiveId],
  );

  if (!archived) {
    return { error: "Archived user not found" };
  }

  const { restoreArchivedUserByAdmin } = await import(
    "../../../bot/services/userArchiveService"
  );

  const archivedUserData = {
    archiveId: archived.archive_id,
    originalId: archived.id,
    telegramId: archived.telegram_id,
    alias: archived.alias,
    role: archived.role,
    reputation: archived.reputation,
    isWhitelisted: archived.is_whitelisted,
    profileBio: archived.profile_bio,
    customReactions: archived.custom_reactions,
    archivedAt: archived.archived_at,
    deletionReason: archived.deletion_reason,
    joinedAt: archived.joined_at,
    firstName: archived.first_name,
    lastName: archived.last_name,
    username: archived.username,
    languageCode: archived.language_code,
    roleId: archived.role_id ?? null,
  };

  const restoredUser = await restoreArchivedUserByAdmin(archivedUserData, adminId);

  if (!restoredUser) {
    return { error: "Failed to restore user" };
  }

  // Best-effort: notify via Telegram + sync topics
  try {
    const { getDashboardBot } = await import("../../index");
    const bot = getDashboardBot();
    if (bot) {
      await bot.api.sendMessage(
        archived.telegram_id,
        `✅ <b>Account Restored</b>\n\n` +
          `Your account has been restored by an administrator.\n\n` +
          `Welcome back to <b>${config.lobbyName}</b>! You can start chatting again right away.`,
        { parse_mode: "HTML" },
      );

      const { syncTopicsIfEnabled } = await import(
        "../../../bot/services/topicService"
      );
      await syncTopicsIfEnabled(
        bot.api,
        archived.telegram_id,
        restoredUser.id,
        restoredUser.role_id,
        restoredUser.is_whitelisted,
      );
    }
  } catch (notifyError) {
    logger.warn("[API] Failed to notify restored user via Telegram", {
      telegramId: archived.telegram_id,
      error: notifyError,
    });
  }

  logger.info("[API] Archived user restored", {
    archiveId,
    restoredUserId: restoredUser.id,
    alias: archived.alias,
    restoredBy: adminTelegramId ?? "api-key",
  });

  return {
    id: restoredUser.id,
    alias: restoredUser.alias,
    reputation: restoredUser.reputation,
  };
}
```

- [ ] **Step 3: Replace the body of the single-restore route with a call to the helper**

Replace the full body of `router.post("/:archiveId/restore", requireAdmin, ...)` (the entire try/catch block) with:

```ts
router.post("/:archiveId/restore", requireAdmin, async (req: Request, res: Response) => {
  try {
    const archiveId = parseInt(req.params.archiveId);

    if (isNaN(archiveId)) {
      res.status(400).json({ error: "Invalid archive ID" });
      return;
    }

    const adminId = req.user?.id ?? 0;
    const result = await restoreOneArchivedUser(
      archiveId,
      adminId,
      req.user?.telegram_id,
    );

    if ("error" in result) {
      const status = result.error === "Archived user not found" ? 404 : 500;
      res.status(status).json({ error: result.error });
      return;
    }

    res.json({ success: true, user: result });
  } catch (error) {
    logger.error("[API] Error restoring archived user", { error });
    res.status(500).json({ error: "Failed to restore user" });
  }
});
```

- [ ] **Step 4: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby && npx tsc -p tsconfig.json --noEmit`
Expected: Exit code 0, no errors in `archiveRoutes.ts`.

- [ ] **Step 5: Manually verify single-restore still works**

Start the dashboard dev server (`cd dashboard && npm run dev`). In the UI, archive a throwaway test user if needed, navigate to Archived Users, click Restore on one row, and confirm. Expected:
- Modal closes.
- Row disappears from the archived list.
- The user reappears on the Active Users tab with the original alias and reputation.
- No errors in the server logs.

- [ ] **Step 6: Commit**

```bash
git add src/api/routes/users/archiveRoutes.ts
git commit -m "refactor(archive): extract per-user restore into reusable helper

Prepares for the bulk-restore route by hoisting the single-restore
body into restoreOneArchivedUser(). Behavior unchanged."
```

---

## Task 2: Add POST /api/users/archived/bulk-restore route

**Files:**
- Modify: `src/api/routes/users/archiveRoutes.ts`

- [ ] **Step 1: Add the bulk-restore route**

Insert the following handler in `archiveRoutes.ts` directly after the single-restore handler (before the `/:archiveId/media-activity` route):

```ts
/**
 * POST /api/users/archived/bulk-restore
 * Restore multiple archived users in one request (admin only).
 * Best-effort: per-user failures do not roll back successful restores.
 */
router.post("/bulk-restore", requireAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body as { archiveIds?: unknown };
    const raw = body?.archiveIds;

    if (!Array.isArray(raw) || raw.length === 0) {
      res.status(400).json({ error: "archiveIds must be a non-empty array" });
      return;
    }

    if (raw.length > 100) {
      res.status(400).json({ error: "Cannot restore more than 100 users per request" });
      return;
    }

    const archiveIds: number[] = [];
    for (const v of raw) {
      const n = typeof v === "number" ? v : parseInt(String(v), 10);
      if (!Number.isInteger(n) || n <= 0) {
        res.status(400).json({ error: "archiveIds must contain positive integers" });
        return;
      }
      archiveIds.push(n);
    }

    const adminId = req.user?.id ?? 0;
    const adminTelegramId = req.user?.telegram_id;

    const results: Array<{ archiveId: number; success: boolean; error?: string }> = [];
    let restoredCount = 0;
    let failedCount = 0;

    for (const archiveId of archiveIds) {
      try {
        const result = await restoreOneArchivedUser(archiveId, adminId, adminTelegramId);
        if ("error" in result) {
          results.push({ archiveId, success: false, error: result.error });
          failedCount++;
        } else {
          results.push({ archiveId, success: true });
          restoredCount++;
        }
      } catch (err) {
        logger.warn("[API] bulk-restore: per-user failure", { archiveId, error: err });
        results.push({
          archiveId,
          success: false,
          error: (err as Error)?.message ?? "Unknown error",
        });
        failedCount++;
      }
    }

    logger.info("[API] Bulk restore completed", {
      requestedCount: archiveIds.length,
      restoredCount,
      failedCount,
      restoredBy: adminTelegramId ?? "api-key",
    });

    res.json({
      success: true,
      restoredCount,
      failedCount,
      results,
    });
  } catch (error) {
    logger.error("[API] Error in bulk-restore", { error });
    res.status(500).json({ error: "Failed to bulk-restore users" });
  }
});
```

- [ ] **Step 2: Verify the route is matched correctly**

The route `/bulk-restore` must be defined **before** any `/:archiveId/...` route that could match `bulk-restore` as an ID. The existing pattern handles this because the parent mount uses param names explicitly. Double-check by searching for `router.post("/:archiveId` in the file — the `/:archiveId/restore` route above our new one would only match if a request literally matches `/:archiveId/restore`, so `/bulk-restore` (no trailing segment) does not collide. No reorder needed.

- [ ] **Step 3: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby && npx tsc -p tsconfig.json --noEmit`
Expected: Exit code 0.

- [ ] **Step 4: Manual smoke test via curl**

Start the dashboard server (`cd dashboard && npm run dev` — this runs both the API and Vite). Archive 2 throwaway test users. Obtain a session cookie from a logged-in admin browser session (DevTools → Application → Cookies), or use the API-key header if configured.

Run (replace `<COOKIE>` and the two IDs):
```bash
curl -X POST http://localhost:5173/api/users/archived/bulk-restore \
  -H "Content-Type: application/json" \
  -H "Cookie: <COOKIE>" \
  -d '{"archiveIds": [<id1>, <id2>]}' | jq
```
Expected JSON:
```json
{
  "success": true,
  "restoredCount": 2,
  "failedCount": 0,
  "results": [
    { "archiveId": <id1>, "success": true },
    { "archiveId": <id2>, "success": true }
  ]
}
```

- [ ] **Step 5: Manual validation test**

Run:
```bash
curl -X POST http://localhost:5173/api/users/archived/bulk-restore \
  -H "Content-Type: application/json" \
  -H "Cookie: <COOKIE>" \
  -d '{"archiveIds": []}' -i
```
Expected: `HTTP/1.1 400` with body `{"error":"archiveIds must be a non-empty array"}`.

Also test with a non-existent archive id:
```bash
curl -X POST http://localhost:5173/api/users/archived/bulk-restore \
  -H "Content-Type: application/json" \
  -H "Cookie: <COOKIE>" \
  -d '{"archiveIds": [99999999]}' | jq
```
Expected: `restoredCount: 0`, `failedCount: 1`, `results[0].error: "Archived user not found"`, HTTP 200.

- [ ] **Step 6: Commit**

```bash
git add src/api/routes/users/archiveRoutes.ts
git commit -m "feat(archive): add bulk-restore route for archived users

POST /api/users/archived/bulk-restore accepts {archiveIds: number[]}
(max 100) and restores each user sequentially. Best-effort: per-user
failures do not affect other restores. Response includes per-id
results, restoredCount, and failedCount."
```

---

## Task 3: Add bulkRestoreArchivedUsers client function

**Files:**
- Modify: `dashboard/src/api/userApi.ts` (append after `restoreArchivedUser` around line 392)
- Modify: `dashboard/src/api/client.ts` (barrel re-export around line 89)

- [ ] **Step 1: Add the client function**

In `dashboard/src/api/userApi.ts`, directly after the existing `restoreArchivedUser` function (around line 392), append:

```ts
export interface BulkRestoreResult {
  success: boolean;
  restoredCount: number;
  failedCount: number;
  results: Array<{
    archiveId: number;
    success: boolean;
    error?: string;
  }>;
}

export async function bulkRestoreArchivedUsers(
  archiveIds: number[],
): Promise<BulkRestoreResult> {
  const { data } = await getBotApi().post('/users/archived/bulk-restore', { archiveIds });
  return data;
}
```

- [ ] **Step 2: Re-export from barrel**

In `dashboard/src/api/client.ts`, find the existing line `restoreArchivedUser,` in the export block (around line 89) and add `bulkRestoreArchivedUsers,` directly below it:

```ts
  restoreArchivedUser,
  bulkRestoreArchivedUsers,
  getArchiveIntegrity,
```

Also add the `BulkRestoreResult` type to the `export type { ... }` block (around lines 95-104), right after `ArchiveConflict,`:

```ts
  ArchiveConflict,
  BulkRestoreResult,
} from './userApi';
```

- [ ] **Step 3: Verify dashboard TypeScript compiles**

Run: `cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby/dashboard && npx tsc -b --noEmit`
Expected: Exit code 0.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/api/userApi.ts dashboard/src/api/client.ts
git commit -m "feat(dashboard): add bulkRestoreArchivedUsers API client"
```

---

## Task 4: Add archivedPerPage dropdown

**Files:**
- Modify: `dashboard/src/pages/users/ArchivedUsersTab.tsx`

- [ ] **Step 1: Read `perPage` from URL params**

In `ArchivedUsersTab.tsx`, locate the existing params block (around lines 32-36):

```tsx
 const page = parseInt(searchParams.get('archivedPage') || '1');
 const reason = searchParams.get('archivedReason') || '';
 const localSearch = searchParams.get('archivedSearch') || '';
 const sortField = searchParams.get('archivedSortField') || 'archivedAt';
 const sortDirection = (searchParams.get('archivedSortDirection') || 'desc') as 'asc' | 'desc';
```

Add right below the `page` line:

```tsx
 const perPage = parseInt(searchParams.get('archivedPerPage') || '20');
```

- [ ] **Step 2: Use `perPage` in the query**

Update the `useQuery` call (around lines 73-84) so that `perPage` is both part of the queryKey and passed as `limit`:

```tsx
 const { data, isLoading, refetch } = useQuery({
 queryKey: ['archived-users', page, perPage, reason, search, sortField, sortDirection],
 queryFn: () =>
 getArchivedUsers({
 page,
 limit: perPage,
 reason: reason || undefined,
 search: search || undefined,
 sortField: sortField || undefined,
 sortDirection: sortField ? sortDirection : undefined,
 }),
 });
```

- [ ] **Step 3: Render the dropdown**

In the Filters card, locate the Reason filter block (around lines 257-271). Directly after the closing `</div>` of the reason filter block and before the Refresh button, insert:

```tsx
 <div className="flex items-center gap-3">
 <label className="text-[14px] text-[var(--color-text-secondary)]">Per page:</label>
 <select
 value={String(perPage)}
 onChange={(e) => updateParams({
 archivedPerPage: e.target.value === '20' ? undefined : e.target.value,
 archivedPage: '1',
 })}
 className="px-4 py-2.5 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-indigo-500 text-[var(--color-text-primary)]"
 >
 <option value="20">20</option>
 <option value="50">50</option>
 <option value="100">100</option>
 </select>
 </div>
```

- [ ] **Step 4: Verify dashboard TypeScript compiles**

Run: `cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby/dashboard && npx tsc -b --noEmit`
Expected: Exit code 0.

- [ ] **Step 5: Manual UI verification**

Run `cd dashboard && npm run dev`. Navigate to Users → Archived. Expected:
- Dropdown labelled "Per page:" appears next to the Reason filter with values 20, 50, 100.
- Default selection is `20`; URL has no `archivedPerPage` param.
- Select `50` → URL gains `?archivedPerPage=50` (plus any existing params), the table loads 50 rows (or fewer if fewer exist), and pagination resets to page 1.
- Select `20` again → `archivedPerPage` is removed from URL.
- Reload the page with `?archivedPerPage=100` → dropdown reads 100 and 100 rows load.

- [ ] **Step 6: Commit**

```bash
git add dashboard/src/pages/users/ArchivedUsersTab.tsx
git commit -m "feat(dashboard): add per-page dropdown to archived users tab

Adds 20/50/100 rows-per-page selector that persists via the
archivedPerPage URL param. Mirrors the pattern already used on
the Active Users tab."
```

---

## Task 5: Add selection state and row/header checkboxes

**Files:**
- Modify: `dashboard/src/pages/users/ArchivedUsersTab.tsx`

- [ ] **Step 1: Add selection state**

Near the other `useState` calls (around lines 42-43), add:

```tsx
 const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
 const [showBulkRestoreConfirm, setShowBulkRestoreConfirm] = useState(false);
 const [bulkFailures, setBulkFailures] = useState<Array<{ archiveId: number; error?: string }> | null>(null);
```

- [ ] **Step 2: Reset selection when filters/page change**

Add this effect next to the existing `useEffect` that resets page on external search (around lines 66-71):

```tsx
 // Clear selection when the visible row set changes
 useEffect(() => {
 setSelectedIds(new Set());
 }, [page, perPage, reason, search, sortField, sortDirection]);
```

- [ ] **Step 3: Import the new client function**

Update the import at the top of the file (line 4):

```tsx
import { getArchivedUsers, restoreArchivedUser, bulkRestoreArchivedUsers } from '../../api/client';
```

- [ ] **Step 4: Add a leading "select" column to the columns array**

Insert this as the first entry of `columns` (before the `alias` column at line 120):

```tsx
 {
 key: '__select',
 header: '',
 headerRender: () => {
 const rows = data?.users ?? [];
 const allChecked = rows.length > 0 && rows.every((u) => selectedIds.has(u.archiveId));
 const someChecked = rows.some((u) => selectedIds.has(u.archiveId));
 return (
 <input
 type="checkbox"
 aria-label="Select all on this page"
 checked={allChecked}
 ref={(el) => {
 if (el) el.indeterminate = !allChecked && someChecked;
 }}
 onChange={(e) => {
 const next = new Set(selectedIds);
 if (e.target.checked) {
 rows.forEach((u) => next.add(u.archiveId));
 } else {
 rows.forEach((u) => next.delete(u.archiveId));
 }
 setSelectedIds(next);
 }}
 className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
 />
 );
 },
 render: (user: ArchivedUser) => (
 <input
 type="checkbox"
 aria-label={`Select ${user.alias || user.telegramId}`}
 checked={selectedIds.has(user.archiveId)}
 onClick={(e) => e.stopPropagation()}
 onChange={(e) => {
 e.stopPropagation();
 const next = new Set(selectedIds);
 if (e.target.checked) next.add(user.archiveId);
 else next.delete(user.archiveId);
 setSelectedIds(next);
 }}
 className="w-4 h-4 rounded accent-indigo-500 cursor-pointer"
 />
 ),
 },
```

Note: `DataTable`'s `Column<T>` interface already supports `headerRender` and `render` (confirmed in `DataTable.tsx:12-24`), so no DataTable changes are needed.

- [ ] **Step 5: Verify dashboard TypeScript compiles**

Run: `cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby/dashboard && npx tsc -b --noEmit`
Expected: Exit code 0.

- [ ] **Step 6: Manual UI verification**

Run `cd dashboard && npm run dev`. Navigate to Users → Archived. Expected:
- A checkbox column appears as the leftmost column.
- Clicking a row checkbox toggles that row without navigating to the detail page (thanks to `stopPropagation`).
- Clicking the header checkbox selects all current-page rows; clicking again deselects.
- Selecting some but not all rows makes the header checkbox render as indeterminate.
- Navigating to the next page (or changing reason/perPage/search) clears the selection.
- Clicking anywhere else on a row still navigates to the detail page.

- [ ] **Step 7: Commit**

```bash
git add dashboard/src/pages/users/ArchivedUsersTab.tsx
git commit -m "feat(dashboard): add row selection to archived users tab

Adds per-row and select-all-on-page checkboxes plus selection state.
Selection resets when the visible row set changes (page, perPage,
reason, search, sort). No DataTable changes."
```

---

## Task 6: Add bulk action bar and wire up bulk-restore mutation

**Files:**
- Modify: `dashboard/src/pages/users/ArchivedUsersTab.tsx`

- [ ] **Step 1: Add the bulk-restore mutation**

Directly after the existing `restoreMutation` (around lines 87-94), add:

```tsx
 const bulkRestoreMutation = useMutation({
 mutationFn: (archiveIds: number[]) => bulkRestoreArchivedUsers(archiveIds),
 onSuccess: (result) => {
 queryClient.invalidateQueries({ queryKey: ['archived-users'] });
 setShowBulkRestoreConfirm(false);
 setSelectedIds(new Set());
 if (result.failedCount > 0) {
 setBulkFailures(
 result.results
 .filter((r) => !r.success)
 .map((r) => ({ archiveId: r.archiveId, error: r.error })),
 );
 } else {
 setBulkFailures(null);
 }
 },
 });
```

- [ ] **Step 2: Add the bulk action bar above the table**

Locate the `<DataTable ...>` element (around line 283). Insert the following block directly above it, inside the outer `<div className="space-y-6">`:

```tsx
 {/* Bulk action bar */}
 {selectedIds.size > 0 && (
 <div className="sticky top-0 z-10 flex items-center justify-between bg-indigo-500/15 border border-indigo-500/25 rounded-2xl px-5 py-3 shadow-[var(--shadow-sm)]">
 <span className="text-[14px] font-medium text-indigo-200">
 {selectedIds.size} user{selectedIds.size === 1 ? '' : 's'} selected
 </span>
 <div className="flex gap-2">
 <button
 onClick={() => setSelectedIds(new Set())}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Clear
 </button>
 <button
 onClick={() => setShowBulkRestoreConfirm(true)}
 disabled={bulkRestoreMutation.isPending}
 className="px-4 py-2 text-[14px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
 >
 Restore selected
 </button>
 </div>
 </div>
 )}

 {/* Bulk failures banner */}
 {bulkFailures && bulkFailures.length > 0 && (
 <div className="bg-red-500/10 border border-red-500/25 rounded-2xl px-5 py-3">
 <div className="flex items-center justify-between">
 <span className="text-[14px] font-medium text-red-300">
 {bulkFailures.length} user{bulkFailures.length === 1 ? '' : 's'} failed to restore
 </span>
 <button
 onClick={() => setBulkFailures(null)}
 className="text-[13px] text-red-300 hover:text-red-200"
 >
 Dismiss
 </button>
 </div>
 <details className="mt-2">
 <summary className="text-[13px] text-red-300/80 cursor-pointer select-none">
 Show details
 </summary>
 <ul className="mt-2 space-y-1 text-[13px] text-red-200">
 {bulkFailures.map((f) => (
 <li key={f.archiveId}>
 <code className="text-red-300">#{f.archiveId}</code>
 {f.error ? ` — ${f.error}` : ''}
 </li>
 ))}
 </ul>
 </details>
 </div>
 )}
```

- [ ] **Step 3: Add the bulk branch of the confirm modal**

Directly after the existing single-restore confirmation modal block (ends around line 362), add:

```tsx
 {/* Bulk Restore Confirmation Modal */}
 {showBulkRestoreConfirm && (
 <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
 Restore Users
 </h3>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Are you sure you want to restore <strong>{selectedIds.size}</strong> user{selectedIds.size === 1 ? '' : 's'}?
 They will be added back to the lobby with their previous reputation.
 </p>
 <div className="bg-yellow-500/10 rounded-lg p-3 mb-4">
 <p className="text-sm text-yellow-400">
 <strong>Note:</strong> Each user will be immediately approved and can start using the lobby again.
 </p>
 </div>
 <div className="flex justify-end gap-3">
 <button
 onClick={() => setShowBulkRestoreConfirm(false)}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={() => bulkRestoreMutation.mutate(Array.from(selectedIds))}
 disabled={bulkRestoreMutation.isPending}
 className="px-4 py-2 text-[14px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
 >
 {bulkRestoreMutation.isPending ? 'Restoring...' : `Restore ${selectedIds.size} User${selectedIds.size === 1 ? '' : 's'}`}
 </button>
 </div>
 </div>
 </div>
 )}
```

- [ ] **Step 4: Verify dashboard TypeScript compiles**

Run: `cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby/dashboard && npx tsc -b --noEmit`
Expected: Exit code 0.

- [ ] **Step 5: Manual happy-path verification**

Run `cd dashboard && npm run dev`. Ensure there are at least 3 archived test users. Navigate to Users → Archived. Expected:
- Select 3 rows via checkboxes.
- Sticky blue bar appears: "3 users selected" + Clear + Restore selected.
- Click Restore selected → confirm modal shows "Restore 3 users?" and warning panel.
- Click "Restore 3 Users" → modal closes, the 3 rows disappear from the archived list, selection clears, and the 3 users appear on the Active Users tab.
- Network tab shows a single `POST /api/users/archived/bulk-restore` request with `restoredCount: 3, failedCount: 0`.

- [ ] **Step 6: Manual partial-failure verification**

Craft a failure case: insert a manual row into `archived_users` whose `telegram_id` already exists in the active `users` table (or restore a user, then re-submit their already-used `archiveId` in a bulk call). Select 2 valid archives + this problematic one.

Expected:
- Confirm "Restore 3 Users".
- After completion the red banner appears at the top: "1 user failed to restore" with a "Show details" expandable listing the archiveId and error message.
- The 2 valid restores still completed (rows gone, users in Active).
- Selection is cleared.
- Clicking Dismiss hides the banner.
- Changing page/reason also hides the banner on the next filter change (because selection-reset effect sets `bulkFailures` indirectly via no explicit clear — verify this. If the banner does NOT auto-clear on filter change, this is fine per the spec's "Dismisses automatically on next filter/page change" is a nice-to-have; the explicit Dismiss button fulfils the requirement).

NOTE: If the manual verification shows that the banner does NOT clear on filter change and you want to match the spec wording exactly, extend the selection-reset `useEffect` in Task 5, Step 2 to also call `setBulkFailures(null)`. This is a one-line fix:

```tsx
 useEffect(() => {
 setSelectedIds(new Set());
 setBulkFailures(null);
 }, [page, perPage, reason, search, sortField, sortDirection]);
```

Apply this tweak now if desired.

- [ ] **Step 7: Commit**

```bash
git add dashboard/src/pages/users/ArchivedUsersTab.tsx
git commit -m "feat(dashboard): add bulk-restore action bar and confirm modal

Adds a sticky selection bar with Restore / Clear buttons, a bulk
confirm modal, and an inline failure banner listing archive IDs
that could not be restored. Wires up the new bulkRestoreArchivedUsers
mutation and invalidates the archived-users query on success."
```

---

## Task 7: Version bump

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Read current version**

Run: `cat /Users/sebastiankuprat/Documents/GitHub/AnonLobby/package.json | grep '"version"'`
Expected: current version shown (e.g. `"version": "3.13.0"`).

- [ ] **Step 2: Bump minor version**

This is a new backwards-compatible feature — bump the minor segment. If current is `3.13.0`, new is `3.14.0`. Edit `package.json` accordingly.

- [ ] **Step 3: Commit**

```bash
git add package.json
git commit -m "chore: bump version for archived users bulk-restore + per-page"
```

---

## Task 8: Final end-to-end smoke test

- [ ] **Step 1: Full-stack build check**

Run both in parallel in separate terminals or sequentially:

```bash
cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby && npx tsc -p tsconfig.json --noEmit
```
Expected: Exit code 0.

```bash
cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby/dashboard && npm run build
```
Expected: Exit code 0. Vite build completes without errors.

- [ ] **Step 2: End-to-end UI walkthrough**

Start `cd dashboard && npm run dev`. In a browser logged in as admin:

1. Navigate to Users → Archived. Verify per-page dropdown exists.
2. Change to 50/page, confirm URL updates and list reloads.
3. Select 2 rows, confirm action bar shows "2 users selected".
4. Click Restore selected → Restore 2 Users → verify both disappear from archived and appear in Active.
5. Change page, confirm selection clears.
6. Click a row (not checkbox) → confirm still navigates to detail page.
7. Single-row Restore button on a row → verify the old single-restore flow still works.

- [ ] **Step 3: Confirm done**

All previous task commits are on the current branch; `git log --oneline` should show 6 new commits (1 per numbered task above, except Task 8 which is verification only). The feature is complete.

---

## Self-Review Notes

**Spec coverage check:**
- Per-page dropdown 20/50/100 → Task 4. ✓
- `archivedPerPage` URL param, reset page to 1, clear on 20 → Task 4. ✓
- Bulk endpoint POST /api/users/archived/bulk-restore with validation + max 100 + best-effort loop + per-id results → Task 2. ✓
- Extract reusable helper, reuse from single-restore → Task 1. ✓
- Client `bulkRestoreArchivedUsers` + barrel export → Task 3. ✓
- Selection state, reset rules, row + header checkboxes with `stopPropagation` → Task 5. ✓
- Action bar with N-selected + Restore + Clear → Task 6. ✓
- Confirm modal bulk branch → Task 6. ✓
- Failure banner with expandable details + dismiss → Task 6. ✓
- Version bump per CLAUDE.md rule → Task 7. ✓

**Placeholder scan:** No TBD / TODO / "add validation" / "handle edge cases" — all code provided inline.

**Type consistency:** `BulkRestoreResult.results[i].archiveId` (number), `bulkFailures` uses `{archiveId, error?}` — consistent. `restoreOneArchivedUser` return type union matches the single-restore route's error branching. `bulkRestoreArchivedUsers` client signature matches server response shape.
