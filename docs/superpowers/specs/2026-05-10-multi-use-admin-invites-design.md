# Multi-use admin invite links

**Date:** 2026-05-10
**Status:** Approved (brainstorming)

## Goal

Let admins mint invite links that can be claimed by more than one new user. The existing `/recommend` → admin-approve flow stays single-use; only invites *created directly by an admin* (bot command or dashboard) can have `max_uses > 1`. There is no upper cap on the count.

## Non-goals

- No change to the `/recommend` flow or to mod/non-admin permissions.
- No change to `max_pending_invites` semantics.
- No bulk-invalidation of an admin's outstanding links when they are demoted (same behavior as today).
- No retroactive backfill of multi-use rows; all pre-migration rows behave as `max_uses = 1`.

## Database

New migration `db/migrations/133_multi_use_invitations.sql`:

```sql
ALTER TABLE invitations
  ADD COLUMN max_uses   INTEGER NOT NULL DEFAULT 1 CHECK (max_uses   >= 1),
  ADD COLUMN uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0);

CREATE TABLE IF NOT EXISTS invitation_uses (
  id              SERIAL PRIMARY KEY,
  invitation_id   INTEGER NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  used_by_user_id INTEGER NOT NULL REFERENCES users(id)       ON DELETE CASCADE,
  used_at         TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  UNIQUE (invitation_id, used_by_user_id)
);
CREATE INDEX IF NOT EXISTS idx_invitation_uses_invitation ON invitation_uses(invitation_id);
CREATE INDEX IF NOT EXISTS idx_invitation_uses_user       ON invitation_uses(used_by_user_id);
```

The existing `invitations.used_by_user_id` and `invitations.used_at` columns are retained and continue to point at the **first** joiner. They are kept populated for back-compat with the dashboard list view, the `getInvitationForUser`/`getUsersInvitedBy` queries, and any external consumers. All joiners are recorded in `invitation_uses`; that table is the source of truth for the strike join.

## Consumption logic — `consumeInviteCode`

Replace the current single-statement UPDATE-to-`used` with a transaction (`withTransaction` from `src/db/transactions.ts`):

1. `SELECT * FROM invitations WHERE invite_code = $1 FOR UPDATE`. Reject with the existing error strings if missing, expired, cancelled, or rejected. Reject as `exhausted` (new error string: "This invite link has reached its usage limit.") if `uses_count >= max_uses`.
2. Reject as `already_claimed_by_you` (new error string: "You have already used this invite link.") if a row exists in `invitation_uses` for this `(invitation_id, used_by_user_id)`. This makes the call idempotent on retries.
3. `INSERT INTO invitation_uses (invitation_id, used_by_user_id) VALUES (...)`.
4. `UPDATE invitations SET uses_count = uses_count + 1, updated_at = NOW(), used_by_user_id = COALESCE(used_by_user_id, $newUser), used_at = COALESCE(used_at, NOW()), status = CASE WHEN uses_count + 1 >= max_uses THEN 'used' ELSE status END WHERE id = $invitationId`.
5. `UPDATE users SET invited_by_user_id = $recommenderUserId WHERE id = $newUserId` (unchanged behavior; only the first invite a user accepts wins via existing semantics — keep the same overwrite behavior we have today, since the existing function already does an unconditional UPDATE).

Return shape stays `{ success, invitation, error }`. The returned `invitation` reflects the post-update row (so callers see the updated `uses_count` / `status`).

## Strike lookup — `checkAndIssueStrike`

Replace the join on `invitations.used_by_user_id`:

```sql
SELECT i.*
FROM invitations i
JOIN invitation_uses u ON u.invitation_id = i.id
WHERE i.recommender_user_id = $1
  AND u.used_by_user_id    = $2
LIMIT 1
```

This continues to find the linking invitation for both single-use (legacy) and multi-use rows. Strike accounting is unchanged: one strike per warning, attributed to the inviter.

## New bot command — `/createinvite`

File: `src/bot/handlers/moderation/admin/createInviteCommand.ts` (registered through `src/bot/handlers/moderation/admin/index.ts`).

Syntax: `/createinvite [count] [reason...]`

- Admin-only. Use the existing admin-role check pattern from other admin commands in `src/bot/handlers/moderation/admin/`. Mods get the standard "restricted to admins" reply.
- Defaults: `count = 1`, `reason = null`. Parse `count` as the first whitespace-separated token if it's a positive integer; otherwise treat the whole tail as `reason`.
- Validation: `count >= 1`; reject with a short error message if non-integer or `< 1`.
- Bypasses `canUserInvite` (admin override). Justification: admins are minting links on behalf of the lobby, not as personal recommendations. Document this with a one-line comment in the handler.
- Inserts directly with `status='approved'`, `recommender_user_id = adminDbUserId`, `reviewed_by_user_id = adminDbUserId`, `reviewed_at = NOW()`, `max_uses = count`, `expires_at = NOW() + invite_link_expiry_hours`.
- Replies in the admin's chat (HTML) with the deep link plus a one-liner: `<count> use(s) · expires <localized timestamp>`.
- Logs via `logger.info` with `{ invitationId, adminUserId, maxUses }`.

This handler does **not** go through `createInvitation` in `invitationService.ts`, because that function is hard-coded to `pending_review` and runs `canUserInvite`. A new `createAdminInvitation(adminUserId, reason, maxUses)` helper is added to `invitationService.ts` for the bot command path. The dashboard route runs against the bot's DB via its own per-request pool (see `getBotPool` in `invitationRoutes.ts`) and cannot import the bot's services in-process — it keeps its own raw SQL INSERT and just adds the `max_uses` column to it. Both code paths must produce identical row shapes; that contract is enforced by the test suite, not by code sharing.

## Dashboard

### API change

`POST /:id/invitations` in `dashboard/server/routes/bots/invitationRoutes.ts`:

- Accept `max_uses` in the body. Parse as integer; default `1`; min `1`. Reject with `400 invalid_max_uses` for non-integer or `< 1`.
- Add `max_uses` to the INSERT alongside the existing fields.
- Response shape unchanged; `invitation.max_uses` flows naturally through the `RETURNING *`.

The existing `requirePermission('moderation.actions')` check is the right gate — same gate the dashboard uses for the single-use case. No new permission needed.

### List view (`GET /:id/invitations`)

The existing `SELECT i.*, ...` already returns the new columns. No code change needed; the React side picks them up via the `Invitation` type extension below.

### UI — `dashboard/src/pages/InvitationsPage.tsx`

- "Create Invitation" modal gains a numeric input labelled "Allowed uses" (default `1`, min `1`, no max).
- Invitations list cell that currently shows the status now shows `<uses_count> / <max_uses>` when `max_uses > 1`, alongside the status badge.
- TypeScript: extend the `Invitation` interface (wherever it's defined under `dashboard/src/types/` or inline in `InvitationsPage.tsx`) with `max_uses: number; uses_count: number`.

## Recommender-facing copy changes

`src/bot/handlers/callbacks/admin/inviteCallbacks.ts` — both the regular and the list-context approval handlers DM the recommender with `"⚠️ This link can only be used once."`. That copy is unchanged because that flow remains single-use. **The new bot command and the dashboard's POST flow** use the alternate copy:

- `max_uses === 1` → existing single-use copy.
- `max_uses > 1` → `⚠️ This link can be used by up to <N> people.`

The dashboard's `POST /:id/invitations` already DMs nobody (it's an admin-direct create); the link is shown back in the dashboard UI. So the only place that needs the conditional copy is the new bot command's reply to the admin.

## TypeScript types

`src/types/database.ts` — extend the `Invitation` interface with `max_uses: number; uses_count: number;` and add a new `InvitationUse` interface for the child table.

## Tests

Add to whichever test file(s) already cover invitation flows under `tests/` (or create a focused new file if there are none — check at implementation time):

- `consumeInviteCode`:
  - first use of a `max_uses=3` link → row stays `approved`, `uses_count=1`, child row inserted, `users.invited_by_user_id` set.
  - third use of a `max_uses=3` link → row flips to `used`, `uses_count=3`.
  - fourth use of an exhausted link → returns `{ success: false, error: "...usage limit." }`.
  - same user replaying an already-claimed link → returns `{ success: false, error: "...already used..." }`, no duplicate child row.
- `checkAndIssueStrike`:
  - 2nd warning on joiner #2 of a `max_uses=5` link → strike fires, attributes to the inviter, increments inviter strike count.
- Dashboard route `POST /:id/invitations`:
  - `max_uses=5` → row inserted with that value, response contains `max_uses: 5`.
  - omitted `max_uses` → defaults to `1` (back-compat with existing dashboard).
  - `max_uses=0` or `"abc"` → 400.

Per the project's "no lint gate" memory and the absence of supertest, dashboard route tests should follow the existing testable-handler pattern (`handleX(req, res)` extracted, mocked req/res).

## Open questions

None. All design decisions resolved during brainstorming:

- Count entry point: admin-direct only (bot command + dashboard); recommend flow untouched.
- Cap: none.
- Strike behavior: per-joiner, unchanged accounting.
- Pending-invite quota: admin-direct creates bypass `max_pending_invites`.
