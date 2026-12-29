# Approval History (Dashboard) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a global, searchable, read-only "Approval History" tab to the dashboard showing resolved approvals (approved + rejected) with on-demand media and four admin actions (reverse rejection, reverse approval, audit note, ban).

**Architecture:** New bot HTTP API endpoints under `/api/moderation/` (read history + four actions), a one-file Postgres migration adding reason columns to `pending_approvals` and a new `approval_review_notes` table, and a new React tab + detail drawer in the dashboard that reuses the existing media endpoint. Backend logic lives in services with extracted route handlers unit-tested via Jest (mocked req/res — the repo has no supertest). Frontend is verified via `npm run build`.

**Tech Stack:** TypeScript, Express, `pg` (raw SQL), Jest + ts-jest, React + Vite + TanStack Query, TailwindCSS.

**Spec:** [docs/superpowers/specs/2026-06-05-approval-history-dashboard-design.md](../specs/2026-06-05-approval-history-dashboard-design.md)

---

## Permission model note (important — read before Phase 2)

The spec said "actions = admin only." The dashboard does **not** have a mod/admin role split; it uses permissions enforced at the dashboard proxy ([dashboard/server/middleware/permissions.ts](../../../dashboard/server/middleware/permissions.ts) `getProxyPermission`): any write (`POST/PUT/PATCH/DELETE`) under `/moderation` requires `moderation.actions`; reads require `moderation.view`. The bot's `requireMod`/`requireAdmin` are **bypassed** for dashboard-proxied (API-key) requests, so bot-side role gating has no effect for this feature.

**Decision used in this plan:** the four actions are gated by `moderation.actions` (the same gate the existing approve/reject/block actions already use — equally consequential), automatically via the existing proxy mapping. The frontend hides action buttons unless `hasPermission(botId, 'moderation.actions')`. **Optional tightening** (not implemented here): to restrict the destructive actions to super-admins only, add an `isSuperAdmin` check in `proxyRoutes.ts` for the specific reverse/ban paths. Confirm with the maintainer if stricter gating is wanted before Phase 2.

---

## File Structure

**Backend (bot API) — created:**
- `db/migrations/138_approval_history.sql` — reason columns on `pending_approvals` + `approval_review_notes` table + backfill.
- `src/bot/services/approvalNoteService.ts` — add/list audit notes.
- `src/api/routes/moderation/approvalHistoryRoutes.ts` — history list + reverse/note/ban handlers.
- `src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts` — handler tests.
- `tests/approvalHistoryService.test.ts` — service tests (history query, reverse-rejection guards).

**Backend (bot API) — modified:**
- `src/bot/services/approvalService.ts` — add `getApprovalHistory()`, `setApprovalRejectionReason()`, `reverseRejection()`, `reverseApproval()`.
- `src/api/routes/moderation/index.ts` — mount the new router.
- `src/api/routes/moderation/approvalRoutes.ts` — write reason columns in reject/block/bulk paths.
- `src/bot/handlers/callbacks/approval/rejectFlow.ts` — write reason columns in preset/confirm reject handlers.

**Frontend (dashboard) — created:**
- `dashboard/src/components/moderation/ApprovalHistoryTab.tsx` — the tab UI (list + filters + search + pagination + detail drawer).

**Frontend (dashboard) — modified:**
- `dashboard/src/api/moderationApi.ts` — `getApprovalHistory()` + action calls + types.
- `dashboard/src/pages/ModerationPage.tsx` — register the "History" tab.

**Other:**
- `package.json` — version bump.

---

# PHASE 1 — Read-only history + on-demand media

## Task 1: Migration — reason columns + notes table + backfill

**Files:**
- Create: `db/migrations/138_approval_history.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 138_approval_history.sql
-- Dashboard Approval History feature.
-- Adds:
--   - pending_approvals.rejection_reason_id / rejection_reason_text
--     (reliable per-approval reason snapshot; today the reason only lives in
--      user_removals keyed by telegram_id, which is a fragile join)
--   - approval_review_notes table (Phase 2 audit notes; created now to avoid a
--     second migration)
--   - best-effort backfill of rejection_reason_text for existing rejected rows

BEGIN;

-- 1. Reason columns on pending_approvals
ALTER TABLE pending_approvals
  ADD COLUMN IF NOT EXISTS rejection_reason_id INTEGER
    REFERENCES rejection_reasons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason_text TEXT;

-- 2. Audit notes table (Phase 2)
CREATE TABLE IF NOT EXISTS approval_review_notes (
  id          SERIAL PRIMARY KEY,
  approval_id INTEGER NOT NULL REFERENCES pending_approvals(id) ON DELETE CASCADE,
  admin_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note        TEXT NOT NULL,
  created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_approval_review_notes_approval_id
  ON approval_review_notes(approval_id);

-- 3. Best-effort backfill: for each rejected approval with no reason yet, copy the
-- reason_text from the most recent matching 'rejected' user_removals row for the
-- same telegram_id. Rows with no match remain NULL.
UPDATE pending_approvals pa
SET rejection_reason_text = sub.reason_text
FROM (
  SELECT DISTINCT ON (ur.telegram_id) ur.telegram_id, ur.reason_text
  FROM user_removals ur
  WHERE ur.reason = 'rejected' AND ur.reason_text IS NOT NULL
  ORDER BY ur.telegram_id, ur.removed_at DESC
) sub
JOIN users u ON u.telegram_id = sub.telegram_id
WHERE pa.user_id = u.id
  AND pa.status = 'rejected'
  AND pa.rejection_reason_text IS NULL;

COMMIT;
```

- [ ] **Step 2: Run the migration**

Run: `npm run migrate`
Expected: completes without error; logs applying `138_approval_history.sql`.

- [ ] **Step 3: Verify the schema**

Run: `psql "$DATABASE_URL" -c "\d pending_approvals" | grep rejection_reason` (or inspect via your DB tool)
Expected: `rejection_reason_id` and `rejection_reason_text` columns present; `approval_review_notes` table exists.

- [ ] **Step 4: Commit**

```bash
git add db/migrations/138_approval_history.sql
git commit -m "feat(db): migration 138 - approval history reason columns + notes table"
```

---

## Task 2: `getApprovalHistory()` service + test

**Files:**
- Modify: `src/bot/services/approvalService.ts`
- Test: `tests/approvalHistoryService.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/approvalHistoryService.test.ts
import * as db from "../src/db";
import { getApprovalHistory } from "../src/bot/services/approvalService";

jest.mock("../src/db");

describe("getApprovalHistory", () => {
  beforeEach(() => jest.clearAllMocks());

  it("queries resolved approvals with status filter and returns rows + total", async () => {
    (db.queryMany as jest.Mock).mockResolvedValue([
      { id: 5, user_id: 9, status: "rejected", alias: "bob", telegram_id: 123,
        message_ids: "[1,2,3]", rejection_reason_text: "spam", reviewer_alias: "mod1",
        note_count: "0", created_at: new Date(), updated_at: new Date(), is_archived: true },
    ]);
    (db.queryOne as jest.Mock).mockResolvedValue({ count: "1" });

    const result = await getApprovalHistory({ status: "all", limit: 25, offset: 0 });

    expect(result.total).toBe(1);
    expect(result.rows[0].mediaCount).toBe(3);
    expect(result.rows[0].alias).toBe("bob");
    // status='all' must restrict to resolved statuses, never 'pending'
    const sqlArgs = (db.queryMany as jest.Mock).mock.calls[0];
    expect(sqlArgs[1][0]).toEqual(["approved", "rejected"]);
  });

  it("filters to a single status when given", async () => {
    (db.queryMany as jest.Mock).mockResolvedValue([]);
    (db.queryOne as jest.Mock).mockResolvedValue({ count: "0" });

    await getApprovalHistory({ status: "rejected", limit: 25, offset: 0 });

    const sqlArgs = (db.queryMany as jest.Mock).mock.calls[0];
    expect(sqlArgs[1][0]).toEqual(["rejected"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest tests/approvalHistoryService.test.ts -t getApprovalHistory`
Expected: FAIL — `getApprovalHistory is not a function` / not exported.

- [ ] **Step 3: Implement `getApprovalHistory` and its row type**

Add to the bottom of `src/bot/services/approvalService.ts`:

```typescript
export interface ApprovalHistoryRow {
  id: number;
  userId: number;
  telegramId: number | null;
  alias: string | null;
  status: ApprovalStatus;
  approvalMode: string | null;
  introductionText: string | null;
  mediaCount: number;
  rejectionReasonText: string | null;
  reviewerAlias: string | null;
  isArchived: boolean;
  noteCount: number;
  createdAt: Date;
  updatedAt: Date | null;
}

export interface ApprovalHistoryQuery {
  status?: "approved" | "rejected" | "all";
  search?: string;
  limit: number;
  offset: number;
}

/**
 * List resolved approvals (approved + rejected) for the dashboard history view.
 * Never returns pending approvals. Returns rows plus the total matching count
 * (for pagination). message_ids length is computed in JS to tolerate non-JSON.
 */
export async function getApprovalHistory(
  opts: ApprovalHistoryQuery
): Promise<{ rows: ApprovalHistoryRow[]; total: number }> {
  const statuses =
    opts.status === "approved"
      ? ["approved"]
      : opts.status === "rejected"
      ? ["rejected"]
      : ["approved", "rejected"];

  const params: unknown[] = [statuses];
  let whereSearch = "";
  if (opts.search && opts.search.trim()) {
    params.push(`%${opts.search.trim()}%`);
    whereSearch = ` AND (u.alias ILIKE $${params.length} OR CAST(u.telegram_id AS TEXT) ILIKE $${params.length})`;
  }

  const countRow = await queryOne<{ count: string }>(
    `SELECT COUNT(*) AS count
       FROM pending_approvals pa
       LEFT JOIN users u ON u.id = pa.user_id
      WHERE pa.status = ANY($1::text[])${whereSearch}`,
    params
  );

  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;
  params.push(opts.limit, opts.offset);

  const rows = await queryMany<any>(
    `SELECT pa.id, pa.user_id, pa.status, pa.approval_mode, pa.introduction_text,
            pa.message_ids, pa.created_at, pa.updated_at, pa.rejection_reason_text,
            u.alias, u.telegram_id, u.is_archived,
            r.alias AS reviewer_alias,
            (SELECT COUNT(*) FROM approval_review_notes n WHERE n.approval_id = pa.id) AS note_count
       FROM pending_approvals pa
       LEFT JOIN users u ON u.id = pa.user_id
       LEFT JOIN users r ON r.id = pa.reviewed_by_admin_id
      WHERE pa.status = ANY($1::text[])${whereSearch}
      ORDER BY pa.updated_at DESC NULLS LAST, pa.created_at DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );

  const mapped: ApprovalHistoryRow[] = rows.map((row) => {
    let mediaCount = 0;
    try {
      const ids = JSON.parse(row.message_ids || "[]");
      mediaCount = Array.isArray(ids) ? ids.length : 0;
    } catch {
      mediaCount = 0;
    }
    return {
      id: row.id,
      userId: row.user_id,
      telegramId: row.telegram_id ?? null,
      alias: row.alias ?? null,
      status: row.status,
      approvalMode: row.approval_mode ?? null,
      introductionText: row.introduction_text ?? null,
      mediaCount,
      rejectionReasonText: row.rejection_reason_text ?? null,
      reviewerAlias: row.reviewer_alias ?? null,
      isArchived: !!row.is_archived,
      noteCount: parseInt(row.note_count || "0", 10),
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? null,
    };
  });

  return { rows: mapped, total: parseInt(countRow?.count || "0", 10) };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest tests/approvalHistoryService.test.ts -t getApprovalHistory`
Expected: PASS (both cases).

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/approvalService.ts tests/approvalHistoryService.test.ts
git commit -m "feat(approvals): getApprovalHistory service for resolved approvals"
```

---

## Task 3: History route handler + mount + test

**Files:**
- Create: `src/api/routes/moderation/approvalHistoryRoutes.ts`
- Modify: `src/api/routes/moderation/index.ts`
- Test: `src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts
import { handleApprovalHistory } from "../approvalHistoryRoutes";
import * as approvalService from "../../../../bot/services/approvalService";

jest.mock("../../../../bot/services/approvalService");

function mockRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("handleApprovalHistory", () => {
  beforeEach(() => jest.clearAllMocks());

  it("returns rows + pagination from the service", async () => {
    (approvalService.getApprovalHistory as jest.Mock).mockResolvedValue({
      rows: [{ id: 1, alias: "bob", status: "rejected" }],
      total: 1,
    });
    const req: any = { query: { status: "rejected", q: "bob", limit: "25", offset: "0" } };
    const res = mockRes();

    await handleApprovalHistory(req, res);

    expect(approvalService.getApprovalHistory).toHaveBeenCalledWith({
      status: "rejected",
      search: "bob",
      limit: 25,
      offset: 0,
    });
    expect(res.json).toHaveBeenCalledWith({
      approvals: [{ id: 1, alias: "bob", status: "rejected" }],
      total: 1,
      limit: 25,
      offset: 0,
    });
  });

  it("clamps limit to 100 and defaults bad params", async () => {
    (approvalService.getApprovalHistory as jest.Mock).mockResolvedValue({ rows: [], total: 0 });
    const req: any = { query: { limit: "9999", offset: "-5" } };
    const res = mockRes();

    await handleApprovalHistory(req, res);

    const callArg = (approvalService.getApprovalHistory as jest.Mock).mock.calls[0][0];
    expect(callArg.limit).toBe(100);
    expect(callArg.offset).toBe(0);
    expect(callArg.status).toBe("all");
  });

  it("returns 500 when the service throws", async () => {
    (approvalService.getApprovalHistory as jest.Mock).mockRejectedValue(new Error("db down"));
    const req: any = { query: {} };
    const res = mockRes();

    await handleApprovalHistory(req, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Failed to get approval history" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts`
Expected: FAIL — cannot find module `../approvalHistoryRoutes`.

- [ ] **Step 3: Implement the route file**

```typescript
// src/api/routes/moderation/approvalHistoryRoutes.ts
/**
 * Approval History Routes
 * Read-only history of resolved approvals + Phase 2 actions.
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { getApprovalHistory } from "../../../bot/services/approvalService";

const router = Router({ mergeParams: true });

/**
 * GET /api/moderation/approval-history
 * Query: status=approved|rejected|all, q=<search>, limit, offset
 */
export async function handleApprovalHistory(req: Request, res: Response): Promise<void> {
  try {
    const rawStatus = String(req.query.status || "all");
    const status =
      rawStatus === "approved" || rawStatus === "rejected" ? rawStatus : "all";

    const search = typeof req.query.q === "string" ? req.query.q : undefined;

    let limit = parseInt(String(req.query.limit ?? "25"), 10);
    if (isNaN(limit) || limit <= 0) limit = 25;
    if (limit > 100) limit = 100;

    let offset = parseInt(String(req.query.offset ?? "0"), 10);
    if (isNaN(offset) || offset < 0) offset = 0;

    const { rows, total } = await getApprovalHistory({ status, search, limit, offset });
    res.json({ approvals: rows, total, limit, offset });
  } catch (error) {
    logger.error("[API] Error getting approval history", { error });
    res.status(500).json({ error: "Failed to get approval history" });
  }
}

router.get("/approval-history", handleApprovalHistory);

export default router;
```

- [ ] **Step 4: Mount the router**

In `src/api/routes/moderation/index.ts`, add the import next to the others (after line 18):

```typescript
import approvalHistoryRoutes from "./approvalHistoryRoutes";
```

And mount it after the dedupe mount (after line 47):

```typescript
// Approval history routes: /approval-history (read) + Phase 2 actions
router.use(approvalHistoryRoutes);
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx jest src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts`
Expected: PASS (all three cases).

- [ ] **Step 6: Build to verify wiring compiles**

Run: `npm run build`
Expected: `tsc -b` completes with no errors.

- [ ] **Step 7: Commit**

```bash
git add src/api/routes/moderation/approvalHistoryRoutes.ts src/api/routes/moderation/index.ts src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts
git commit -m "feat(api): GET /api/moderation/approval-history endpoint"
```

---

## Task 4: Write rejection reason onto the approval (both reject paths)

This makes `rejection_reason_text` reliable going forward (Task 1 only backfilled the past).

**Files:**
- Modify: `src/bot/services/approvalService.ts` (add `setApprovalRejectionReason`)
- Modify: `src/api/routes/moderation/approvalRoutes.ts`
- Modify: `src/bot/handlers/callbacks/approval/rejectFlow.ts`
- Test: `tests/approvalHistoryService.test.ts` (append)

- [ ] **Step 1: Write the failing test (append to the existing service test file)**

```typescript
// append to tests/approvalHistoryService.test.ts
import { setApprovalRejectionReason } from "../src/bot/services/approvalService";

describe("setApprovalRejectionReason", () => {
  beforeEach(() => jest.clearAllMocks());

  it("updates both reason columns for the approval", async () => {
    (db.query as jest.Mock).mockResolvedValue({ rowCount: 1 });
    await setApprovalRejectionReason(42, 3, "Spam content");
    const [sql, args] = (db.query as jest.Mock).mock.calls[0];
    expect(sql).toContain("UPDATE pending_approvals");
    expect(sql).toContain("rejection_reason_id");
    expect(sql).toContain("rejection_reason_text");
    expect(args).toEqual([42, 3, "Spam content"]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest tests/approvalHistoryService.test.ts -t setApprovalRejectionReason`
Expected: FAIL — `setApprovalRejectionReason is not a function`.

- [ ] **Step 3: Implement `setApprovalRejectionReason`**

Add to `src/bot/services/approvalService.ts`:

```typescript
/**
 * Persist the rejection reason onto the approval row so the dashboard history
 * shows it reliably (instead of joining user_removals by telegram_id).
 * Best-effort: never throws into the caller's critical path.
 */
export async function setApprovalRejectionReason(
  approvalId: number,
  reasonId: number | null,
  reasonText: string | null
): Promise<void> {
  await query(
    `UPDATE pending_approvals
        SET rejection_reason_id = $2, rejection_reason_text = $3
      WHERE id = $1`,
    [approvalId, reasonId, reasonText]
  );
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest tests/approvalHistoryService.test.ts -t setApprovalRejectionReason`
Expected: PASS.

- [ ] **Step 5: Call it from the dashboard API reject path**

In `src/api/routes/moderation/approvalRoutes.ts`, import it (extend the existing import from `approvalService` around line 9-16):

```typescript
  resetUserStateAfterRejection,
  setApprovalRejectionReason,
```

In the `POST /:id/reject` handler, immediately after the `updateApprovalStatus(...)` success check (after line 325), add:

```typescript
    // Snapshot the reason onto the approval for the dashboard history view
    await setApprovalRejectionReason(
      approvalId,
      reasonId ?? null,
      finalReasonText || null
    ).catch((e) => logger.warn("[API] Failed to set approval rejection reason", { e, approvalId }));
```

In the `POST /:id/block` handler, after its `updateApprovalStatus(...)` success check (after line 461), add:

```typescript
    await setApprovalRejectionReason(approvalId, null, reason.trim())
      .catch((e) => logger.warn("[API] Failed to set block reason on approval", { e, approvalId }));
```

In the bulk `reject` branch, after its `updateApprovalStatus` success check (after line 710), add:

```typescript
          await setApprovalRejectionReason(
            id,
            reasonId ?? null,
            reason || (reasonId ? (await getRejectionReasonById(reasonId))?.reason_text ?? null : null)
          ).catch(() => {});
```

In the bulk `block` branch, after its `updateApprovalStatus` success check (after line 752), add:

```typescript
          await setApprovalRejectionReason(id, null, reason || "Blocked during approval").catch(() => {});
```

- [ ] **Step 6: Call it from the Telegram callback reject path**

In `src/bot/handlers/callbacks/approval/rejectFlow.ts`, import it (extend the existing import from `approvalService` around line 7-10):

```typescript
  getPendingApproval,
  updateApprovalStatus,
  setApprovalRejectionReason,
```

In the `reject_preset` handler, right after the `updateApprovalStatus(approvalId, "rejected", user.id)` success check (after line 210), add:

```typescript
    await setApprovalRejectionReason(approvalId, reasonId, reason)
      .catch((e) => logger.warn("Failed to set approval rejection reason", { e, approvalId }));
```

In the `reject_confirm` handler, right after its `updateApprovalStatus(...)` success check (after line 522), add:

```typescript
    await setApprovalRejectionReason(approvalId, null, reason)
      .catch((e) => logger.warn("Failed to set approval rejection reason", { e, approvalId }));
```

- [ ] **Step 7: Build to verify all call sites compile**

Run: `npm run build`
Expected: `tsc -b` completes with no errors.

- [ ] **Step 8: Commit**

```bash
git add src/bot/services/approvalService.ts src/api/routes/moderation/approvalRoutes.ts src/bot/handlers/callbacks/approval/rejectFlow.ts tests/approvalHistoryService.test.ts
git commit -m "feat(approvals): snapshot rejection reason onto approval row in all reject paths"
```

---

## Task 5: Dashboard API client — types + `getApprovalHistory`

**Files:**
- Modify: `dashboard/src/api/moderationApi.ts`

- [ ] **Step 1: Add the types and fetch function**

In `dashboard/src/api/moderationApi.ts`, add near the existing `Approval`/`MediaItem` usage (follow the existing `getApprovals`/`getApprovalMedia` style that calls `getBotApi()`):

```typescript
export interface ApprovalHistoryEntry {
  id: number;
  userId: number;
  telegramId: number | null;
  alias: string | null;
  status: "approved" | "rejected";
  approvalMode: string | null;
  introductionText: string | null;
  mediaCount: number;
  rejectionReasonText: string | null;
  reviewerAlias: string | null;
  isArchived: boolean;
  noteCount: number;
  createdAt: string;
  updatedAt: string | null;
}

export interface ApprovalHistoryResponse {
  approvals: ApprovalHistoryEntry[];
  total: number;
  limit: number;
  offset: number;
}

export async function getApprovalHistory(params: {
  status?: "approved" | "rejected" | "all";
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<ApprovalHistoryResponse> {
  const search = new URLSearchParams();
  if (params.status) search.set("status", params.status);
  if (params.q) search.set("q", params.q);
  search.set("limit", String(params.limit ?? 25));
  search.set("offset", String(params.offset ?? 0));
  const { data } = await getBotApi().get(`/moderation/approval-history?${search.toString()}`);
  return data;
}
```

- [ ] **Step 2: Build to verify it compiles**

Run: `cd dashboard && npm run build`
Expected: Vite/tsc build succeeds. (If the dashboard has a dedicated typecheck script like `npm run typecheck`, run that too.)

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/api/moderationApi.ts
git commit -m "feat(dashboard): getApprovalHistory API client + types"
```

---

## Task 6: History tab component (read-only) + register tab

**Files:**
- Create: `dashboard/src/components/moderation/ApprovalHistoryTab.tsx`
- Modify: `dashboard/src/pages/ModerationPage.tsx`

- [ ] **Step 1: Create the tab component**

```tsx
// dashboard/src/components/moderation/ApprovalHistoryTab.tsx
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  getApprovalHistory,
  getApprovalMedia,
  type ApprovalHistoryEntry,
} from "../../api/moderationApi";

type StatusFilter = "all" | "approved" | "rejected";
const PAGE_SIZE = 25;

export default function ApprovalHistoryTab({ botId }: { botId: string | undefined }) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [page, setPage] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);

  // debounce search input
  useState(() => {
    const t = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(t);
  });

  const { data, isLoading } = useQuery({
    queryKey: ["approval-history", botId, status, debounced, page],
    queryFn: () =>
      getApprovalHistory({
        status,
        q: debounced || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      }),
    enabled: !!botId,
    staleTime: 1000 * 30,
  });

  const rows = data?.approvals ?? [];
  const total = data?.total ?? 0;
  const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {(["all", "approved", "rejected"] as StatusFilter[]).map((s) => (
          <button
            key={s}
            onClick={() => { setStatus(s); setPage(0); }}
            className={`px-3 py-1.5 rounded-lg text-[13px] border transition-colors ${
              status === s
                ? "bg-indigo-500/15 border-indigo-500/25 text-white"
                : "bg-white/[0.04] border-white/[0.08] text-slate-400 hover:text-slate-200"
            }`}
          >
            {s === "all" ? "All" : s === "approved" ? "Approved" : "Rejected"}
          </button>
        ))}
        <input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setDebounced(e.target.value); setPage(0); }}
          placeholder="Search alias or Telegram ID…"
          className="ml-auto px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08] text-[13px] text-slate-200 placeholder:text-slate-500 w-64"
        />
      </div>

      {isLoading ? (
        <div className="text-slate-400 text-sm py-8 text-center">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="text-slate-400 text-sm py-8 text-center">No resolved approvals found.</div>
      ) : (
        <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] overflow-hidden">
          {rows.map((row) => (
            <HistoryRow
              key={row.id}
              row={row}
              isOpen={openId === row.id}
              onToggle={() => setOpenId(openId === row.id ? null : row.id)}
            />
          ))}
        </div>
      )}

      <div className="flex items-center justify-between text-[13px] text-slate-400">
        <span>{total} result{total === 1 ? "" : "s"}</span>
        <div className="flex items-center gap-2">
          <button
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="px-3 py-1 rounded border border-white/[0.08] disabled:opacity-40"
          >
            Prev
          </button>
          <span>Page {page + 1} / {maxPage + 1}</span>
          <button
            disabled={page >= maxPage}
            onClick={() => setPage((p) => Math.min(maxPage, p + 1))}
            className="px-3 py-1 rounded border border-white/[0.08] disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

function HistoryRow({
  row,
  isOpen,
  onToggle,
}: {
  row: ApprovalHistoryEntry;
  isOpen: boolean;
  onToggle: () => void;
}) {
  const { data: mediaData, isLoading: mediaLoading } = useQuery({
    queryKey: ["approval-media", row.id],
    queryFn: () => getApprovalMedia(row.id),
    enabled: isOpen && row.mediaCount > 0,
    staleTime: 1000 * 60 * 5,
  });

  return (
    <div className="bg-white/[0.02]">
      <button onClick={onToggle} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.03]">
        <span
          className={`px-2 py-0.5 rounded text-[11px] font-medium ${
            row.status === "approved"
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-rose-500/15 text-rose-300"
          }`}
        >
          {row.status}
        </span>
        <span className="text-slate-200 text-sm font-medium">{row.alias || "(no alias)"}</span>
        <span className="text-slate-500 text-[12px]">TG {row.telegramId ?? "?"}</span>
        <span className="text-slate-500 text-[12px]">{row.mediaCount} media</span>
        {row.isArchived && <span className="text-amber-400/70 text-[11px]">archived</span>}
        <span className="ml-auto text-slate-500 text-[12px]">
          {row.updatedAt ? new Date(row.updatedAt).toLocaleString() : new Date(row.createdAt).toLocaleString()}
        </span>
      </button>

      {isOpen && (
        <div className="px-4 pb-4 space-y-3 text-[13px]">
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-slate-400">
            <div>Submitted: <span className="text-slate-200">{new Date(row.createdAt).toLocaleString()}</span></div>
            <div>Reviewer: <span className="text-slate-200">{row.reviewerAlias || "—"}</span></div>
            {row.status === "rejected" && (
              <div className="col-span-2">Reason: <span className="text-slate-200">{row.rejectionReasonText || "—"}</span></div>
            )}
            {row.introductionText && (
              <div className="col-span-2">Intro: <span className="text-slate-200">{row.introductionText}</span></div>
            )}
          </div>

          {row.mediaCount > 0 && (
            <div>
              {mediaLoading ? (
                <div className="text-slate-500">Loading media…</div>
              ) : !mediaData?.media?.length ? (
                <div className="text-slate-500">Media no longer available.</div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {mediaData.media.map((m: any, i: number) => (
                    <a
                      key={i}
                      href={`/api/proxy/moderation/media/${m.fileId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2 py-1 rounded bg-white/[0.05] border border-white/[0.08] text-slate-300 text-[12px]"
                    >
                      {m.type || "file"} #{i + 1}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
```

> NOTE: confirm the media item field name (`m.fileId`) and the media proxy URL (`/api/proxy/moderation/media/:fileId`) against `ApprovalsTab.tsx`'s existing media rendering and `getApprovalDownloadUrl` in `moderationApi.ts`; reuse whatever helper/field it already uses rather than hardcoding if they differ.

- [ ] **Step 2: Register the tab in ModerationPage.tsx**

Update the `Tab` type (around line 47):

```typescript
type Tab = 'approvals' | 'flags' | 'disputes' | 'actions' | 'history';
```

Add the import near the other tab imports:

```typescript
import ApprovalHistoryTab from '../components/moderation/ApprovalHistoryTab';
```

Add an entry to the `tabs` array (after the `actions` entry, ~line 300), matching the existing object shape (use an icon already imported in the file, e.g. `<ClockIcon />`):

```typescript
    {
      id: 'history' as Tab,
      label: 'History',
      icon: <ClockIcon />,
      count: null,
    },
```

Add the content mount next to the other `activeTab === ...` blocks (after the `actions` block, ~line 406):

```tsx
        {activeTab === 'history' && <ApprovalHistoryTab botId={currentBot?.id} />}
```

- [ ] **Step 3: Build the dashboard**

Run: `cd dashboard && npm run build`
Expected: build succeeds.

- [ ] **Step 4: Manual smoke check (per the `verify`/`run` skills)**

Start the dashboard locally, open the Moderation page, click **History**, confirm: rejected + approved entries list, status filter works, search by alias works, opening a row loads media on demand and shows the rejection reason.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/components/moderation/ApprovalHistoryTab.tsx dashboard/src/pages/ModerationPage.tsx
git commit -m "feat(dashboard): Approval History tab (read-only history + on-demand media)"
```

---

## Task 7: Phase 1 version bump

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump the minor version**

Edit `package.json` `version` (e.g. `3.33.0` → `3.34.0`).

- [ ] **Step 2: Commit**

```bash
git add package.json
git commit -m "chore: bump version for approval history (phase 1)"
```

**✅ Phase 1 complete — the core "verify a past rejection" use case is fully delivered.**

---

# PHASE 2 — Actions (reverse rejection, reverse approval, audit note, ban)

> Reminder: actions are gated by `moderation.actions` via the existing proxy mapping. Confirm whether the maintainer wants the destructive ones tightened to `isSuperAdmin` before starting (see the Permission model note at the top).

## Task 8: Audit notes service + test

**Files:**
- Create: `src/bot/services/approvalNoteService.ts`
- Test: `tests/approvalNoteService.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/approvalNoteService.test.ts
import * as db from "../src/db";
import { addApprovalNote, getApprovalNotes } from "../src/bot/services/approvalNoteService";

jest.mock("../src/db");

describe("approvalNoteService", () => {
  beforeEach(() => jest.clearAllMocks());

  it("inserts a note and returns it", async () => {
    (db.queryOne as jest.Mock).mockResolvedValue({ id: 1, approval_id: 9, admin_id: 7, note: "looks right", created_at: new Date() });
    const note = await addApprovalNote(9, 7, "looks right");
    expect(note.id).toBe(1);
    const [sql, args] = (db.queryOne as jest.Mock).mock.calls[0];
    expect(sql).toContain("INSERT INTO approval_review_notes");
    expect(args).toEqual([9, 7, "looks right"]);
  });

  it("lists notes for an approval newest-first with admin alias", async () => {
    (db.queryMany as jest.Mock).mockResolvedValue([{ id: 2, note: "b", admin_alias: "mod1" }]);
    const notes = await getApprovalNotes(9);
    expect(notes).toHaveLength(1);
    const [sql, args] = (db.queryMany as jest.Mock).mock.calls[0];
    expect(sql).toContain("FROM approval_review_notes");
    expect(args).toEqual([9]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest tests/approvalNoteService.test.ts`
Expected: FAIL — cannot find module.

- [ ] **Step 3: Implement the service**

```typescript
// src/bot/services/approvalNoteService.ts
import { query, queryOne, queryMany } from "../../db";

export interface ApprovalNote {
  id: number;
  approval_id: number;
  admin_id: number | null;
  admin_alias?: string | null;
  note: string;
  created_at: Date;
}

export async function addApprovalNote(
  approvalId: number,
  adminId: number | null,
  note: string
): Promise<ApprovalNote> {
  const row = await queryOne<ApprovalNote>(
    `INSERT INTO approval_review_notes (approval_id, admin_id, note)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [approvalId, adminId, note]
  );
  if (!row) throw new Error(`Failed to insert approval note for approval ${approvalId}`);
  return row;
}

export async function getApprovalNotes(approvalId: number): Promise<ApprovalNote[]> {
  return queryMany<ApprovalNote>(
    `SELECT n.*, u.alias AS admin_alias
       FROM approval_review_notes n
       LEFT JOIN users u ON u.id = n.admin_id
      WHERE n.approval_id = $1
      ORDER BY n.created_at DESC`,
    [approvalId]
  );
}
```
(`query` import retained for parity with sibling services; remove if the linter flags it — but do not gate on lint.)

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest tests/approvalNoteService.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/approvalNoteService.ts tests/approvalNoteService.test.ts
git commit -m "feat(approvals): approval review notes service"
```

---

## Task 9: `reverseRejection` + `reverseApproval` services + tests

**Files:**
- Modify: `src/bot/services/approvalService.ts`
- Test: `tests/approvalHistoryService.test.ts` (append)

- [ ] **Step 1: Write the failing tests (append)**

```typescript
// append to tests/approvalHistoryService.test.ts
import { reverseRejection } from "../src/bot/services/approvalService";
import * as userSvc from "../src/bot/services/user";
import * as archiveSvc from "../src/bot/services/userArchiveService";

jest.mock("../src/bot/services/user");
jest.mock("../src/bot/services/userArchiveService");
jest.mock("../src/bot/services/approvalService", () => {
  const actual = jest.requireActual("../src/bot/services/approvalService");
  return actual; // keep real impl; we mock its deps (db, user, archive) instead
});

describe("reverseRejection", () => {
  beforeEach(() => jest.clearAllMocks());

  it("refuses if approval is not rejected", async () => {
    jest.spyOn(require("../src/bot/services/approvalService"), "getPendingApproval")
      .mockResolvedValue({ id: 1, user_id: 9, status: "approved", created_at: new Date() } as any);
    const res = await reverseRejection(1, 7);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("not_rejected");
  });

  it("refuses if the user already came back (not archived)", async () => {
    jest.spyOn(require("../src/bot/services/approvalService"), "getPendingApproval")
      .mockResolvedValue({ id: 1, user_id: 9, status: "rejected", created_at: new Date() } as any);
    (userSvc.getUserById as jest.Mock).mockResolvedValue({ id: 9, telegram_id: 123, is_archived: false });
    const res = await reverseRejection(1, 7);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("already_active");
  });

  it("restores an archived rejected user", async () => {
    jest.spyOn(require("../src/bot/services/approvalService"), "getPendingApproval")
      .mockResolvedValue({ id: 1, user_id: 9, status: "rejected", created_at: new Date() } as any);
    (userSvc.getUserById as jest.Mock).mockResolvedValue({ id: 9, telegram_id: 123, is_archived: true });
    (db.queryOne as jest.Mock).mockResolvedValue(null); // no newer application
    (archiveSvc.unarchiveUser as jest.Mock).mockResolvedValue({ id: 9, alias: "bob", is_approved: true });
    (db.query as jest.Mock).mockResolvedValue({ rowCount: 1 });

    const res = await reverseRejection(1, 7);
    expect(res.ok).toBe(true);
    expect(archiveSvc.unarchiveUser).toHaveBeenCalledWith(9);
  });
});
```

> NOTE: spying on a same-module export (`getPendingApproval`) only works if `reverseRejection` calls it via the module object. To keep the test simple and avoid intra-module spy issues, have `reverseRejection` query `pending_approvals` **directly** (shown below) rather than calling `getPendingApproval`. Then the test mocks `db.queryOne`/`db.query` instead of spying. Adjust the test's first two cases to mock `db.queryOne` returning the approval row accordingly.

Revised test for the direct-query implementation:

```typescript
describe("reverseRejection", () => {
  beforeEach(() => jest.clearAllMocks());

  it("refuses if approval is not rejected", async () => {
    (db.queryOne as jest.Mock).mockResolvedValueOnce({ id: 1, user_id: 9, status: "approved", created_at: new Date() });
    const res = await reverseRejection(1, 7);
    expect(res).toEqual({ ok: false, error: "not_rejected" });
  });

  it("refuses if the user already came back (not archived)", async () => {
    (db.queryOne as jest.Mock).mockResolvedValueOnce({ id: 1, user_id: 9, status: "rejected", created_at: new Date() });
    (userSvc.getUserById as jest.Mock).mockResolvedValue({ id: 9, telegram_id: 123, is_archived: false });
    const res = await reverseRejection(1, 7);
    expect(res).toEqual({ ok: false, error: "already_active" });
  });

  it("restores an archived rejected user", async () => {
    (db.queryOne as jest.Mock)
      .mockResolvedValueOnce({ id: 1, user_id: 9, status: "rejected", created_at: new Date() }) // load approval
      .mockResolvedValueOnce(null); // no newer application
    (userSvc.getUserById as jest.Mock).mockResolvedValue({ id: 9, telegram_id: 123, is_archived: true });
    (archiveSvc.unarchiveUser as jest.Mock).mockResolvedValue({ id: 9, alias: "bob", is_approved: true });
    (db.query as jest.Mock).mockResolvedValue({ rowCount: 1 });

    const res = await reverseRejection(1, 7);
    expect(res.ok).toBe(true);
    expect(archiveSvc.unarchiveUser).toHaveBeenCalledWith(9);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest tests/approvalHistoryService.test.ts -t reverseRejection`
Expected: FAIL — `reverseRejection is not a function`.

- [ ] **Step 3: Implement `reverseRejection` and `reverseApproval`**

Add to `src/bot/services/approvalService.ts`:

```typescript
import { getUserById, invalidateRecipientCache } from "./user";
import { unarchiveUser } from "./userArchiveService";

/**
 * Reverse a previously-rejected approval: restore the archived user to the lobby
 * and flip the approval back to 'approved'. Blocked if the applicant already came
 * back (no longer archived) or filed a newer application, to avoid inconsistent state.
 * Does NOT re-relay the original media to the lobby.
 */
export async function reverseRejection(
  approvalId: number,
  adminId: number
): Promise<{ ok: boolean; error?: string; alias?: string | null; telegramId?: number }> {
  const approval = await queryOne<any>(
    "SELECT id, user_id, status, created_at FROM pending_approvals WHERE id = $1",
    [approvalId]
  );
  if (!approval) return { ok: false, error: "not_found" };
  if (approval.status !== "rejected") return { ok: false, error: "not_rejected" };

  const user = await getUserById(approval.user_id);
  if (!user) return { ok: false, error: "user_not_found" };
  if (!user.is_archived) return { ok: false, error: "already_active" };

  const newer = await queryOne<{ id: number }>(
    `SELECT id FROM pending_approvals
      WHERE user_id = $1 AND id <> $2 AND created_at > $3 LIMIT 1`,
    [approval.user_id, approvalId, approval.created_at]
  );
  if (newer) return { ok: false, error: "newer_application" };

  const restored = await unarchiveUser(approval.user_id); // default: is_approved = TRUE
  if (!restored) return { ok: false, error: "restore_failed" };

  // Un-soft-delete the user's initial submission so it's visible again
  await query(
    `UPDATE messages SET is_deleted = FALSE, deleted_at = NULL
      WHERE sender_user_id = $1 AND type IN ('photo','video') AND is_deleted = TRUE`,
    [approval.user_id]
  );

  // Flip the approval to approved (rejected -> approved; updateApprovalStatus only
  // transitions from 'pending', so update directly here)
  await query(
    `UPDATE pending_approvals
        SET status = 'approved', updated_at = NOW(), reviewed_by_admin_id = $2
      WHERE id = $1`,
    [approvalId, adminId]
  );

  // Clear any rejection cooldown so a future /start isn't blocked
  await query(
    `UPDATE user_removals SET can_reapply_at = NOW(), acknowledged_at = NOW()
      WHERE telegram_id = $1 AND reason = 'rejected' AND acknowledged_at IS NULL`,
    [user.telegram_id]
  );

  invalidateRecipientCache();
  return { ok: true, alias: restored.alias, telegramId: user.telegram_id };
}

/**
 * Reverse a previously-approved approval: remove the (now active) user from the
 * lobby and flip the approval to 'rejected'. Thin wrapper over the existing
 * removal/reset machinery — overlaps with normal user moderation.
 */
export async function reverseApproval(
  approvalId: number,
  adminId: number,
  reason: string
): Promise<{ ok: boolean; error?: string }> {
  const approval = await queryOne<any>(
    "SELECT id, user_id, status FROM pending_approvals WHERE id = $1",
    [approvalId]
  );
  if (!approval) return { ok: false, error: "not_found" };
  if (approval.status !== "approved") return { ok: false, error: "not_approved" };

  const user = await getUserById(approval.user_id);
  if (!user) return { ok: false, error: "user_not_found" };

  await query(
    `UPDATE pending_approvals
        SET status = 'rejected', updated_at = NOW(), reviewed_by_admin_id = $2,
            rejection_reason_text = $3
      WHERE id = $1`,
    [approvalId, adminId, reason || null]
  );

  await resetUserStateAfterRejection(approval.user_id);
  const { deleteUserWithReason } = await import("./user/userCrud");
  await deleteUserWithReason(approval.user_id, "admin_manual", adminId);

  invalidateRecipientCache();
  return { ok: true };
}
```

> NOTE: verify `getUserById` and `invalidateRecipientCache` are exported from `./user` (they are imported that way in `approvalRoutes.ts:17`). If importing them at the top of `approvalService.ts` creates a circular import at runtime, fall back to dynamic `await import("./user")` inside each function (the pattern already used elsewhere in this file).

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest tests/approvalHistoryService.test.ts -t reverseRejection`
Expected: PASS.

- [ ] **Step 5: Build**

Run: `npm run build`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/bot/services/approvalService.ts tests/approvalHistoryService.test.ts
git commit -m "feat(approvals): reverseRejection + reverseApproval services"
```

---

## Task 10: Action route handlers + mount + tests

**Files:**
- Modify: `src/api/routes/moderation/approvalHistoryRoutes.ts`
- Test: `src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts` (append)

- [ ] **Step 1: Write the failing tests (append)**

```typescript
// append to approvalHistoryRoutes.test.ts
import {
  handleReverseRejection,
  handleReverseApproval,
  handleAddNote,
  handleGetNotes,
  handleBanFromHistory,
} from "../approvalHistoryRoutes";

jest.mock("../../../../bot/services/approvalNoteService");

describe("history actions", () => {
  beforeEach(() => jest.clearAllMocks());

  it("reverse-rejection returns 200 on success", async () => {
    (approvalService.reverseRejection as jest.Mock).mockResolvedValue({ ok: true, alias: "bob" });
    const req: any = { params: { id: "5" }, user: { id: 7 } };
    const res = mockRes();
    await handleReverseRejection(req, res);
    expect(approvalService.reverseRejection).toHaveBeenCalledWith(5, 7);
    expect(res.json).toHaveBeenCalledWith({ success: true, alias: "bob" });
  });

  it("reverse-rejection maps a guard failure to 409", async () => {
    (approvalService.reverseRejection as jest.Mock).mockResolvedValue({ ok: false, error: "already_active" });
    const req: any = { params: { id: "5" }, user: { id: 7 } };
    const res = mockRes();
    await handleReverseRejection(req, res);
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it("add-note rejects empty note with 400", async () => {
    const req: any = { params: { id: "5" }, user: { id: 7 }, body: { note: "  " } };
    const res = mockRes();
    await handleAddNote(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx jest src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts -t "history actions"`
Expected: FAIL — handlers not exported.

- [ ] **Step 3: Implement the action handlers and routes**

Append to `src/api/routes/moderation/approvalHistoryRoutes.ts` (and extend the imports):

```typescript
import {
  getApprovalHistory,
  reverseRejection,
  reverseApproval,
} from "../../../bot/services/approvalService";
import { addApprovalNote, getApprovalNotes } from "../../../bot/services/approvalNoteService";
import { getPendingApproval } from "../../../bot/services/approvalService";
import { executeBan } from "../../../bot/services/moderationService";

const GUARD_STATUS: Record<string, number> = {
  not_found: 404,
  user_not_found: 404,
  not_rejected: 409,
  not_approved: 409,
  already_active: 409,
  newer_application: 409,
  restore_failed: 500,
};

export async function handleReverseRejection(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const result = await reverseRejection(id, req.user!.id);
    if (!result.ok) {
      res.status(GUARD_STATUS[result.error || ""] ?? 400).json({ error: result.error });
      return;
    }
    res.json({ success: true, alias: result.alias });
  } catch (error) {
    logger.error("[API] reverse-rejection failed", { error });
    res.status(500).json({ error: "Failed to reverse rejection" });
  }
}

export async function handleReverseApproval(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
    const result = await reverseApproval(id, req.user!.id, reason);
    if (!result.ok) {
      res.status(GUARD_STATUS[result.error || ""] ?? 400).json({ error: result.error });
      return;
    }
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] reverse-approval failed", { error });
    res.status(500).json({ error: "Failed to reverse approval" });
  }
}

export async function handleAddNote(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
    if (!note) { res.status(400).json({ error: "Note text is required" }); return; }
    const created = await addApprovalNote(id, req.user?.id ?? null, note);
    res.json({ success: true, note: created });
  } catch (error) {
    logger.error("[API] add-note failed", { error });
    res.status(500).json({ error: "Failed to add note" });
  }
}

export async function handleGetNotes(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const notes = await getApprovalNotes(id);
    res.json({ notes });
  } catch (error) {
    logger.error("[API] get-notes failed", { error });
    res.status(500).json({ error: "Failed to get notes" });
  }
}

export async function handleBanFromHistory(req: Request, res: Response): Promise<void> {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) { res.status(400).json({ error: "Invalid approval ID" }); return; }
    const reason = typeof req.body?.reason === "string" && req.body.reason.trim()
      ? req.body.reason.trim()
      : "Banned from approval history";
    const approval = await getPendingApproval(id);
    if (!approval) { res.status(404).json({ error: "Approval not found" }); return; }
    await executeBan(approval.user_id, reason, req.user!.id);
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] ban-from-history failed", { error });
    res.status(500).json({ error: "Failed to ban user" });
  }
}

router.post("/approvals/:id/reverse-rejection", handleReverseRejection);
router.post("/approvals/:id/reverse-approval", handleReverseApproval);
router.get("/approvals/:id/notes", handleGetNotes);
router.post("/approvals/:id/notes", handleAddNote);
router.post("/approvals/:id/history-ban", handleBanFromHistory);
```

> NOTE: the ban route is `history-ban` (not `ban`) to avoid colliding with any existing `/approvals/:id/...` routes; the four action paths all live under `/approvals/:id/` so the existing proxy permission mapping (`/moderation` write → `moderation.actions`) applies automatically.

- [ ] **Step 4: Run to verify it passes**

Run: `npx jest src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts`
Expected: PASS (all cases incl. earlier Phase 1 ones).

- [ ] **Step 5: Build**

Run: `npm run build`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/api/routes/moderation/approvalHistoryRoutes.ts src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts
git commit -m "feat(api): approval history actions (reverse, notes, ban)"
```

---

## Task 11: Dashboard API client — action calls

**Files:**
- Modify: `dashboard/src/api/moderationApi.ts`

- [ ] **Step 1: Add the action functions**

```typescript
export async function reverseRejection(approvalId: number): Promise<{ success: boolean; alias?: string }> {
  const { data } = await getBotApi().post(`/moderation/approvals/${approvalId}/reverse-rejection`);
  return data;
}

export async function reverseApproval(approvalId: number, reason: string): Promise<{ success: boolean }> {
  const { data } = await getBotApi().post(`/moderation/approvals/${approvalId}/reverse-approval`, { reason });
  return data;
}

export async function getApprovalNotes(approvalId: number): Promise<{ notes: Array<{ id: number; note: string; admin_alias: string | null; created_at: string }> }> {
  const { data } = await getBotApi().get(`/moderation/approvals/${approvalId}/notes`);
  return data;
}

export async function addApprovalNote(approvalId: number, note: string): Promise<{ success: boolean }> {
  const { data } = await getBotApi().post(`/moderation/approvals/${approvalId}/notes`, { note });
  return data;
}

export async function banFromHistory(approvalId: number, reason: string): Promise<{ success: boolean }> {
  const { data } = await getBotApi().post(`/moderation/approvals/${approvalId}/history-ban`, { reason });
  return data;
}
```

- [ ] **Step 2: Build**

Run: `cd dashboard && npm run build`
Expected: succeeds.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/api/moderationApi.ts
git commit -m "feat(dashboard): approval history action API clients"
```

---

## Task 12: Wire actions into the detail drawer

**Files:**
- Modify: `dashboard/src/components/moderation/ApprovalHistoryTab.tsx`

- [ ] **Step 1: Add mutations + action UI to the drawer**

In `ApprovalHistoryTab.tsx`:
1. Import the action clients and `useAuth` + `useQueryClient` + `useMutation`:

```typescript
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../context/AuthContext";
import {
  reverseRejection,
  reverseApproval,
  getApprovalNotes,
  addApprovalNote,
  banFromHistory,
} from "../../api/moderationApi";
```

2. In `HistoryRow`, gate actions on permission and add mutations:

```typescript
  const { hasPermission, isSuperAdmin } = useAuth();
  const canAct = isSuperAdmin || (botId ? hasPermission(botId, "moderation.actions") : false);
  const queryClient = useQueryClient();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["approval-history"] });
    queryClient.invalidateQueries({ queryKey: ["approval-notes", row.id] });
  };

  const reverseRejMut = useMutation({ mutationFn: () => reverseRejection(row.id), onSuccess: invalidate });
  const reverseAppMut = useMutation({ mutationFn: (reason: string) => reverseApproval(row.id, reason), onSuccess: invalidate });
  const banMut = useMutation({ mutationFn: (reason: string) => banFromHistory(row.id, reason), onSuccess: invalidate });
  const noteMut = useMutation({ mutationFn: (note: string) => addApprovalNote(row.id, note), onSuccess: invalidate });

  const { data: notesData } = useQuery({
    queryKey: ["approval-notes", row.id],
    queryFn: () => getApprovalNotes(row.id),
    enabled: isOpen,
  });
```

> `botId` must be threaded from `ApprovalHistoryTab` into `HistoryRow` (add it to the row's props and pass it where rows are rendered).

3. Render the action buttons + notes section inside the drawer (after the media block), only when `canAct`:

```tsx
          {canAct && (
            <div className="space-y-3 pt-2 border-t border-white/[0.06]">
              <div className="flex flex-wrap gap-2">
                {row.status === "rejected" && (
                  <button
                    onClick={() => { if (confirm(`Re-approve ${row.alias || "this user"}? They will be restored to the lobby.`)) reverseRejMut.mutate(); }}
                    disabled={reverseRejMut.isPending}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 text-[12px] border border-emerald-500/25 disabled:opacity-50"
                  >
                    Re-approve (reverse rejection)
                  </button>
                )}
                {row.status === "approved" && (
                  <button
                    onClick={() => { const r = prompt("Reason for reversing this approval?"); if (r) reverseAppMut.mutate(r); }}
                    disabled={reverseAppMut.isPending}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 text-[12px] border border-amber-500/25 disabled:opacity-50"
                  >
                    Reverse approval
                  </button>
                )}
                <button
                  onClick={() => { const r = prompt("Ban reason?"); if (r !== null) banMut.mutate(r || "Banned from approval history"); }}
                  disabled={banMut.isPending}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 text-[12px] border border-rose-500/25 disabled:opacity-50"
                >
                  Ban
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-slate-400 text-[12px] font-medium">Review notes</div>
                {(notesData?.notes ?? []).map((n) => (
                  <div key={n.id} className="text-[12px] text-slate-300 bg-white/[0.03] rounded px-2 py-1">
                    <span className="text-slate-500">{n.admin_alias || "admin"} · {new Date(n.created_at).toLocaleString()}</span>
                    <div>{n.note}</div>
                  </div>
                ))}
                <NoteInput onSubmit={(t) => noteMut.mutate(t)} pending={noteMut.isPending} />
              </div>
            </div>
          )}
```

4. Add a small `NoteInput` helper component at the bottom of the file:

```tsx
function NoteInput({ onSubmit, pending }: { onSubmit: (t: string) => void; pending: boolean }) {
  const [text, setText] = useState("");
  return (
    <div className="flex gap-2">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Add a note…"
        className="flex-1 px-2 py-1 rounded bg-white/[0.04] border border-white/[0.08] text-[12px] text-slate-200"
      />
      <button
        onClick={() => { if (text.trim()) { onSubmit(text.trim()); setText(""); } }}
        disabled={pending || !text.trim()}
        className="px-3 py-1 rounded bg-indigo-500/15 text-indigo-300 text-[12px] border border-indigo-500/25 disabled:opacity-50"
      >
        Save
      </button>
    </div>
  );
}
```

> NOTE: `confirm`/`prompt` are used to keep the plan small; if the codebase has a shared modal/toast pattern (check `ApprovalsTab.tsx`'s reject modal), prefer that for consistency. Verify the `useAuth` import path (`../../context/AuthContext`) matches the actual location.

- [ ] **Step 2: Build the dashboard**

Run: `cd dashboard && npm run build`
Expected: succeeds.

- [ ] **Step 3: Manual smoke check**

As an account with `moderation.actions`: open a rejected entry → "Re-approve" restores the user (verify they're un-archived and approved). Add a note → it appears. Ban → user is banned. As an account WITHOUT `moderation.actions`: action buttons are hidden.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/components/moderation/ApprovalHistoryTab.tsx
git commit -m "feat(dashboard): approval history actions (reverse, notes, ban) in detail drawer"
```

---

## Task 13: Phase 2 version bump + final verification

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump the minor version** (e.g. `3.34.0` → `3.35.0`).

- [ ] **Step 2: Full backend test + build**

Run: `npx jest tests/approvalHistoryService.test.ts tests/approvalNoteService.test.ts src/api/routes/moderation/__tests__/approvalHistoryRoutes.test.ts`
Expected: all PASS.

Run: `npm run build && (cd dashboard && npm run build)`
Expected: both succeed.

- [ ] **Step 3: Commit**

```bash
git add package.json
git commit -m "chore: bump version for approval history (phase 2)"
```

**✅ Phase 2 complete.**

---

## Self-Review (completed during authoring)

- **Spec coverage:** global searchable history (Tasks 3, 6) ✓; resolved-only + status filter (Task 2 query, Task 6 chips) ✓; metadata-by-default + on-demand media (Task 6 lazy `getApprovalMedia`) ✓; reliable reason column + backfill + both reject paths (Tasks 1, 4) ✓; reverse rejection w/ re-apply guard (Task 9) ✓; reverse approval (Task 9) ✓; audit notes (Tasks 8, 10, 12) ✓; ban from history (Task 10, 12) ✓; permissions (top note + Task 12 gating) ✓; stale-media graceful state (Task 6) ✓; build-based verification + version bumps (Tasks 7, 13) ✓.
- **Deviation from spec:** "admin-only" actions → `moderation.actions` (the dashboard has no mod/admin split). Documented in the Permission model note with a tightening option. **Confirm with maintainer.**
- **Type consistency:** `ApprovalHistoryRow` (service) → `ApprovalHistoryEntry` (client) field names align (camelCase, `mediaCount`, `rejectionReasonText`, `noteCount`, `isArchived`). Action handler names match their route registrations and client calls. `reverseRejection(approvalId, adminId)` signature consistent across service, handler, and test.
- **Known verify-before-coding flags (called out inline):** media item field/URL (`m.fileId`, `/api/proxy/moderation/media/:fileId`), `useAuth` import path, and potential `./user` circular import in `approvalService.ts` — each task notes the check.
```
