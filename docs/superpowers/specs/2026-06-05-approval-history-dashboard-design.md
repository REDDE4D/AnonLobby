# Approval History (Dashboard) — Design

**Date:** 2026-06-05
**Status:** Approved (design), pending implementation plan
**Scope:** Dashboard-only feature. No changes to the Telegram bot user experience beyond writing two new columns at reject time.

## Problem

When an applicant's onboarding submission is approved or rejected, the bot keeps the underlying data, but there is no way to look it up afterward. The concrete need: **a second admin wants to verify that a past rejection (or approval) was justified** by inspecting the media the applicant originally submitted, plus the decision metadata (who decided, when, and why).

### Why the data exists (key finding)

The reject path *looks* like it hard-deletes everything (`deleteUser()` in [rejectFlow.ts](../../../src/bot/handlers/callbacks/approval/rejectFlow.ts)), but `deleteUser()` is actually a **soft archive** ([userCrud.ts:609](../../../src/bot/services/user/userCrud.ts#L609)): it sets `is_archived = TRUE` and snapshots the user into `archived_users`. The `users` row is **not** deleted, so the `ON DELETE CASCADE` foreign keys never fire. Therefore, after both approve and reject:

- The `pending_approvals` row survives (`status = 'approved' | 'rejected'`, with `reviewed_by_admin_id` and the JSON `message_ids`).
- The submitted media survives in `messages` — on rejection it is only **soft-deleted** (`is_deleted = TRUE`), so `file_data` / `file_id` persist ([mediaService.ts:394](../../../src/bot/services/mediaService.ts#L394)).
- A `user_removals` row captures the rejection reason text and the deciding admin.

The one durability caveat: media is stored as Telegram `file_id`s (not downloaded to disk), so re-displaying *very old* rejections depends on those file IDs still being valid with Telegram.

## Decisions (from brainstorming)

| Question | Decision |
|---|---|
| Entry point | **Global, searchable history log** — a new tab on the Moderation page (not per-user only). |
| Media display | **Metadata by default; media loads on-demand** when an entry is opened. |
| Scope | **Resolved approvals only** (approved + rejected). Pending stays in the existing Approvals tab. |
| Actions | All four: reverse a rejection, reverse an approval, add an audit note, ban from a rejected entry. |
| Architecture | **Approach A** — dedicated History tab + clean reason column on `pending_approvals`. |
| Rollout | **Phased.** Phase 1 = read-only searchable history + on-demand media. Phase 2 = the four actions. |
| Permissions | View history = **mod**. The four actions = **admin** only. |

## Architecture (Approach A)

Clean separation between the live **work queue** (existing Approvals tab — act on pending) and the read-only **audit log** (new History tab — review resolved). The history view never exposes bulk approve/reject/delete affordances, so historical records cannot be mutated by accident.

### 1. Data model — one migration

Add to `pending_approvals`:

- `rejection_reason_id INTEGER` — FK → `rejection_reasons(id)` `ON DELETE SET NULL`, nullable.
- `rejection_reason_text TEXT` — denormalized snapshot of the reason at reject time (preset text or custom string), nullable.

Rationale: today the reason lives only in `user_removals` keyed by `telegram_id`, which is a fragile join (and depends on which reject path ran). Snapshotting onto the approval row makes the history display reliable.

- **Set at reject time** in *both* reject code paths:
  - The Telegram callback path: [rejectFlow.ts](../../../src/bot/handlers/callbacks/approval/rejectFlow.ts) (preset, custom, and confirm handlers).
  - The dashboard API reject route: `src/api/routes/moderation/approvalRoutes.ts`.
- **Backfill** existing `status = 'rejected'` rows best-effort from the most recent matching `user_removals` row (`reason = 'rejected'`, same `telegram_id`). Old rows with no match remain null.

New table (Phase 2):

```sql
approval_review_notes (
  id          SERIAL PRIMARY KEY,
  approval_id INTEGER NOT NULL REFERENCES pending_approvals(id) ON DELETE CASCADE,
  admin_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note        TEXT NOT NULL,
  created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_approval_review_notes_approval_id ON approval_review_notes(approval_id);
```

### 2. Backend — bot HTTP API (`src/api/routes/moderation/`)

New file `approvalHistoryRoutes.ts`, mounted in `moderation/index.ts`. Route handlers are extracted as plain `handleX(req, res)` functions and unit-tested with mocked req/res (the repo has no supertest).

**Phase 1 (read-only, `requireMod`):**

- `GET /api/moderation/approval-history`
  - Query params: `status` (`approved` | `rejected` | `all` → all = resolved only, the default), `q` (search by alias / Telegram ID / user ID), `limit`, `offset`.
  - Joins: `pending_approvals pa LEFT JOIN users u ON u.id = pa.user_id LEFT JOIN users r ON r.id = pa.reviewed_by_admin_id`.
  - Filters `pa.status IN ('approved','rejected')`.
  - Returns metadata only (no media fetch): approval id, user_id, telegram_id, alias, status, approval_mode, introduction_text, media count (`message_ids` length), `created_at` (submitted), `updated_at` (decided), reviewer alias, `rejection_reason_text`, `is_archived`, and (Phase 2) `note_count`.
  - Ordered by `created_at DESC`; paginated. Existing `idx_pending_approvals_status` and `created_at` indexes cover this.
- **Media on-demand reuses the existing** `GET /api/moderation/approvals/:id/media` ([mediaRoutes.ts:358](../../../src/api/routes/moderation/mediaRoutes.ts#L358)) — already works for any approval ID including soft-deleted media. No new media endpoint.

**Phase 2 (actions, `requireAdmin`):**

- `POST /api/moderation/approvals/:id/reverse-rejection`
  - Guard: only when `status = 'rejected'`.
  - **Blocked if the applicant has already re-applied** — i.e. there is a newer approval for the same Telegram ID, or an active (non-archived) `users` row with that Telegram ID — to prevent inconsistent state. Return a clear error in that case.
  - Otherwise: `unarchiveUser()` ([userArchiveService.ts:759](../../../src/bot/services/userArchiveService.ts#L759)) with `requireReapproval: false`, un-soft-delete the applicant's initial media, clear the cooldown `user_removals` record, flip `pending_approvals.status` to `approved` and set `reviewed_by_admin_id` to the acting admin, notify the user, emit the dashboard event, and write an audit log entry. (Original media is **not** re-relayed to the lobby.)
- `POST /api/moderation/approvals/:id/reverse-approval`
  - Guard: only when `status = 'approved'`. Routes through the existing removal/archive path and flips the status. (Overlaps with normal user moderation tools — included per explicit request.)
- `POST /api/moderation/approvals/:id/notes` (create) and read of notes for an approval → `approval_review_notes`.
- `POST /api/moderation/approvals/:id/ban` → resolve Telegram ID from the approval and reuse the existing `ban-by-identifier` service logic ([autoModRoutes.ts](../../../src/api/routes/moderation/autoModRoutes.ts)).

### 3. Frontend (`dashboard/src/`)

- New **"History" tab** on `ModerationPage.tsx` (alongside Approvals / Flags / Disputes / Actions).
- New component `ApprovalHistoryTab.tsx`: search box + status filter chips (Approved / Rejected / All) + a paginated table. Columns: status badge, alias, Telegram ID, submitted + decided timestamps, reviewer, media count, rejection reason.
- Row click → **detail drawer** that lazy-loads media via the existing media API and shows intro text + full metadata. In Phase 2 the drawer also holds the action buttons (context-aware: "Re-approve" for rejected, "Reverse approval" for approved), the notes list + add-note box, and a Ban button. Destructive actions get confirmation modals and are shown only to admins.
- `dashboard/src/api/moderationApi.ts` gains `getApprovalHistory(params)`; media reuses `getApprovalMedia()`. The dashboard proxy forwards `/api/proxy/moderation/*` automatically (existing pattern), so no per-route proxy work.

### 4. Permissions

- History view: `requireMod`.
- All four actions: `requireAdmin` (reversing decisions and banning are high-impact).

### 5. Cross-cutting concerns

- **Stale media:** when an old Telegram `file_id` no longer resolves, the drawer shows a graceful "media no longer available" state rather than erroring.
- **Verification:** confirm compilation with `npm run build` (`tsc -b` build mode), not lint (repo lint config is unreliable).
- **Versioning:** bump `package.json` (minor) per project convention.

## Out of scope

- Re-relaying an applicant's original media to the lobby when reversing a rejection.
- Per-user approval-history enrichment / archived-user browsing (the existing `ApprovalHistory.tsx` + `/users/:id/approval-history` are left as-is for now).
- Downloading historical media as ZIP (the existing approval download endpoints could be reused later, but are not part of this feature).
- Hardening against eventual hard-purge of archived users (if a purge job is later added, history for purged users would be lost — noted, not addressed here).

## Risks / open considerations

- Two reject code paths must both write the reason columns; missing one leaves null reasons going forward. The implementation plan must touch both.
- `reverse-approval` is largely redundant with existing moderation; keep its implementation thin (delegate to existing services).
- Backfill is best-effort; communicate in the UI that very old rejections may lack a stored reason.
