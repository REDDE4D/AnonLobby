# Bulk Quota Reset

## Problem

The dashboard currently resets only one user's weekly quota at a time (`POST /api/users/:id/reset-quota`). Two situations make this painful:

1. **Routine multi-user housekeeping** — admins occasionally need to clear the weekly counter for several specific users (e.g. forgiving a small group). Today this means clicking each user individually.
2. **Post-downtime recovery** — when the bot is offline for several weeks, every active user's `weekly_period_start` becomes stale. The moment the bot restarts, the daily quota-enforcement job (midnight cron in [quotaJobs.ts](src/bot/jobs/quotaJobs.ts)) bans everyone whose weekly count is below the requirement. The admin needs a way to clear the slate for everyone before that job runs.

## Solution Overview

Add two bulk operations, scoped narrowly to weekly quota only (matches the existing single-user reset semantics):

- **Selection-based bulk reset** — checkboxes on the Users list, plus a "Reset Quota (N)" action.
- **Reset all weekly quotas** — a single maintenance button in Settings, intended for post-downtime recovery.

Both reuse the same SQL the single-user reset already runs:

```sql
UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE …
```

## Backend

### New endpoints (in [src/api/routes/users/userActionsRoutes.ts](src/api/routes/users/userActionsRoutes.ts))

#### 1. `POST /api/users/bulk/reset-quota`

- **Auth:** `requireAdmin`
- **Body:** `{ ids: number[] }`
- **Validation:**
  - `ids` must be a non-empty array of positive integers.
  - Cap at 500 ids per request (return 400 if exceeded). Keeps payloads bounded; selection-based UI will not exceed a screenful in practice.
- **SQL:** `UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE id = ANY($1::int[])`
- **Response:** `{ success: true, count: <rows affected> }`
- **Audit log:** action type `quota_bulk_reset`, payload `{ adminTelegramId, userIds, count }`.

#### 2. `POST /api/users/reset-all-quotas`

- **Auth:** `requireAdmin`
- **Body:** none (or empty object)
- **SQL:** `UPDATE users SET weekly_media_count = 0, weekly_period_start = NOW() WHERE banned = false`
  - Skipping banned users avoids touching rows whose ban is unrelated to quota; resetting their counter is meaningless work.
  - Whitelisted users are written through too — harmless since the quota job already skips them.
- **Response:** `{ success: true, count: <rows affected> }`
- **Audit log:** action type `quota_reset_all`, payload `{ adminTelegramId, count }`.

Both endpoints reuse the existing `query()` helper. No transaction needed — each is a single UPDATE.

### Audit log entries

Add the two new action types alongside existing entries in [src/utils/auditLog.ts](src/utils/auditLog.ts). Notify the admin group with a short message ("Admin X reset weekly quota for N users" / "Admin X reset weekly quota for ALL N users").

## Frontend

### 1. Selection-based bulk reset on the active users list

Mirror the pattern already used in [dashboard/src/pages/users/InactiveUsersTab.tsx](dashboard/src/pages/users/InactiveUsersTab.tsx):

- Add a per-row checkbox column to the active users table on `UsersPage`.
- Header checkbox toggles "select all on current page" (not all pages — matches inactive tab).
- A floating action bar appears when ≥1 row is selected, containing a "Reset Quota (N)" button (admin-only via existing permission guards).
- Clicking opens a confirmation modal: "Reset weekly quota for N users? Their counters return to 0 and a fresh 7-day window starts now."
- On confirm, call new `bulkResetQuota(ids)` helper in [dashboard/src/api/userApi.ts](dashboard/src/api/userApi.ts) which POSTs to `/users/bulk/reset-quota`.
- React Query mutation invalidates the users list cache on success and shows a toast with the count.

### 2. "Reset All Weekly Quotas" maintenance button

In the Settings page, add a new "Maintenance" section (or extend the closest existing one if a similar grouping already exists — implementer's call when looking at the page).

- Section contains one button: "Reset All Weekly Quotas" (red-outlined / danger style).
- Click opens a confirmation modal with explicit warning text:
  > "This resets the weekly media counter and 7-day window for every non-banned user. Use this after the bot has been offline long enough that the daily enforcement job would otherwise ban active users. This action cannot be undone."
- Modal requires a typed confirmation (e.g. typing `RESET ALL` to enable the confirm button) because the blast radius is the entire user base. Mirror whatever confirmation pattern Settings already uses for destructive actions if one exists; otherwise the typed confirmation.
- On confirm, call new `resetAllQuotas()` helper in `userApi.ts`.
- Toast on success showing the count of users affected.

### API client additions

In [dashboard/src/api/userApi.ts](dashboard/src/api/userApi.ts):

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

## Out of Scope

- **Auto-detection of long downtime on bot startup** — could automatically reset weekly counters when the bot detects it's been offline > N days. Deferred: manual button is safer (admin chooses when), and the use case is rare enough not to justify the added behavior.
- **Resetting initial onboarding quota** — only weekly is in scope, matching the existing single-user reset.
- **Bulk reset filtered by criteria** — e.g. "reset all users below quota threshold". Not requested; selection + reset-all cover the stated needs.

## Testing Notes

No automated test suite exists in this repo. Manual verification:

1. Single-user reset still works (regression check on `POST /api/users/:id/reset-quota`).
2. Bulk reset with 1, 2, and ~500 ids — confirm SQL UPDATE affects exactly those users and audit log shows the entry.
3. Reset-all — confirm `banned = true` users are untouched; all other rows have `weekly_media_count = 0` and a fresh `weekly_period_start`.
4. Frontend: confirm checkbox, action bar, modals, and toasts behave like the inactive-users tab pattern. Verify admin-only gating prevents non-admins from seeing the buttons.

## Version Bump

Per repo convention in [CLAUDE.md](CLAUDE.md), bump `package.json` minor version (new feature, backwards compatible).
