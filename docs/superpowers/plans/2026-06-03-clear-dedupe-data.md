# Clear Duplicate-Detection Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give an admin a single, deliberate "clear duplicate-detection data" action (dashboard button + API endpoint) that wipes all dedup memory (tiers 0/1/2) on a bot-token switch, while preserving message history and the admin media blocklist.

**Architecture:** A transactional service deletes the dedup-specific rows and `files`; `messages.file_id` is `ON DELETE SET NULL`, so history survives and the dedup JOIN matches nothing afterward. An admin-only Express endpoint wraps the service, audit-logs the action, and returns per-table counts. A dashboard Danger-Zone card on the Stats page calls the endpoint behind a confirm modal.

**Tech Stack:** TypeScript, Express, `pg` (raw SQL via `transaction()` helper), Jest (bot tests), React + @tanstack/react-query + Vite (dashboard).

**Reference spec:** `docs/superpowers/specs/2026-06-03-clear-dedupe-data-design.md`

**Key verified facts (do not re-derive):**
- `messages.file_id → files(id) ON DELETE SET NULL` (migration 046). Deleting `files` nulls the link, preserving message rows.
- `dedupe_whitelist.file_id_a/b → files(id) ON DELETE CASCADE` (migration 135).
- `dedupe_disputes` / `dispute_candidates` file refs are `ON DELETE SET NULL` (migration 136); we delete those rows explicitly.
- **Use `DELETE FROM files`, never `TRUNCATE`** — TRUNCATE ignores SET NULL and would cascade into `messages`.
- Transaction helper: `transaction<T>(cb: (client: PoolClient) => Promise<T>)` in `src/db/transactions.ts`. `client.query(...)` returns a result with `.rowCount`.
- Audit helper: `auditAdminAction(adminAlias: string, action: string, details?: string)` in `src/utils/auditLog.ts`.
- API role guard: `requireAdmin` from `src/api/middleware/roleMiddleware.ts`. Authenticated user is `req.user` (full user object incl. `id`, `alias`).
- Moderation router (`src/api/routes/moderation/index.ts`) already applies `requireAuthOrApiKey` + `requireMod` to all sub-routers.
- Dashboard auth: `useAuth()` exposes `isSuperAdmin` and `hasPermission(botId, perm)`; the API's admin check is the `manage_settings` permission. `useBot()` exposes `currentBot`.
- Dashboard API base: `getBotApi()` in `dashboard/src/api/apiBase.ts` (axios instance, bot-scoped).

---

## File Structure

- **Create** `src/bot/services/dedupeAdminService.ts` — `clearDedupeData()` service + `ClearDedupeResult` type. One responsibility: the transactional wipe.
- **Create** `src/api/routes/moderation/dedupeRoutes.ts` — `handleClearDedupe(req, res)` + router exposing `POST /clear`, admin-gated.
- **Modify** `src/api/routes/moderation/index.ts` — mount the new router under `/dedupe`.
- **Create** `src/api/routes/moderation/__tests__/dedupeRoutes.test.ts` — unit tests for `handleClearDedupe` (mocked req/res, mocked service + audit).
- **Modify** `dashboard/src/api/moderationApi.ts` — add `ClearDedupeResult` type + `clearDedupeData()` client fn.
- **Create** `dashboard/src/components/ClearDedupeCard.tsx` — admin-only Danger-Zone card with confirm modal + mutation.
- **Modify** `dashboard/src/pages/StatsPage.tsx` — render `<ClearDedupeCard />` next to `<PhashStatusWidget />`.
- **Modify** `package.json` — version `3.32.3` → `3.33.0`.

---

## Task 1: Dedup-wipe service

**Files:**
- Create: `src/bot/services/dedupeAdminService.ts`

- [ ] **Step 1: Write the service**

Create `src/bot/services/dedupeAdminService.ts`:

```typescript
/**
 * Dedupe Admin Service
 *
 * Provides the "clean slate" wipe used when the lobby switches to a new bot
 * token. Deletes all duplicate-detection memory (tier 0/1 exact-match via
 * files.file_unique_id, tier 2 perceptual hashes via files.phash/frame_hashes)
 * plus the cross-user dispute surface, in a single transaction.
 *
 * Intentionally does NOT touch `blocked_media` (admin content blocklist) or
 * the `messages` table. Deleting `files` relies on the
 * `messages.file_id ... ON DELETE SET NULL` FK to preserve message history
 * while severing the dedup JOIN.
 *
 * MUST use DELETE (not TRUNCATE) on `files`: TRUNCATE ignores ON DELETE SET NULL.
 */
import { transaction } from "../../db/transactions";
import { logger } from "../../utils/logger";

export interface ClearDedupeResult {
  files: number;
  disputes: number;
  candidates: number;
  whitelist: number;
}

export async function clearDedupeData(): Promise<ClearDedupeResult> {
  return transaction<ClearDedupeResult>(async (client) => {
    // Order respects FKs: dispute tables reference files + messages; delete
    // them before files. dedupe_whitelist also cascades from the files delete,
    // but we delete it explicitly so the returned count is accurate.
    const candidates = await client.query("DELETE FROM dispute_candidates");
    const disputes = await client.query("DELETE FROM dedupe_disputes");
    const whitelist = await client.query("DELETE FROM dedupe_whitelist");
    const files = await client.query("DELETE FROM files");

    const result: ClearDedupeResult = {
      files: files.rowCount ?? 0,
      disputes: disputes.rowCount ?? 0,
      candidates: candidates.rowCount ?? 0,
      whitelist: whitelist.rowCount ?? 0,
    };

    logger.warn("[dedupeAdmin] Cleared duplicate-detection data", result);
    return result;
  });
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "dedupeAdminService" || echo "no errors in dedupeAdminService"`
Expected: `no errors in dedupeAdminService`

- [ ] **Step 3: Commit**

```bash
git add src/bot/services/dedupeAdminService.ts
git commit -m "feat(dedupe): add clearDedupeData service for bot-switch clean slate"
```

---

## Task 2: Admin API endpoint + handler test

**Files:**
- Create: `src/api/routes/moderation/dedupeRoutes.ts`
- Create: `src/api/routes/moderation/__tests__/dedupeRoutes.test.ts`
- Modify: `src/api/routes/moderation/index.ts`

- [ ] **Step 1: Write the failing test**

Create `src/api/routes/moderation/__tests__/dedupeRoutes.test.ts`:

```typescript
import { handleClearDedupe } from "../dedupeRoutes";
import * as dedupeAdminService from "../../../../bot/services/dedupeAdminService";
import * as auditLog from "../../../../utils/auditLog";

jest.mock("../../../../bot/services/dedupeAdminService");
jest.mock("../../../../utils/auditLog");

function mockRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("handleClearDedupe", () => {
  beforeEach(() => jest.clearAllMocks());

  it("clears data, audit-logs, and returns counts on success", async () => {
    const cleared = { files: 12, disputes: 3, candidates: 1, whitelist: 2 };
    (dedupeAdminService.clearDedupeData as jest.Mock).mockResolvedValue(cleared);
    (auditLog.auditAdminAction as jest.Mock).mockResolvedValue(undefined);

    const req: any = { user: { id: 7, alias: "rootadmin" } };
    const res = mockRes();

    await handleClearDedupe(req, res);

    expect(dedupeAdminService.clearDedupeData).toHaveBeenCalledTimes(1);
    expect(auditLog.auditAdminAction).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ cleared });
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it("returns 500 when the service throws", async () => {
    (dedupeAdminService.clearDedupeData as jest.Mock).mockRejectedValue(new Error("db down"));

    const req: any = { user: { id: 7, alias: "rootadmin" } };
    const res = mockRes();

    await handleClearDedupe(req, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: "Failed to clear dedupe data" });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest src/api/routes/moderation/__tests__/dedupeRoutes.test.ts`
Expected: FAIL — cannot find module `../dedupeRoutes` (handler not created yet).

- [ ] **Step 3: Write the route + handler**

Create `src/api/routes/moderation/dedupeRoutes.ts`:

```typescript
/**
 * Dedupe Admin Routes
 * Destructive maintenance for duplicate-detection data — admin only.
 */
import { Router, Request, Response } from "express";
import { requireAdmin } from "../../middleware/roleMiddleware";
import { logger } from "../../../utils/logger";
import { clearDedupeData } from "../../../bot/services/dedupeAdminService";
import { auditAdminAction } from "../../../utils/auditLog";

const router = Router({ mergeParams: true });

/** POST /api/moderation/dedupe/clear */
export async function handleClearDedupe(req: Request, res: Response): Promise<void> {
  try {
    const cleared = await clearDedupeData();

    const alias = (req as any).user?.alias ?? "unknown-admin";
    await auditAdminAction(
      alias,
      "Cleared duplicate-detection data",
      `files=${cleared.files}, disputes=${cleared.disputes}, ` +
        `candidates=${cleared.candidates}, whitelist=${cleared.whitelist}`
    );

    res.json({ cleared });
  } catch (error) {
    logger.error("[API] Error clearing dedupe data", { error });
    res.status(500).json({ error: "Failed to clear dedupe data" });
  }
}

// Admin-only on top of the moderation router's requireMod.
router.post("/clear", requireAdmin, handleClearDedupe);

export default router;
```

- [ ] **Step 4: Mount the router**

In `src/api/routes/moderation/index.ts`, add the import alongside the others:

```typescript
import dedupeRoutes from "./dedupeRoutes";
```

And add the mount alongside the other `router.use(...)` calls (after the disputes mount):

```typescript
// Dedupe admin routes: /dedupe/clear (admin-only clean slate)
router.use("/dedupe", dedupeRoutes);
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx jest src/api/routes/moderation/__tests__/dedupeRoutes.test.ts`
Expected: PASS (2 passing).

- [ ] **Step 6: Commit**

```bash
git add src/api/routes/moderation/dedupeRoutes.ts src/api/routes/moderation/__tests__/dedupeRoutes.test.ts src/api/routes/moderation/index.ts
git commit -m "feat(dedupe): admin POST /moderation/dedupe/clear endpoint"
```

---

## Task 3: Dashboard API client function

**Files:**
- Modify: `dashboard/src/api/moderationApi.ts`

- [ ] **Step 1: Add the type and client fn**

At the end of `dashboard/src/api/moderationApi.ts`, append:

```typescript
// ---------------------------------------------------------------------------
// Dedupe admin (clean slate on bot switch)
// ---------------------------------------------------------------------------

export interface ClearDedupeResult {
  files: number;
  disputes: number;
  candidates: number;
  whitelist: number;
}

/** Wipes all duplicate-detection data (tier 0/1/2). Admin only. */
export async function clearDedupeData(): Promise<{ cleared: ClearDedupeResult }> {
  const { data } = await getBotApi().post('/moderation/dedupe/clear');
  return data;
}
```

- [ ] **Step 2: Verify it type-checks**

Run: `cd dashboard && npx tsc -p tsconfig.app.json --noEmit 2>&1 | grep -E "moderationApi" || echo "no errors in moderationApi"`
Expected: `no errors in moderationApi`

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/api/moderationApi.ts
git commit -m "feat(dashboard): clearDedupeData API client fn"
```

---

## Task 4: Dashboard Danger-Zone card

**Files:**
- Create: `dashboard/src/components/ClearDedupeCard.tsx`
- Modify: `dashboard/src/pages/StatsPage.tsx`

- [ ] **Step 1: Create the card component**

Create `dashboard/src/components/ClearDedupeCard.tsx`:

```tsx
import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, Button, Modal } from './ui';
import { clearDedupeData, type ClearDedupeResult } from '../api/moderationApi';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';

/**
 * Admin-only "Danger Zone" control to wipe all duplicate-detection data when
 * switching to a new bot token. Resets tier 0/1 (file_unique_id exact match)
 * and tier 2 (perceptual hashes). Keeps the admin media blocklist and message
 * history. Irreversible.
 */
const ClearDedupeCard: React.FC = () => {
  const { isSuperAdmin, hasPermission } = useAuth();
  const { currentBot } = useBot();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [result, setResult] = useState<ClearDedupeResult | null>(null);

  const isAdmin =
    isSuperAdmin || (!!currentBot?.id && hasPermission(currentBot.id, 'manage_settings'));

  const mutation = useMutation({
    mutationFn: clearDedupeData,
    onSuccess: (data) => {
      setResult(data.cleared);
      setConfirmOpen(false);
      queryClient.invalidateQueries({ queryKey: ['phash-distribution'] });
    },
  });

  if (!isAdmin) return null;

  return (
    <Card>
      <h3 className="text-lg font-semibold mb-1 text-red-400">Danger Zone</h3>
      <p className="text-sm text-[var(--color-text-secondary)] mb-4">
        Clear all duplicate-detection data for a clean slate when switching to a new bot.
        Wipes file hashes (exact + perceptual), disputes, candidates, and the dedupe
        whitelist. Keeps the blocked-media list and message history. This cannot be undone.
      </p>

      {result && (
        <p className="text-sm text-emerald-400 mb-4">
          Cleared: {result.files} files, {result.disputes} disputes,{' '}
          {result.candidates} candidates, {result.whitelist} whitelist entries.
        </p>
      )}
      {mutation.isError && (
        <p className="text-sm text-red-500 mb-4">Failed to clear dedupe data.</p>
      )}

      <Button variant="danger" onClick={() => setConfirmOpen(true)}>
        Clear duplicate-detection data
      </Button>

      <Modal
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Clear duplicate-detection data?"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              isLoading={mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              Yes, clear everything
            </Button>
          </div>
        }
      >
        <div className="text-sm text-[var(--color-text-secondary)] space-y-2">
          <p>This permanently deletes:</p>
          <ul className="list-disc pl-5">
            <li>All file hashes (exact <code>file_unique_id</code> + perceptual)</li>
            <li>All cross-user duplicate disputes and candidates</li>
            <li>The dedupe whitelist</li>
          </ul>
          <p>
            The blocked-media list and message history are <strong>kept</strong>. This action
            cannot be undone.
          </p>
        </div>
      </Modal>
    </Card>
  );
};

export default ClearDedupeCard;
```

- [ ] **Step 2: Render it on the Stats page**

In `dashboard/src/pages/StatsPage.tsx`, add the import next to the `PhashStatusWidget` import (line 16):

```tsx
import ClearDedupeCard from '../components/ClearDedupeCard';
```

Then, in `renderOverviewTab`, replace the existing perceptual-hash line:

```tsx
      {/* Phase 3: perceptual-hash coverage */}
      <PhashStatusWidget />
```

with:

```tsx
      {/* Phase 3: perceptual-hash coverage */}
      <PhashStatusWidget />

      {/* Admin: clear dedup data on bot switch */}
      <ClearDedupeCard />
```

- [ ] **Step 3: Verify the dashboard type-checks**

Run: `cd dashboard && npx tsc -p tsconfig.app.json --noEmit 2>&1 | grep -E "ClearDedupeCard|StatsPage" || echo "no errors in new dashboard files"`
Expected: `no errors in new dashboard files`

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/components/ClearDedupeCard.tsx dashboard/src/pages/StatsPage.tsx
git commit -m "feat(dashboard): admin Danger-Zone card to clear dedupe data"
```

---

## Task 5: Version bump + full build verification

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump the version**

In `package.json`, change `"version": "3.32.3"` to `"version": "3.33.0"`.

- [ ] **Step 2: Verify the bot build (project build mode)**

Run: `npm run build`
Expected: exits 0, no TypeScript errors. (Per project memory, use the real build — `tsc -b` mode catches errors `--noEmit` misses. Do NOT gate on `npm run lint`.)

- [ ] **Step 3: Verify the dashboard build**

Run: `cd dashboard && npm run build`
Expected: exits 0, Vite build succeeds.

- [ ] **Step 4: Run the new test once more**

Run: `npx jest src/api/routes/moderation/__tests__/dedupeRoutes.test.ts`
Expected: PASS (2 passing).

- [ ] **Step 5: Commit**

```bash
git add package.json
git commit -m "chore: bump version to 3.33.0 for clear-dedupe-data feature"
```

---

## Self-Review Notes

- **Spec coverage:** Service (Task 1) ✓; admin API + audit (Task 2) ✓; dashboard client (Task 3) ✓; Danger-Zone UI + confirm modal naming kept/wiped scope (Task 4) ✓; version bump + build verification (Task 5) ✓. `blocked_media` untouched ✓ (no DELETE against it anywhere). `DELETE` not `TRUNCATE` ✓.
- **Type consistency:** `ClearDedupeResult` fields (`files`, `disputes`, `candidates`, `whitelist`) are identical in the service, the API JSON (`{ cleared }`), the dashboard client type, and the card. `clearDedupeData` name matches across bot service and dashboard client (distinct modules, no collision).
- **Admin gating:** API uses `requireAdmin` (manage_settings); UI mirrors it with `isSuperAdmin || hasPermission(currentBot.id, 'manage_settings')`. Defense in depth.
- **No DB integration test:** intentional (no harness exists); the SQL is validated against the verified FK behavior in the spec, and the handler logic is unit-tested with the service mocked.
```