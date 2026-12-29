# Invite System Restructure — Design

**Date:** 2026-05-06
**Status:** Draft, pending implementation plan
**Scope:** Bot + Dashboard (single-bot; cross-bot deferred)

## Problem

The invite-only join system depends on `ADMIN_GROUP_CHAT_ID` for the approval workflow. When unset:
- Member `/invite` submissions silently land in `pending_review` with no admin notification path.
- No bot command exists to list or act on the queue.
- The dashboard has no invitation management surface.

Effectively, the lobby cannot run in invite-only mode without a Telegram admin group.

## Goals

1. Make invite-only mode fully functional without an admin group.
2. Allow admins to mint invite links directly from the dashboard (no self-recommendation dance).
3. Surface invitation management in both the bot (mods on the go) and the dashboard (full management).
4. Preserve the existing recommendation-with-strikes accountability model.
5. Ship without database migrations — the existing schema supports all of this.

## Non-Goals

- Cross-bot invite sharing.
- Email or SMS invitations (Telegram only).
- Invite link previews / branded landing pages.
- Auto-approval based on user reputation thresholds.

## Design Decisions

| Decision | Choice | Rationale |
|---|---|---|
| Member-recommendation vs admin-direct | **Both flows** | Members preserve community vouching; admins get friction-free creation. |
| Admin-direct accountability | **Strikes apply** (admin's `user_id` as `recommender_user_id`) | No schema change; admins remain accountable in audit. |
| Notification when admin group is unset | **Pull-only** (`/invites` command + dashboard page) | Avoids noisy fan-out DMs to every admin/mod. |
| Bot admin UI shape | **Single `/invites` command, paginated list with inline buttons** | Keeps bot UI tight; dashboard owns rich management. |
| Admin-direct creation surface | **Dashboard only** | Dashboard already supports copy buttons / QR; bot UX is clunky for this. |
| Dashboard → bot DM mechanism | **Direct Telegram HTTP API** using bot token from DB | Same pattern already used in [telegramValidationService.ts](dashboard/server/services/telegramValidationService.ts) and [botProfileService.ts](dashboard/server/services/botProfileService.ts); no new bridge infrastructure. |

## Architecture

```
[Member]              [Admin]                    [Invitee]
   │                     │                          │
   │ /invite             │ Dashboard "Create"       │ /start invite_<code>
   ▼                     ▼                          ▼
┌──────────────────────────────────────────────────────┐
│             invitations table (existing)             │
│   status: pending_review → approved → used           │
└──────────────────────────────────────────────────────┘
   ▲                     ▲                          ▲
   │ /invites (mods)     │ Invitations page         │ recommender DM
   │ list + approve      │ list/create/revoke       │ delivers link
```

**Notification fan-out** when a member submits a recommendation:
1. If `ADMIN_GROUP_CHAT_ID` is set → post to admin group (existing path, untouched).
2. **Always** record in DB so `/invites` and the dashboard page can show it.
3. No DM-to-each-admin push; admins pull via `/invites` or dashboard.

This keeps existing deployments working unchanged, fixes the silent-failure case, and adds two new entry points.

## Data Model

**No schema changes.** The existing `invitations` and `invitation_strikes` tables ([087_add_invite_system.sql](db/migrations/087_add_invite_system.sql)) and settings ([088_add_invite_settings.sql](db/migrations/088_add_invite_settings.sql)) cover everything.

Admin-direct invites use the admin's own `user_id` for `recommender_user_id` and start at status `approved` (skipping `pending_review`).

## Bot Changes

### 1. New `/invites` command

**Location:** New file `src/bot/handlers/moderation/admin/invitesCommand.ts`, imported and registered in [src/bot/handlers/moderation/admin/index.ts](src/bot/handlers/moderation/admin/index.ts) alongside the other admin command composers.

**Behavior:**
- Mods/admins only — reuse `hasModerationPermission` from [callbacks shared helpers](src/bot/handlers/callbacks/shared/helpers.ts).
- Calls `getAllPendingReviewInvitations()` (already exists in [invitationService.ts](src/bot/services/invitationService.ts)).
- Renders one row per pending invitation: rank emoji + recommender alias, reason (truncated to 40 chars), age (e.g. "2h ago"), inline `✅ Approve` / `❌ Reject` buttons reusing existing callback ids.
- Pagination: 5 rows per page with Prev/Next inline buttons. Callback id `invites_page:<n>`.
- Empty state: "✨ No pending invitations."

### 2. Reuse existing approve/reject callbacks

**Location:** [src/bot/handlers/callbacks/admin/inviteCallbacks.ts](src/bot/handlers/callbacks/admin/inviteCallbacks.ts).

**Change:** When the originating message is the `/invites` list (detect via reply markup or a callback-id suffix `_list:<id>`), edit *that* message to remove the row instead of editing an admin-group post. The DM to the recommender path is unchanged.

### 3. Fix `/invite` silent failure when admin group is unset

**Location:** [src/bot/handlers/commands/socialCommands.ts:380-383](src/bot/handlers/commands/socialCommands.ts#L380-L383).

**Change:** When `adminGroupChatId` is not set:
- User-facing reply changes to: "✅ Your recommendation has been submitted. An admin will review it shortly."
- Drop `logger.warn` to `logger.info` — it's no longer an error condition.

## Dashboard Backend Changes

### New file: `dashboard/server/services/botMessenger.ts`

Tiny helper wrapping the direct Telegram API call:

```ts
sendBotMessage(botId: string, telegramId: number, text: string, options?: { parse_mode?: string }): Promise<{ ok: boolean; error?: string }>
```

Pulls the bot token from the existing bot record, calls `https://api.telegram.org/bot<token>/sendMessage` with a 10s timeout, returns `{ ok: false, error }` on failure rather than throwing.

### New file: `dashboard/server/routes/bots/invitationRoutes.ts`

Mounted under `/api/bots/:botId/invitations`. All endpoints require admin auth (existing middleware).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | List invitations. Query params: `status`, `recommender_id`, `page`, `limit`. Joins recommender alias/rank and (if used) invitee alias. |
| `GET` | `/stats` | Counts by status + top inviters + recent strike activity, for summary cards. |
| `POST` | `/` | Admin-direct creation. Body `{ reason?: string, expiry_hours?: number }`. Sets `recommender_user_id = admin's user_id`, status `approved`. Returns full link. |
| `POST` | `/:id/approve` | Approves `pending_review` row via `approveInvitation()`. Calls `sendBotMessage` to DM the recommender with the link. Returns `{ approved, recommenderNotified, link, error? }`. |
| `POST` | `/:id/reject` | Rejects `pending_review` row via `rejectInvitation()`. |
| `POST` | `/:id/revoke` | Marks `approved` row as `cancelled`. New service function (see below). |
| `GET` | `/strikes/:userId` | Strike history for an inviter (used by user detail page). |
| `POST` | `/strikes/:userId/reset` | Calls existing `resetStrikes()`. |

### New service function

`revokeInvitation(invitationId: number, reviewerUserId: number)` in [invitationService.ts](src/bot/services/invitationService.ts):

```sql
UPDATE invitations
SET status = 'cancelled', reviewed_by_user_id = $2, updated_at = NOW()
WHERE id = $1 AND status = 'approved'
RETURNING *
```

Idempotent; returns null for already-used/expired/already-cancelled rows.

## Dashboard Frontend Changes

### New page: `dashboard/src/pages/InvitationsPage.tsx`

Registered in router; sidebar link under the moderation cluster.

**Layout:**
1. **Summary cards row:** Pending Review · Active Links · Used · Expired · Strikes Issued — clickable to filter table.
2. **Action bar:** `[+ Create Direct Invite]` opens a modal: optional reason, optional expiry hours (default from settings). Submit returns link with copy button and code displayed prominently.
3. **Filter bar:** status dropdown, recommender autocomplete by alias, date range.
4. **Invitations table:** Recommender (rank+alias, links to user detail), Reason, Status badge, Code (copyable), Expires, Used by, Created, **Actions** column.
   - Pending row actions: `Approve`, `Reject`.
   - Approved-unused row action: `Revoke`.
   - Used row action: `View` (links to invitee user detail).
5. **Pagination** at 25 per page.

**Approve UX:** Optimistic update; on success toast "Approved — link DM'd to recommender" or, if `recommenderNotified: false`, "Approved, but couldn't reach recommender — share this link manually" with link inline.

### Enhancement: User detail page

Existing [UserDetailPage.tsx](dashboard/src/pages/UserDetailPage.tsx) gets a new "Invites" tab:
- Invitations they've issued (status, used-by, created).
- Who invited them (link to inviter's user detail).
- Strike count + threshold.
- `Reset Strikes` button (admin-only).

## Error Handling

**Concurrency races** (admin group + dashboard both click approve): Existing optimistic locking handles it. Loser gets HTTP 409 with `"Already processed"` from the dashboard route, and the existing callback handler returns `"Already processed or not found"` to the bot user.

**Bot down when dashboard approves:** Approval still succeeds (DB row updated). API response includes `{ approved: true, recommenderNotified: false, error: "<reason>" }`. Frontend shows warning toast with link inline so admin can forward manually.

**Telegram API rate limits:** `sendBotMessage` returns `{ ok: false, error: "rate_limited" }` on 429; surfaced same as bot-down case.

**Revoke after consumption:** No-op (idempotent). Already-used invitations cannot be revoked.

**Admin self-approves own recommendation:** Allowed at all surfaces. Audit log records reviewer = recommender.

## Backwards Compatibility

- Existing admin-group flow works unchanged — `/invite` still posts notifications when `ADMIN_GROUP_CHAT_ID` is set.
- All callback ids preserved (`invite_approve:<id>`, `invite_reject:<id>`).
- No schema migration; rollback is removing the new code only.

## Testing

No automated test framework per [CLAUDE.md](CLAUDE.md). Manual verification:

1. Member `/invite` with admin group **set** → group notification posts, approve works (regression).
2. Member `/invite` with admin group **unset** → user sees "will be reviewed" message, no warning logged.
3. Mod runs `/invites` → list renders, pagination works, approve removes row from list.
4. Dashboard `+ Create Direct Invite` → returns link with status `approved`, no recommender DM fired.
5. Dashboard approves pending → recommender receives DM with link, row updates.
6. Dashboard approves while bot is unreachable → row updates, frontend shows warning + link.
7. Race: admin group user and dashboard admin both click approve → one wins, the other gets `409` / "Already processed."
8. Revoke approved-unused link, then invitee tries `/start invite_<code>` → "no longer valid."
9. Strike threshold reached via dashboard reset path → `invite_banned` flips back to false.

## Open Questions

None remaining. All scope decisions captured in the table above.

## Migration / Rollout

1. Land bot changes (`/invites` command, fixed silent-failure path).
2. Land dashboard backend (routes + `botMessenger`).
3. Land dashboard frontend (page + user-detail tab).
4. Cron for `expireOverdueInvitations()` is already wired in [src/bot/jobs/scheduledJobs.ts:26](src/bot/jobs/scheduledJobs.ts#L26) — no action needed.
5. Bump version per [CLAUDE.md](CLAUDE.md) versioning policy (likely minor: `3.19.0` — new feature, backwards compatible).
