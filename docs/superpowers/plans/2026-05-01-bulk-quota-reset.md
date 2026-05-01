# Bulk Quota Reset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add two bulk operations for resetting weekly media quotas — selection-based reset on the Users list, and a "Reset All Weekly Quotas" maintenance button on the Settings page.

**Architecture:**
- Two new admin-only Express endpoints in `userActionsRoutes.ts`, each running a single `UPDATE` against the `users` table.
- Frontend: extend `ActiveUsersTab.tsx` with a checkbox column and floating bulk action bar (modeled after the existing federation transfer pattern). Add a `Card` to the bottom of `SettingsPage.tsx` for the "Reset All" maintenance action.
- React Query mutations for both flows, invalidating the `['users']` cache on success.

**Tech Stack:** Express, `pg`, React, React Query, Tailwind, TypeScript.

**Spec:** [docs/superpowers/specs/2026-05-01-bulk-quota-reset-design.md](../specs/2026-05-01-bulk-quota-reset-design.md)

**Note on testing:** This repo has no test suite (`CLAUDE.md` confirms `npm test` exits with error). Verification is manual: run `npm run lint`, run dev server, exercise the feature end-to-end. Each task includes explicit manual verification steps.

**Note on logging:** The existing single-user reset at [`src/api/routes/users/userActionsRoutes.ts:146`](../../../src/api/routes/users/userActionsRoutes.ts#L146) uses `logger.info("[API] User quota reset via dashboard", { ... })` rather than `sendAuditLog`. To stay consistent with the surrounding code, the new bulk endpoints follow the same pattern. The spec's mention of `auditLog.ts` was aspirational; matching the existing route file's logging style is the better choice and is reflected in the tasks below.

---

## File Structure

**Modify:**
- `src/api/routes/users/userActionsRoutes.ts` — add two new routes
- `dashboard/src/api/userApi.ts` — add two new client functions
- `dashboard/src/pages/users/ActiveUsersTab.tsx` — add checkbox column, floating bulk-reset action bar, confirmation modal
- `dashboard/src/pages/SettingsPage.tsx` — append a "Maintenance" card with the "Reset All" button + typed-confirmation modal
- `package.json` — minor version bump

**No new files.** All changes are additive within existing files.

---

## Task 1: Backend — bulk reset by IDs endpoint

**Files:**
- Modify: `src/api/routes/users/userActionsRoutes.ts` (add new route after the existing `POST /:id/reset-quota` block at line 157)

- [ ] **Step 1: Add the route handler**

Open [`src/api/routes/users/userActionsRoutes.ts`](../../../src/api/routes/users/userActionsRoutes.ts). Immediately after the closing `});` of the existing `POST /:id/reset-quota` route (currently around line 157), insert:

```ts
/**
 * POST /api/users/bulk/reset-quota
 * Reset weekly quota for many users at once (admin only)
 * Body: { ids: number[] }
 */
router.post("/bulk/reset-quota", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { ids } = req.body ?? {};

    if (!Array.isArray(ids) || ids.length === 0) {
      res.status(400).json({ error: "ids must be a non-empty array" });
      return;
    }

    if (ids.length > 500) {
      res.status(400).json({ error: "Too many ids (max 500 per request)" });
      return;
    }

    const numericIds: number[] = [];
    for (const raw of ids) {
      const n = typeof raw === "number" ? raw : parseInt(String(raw), 10);
      if (!Number.isInteger(n) || n <= 0) {
        res.status(400).json({ error: "ids must contain only positive integers" });
        return;
      }
      numericIds.push(n);
    }

    const result = await query(
      `UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE id = ANY($1::int[])`,
      [numericIds]
    );

    const count = result.rowCount ?? 0;

    logger.info("[API] Bulk quota reset via dashboard", {
      resetBy: req.user!.telegram_id,
      requestedCount: numericIds.length,
      affectedCount: count,
    });

    res.json({ success: true, count });
  } catch (error) {
    logger.error("[API] Error in bulk quota reset", { error });
    res.status(500).json({ error: "Failed to reset quotas" });
  }
});
```

- [ ] **Step 2: Verify the file still type-checks**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: no errors related to the new route. (Pre-existing unrelated errors, if any, can be ignored — but the new code must be clean.)

- [ ] **Step 3: Manually verify via curl**

Start the dev server in another terminal: `npm run dev`

Then (substitute a real admin session cookie / token per how the dashboard authenticates locally — check existing dev-test recipe in `dashboard/README.md` if unsure):

```bash
# Empty body → 400
curl -X POST http://localhost:3000/api/users/bulk/reset-quota \
  -H "Content-Type: application/json" \
  -H "Cookie: <admin-session>" \
  -d '{}'
# Expected: 400 {"error":"ids must be a non-empty array"}

# Invalid id → 400
curl -X POST http://localhost:3000/api/users/bulk/reset-quota \
  -H "Content-Type: application/json" \
  -H "Cookie: <admin-session>" \
  -d '{"ids":["not-a-number"]}'
# Expected: 400 {"error":"ids must contain only positive integers"}

# Real ids → 200 with count
curl -X POST http://localhost:3000/api/users/bulk/reset-quota \
  -H "Content-Type: application/json" \
  -H "Cookie: <admin-session>" \
  -d '{"ids":[1,2,3]}'
# Expected: 200 {"success":true,"count":<n>} where n = number of matching users
```

Verify in the database that the affected users' `weekly_media_count` is now 0 and `weekly_period_start` is recent:

```bash
psql "$DATABASE_URL" -c "SELECT id, weekly_media_count, weekly_period_start FROM users WHERE id IN (1,2,3);"
```

- [ ] **Step 4: Commit**

```bash
git add src/api/routes/users/userActionsRoutes.ts
git commit -m "Add bulk reset-quota endpoint for selection-based quota reset"
```

---

## Task 2: Backend — reset-all endpoint

**Files:**
- Modify: `src/api/routes/users/userActionsRoutes.ts` (add new route immediately after the route from Task 1)

- [ ] **Step 1: Add the route handler**

Append to `userActionsRoutes.ts` directly after the bulk endpoint added in Task 1:

```ts
/**
 * POST /api/users/reset-all-quotas
 * Reset weekly quota for every non-banned user (admin only)
 * Intended for post-downtime recovery: bot was offline long enough that the
 * daily enforcement job would otherwise auto-ban active users.
 */
router.post("/reset-all-quotas", requireAdmin, async (req: Request, res: Response) => {
  try {
    const result = await query(
      `UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE banned = false`
    );

    const count = result.rowCount ?? 0;

    logger.info("[API] Reset-all weekly quotas via dashboard", {
      resetBy: req.user!.telegram_id,
      affectedCount: count,
    });

    res.json({ success: true, count });
  } catch (error) {
    logger.error("[API] Error in reset-all quotas", { error });
    res.status(500).json({ error: "Failed to reset all quotas" });
  }
});
```

- [ ] **Step 2: Verify the file still type-checks**

Run: `npx tsc --noEmit -p tsconfig.json`
Expected: no new errors.

- [ ] **Step 3: Manually verify via curl**

Before testing, set a known marker so you can verify the UPDATE actually ran:

```bash
psql "$DATABASE_URL" -c "UPDATE users SET weekly_media_count = 99 WHERE banned = false;"
```

Then call the endpoint:

```bash
curl -X POST http://localhost:3000/api/users/reset-all-quotas \
  -H "Cookie: <admin-session>"
# Expected: 200 {"success":true,"count":<n>}  where n = total non-banned users
```

Verify counters were reset:

```bash
psql "$DATABASE_URL" -c "SELECT COUNT(*) FROM users WHERE weekly_media_count = 99;"
# Expected: 0 (all non-banned users reset to 0; if banned users were previously at 99, they remain at 99 — confirm count matches banned-only)

psql "$DATABASE_URL" -c "SELECT COUNT(*) FROM users WHERE banned = false AND weekly_media_count = 0;"
# Expected: equals the count returned by the API
```

- [ ] **Step 4: Commit**

```bash
git add src/api/routes/users/userActionsRoutes.ts
git commit -m "Add reset-all-quotas endpoint for post-downtime recovery"
```

---

## Task 3: Frontend API client functions

**Files:**
- Modify: `dashboard/src/api/userApi.ts` (add two functions after the existing `resetUserQuota` at line 206-208)

- [ ] **Step 1: Add the two client helpers**

Open [`dashboard/src/api/userApi.ts`](../../../dashboard/src/api/userApi.ts). Immediately after the existing `resetUserQuota` function (which ends at line 208), add:

```ts
export async function bulkResetQuota(ids: number[]): Promise<{ count: number }> {
  const { data } = await getBotApi().post('/users/bulk/reset-quota', { ids });
  return data;
}

export async function resetAllQuotas(): Promise<{ count: number }> {
  const { data } = await getBotApi().post('/users/reset-all-quotas');
  return data;
}
```

- [ ] **Step 2: Verify the dashboard type-checks**

Run from repo root: `cd dashboard && npx tsc --noEmit -p tsconfig.app.json`
Expected: no new errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/api/userApi.ts
git commit -m "Add bulkResetQuota and resetAllQuotas API client functions"
```

---

## Task 4: Frontend — selection-based bulk reset on ActiveUsersTab

**Files:**
- Modify: `dashboard/src/pages/users/ActiveUsersTab.tsx`

The existing file already has `selectedUserIds`/`toggleUser`/`toggleAllOnPage`/`allOnPageSelected` state for federation transfers, but the checkbox column is **only rendered when `federation` is set** (lines 252-278). We need to keep the checkbox visible whenever the current user is admin (regardless of federation) so the "Reset Quota" bulk action is always available to admins. Federation transfer remains gated on `federation`.

- [ ] **Step 1: Update imports**

At the top of `dashboard/src/pages/users/ActiveUsersTab.tsx`:

Replace line 2 (`import { useQuery, useQueryClient } from '@tanstack/react-query';`) with:

```ts
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
```

Then add the following imports at the end of the existing import block (just below the last existing `import` line):

```ts
import { bulkResetQuota } from '../../api/userApi';
import { useAuth } from '../../context/AuthContext';
```

- [ ] **Step 2: Read admin status**

Inside the `ActiveUsersTab` component, near where `useNavigate`/`useQueryClient` are already called (around line 19-21), add:

```ts
const { isAdmin } = useAuth();
```

- [ ] **Step 3: Add bulk reset state and mutation**

Just below the existing federation-transfer state declarations (after line 49 — right after `transferAbortRef`), add:

```ts
const [showResetQuotaConfirm, setShowResetQuotaConfirm] = useState(false);

const bulkResetQuotaMutation = useMutation({
  mutationFn: (ids: number[]) => bulkResetQuota(ids),
  onSuccess: (result) => {
    queryClient.invalidateQueries({ queryKey: ['users'] });
    setShowResetQuotaConfirm(false);
    setSelectedUserIds(new Set());
    alert(`Weekly quota reset for ${result.count} user${result.count !== 1 ? 's' : ''}.`);
  },
  onError: (error: Error) => {
    alert(`Failed to reset quotas: ${error.message}`);
  },
});
```

- [ ] **Step 4: Always render the checkbox column for admins**

Replace the existing `const columns: Column<User>[] = federation ? [ ... ] : baseColumns;` block (currently at lines 252-278) with:

```ts
const showCheckboxes = isAdmin;
const columns: Column<User>[] = showCheckboxes
  ? [
    {
      key: '_select',
      header: '',
      headerRender: () => (
        <input
          type="checkbox"
          checked={allOnPageSelected}
          onChange={toggleAllOnPage}
          className="w-4 h-4 rounded border-white/20 bg-white/5 text-indigo-500 focus:ring-indigo-500/30 cursor-pointer"
        />
      ),
      className: 'w-10',
      render: (user: User) => (
        <input
          type="checkbox"
          checked={selectedUserIds.has(user.id)}
          onChange={(e) => { e.stopPropagation(); toggleUser(user.id); }}
          onClick={(e) => e.stopPropagation()}
          className="w-4 h-4 rounded border-white/20 bg-white/5 text-indigo-500 focus:ring-indigo-500/30 cursor-pointer"
        />
      ),
    },
    ...baseColumns,
  ]
  : baseColumns;
```

- [ ] **Step 5: Update the floating bulk action bar to include the Reset Quota button**

Replace the existing `{federation && selectedUserIds.size > 0 && ( … )}` block (currently at lines 599-617) with:

```tsx
{/* Floating bulk action bar */}
{isAdmin && selectedUserIds.size > 0 && (
 <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-4 px-5 py-3 rounded-xl bg-[#1e1b2e] border border-indigo-500/30 shadow-lg shadow-black/40">
  <span className="text-sm text-slate-300">
   {selectedUserIds.size} user{selectedUserIds.size !== 1 ? 's' : ''} selected
  </span>
  <button
   onClick={() => setShowResetQuotaConfirm(true)}
   disabled={bulkResetQuotaMutation.isPending}
   className="px-4 py-1.5 text-sm font-medium rounded-lg bg-amber-500 text-white hover:bg-amber-400 transition-colors disabled:opacity-50"
  >
   Reset Quota ({selectedUserIds.size})
  </button>
  {federation && (
   <button
    onClick={() => { setShowTransferModal(true); setSelectedTargetBot(''); setTransferProgress(null); }}
    className="px-4 py-1.5 text-sm font-medium rounded-lg bg-indigo-500 text-white hover:bg-indigo-400 transition-colors"
   >
    Transfer to...
   </button>
  )}
  <button
   onClick={() => setSelectedUserIds(new Set())}
   className="px-3 py-1.5 text-sm text-slate-400 hover:text-slate-200 transition-colors"
  >
   Clear
  </button>
 </div>
)}
```

- [ ] **Step 6: Add the reset-quota confirmation modal**

Just before the closing `</div>` of the component's outer return wrapper (immediately after the existing federation transfer modal block — after line 695 `)}`), insert:

```tsx
{/* Bulk reset-quota confirmation modal */}
{showResetQuotaConfirm && (
 <Modal isOpen onClose={() => setShowResetQuotaConfirm(false)} title="Reset Weekly Quota">
  <div className="space-y-4">
   <p className="text-sm text-[var(--color-text-secondary)]">
    Reset the weekly quota for <strong>{selectedUserIds.size}</strong> selected user{selectedUserIds.size !== 1 ? 's' : ''}? Their weekly counter returns to 0 and a fresh 7-day window starts now.
   </p>
   <div className="flex gap-2 justify-end">
    <Button variant="secondary" onClick={() => setShowResetQuotaConfirm(false)}>Cancel</Button>
    <Button
     variant="primary"
     onClick={() => bulkResetQuotaMutation.mutate(Array.from(selectedUserIds))}
     disabled={bulkResetQuotaMutation.isPending}
    >
     {bulkResetQuotaMutation.isPending ? 'Resetting...' : 'Reset Quota'}
    </Button>
   </div>
  </div>
 </Modal>
)}
```

- [ ] **Step 7: Verify the dashboard type-checks and lints**

```bash
cd dashboard && npx tsc --noEmit -p tsconfig.app.json
```

Expected: no new errors.

- [ ] **Step 8: Manually verify in the browser**

Start the dashboard dev server if not already running: `npm run dev:dashboard`

In the browser:
1. Log in as an admin → navigate to Users → All Users tab.
2. Confirm a checkbox column appears as the first column (visible even when no federation exists).
3. Select 2-3 users via the row checkboxes.
4. Confirm the floating action bar appears at the bottom showing "Reset Quota (N)" and "Clear".
5. Click "Reset Quota (N)" → modal appears.
6. Click "Reset Quota" in the modal.
7. Confirm: success alert shows the count, the modal closes, the selection clears, the table refreshes, and the affected users' "Weekly Media" column shows 0.
8. Log in as a non-admin (mod or user) → confirm the checkbox column is hidden and no bulk bar appears.

- [ ] **Step 9: Commit**

```bash
git add dashboard/src/pages/users/ActiveUsersTab.tsx
git commit -m "Add bulk weekly-quota reset to active users tab"
```

---

## Task 5: Frontend — "Reset All Weekly Quotas" maintenance card on Settings page

**Files:**
- Modify: `dashboard/src/pages/SettingsPage.tsx`

The existing SettingsPage is structured around editable settings categories. The cleanest place for a one-shot maintenance action is a dedicated `Card` rendered below the category settings grid (i.e. after the closing `</div>` of the settings content area at line 332), above the outer wrapper close. This keeps it visible on every settings view and visually separated from per-key editors.

- [ ] **Step 1: Add the API client import**

`useState`, `useMutation`, and `useQueryClient` are already imported on lines 1-2 of `dashboard/src/pages/SettingsPage.tsx` — no changes needed there.

Add a new import at the end of the existing import block (just below `import { PageHeader, Card, Button } from '../components/ui';` on line 14):

```ts
import { resetAllQuotas } from '../api/userApi';
```

- [ ] **Step 2: Add maintenance state and mutation**

Inside the `SettingsPage` component, after the existing mutations (e.g. after the `refreshMutation` declaration — find by searching for `refreshMutation` in the file), add:

```ts
const [showResetAllConfirm, setShowResetAllConfirm] = useState(false);
const [resetAllConfirmText, setResetAllConfirmText] = useState('');

const resetAllQuotasMutation = useMutation({
  mutationFn: () => resetAllQuotas(),
  onSuccess: (result) => {
    setShowResetAllConfirm(false);
    setResetAllConfirmText('');
    alert(`Weekly quota reset for ${result.count} user${result.count !== 1 ? 's' : ''}.`);
  },
  onError: (error: Error) => {
    alert(`Failed to reset all quotas: ${error.message}`);
  },
});
```

- [ ] **Step 3: Add the maintenance Card at the bottom of the page**

Just before the final closing `</div>` of the outermost wrapper (currently `</div>` on line 333 followed by `</div>` and `);`), insert a new sibling Card. Locate the line `{/* Settings Content */}` block ending around line 332 (`</div>` closing the content `<div>`), then insert *after* the `</div>` on line 332 but *before* the closing `</div>` on line 333:

```tsx
{/* Maintenance */}
<Card padding="lg" className="border-red-500/20 bg-red-500/[0.02]">
 <div className="space-y-3">
  <div>
   <h3 className="text-[16px] font-semibold text-[var(--color-text-primary)]">Maintenance</h3>
   <p className="text-[13px] text-[var(--color-text-secondary)] mt-1">
    One-shot recovery actions. Use after extended downtime to prevent the daily quota-enforcement job from auto-banning active users.
   </p>
  </div>
  <Button
   variant="danger"
   onClick={() => setShowResetAllConfirm(true)}
   disabled={resetAllQuotasMutation.isPending}
  >
   Reset All Weekly Quotas
  </Button>
 </div>
</Card>
```

If `Button` does not have a `variant="danger"` (check the import at the top of the file — `Button` from `'../components/ui'`), inspect [`dashboard/src/components/ui/Button.tsx`](../../../dashboard/src/components/ui/Button.tsx) to find the supported variant names. Use whichever red/destructive variant exists; if none, use `variant="primary"` and add `className="!bg-red-500 hover:!bg-red-600"`.

- [ ] **Step 4: Add the typed-confirmation modal**

Just before the very last `</div>` and `);` of the component (after the maintenance Card you just added), insert:

```tsx
{showResetAllConfirm && (
 <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
  <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
   <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
    Reset All Weekly Quotas
   </h3>
   <p className="text-[var(--color-text-secondary)] mb-3">
    This resets the weekly media counter and the 7-day window for <strong>every non-banned user</strong>.
    Use this after the bot has been offline long enough that the daily enforcement job would otherwise ban
    active users. This action cannot be undone.
   </p>
   <p className="text-[13px] text-[var(--color-text-secondary)] mb-2">
    Type <code className="px-1 py-0.5 bg-[var(--color-surface-tertiary)] rounded">RESET ALL</code> to confirm:
   </p>
   <input
    type="text"
    value={resetAllConfirmText}
    onChange={(e) => setResetAllConfirmText(e.target.value)}
    className="w-full px-3 py-2 mb-4 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-red-500/50 text-white outline-none"
    placeholder="RESET ALL"
   />
   <div className="flex justify-end gap-3">
    <button
     onClick={() => { setShowResetAllConfirm(false); setResetAllConfirmText(''); }}
     className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
    >
     Cancel
    </button>
    <button
     onClick={() => resetAllQuotasMutation.mutate()}
     disabled={resetAllConfirmText !== 'RESET ALL' || resetAllQuotasMutation.isPending}
     className="px-4 py-2 text-[14px] font-medium bg-red-500 text-white rounded-xl hover:bg-red-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
    >
     {resetAllQuotasMutation.isPending ? 'Resetting...' : 'Reset All Quotas'}
    </button>
   </div>
  </div>
 </div>
)}
```

- [ ] **Step 5: Verify the dashboard type-checks**

```bash
cd dashboard && npx tsc --noEmit -p tsconfig.app.json
```

Expected: no new errors.

- [ ] **Step 6: Manually verify in the browser**

1. As an admin, navigate to Settings.
2. Scroll to the bottom — confirm the "Maintenance" card appears with a "Reset All Weekly Quotas" button.
3. Click the button → modal opens.
4. Confirm the "Reset All Quotas" button is disabled until you type `RESET ALL` exactly.
5. Type `RESET ALL` → button enables.
6. Click "Reset All Quotas" → confirm success alert with count.
7. Verify in DB that all non-banned users now have `weekly_media_count = 0` and a recent `weekly_period_start`:

   ```bash
   psql "$DATABASE_URL" -c "SELECT banned, COUNT(*) FILTER (WHERE weekly_media_count = 0) AS zeroed, COUNT(*) AS total FROM users GROUP BY banned;"
   ```

   For `banned = false`, zeroed should equal total. For `banned = true`, no change.
8. Log in as a non-admin → confirm Settings page is unreachable (existing `Navigate to="/dashboard"` guard at line 150 already handles this).

- [ ] **Step 7: Commit**

```bash
git add dashboard/src/pages/SettingsPage.tsx
git commit -m "Add reset-all-weekly-quotas maintenance action to settings"
```

---

## Task 6: Version bump

**Files:**
- Modify: `package.json`

Per `CLAUDE.md`: "Whenever any fix or update to the code is made, the version number in `package.json` must be bumped accordingly … Minor version (x.1.x): New features that are backwards compatible." This adds new endpoints + UI; minor bump is correct.

- [ ] **Step 1: Bump the version**

Open [`package.json`](../../../package.json). Change line 3 from:

```json
  "version": "3.17.2",
```

to:

```json
  "version": "3.18.0",
```

- [ ] **Step 2: Commit**

```bash
git add package.json
git commit -m "Bump version to 3.18.0 for bulk quota reset feature"
```

---

## Final Verification Checklist

Run these to confirm the full feature works end-to-end before considering the plan complete:

- [ ] `npm run lint` — no new errors introduced
- [ ] `npx tsc --noEmit -p tsconfig.json` — backend type-checks cleanly
- [ ] `cd dashboard && npx tsc --noEmit -p tsconfig.app.json` — frontend type-checks cleanly
- [ ] As an admin: bulk-select users → "Reset Quota" → DB shows reset
- [ ] As an admin: Settings → "Reset All Weekly Quotas" with typed confirmation → DB shows all non-banned users reset, banned users untouched
- [ ] As a non-admin (mod / user): checkbox column hidden on users list, Settings page redirects to dashboard
- [ ] Existing single-user reset on UserDetailPage still works (regression check)
