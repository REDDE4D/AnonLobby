# Dedupe Disputes System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move cross-user dedupe disputes out of the generic flag system into a dedicated `dedupe_disputes` table with its own dashboard tab (Disputes), Telegram admin notifications, and three dedupe-specific actions (Confirm duplicate / Whitelist pair / Dismiss).

**Architecture:** Two new tables (`dedupe_disputes` long-lived, `dispute_candidates` 24h TTL). A new bot service + notification service + REST routes + dashboard tab. Tier-1 blocks (no stored file) use a candidate row keyed in the DM's callback data; tier-2 blocks (file already persisted) use inline callback data. The existing `addWhitelistPair` service is reused unchanged; the existing 3-strikes auto-flag logic is untouched.

**Tech Stack:** PostgreSQL, TypeScript, Express, grammy (Telegram), React + tanstack/react-query (dashboard), jest.

**Reference spec:** [`docs/superpowers/specs/2026-05-25-dedupe-disputes-system-design.md`](../specs/2026-05-25-dedupe-disputes-system-design.md)

---

## File Structure

**New files (bot/server):**
- `db/migrations/136_dedupe_disputes.sql` — schema + indexes
- `db/migrations/137_backfill_dedupe_disputes.sql` — migrate legacy dispute-flags
- `src/bot/services/disputeService.ts` — CRUD + state transitions
- `src/bot/services/disputeNotificationService.ts` — admin-group/topic notifications + edit-on-resolve
- `tests/disputeService.test.ts` — unit tests
- `tests/disputeNotificationService.test.ts` — unit tests
- `tests/dedupeCallbacks.disputeMod.test.ts` — mod-side callback tests
- `tests/dedupeCallbacks.disputeUser.test.ts` — user-side callback tests

**New files (dashboard):**
- `dashboard/src/components/moderation/DisputesTab.tsx`
- `dashboard/src/api/disputesApi.ts`

**Modified files:**
- `src/bot/middleware/relay/index.ts:540-555` — write candidate row for tier 1, inline data for tier 2
- `src/bot/handlers/callbacks/dedupeCallbacks.ts` — full rewrite (user-side + mod-side dispute callbacks; remove `handleWhitelistCallback` flag-coupled path)
- `src/bot/services/flagNotificationService.ts:37-40,88-96` — drop `dedupePair` context branch
- `src/api/routes/moderationRoutes.ts` (or new `src/api/routes/disputesRoutes.ts` — see Task 9) — `/disputes` endpoints
- `src/bot/jobs/maintenanceJobs.ts` — add `dispute_candidates` TTL sweep
- `dashboard/src/api/client.ts` — re-export disputes API
- `dashboard/src/api/moderationApi.ts` — `Dispute` type
- `dashboard/src/pages/ModerationPage.tsx` — wire in new tab + badge
- `package.json` — version bump `3.30.0` → `3.31.0`

---

## Task 1: Migration 136 — schema

**Files:**
- Create: `db/migrations/136_dedupe_disputes.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 136_dedupe_disputes.sql
-- Dedicated review surface for cross-user dedupe disputes.
-- Replaces the "createFlag from dispute" path added in cross-user dedupe Phase 2/3.

BEGIN;

-- 1. Status enum
DO $$ BEGIN
  CREATE TYPE dispute_status AS ENUM ('open', 'confirmed_duplicate', 'whitelisted', 'dismissed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. dedupe_disputes (long-lived)
CREATE TABLE IF NOT EXISTS dedupe_disputes (
  id BIGSERIAL PRIMARY KEY,
  disputer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  previous_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  new_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  tier SMALLINT NOT NULL CHECK (tier IN (1, 2)),
  status dispute_status NOT NULL DEFAULT 'open',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMP WITH TIME ZONE,
  resolved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT,
  admin_notification_message_id BIGINT,
  admin_notification_chat_id TEXT,
  UNIQUE (disputer_user_id, previous_message_id)
);

CREATE INDEX IF NOT EXISTS idx_dedupe_disputes_status_created
  ON dedupe_disputes(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dedupe_disputes_original_sender
  ON dedupe_disputes(original_sender_user_id);

-- 3. dispute_candidates (short-lived; tier-1 only)
CREATE TABLE IF NOT EXISTS dispute_candidates (
  id BIGSERIAL PRIMARY KEY,
  telegram_file_id TEXT NOT NULL,
  telegram_file_unique_id TEXT NOT NULL,
  mime_type TEXT,
  media_type TEXT NOT NULL,
  sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_message_id BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  previous_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  tier SMALLINT NOT NULL CHECK (tier IN (1, 2)),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dispute_candidates_expires
  ON dispute_candidates(expires_at);

COMMIT;
```

- [ ] **Step 2: Apply migration**

Run: `npm run migrate`
Expected: prints "Applied 136_dedupe_disputes.sql"; psql shows new tables exist.

- [ ] **Step 3: Commit**

```bash
git add db/migrations/136_dedupe_disputes.sql
git commit -m "feat(db): migration 136 — dedupe_disputes + dispute_candidates"
```

---

## Task 2: disputeService — types + create paths (TDD)

**Files:**
- Create: `src/bot/services/disputeService.ts`
- Create: `tests/disputeService.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/disputeService.test.ts
import { describe, it, expect, vi, beforeEach } 

jest.mock('../src/db', () => ({
  queryOne: jest.fn(),
  queryMany: jest.fn(),
  query: jest.fn(),
}));
jest.mock('../src/bot/services/fileService', () => ({
  getOrCreateFile: jest.fn(),
}));

import { queryOne, queryMany } from '../src/db';
import { getOrCreateFile } from '../src/bot/services/fileService';
import {
  createDisputeInline,
  createDisputeFromCandidate,
} from '../src/bot/services/disputeService';

beforeEach(() => jest.clearAllMocks());

describe('disputeService.createDisputeInline', () => {
  it('inserts a tier-2 dispute with both file IDs', async () => {
    (queryOne as any).mockResolvedValueOnce({ sender_user_id: 42 }); // previous message lookup
    (queryOne as any).mockResolvedValueOnce({ id: 7, status: 'open' }); // INSERT RETURNING

    const dispute = await createDisputeInline({
      disputerUserId: 11,
      previousMessageId: 100,
      newFileId: 200,
      previousFileId: 201,
      tier: 2,
    });

    expect(dispute.id).toBe(7);
    expect(dispute.status).toBe('open');
    expect((queryOne as any).mock.calls[1][1]).toEqual(
      expect.arrayContaining([11, 42, 100, 201, 200, 2])
    );
  });

  it('throws if the previous message no longer exists', async () => {
    (queryOne as any).mockResolvedValueOnce(null);
    await expect(
      createDisputeInline({
        disputerUserId: 11,
        previousMessageId: 100,
        newFileId: 200,
        previousFileId: 201,
        tier: 2,
      })
    ).rejects.toThrow(/previous message/i);
  });
});

describe('disputeService.createDisputeFromCandidate', () => {
  it('reads candidate, creates file, inserts dispute, deletes candidate', async () => {
    (queryOne as any).mockResolvedValueOnce({
      id: 5,
      telegram_file_id: 'tf123',
      telegram_file_unique_id: 'unq123',
      mime_type: 'image/jpeg',
      media_type: 'photo',
      sender_user_id: 11,
      previous_message_id: 100,
      previous_file_id: 201,
      tier: 1,
      expires_at: new Date(Date.now() + 86400000),
    });
    (queryOne as any).mockResolvedValueOnce({ sender_user_id: 42 });
    (getOrCreateFile as any).mockResolvedValueOnce({ id: 200 });
    (queryOne as any).mockResolvedValueOnce({ id: 9, status: 'open' });
    (queryOne as any).mockResolvedValueOnce(undefined); // DELETE

    const dispute = await createDisputeFromCandidate(5, 11);

    expect(dispute.id).toBe(9);
    expect((getOrCreateFile as any)).toHaveBeenCalledWith(
      expect.objectContaining({ file_id: 'tf123', file_unique_id: 'unq123' })
    );
  });

  it('throws if the candidate has expired', async () => {
    (queryOne as any).mockResolvedValueOnce({
      id: 5,
      expires_at: new Date(Date.now() - 1000),
      sender_user_id: 11,
      previous_message_id: 100,
      tier: 1,
    });
    await expect(createDisputeFromCandidate(5, 11)).rejects.toThrow(/expired/i);
  });

  it('throws if the candidate belongs to a different user', async () => {
    (queryOne as any).mockResolvedValueOnce({
      id: 5,
      expires_at: new Date(Date.now() + 86400000),
      sender_user_id: 99,
      previous_message_id: 100,
      tier: 1,
    });
    await expect(createDisputeFromCandidate(5, 11)).rejects.toThrow(/unauthorized|mismatch/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest tests/disputeService.test.ts`
Expected: FAIL — `Cannot find module .../disputeService`.

- [ ] **Step 3: Implement the service**

```typescript
// src/bot/services/disputeService.ts
import { queryOne, queryMany } from "../../db";
import { getOrCreateFile } from "./fileService";

export type DisputeStatus =
  | "open"
  | "confirmed_duplicate"
  | "whitelisted"
  | "dismissed";

export interface Dispute {
  id: number;
  disputer_user_id: number;
  original_sender_user_id: number;
  previous_message_id: number;
  previous_file_id: number | null;
  new_file_id: number | null;
  tier: 1 | 2;
  status: DisputeStatus;
  created_at: Date;
  resolved_at: Date | null;
  resolved_by_user_id: number | null;
  resolution_note: string | null;
  admin_notification_message_id: number | null;
  admin_notification_chat_id: string | null;
}

export async function createDisputeInline(params: {
  disputerUserId: number;
  previousMessageId: number;
  newFileId: number;
  previousFileId: number;
  tier: 1 | 2;
}): Promise<Dispute> {
  const prev = await queryOne<{ sender_user_id: number }>(
    `SELECT sender_user_id FROM messages WHERE id = $1 LIMIT 1`,
    [params.previousMessageId]
  );
  if (!prev) throw new Error("previous message no longer exists");

  const row = await queryOne<Dispute>(
    `INSERT INTO dedupe_disputes
       (disputer_user_id, original_sender_user_id, previous_message_id,
        previous_file_id, new_file_id, tier, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'open')
     ON CONFLICT (disputer_user_id, previous_message_id)
       DO UPDATE SET previous_message_id = EXCLUDED.previous_message_id
     RETURNING *`,
    [
      params.disputerUserId,
      prev.sender_user_id,
      params.previousMessageId,
      params.previousFileId,
      params.newFileId,
      params.tier,
    ]
  );
  return row!;
}

interface CandidateRow {
  id: number;
  telegram_file_id: string;
  telegram_file_unique_id: string;
  mime_type: string | null;
  media_type: string;
  sender_user_id: number;
  previous_message_id: number;
  previous_file_id: number | null;
  tier: 1 | 2;
  expires_at: Date;
}

export async function createDisputeFromCandidate(
  candidateId: number,
  disputerUserId: number
): Promise<Dispute> {
  const cand = await queryOne<CandidateRow>(
    `SELECT * FROM dispute_candidates WHERE id = $1`,
    [candidateId]
  );
  if (!cand) throw new Error("dispute candidate not found");
  if (cand.expires_at.getTime() < Date.now()) {
    throw new Error("dispute candidate has expired");
  }
  if (cand.sender_user_id !== disputerUserId) {
    throw new Error("dispute candidate sender mismatch (unauthorized)");
  }

  const prev = await queryOne<{ sender_user_id: number }>(
    `SELECT sender_user_id FROM messages WHERE id = $1 LIMIT 1`,
    [cand.previous_message_id]
  );
  if (!prev) throw new Error("previous message no longer exists");

  const file = await getOrCreateFile({
    file_id: cand.telegram_file_id,
    file_unique_id: cand.telegram_file_unique_id,
    mime_type: cand.mime_type || undefined,
  } as any);
  const newFileId = file?.id ?? null;

  const row = await queryOne<Dispute>(
    `INSERT INTO dedupe_disputes
       (disputer_user_id, original_sender_user_id, previous_message_id,
        previous_file_id, new_file_id, tier, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'open')
     ON CONFLICT (disputer_user_id, previous_message_id)
       DO UPDATE SET new_file_id = COALESCE(dedupe_disputes.new_file_id, EXCLUDED.new_file_id)
     RETURNING *`,
    [
      disputerUserId,
      prev.sender_user_id,
      cand.previous_message_id,
      cand.previous_file_id,
      newFileId,
      cand.tier,
    ]
  );

  await queryOne(`DELETE FROM dispute_candidates WHERE id = $1`, [candidateId]);
  return row!;
}
```

- [ ] **Step 4: Run tests**

Run: `npx jest tests/disputeService.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/disputeService.ts tests/disputeService.test.ts
git commit -m "feat(service): dispute create paths (inline + candidate-backed)"
```

---

## Task 3: disputeService — resolution + listing + candidate writer (TDD)

**Files:**
- Modify: `src/bot/services/disputeService.ts`
- Modify: `tests/disputeService.test.ts`

- [ ] **Step 1: Add failing tests**

Append to `tests/disputeService.test.ts`:

```typescript
import {
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
  listOpenDisputes,
  getOpenDisputeCount,
  createDisputeCandidate,
  sweepExpiredCandidates,
} from '../src/bot/services/disputeService';
import { addWhitelistPair } from '../src/bot/services/dedupeWhitelistService';
jest.mock('../src/bot/services/dedupeWhitelistService', () => ({
  addWhitelistPair: jest.fn(),
}));

describe('disputeService.confirmDuplicate', () => {
  it('marks the dispute confirmed_duplicate with mod + note', async () => {
    (queryOne as any).mockResolvedValueOnce({ id: 1, status: 'confirmed_duplicate' });
    await confirmDuplicate(1, 99, 'truly the same');
    expect((queryOne as any).mock.calls[0][1]).toEqual([
      'confirmed_duplicate', 99, 'truly the same', 1,
    ]);
  });
});

describe('disputeService.whitelistDispute', () => {
  it('rejects when either file_id is null', async () => {
    (queryOne as any).mockResolvedValueOnce({ id: 1, new_file_id: null, previous_file_id: 7 });
    await expect(whitelistDispute(1, 99)).rejects.toThrow(/missing.*file/i);
  });

  it('adds whitelist pair then marks dispute whitelisted', async () => {
    (queryOne as any).mockResolvedValueOnce({ id: 1, new_file_id: 5, previous_file_id: 7 });
    (queryOne as any).mockResolvedValueOnce({ id: 1, status: 'whitelisted' });
    await whitelistDispute(1, 99, 'pair confirmed distinct');
    expect(addWhitelistPair).toHaveBeenCalledWith(5, 7, 99);
  });
});

describe('disputeService.listOpenDisputes', () => {
  it('returns the rows queryMany returns', async () => {
    (queryMany as any).mockResolvedValueOnce([{ id: 1 }, { id: 2 }]);
    const out = await listOpenDisputes({ limit: 50, offset: 0 });
    expect(out).toHaveLength(2);
  });
});

describe('disputeService.createDisputeCandidate', () => {
  it('inserts a candidate with 24h expiry', async () => {
    (queryOne as any).mockResolvedValueOnce({ id: 77 });
    const id = await createDisputeCandidate({
      telegramFileId: 'tf',
      telegramFileUniqueId: 'unq',
      mimeType: 'image/jpeg',
      mediaType: 'photo',
      senderUserId: 11,
      previousMessageId: 100,
      previousFileId: 201,
      tier: 1,
    });
    expect(id).toBe(77);
    const args = (queryOne as any).mock.calls[0][1];
    expect(args[0]).toBe('tf');
    // expires_at should be ~24h from now
    expect(args[8].getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
  });
});

describe('disputeService.sweepExpiredCandidates', () => {
  it('issues a DELETE on expired rows and returns rowCount', async () => {
    (queryOne as any).mockResolvedValueOnce({ count: 4 });
    const n = await sweepExpiredCandidates();
    expect(n).toBe(4);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest tests/disputeService.test.ts`
Expected: FAIL — functions not exported yet.

- [ ] **Step 3: Implement the new functions**

Append to `src/bot/services/disputeService.ts`:

```typescript
import { addWhitelistPair } from "./dedupeWhitelistService";

async function setResolution(
  disputeId: number,
  status: DisputeStatus,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  const row = await queryOne<Dispute>(
    `UPDATE dedupe_disputes
        SET status = $1, resolved_by_user_id = $2, resolution_note = $3, resolved_at = NOW()
      WHERE id = $4 AND status = 'open'
      RETURNING *`,
    [status, modUserId, note ?? null, disputeId]
  );
  if (!row) throw new Error("dispute not found or already resolved");
  return row;
}

export async function confirmDuplicate(
  disputeId: number,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  return setResolution(disputeId, "confirmed_duplicate", modUserId, note);
}

export async function whitelistDispute(
  disputeId: number,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  const dispute = await queryOne<Dispute>(
    `SELECT * FROM dedupe_disputes WHERE id = $1 LIMIT 1`,
    [disputeId]
  );
  if (!dispute) throw new Error("dispute not found");
  if (!dispute.new_file_id || !dispute.previous_file_id) {
    throw new Error("dispute is missing one or both file IDs — cannot whitelist");
  }
  await addWhitelistPair(dispute.new_file_id, dispute.previous_file_id, modUserId);
  return setResolution(disputeId, "whitelisted", modUserId, note);
}

export async function dismissDispute(
  disputeId: number,
  modUserId: number,
  note?: string
): Promise<Dispute> {
  return setResolution(disputeId, "dismissed", modUserId, note);
}

export interface DisputeListItem extends Dispute {
  disputer_alias: string | null;
  original_sender_alias: string | null;
  disputer_reputation: number | null;
  original_sender_reputation: number | null;
  previous_message_type: string | null;
  previous_message_caption: string | null;
  previous_message_created_at: Date | null;
  previous_telegram_file_id: string | null;
  previous_mime_type: string | null;
  new_telegram_file_id: string | null;
  new_mime_type: string | null;
}

export async function listOpenDisputes(opts: {
  limit: number;
  offset: number;
}): Promise<DisputeListItem[]> {
  return queryMany<DisputeListItem>(
    `SELECT d.*,
            u_disp.alias AS disputer_alias,
            u_disp.reputation AS disputer_reputation,
            u_orig.alias AS original_sender_alias,
            u_orig.reputation AS original_sender_reputation,
            m.type AS previous_message_type,
            m.caption AS previous_message_caption,
            m.created_at AS previous_message_created_at,
            f_prev.file_id AS previous_telegram_file_id,
            f_prev.mime_type AS previous_mime_type,
            f_new.file_id AS new_telegram_file_id,
            f_new.mime_type AS new_mime_type
       FROM dedupe_disputes d
       LEFT JOIN users u_disp ON d.disputer_user_id = u_disp.id
       LEFT JOIN users u_orig ON d.original_sender_user_id = u_orig.id
       LEFT JOIN messages m ON d.previous_message_id = m.id
       LEFT JOIN files f_prev ON d.previous_file_id = f_prev.id
       LEFT JOIN files f_new ON d.new_file_id = f_new.id
      WHERE d.status = 'open'
      ORDER BY d.created_at DESC
      LIMIT $1 OFFSET $2`,
    [opts.limit, opts.offset]
  );
}

export async function getOpenDisputeCount(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM dedupe_disputes WHERE status = 'open'`
  );
  return row ? parseInt(row.count, 10) : 0;
}

export async function createDisputeCandidate(params: {
  telegramFileId: string;
  telegramFileUniqueId: string;
  mimeType: string | null;
  mediaType: string;
  senderUserId: number;
  previousMessageId: number;
  previousFileId: number | null;
  tier: 1 | 2;
}): Promise<number> {
  const expiresAt = new Date(Date.now() + 24 * 3600 * 1000);
  const row = await queryOne<{ id: number }>(
    `INSERT INTO dispute_candidates
       (telegram_file_id, telegram_file_unique_id, mime_type, media_type,
        sender_user_id, previous_message_id, previous_file_id, tier, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      params.telegramFileId,
      params.telegramFileUniqueId,
      params.mimeType,
      params.mediaType,
      params.senderUserId,
      params.previousMessageId,
      params.previousFileId,
      params.tier,
      expiresAt,
    ]
  );
  return row!.id;
}

export async function sweepExpiredCandidates(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    `WITH deleted AS (
       DELETE FROM dispute_candidates WHERE expires_at < NOW() RETURNING id
     ) SELECT COUNT(*)::text AS count FROM deleted`
  );
  return row ? parseInt(row.count, 10) : 0;
}
```

Adjust the existing test's `addWhitelistPair` mock placement so the `jest.mock` block sits at the top of the file with the other mocks.

- [ ] **Step 4: Run tests**

Run: `npx jest tests/disputeService.test.ts`
Expected: PASS (10 tests total).

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/disputeService.ts tests/disputeService.test.ts
git commit -m "feat(service): dispute resolution + listing + candidate writer/sweeper"
```

---

## Task 4: Candidate TTL sweep — add to maintenance jobs

**Files:**
- Modify: `src/bot/jobs/maintenanceJobs.ts`

- [ ] **Step 1: Inspect existing cron pattern**

Run: `sed -n '1,60p' src/bot/jobs/maintenanceJobs.ts`
Expected: file imports `cron` from `node-cron`, uses `cron.schedule("0 */6 * * *", async () => { … })` pattern, uses `jobMutex.tryAcquire`.

- [ ] **Step 2: Append the new cron job**

Add at the bottom of `setupMaintenanceJobs()`:

```typescript
  // Sweep expired dispute candidates every hour
  cron.schedule("15 * * * *", async () => {
    if (!jobMutex.tryAcquire("Dispute Candidate Sweep")) return;
    logger.info("Running Dispute Candidate Sweep");
    await logScheduledJob("🧹 Dispute Candidate Sweep", "started");
    try {
      const { sweepExpiredCandidates } = await import(
        "../services/disputeService"
      );
      const n = await sweepExpiredCandidates();
      await logScheduledJob(
        "🧹 Dispute Candidate Sweep",
        "completed",
        `Removed ${n} expired dispute candidate(s)`
      );
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);
      logger.error("Dispute candidate sweep failed", { error });
      await logCriticalError("Dispute Candidate Sweep", errorMsg);
    } finally {
      jobMutex.release("Dispute Candidate Sweep");
    }
  });
```

- [ ] **Step 3: Compile**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: no errors related to this file. (Repo-level lint is broken per project memory — rely on tsc.)

- [ ] **Step 4: Commit**

```bash
git add src/bot/jobs/maintenanceJobs.ts
git commit -m "feat(jobs): hourly sweep of expired dispute candidates"
```

---

## Task 5: disputeNotificationService (TDD)

**Files:**
- Create: `src/bot/services/disputeNotificationService.ts`
- Create: `tests/disputeNotificationService.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/disputeNotificationService.test.ts
import { describe, it, expect, vi, beforeEach } 

jest.mock('../src/utils/dynamicSettings', () => ({
  getAdminGroupChatId: jest.fn(() => '-100123'),
  getFlagTopicId: jest.fn(() => null),
}));
jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    getTopicsEnabled: () => false,
    getTopicsFlagRouting: () => 'admin_group',
  },
}));
jest.mock('../src/db', () => ({
  queryOne: jest.fn(async () => undefined),
  saveTopicMessage: jest.fn(async () => undefined),
}));

import { sendDisputeNotification, editDisputeNotificationResolved } from '../src/bot/services/disputeNotificationService';

beforeEach(() => jest.clearAllMocks());

describe('sendDisputeNotification', () => {
  it('sends to admin group with three buttons and records the message id', async () => {
    const sendMessage = jest.fn(async () => ({ message_id: 777 }));
    const dispute = {
      id: 42, tier: 1 as const, disputer_user_id: 11, original_sender_user_id: 22,
      previous_message_id: 100, previous_file_id: null, new_file_id: null,
      status: 'open' as const, created_at: new Date(),
      resolved_at: null, resolved_by_user_id: null, resolution_note: null,
      admin_notification_message_id: null, admin_notification_chat_id: null,
    };
    const api = { sendMessage } as any;
    await sendDisputeNotification(api, dispute, {
      disputerAlias: 'Alice', originalSenderAlias: 'Bob',
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [, , opts] = sendMessage.mock.calls[0] as any[];
    const callbacks = opts.reply_markup.inline_keyboard.flat().map((b: any) => b.callback_data);
    expect(callbacks).toEqual([
      'dispute_confirm:42',
      'dispute_whitelist:42',
      'dispute_dismiss:42',
    ]);
  });
});

describe('editDisputeNotificationResolved', () => {
  it('edits the message text + clears keyboard when admin_notification_message_id is set', async () => {
    const editMessageText = jest.fn(async () => ({}));
    const api = { editMessageText } as any;
    await editDisputeNotificationResolved(api, {
      id: 42, status: 'whitelisted' as const, tier: 1 as const,
      admin_notification_message_id: 777, admin_notification_chat_id: '-100123',
      disputer_user_id: 11, original_sender_user_id: 22, previous_message_id: 100,
      previous_file_id: 5, new_file_id: 7, created_at: new Date(),
      resolved_at: new Date(), resolved_by_user_id: 99, resolution_note: 'ok',
    } as any);
    expect(editMessageText).toHaveBeenCalledTimes(1);
    expect(editMessageText.mock.calls[0][0]).toBe('-100123');
    expect(editMessageText.mock.calls[0][1]).toBe(777);
  });

  it('is a no-op when admin_notification_message_id is null', async () => {
    const editMessageText = jest.fn();
    const api = { editMessageText } as any;
    await editDisputeNotificationResolved(api, {
      id: 42, admin_notification_message_id: null, admin_notification_chat_id: null,
    } as any);
    expect(editMessageText).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest tests/disputeNotificationService.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the service**

```typescript
// src/bot/services/disputeNotificationService.ts
import { Api, InlineKeyboard } from "grammy";
import { logger } from "../../utils/logger";
import * as dynamicSettings from "../../utils/dynamicSettings";
import { settingsManager } from "../../utils/settingsManager";
import { escapeHtml } from "../../utils/telegram";
import { queryOne, saveTopicMessage } from "../../db";
import type { Dispute } from "./disputeService";

interface DisputeNotificationOpts {
  disputerAlias: string;
  originalSenderAlias: string;
}

export async function sendDisputeNotification(
  telegram: Api,
  dispute: Dispute,
  opts: DisputeNotificationOpts
): Promise<void> {
  const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
  if (!adminGroupChatId) {
    logger.warn("No admin group configured; skipping dispute notification", {
      disputeId: dispute.id,
    });
    return;
  }

  const text =
    `🟠 <b>Cross-user duplicate dispute</b>  (#${dispute.id}, tier ${dispute.tier})\n\n` +
    `<b>Disputer:</b> ${escapeHtml(opts.disputerAlias)} <code>(ID ${dispute.disputer_user_id})</code>\n` +
    `<b>Original sender:</b> ${escapeHtml(opts.originalSenderAlias)} <code>(ID ${dispute.original_sender_user_id})</code>\n\n` +
    `The system matched these as the same media. ` +
    `The disputer says they are not duplicates. ` +
    `Review both files on the dashboard or use the buttons below.`;

  const keyboard = new InlineKeyboard()
    .text("✅ Confirm duplicate", `dispute_confirm:${dispute.id}`)
    .text("🆗 Whitelist pair", `dispute_whitelist:${dispute.id}`)
    .row()
    .text("🗑️ Dismiss", `dispute_dismiss:${dispute.id}`);

  const flagTopicIdStr = dynamicSettings.getFlagTopicId();
  const flagTopicId = flagTopicIdStr ? parseInt(flagTopicIdStr, 10) : undefined;
  const sendOptions: any = { parse_mode: "HTML", reply_markup: keyboard };
  if (flagTopicId) sendOptions.message_thread_id = flagTopicId;

  const sent = await telegram.sendMessage(adminGroupChatId, text, sendOptions);

  await queryOne(
    `UPDATE dedupe_disputes
        SET admin_notification_message_id = $1, admin_notification_chat_id = $2
      WHERE id = $3`,
    [sent.message_id, adminGroupChatId, dispute.id]
  );

  if (flagTopicId) {
    await saveTopicMessage(
      sent.message_id,
      parseInt(adminGroupChatId, 10),
      flagTopicId,
      "flag"
    );
  }

  // Suppress unused-import lint for settingsManager — kept for future routing parity
  void settingsManager;
}

export async function editDisputeNotificationResolved(
  telegram: Api,
  dispute: Dispute
): Promise<void> {
  if (!dispute.admin_notification_message_id || !dispute.admin_notification_chat_id) return;
  const verb =
    dispute.status === "whitelisted"
      ? "Whitelisted ✅"
      : dispute.status === "confirmed_duplicate"
        ? "Confirmed duplicate ✅"
        : dispute.status === "dismissed"
          ? "Dismissed 🗑️"
          : dispute.status;
  const text =
    `🟠 <b>Cross-user duplicate dispute</b>  (#${dispute.id})\n` +
    `<b>Resolution:</b> ${verb} by mod ${dispute.resolved_by_user_id ?? "?"}` +
    (dispute.resolution_note ? `\n<b>Note:</b> ${escapeHtml(dispute.resolution_note)}` : "");
  try {
    await telegram.editMessageText(
      dispute.admin_notification_chat_id,
      dispute.admin_notification_message_id,
      text,
      { parse_mode: "HTML", reply_markup: { inline_keyboard: [] } }
    );
  } catch (err) {
    logger.warn("Failed to edit dispute notification (likely too old)", { err, disputeId: dispute.id });
  }
}
```

- [ ] **Step 4: Run tests**

Run: `npx jest tests/disputeNotificationService.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/disputeNotificationService.ts tests/disputeNotificationService.test.ts
git commit -m "feat(service): dispute notifications (send + edit-on-resolve)"
```

---

## Task 6: Relay middleware — write candidate for tier 1, inline for tier 2

**Files:**
- Modify: `src/bot/middleware/relay/index.ts` (around lines 533-573)

- [ ] **Step 1: Read the current block**

Run: `sed -n '533,575p' src/bot/middleware/relay/index.ts`
Expected: see the existing `else` branch that builds the dispute button with the conditional `prevFileId ? long : short` callback.

- [ ] **Step 2: Replace the dispute-button builder**

Replace lines `533-555` (the `else { … }` block whose body builds the `"⚠️ Duplicate Media Detected"` message with the keyboard) with:

```typescript
      } else {
        // Build the dispute callback payload. Two shapes:
        //   tier 2 (file already stored): inline IDs — `dedupe_dispute:t2:<prevMsg>:<newFid>:<prevFid>`
        //   tier 1 (file not stored): persist a short-lived candidate row and pass its ID
        let disputeCallback: string;
        const prevFid = (dupResult as any).previousFileId as number | undefined;
        if (dupResult.tier === 2 && prevFid) {
          // Tier 2 requires tier2Ctx with newFileId — currently dead at this call
          // site but plumbed for the future. Fall back to candidate path if missing.
          const newFid = (dupResult as any).newFileId as number | undefined;
          if (newFid) {
            disputeCallback = `dedupe_dispute:t2:${dupResult.previousMessageId}:${newFid}:${prevFid}`;
          } else {
            disputeCallback = await buildTier1Candidate();
          }
        } else {
          disputeCallback = await buildTier1Candidate();
        }

        async function buildTier1Candidate(): Promise<string> {
          const fileData = extractFileData(msg);
          const { createDisputeCandidate } = await import(
            "../../services/disputeService"
          );
          const candidateId = await createDisputeCandidate({
            telegramFileId: fileData?.file_id ?? "",
            telegramFileUniqueId: fileData?.file_unique_id ?? "",
            mimeType: fileData?.mime_type ?? null,
            mediaType: messageType,
            senderUserId: ctx.dbUser!.id,
            previousMessageId: dupResult.previousMessageId,
            previousFileId: prevFid ?? null,
            tier: dupResult.tier === 2 ? 2 : 1,
          });
          return `dedupe_dispute:c:${candidateId}`;
        }

        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Duplicate Media Detected</b>\n\n" +
            "This media was already shared in the lobby recently.",
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [[
                { text: "This isn't a duplicate", callback_data: disputeCallback },
              ]],
            },
          }
        );
```

Then ensure `extractFileData` is imported at the top of the file:

```typescript
import { extractFileData } from "../../services/mediaService";
```

(If already imported, no change.)

- [ ] **Step 3: Compile**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: no errors in `src/bot/middleware/relay/index.ts`.

- [ ] **Step 4: Run existing relay tests as smoke**

Run: `npx jest tests/duplicateDetectorEvaluate.test.ts tests/evaluateDuplicateTier2.test.ts`
Expected: PASS (these test the evaluator, not the relay middleware, so still pass).

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/index.ts
git commit -m "feat(relay): emit candidate row for tier-1 disputes, inline IDs for tier-2"
```

---

## Task 7: Rewrite dedupeCallbacks (user-side) (TDD)

**Files:**
- Modify: `src/bot/handlers/callbacks/dedupeCallbacks.ts`
- Create: `tests/dedupeCallbacks.disputeUser.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/dedupeCallbacks.disputeUser.test.ts
import { describe, it, expect, vi, beforeEach } 

jest.mock('../src/bot/services/disputeService', () => ({
  createDisputeFromCandidate: jest.fn(),
  createDisputeInline: jest.fn(),
}));
jest.mock('../src/bot/services/disputeNotificationService', () => ({
  sendDisputeNotification: jest.fn(),
  editDisputeNotificationResolved: jest.fn(),
}));
jest.mock('../src/bot/services/user', () => ({
  getUserById: jest.fn(async (id: number) => ({ id, alias: `user${id}`, role_id: 0 })),
}));

import { handleUserDisputeCallback } from '../src/bot/handlers/callbacks/dedupeCallbacks';
import { createDisputeFromCandidate, createDisputeInline } from '../src/bot/services/disputeService';
import { sendDisputeNotification } from '../src/bot/services/disputeNotificationService';

beforeEach(() => jest.clearAllMocks());

function fakeCtx(matchArr: any[]) {
  return {
    match: matchArr,
    dbUser: { id: 11, alias: 'Alice', role_id: 0 },
    api: {},
    answerCallbackQuery: jest.fn(async () => {}),
    editMessageReplyMarkup: jest.fn(async () => {}),
  } as any;
}

describe('handleUserDisputeCallback (candidate path)', () => {
  it('creates dispute from candidate id and notifies admins', async () => {
    (createDisputeFromCandidate as any).mockResolvedValueOnce({
      id: 42, tier: 1, disputer_user_id: 11, original_sender_user_id: 22,
      previous_message_id: 100, previous_file_id: null, new_file_id: 200,
      status: 'open',
    });
    const ctx = fakeCtx([undefined, 'c', '55', undefined, undefined, undefined]);
    await handleUserDisputeCallback(ctx);
    expect(createDisputeFromCandidate).toHaveBeenCalledWith(55, 11);
    expect(sendDisputeNotification).toHaveBeenCalledTimes(1);
    expect(ctx.editMessageReplyMarkup).toHaveBeenCalled();
  });
});

describe('handleUserDisputeCallback (inline tier-2 path)', () => {
  it('creates dispute inline from prev/new/file IDs', async () => {
    (createDisputeInline as any).mockResolvedValueOnce({
      id: 43, tier: 2, disputer_user_id: 11, original_sender_user_id: 22,
      previous_message_id: 100, previous_file_id: 7, new_file_id: 5,
      status: 'open',
    });
    const ctx = fakeCtx([undefined, 't2', undefined, '100', '5', '7']);
    await handleUserDisputeCallback(ctx);
    expect(createDisputeInline).toHaveBeenCalledWith({
      disputerUserId: 11,
      previousMessageId: 100,
      newFileId: 5,
      previousFileId: 7,
      tier: 2,
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest tests/dedupeCallbacks.disputeUser.test.ts`
Expected: FAIL — `handleUserDisputeCallback` not exported.

- [ ] **Step 3: Rewrite the user-side callback**

Replace the entire contents of `src/bot/handlers/callbacks/dedupeCallbacks.ts` with:

```typescript
import { Composer } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger, logError } from "../../../utils/logger";
import { safeAnswerCallback } from "./shared/helpers";
import {
  createDisputeFromCandidate,
  createDisputeInline,
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from "../../services/disputeService";
import {
  sendDisputeNotification,
  editDisputeNotificationResolved,
} from "../../services/disputeNotificationService";
import { getUserById } from "../../services/user";

export const dedupeCallbacks = new Composer<BotContext>();

/**
 * User-side dispute callback. Two payload shapes:
 *   `dedupe_dispute:c:<candidateId>`              — tier-1 candidate-backed
 *   `dedupe_dispute:t2:<prevMsg>:<newFid>:<prevFid>` — tier-2 inline
 *
 * Exported for unit tests so we don't need to spin up a Composer.
 */
export async function handleUserDisputeCallback(ctx: any): Promise<void> {
  const userId = ctx.dbUser?.id;
  if (!userId) {
    await safeAnswerCallback(ctx, "Unauthorized.");
    return;
  }

  try {
    const kind = ctx.match[1];
    let dispute: any;

    if (kind === "c") {
      const candidateId = parseInt(ctx.match[2], 10);
      if (!candidateId) {
        await safeAnswerCallback(ctx, "Invalid request.");
        return;
      }
      dispute = await createDisputeFromCandidate(candidateId, userId);
    } else if (kind === "t2") {
      const previousMessageId = parseInt(ctx.match[3], 10);
      const newFileId = parseInt(ctx.match[4], 10);
      const previousFileId = parseInt(ctx.match[5], 10);
      if (!previousMessageId || !newFileId || !previousFileId) {
        await safeAnswerCallback(ctx, "Invalid request.");
        return;
      }
      dispute = await createDisputeInline({
        disputerUserId: userId,
        previousMessageId,
        newFileId,
        previousFileId,
        tier: 2,
      });
    } else {
      await safeAnswerCallback(ctx, "Invalid request.");
      return;
    }

    const [disputer, originalSender] = await Promise.all([
      getUserById(dispute.disputer_user_id),
      getUserById(dispute.original_sender_user_id),
    ]);

    await sendDisputeNotification(ctx.api, dispute, {
      disputerAlias: disputer?.alias ?? `user${dispute.disputer_user_id}`,
      originalSenderAlias:
        originalSender?.alias ?? `user${dispute.original_sender_user_id}`,
    });

    await safeAnswerCallback(ctx, "Reported to moderators. Thanks!");
    logger.info("Cross-user duplicate disputed", {
      userId,
      disputeId: dispute.id,
      tier: dispute.tier,
    });

    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch {
      /* editing may fail if the message is too old; ignore */
    }
  } catch (err) {
    logError(err as Error, { action: "user-dispute-callback" });
    await safeAnswerCallback(ctx, "Something went wrong. Try again later.");
  }
}

dedupeCallbacks.callbackQuery(
  /^dedupe_dispute:(c|t2)(?::(\d+))?(?::(\d+):(\d+):(\d+))?$/,
  handleUserDisputeCallback
);

/** ---------------------- Mod-side callbacks ---------------------- */

async function modGate(ctx: any): Promise<boolean> {
  const user = ctx.dbUser;
  if (!user) {
    await safeAnswerCallback(ctx, "Unauthorized.");
    return false;
  }
  if ((user.role_id ?? 0) < 50) {
    await safeAnswerCallback(ctx, "Mods only.");
    return false;
  }
  return true;
}

export async function handleDisputeConfirmCallback(ctx: any): Promise<void> {
  if (!(await modGate(ctx))) return;
  const disputeId = parseInt(ctx.match[1], 10);
  if (!disputeId) {
    await safeAnswerCallback(ctx, "Invalid request.");
    return;
  }
  try {
    const dispute = await confirmDuplicate(disputeId, ctx.dbUser.id);
    await editDisputeNotificationResolved(ctx.api, dispute);
    await safeAnswerCallback(ctx, "Confirmed as duplicate.");
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch { /* ignore */ }
  } catch (err) {
    logError(err as Error, { action: "dispute-confirm-callback", disputeId });
    await safeAnswerCallback(ctx, "Something went wrong.");
  }
}

export async function handleDisputeWhitelistCallback(ctx: any): Promise<void> {
  if (!(await modGate(ctx))) return;
  const disputeId = parseInt(ctx.match[1], 10);
  if (!disputeId) {
    await safeAnswerCallback(ctx, "Invalid request.");
    return;
  }
  try {
    const dispute = await whitelistDispute(disputeId, ctx.dbUser.id);
    await editDisputeNotificationResolved(ctx.api, dispute);
    await safeAnswerCallback(ctx, "Pair whitelisted.");
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch { /* ignore */ }
  } catch (err) {
    logError(err as Error, { action: "dispute-whitelist-callback", disputeId });
    await safeAnswerCallback(ctx, (err as Error).message || "Something went wrong.");
  }
}

export async function handleDisputeDismissCallback(ctx: any): Promise<void> {
  if (!(await modGate(ctx))) return;
  const disputeId = parseInt(ctx.match[1], 10);
  if (!disputeId) {
    await safeAnswerCallback(ctx, "Invalid request.");
    return;
  }
  try {
    const dispute = await dismissDispute(disputeId, ctx.dbUser.id);
    await editDisputeNotificationResolved(ctx.api, dispute);
    await safeAnswerCallback(ctx, "Dispute dismissed.");
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch { /* ignore */ }
  } catch (err) {
    logError(err as Error, { action: "dispute-dismiss-callback", disputeId });
    await safeAnswerCallback(ctx, "Something went wrong.");
  }
}

dedupeCallbacks.callbackQuery(/^dispute_confirm:(\d+)$/, handleDisputeConfirmCallback);
dedupeCallbacks.callbackQuery(/^dispute_whitelist:(\d+)$/, handleDisputeWhitelistCallback);
dedupeCallbacks.callbackQuery(/^dispute_dismiss:(\d+)$/, handleDisputeDismissCallback);
```

- [ ] **Step 4: Run user-side tests**

Run: `npx jest tests/dedupeCallbacks.disputeUser.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Update old `dedupeWhitelistCallback.test.ts` to use the new mod callback**

Run: `cat tests/dedupeWhitelistCallback.test.ts | head -40`
Read what it tests. Because the old `handleWhitelistCallback` is gone, **delete this test file** — it covered an obsolete code path:

```bash
git rm tests/dedupeWhitelistCallback.test.ts
```

- [ ] **Step 6: Run typecheck**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add src/bot/handlers/callbacks/dedupeCallbacks.ts tests/dedupeCallbacks.disputeUser.test.ts
git commit -m "feat(callbacks): rewrite dedupe callbacks for dispute system (user + mod)"
```

---

## Task 8: Mod-side callback tests (TDD)

**Files:**
- Create: `tests/dedupeCallbacks.disputeMod.test.ts`

- [ ] **Step 1: Write the test**

```typescript
// tests/dedupeCallbacks.disputeMod.test.ts
import { describe, it, expect, vi, beforeEach } 

jest.mock('../src/bot/services/disputeService', () => ({
  confirmDuplicate: jest.fn(),
  whitelistDispute: jest.fn(),
  dismissDispute: jest.fn(),
}));
jest.mock('../src/bot/services/disputeNotificationService', () => ({
  editDisputeNotificationResolved: jest.fn(),
  sendDisputeNotification: jest.fn(),
}));

import {
  handleDisputeConfirmCallback,
  handleDisputeWhitelistCallback,
  handleDisputeDismissCallback,
} from '../src/bot/handlers/callbacks/dedupeCallbacks';
import {
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from '../src/bot/services/disputeService';

beforeEach(() => jest.clearAllMocks());

function modCtx(disputeId: number, roleId = 50) {
  return {
    match: [undefined, String(disputeId)],
    dbUser: { id: 99, alias: 'mod', role_id: roleId },
    api: {},
    answerCallbackQuery: jest.fn(async () => {}),
    editMessageReplyMarkup: jest.fn(async () => {}),
  } as any;
}

describe('dispute mod callbacks', () => {
  it('confirm calls confirmDuplicate', async () => {
    (confirmDuplicate as any).mockResolvedValueOnce({ id: 1, status: 'confirmed_duplicate' });
    await handleDisputeConfirmCallback(modCtx(1));
    expect(confirmDuplicate).toHaveBeenCalledWith(1, 99);
  });

  it('whitelist calls whitelistDispute', async () => {
    (whitelistDispute as any).mockResolvedValueOnce({ id: 1, status: 'whitelisted' });
    await handleDisputeWhitelistCallback(modCtx(1));
    expect(whitelistDispute).toHaveBeenCalledWith(1, 99);
  });

  it('dismiss calls dismissDispute', async () => {
    (dismissDispute as any).mockResolvedValueOnce({ id: 1, status: 'dismissed' });
    await handleDisputeDismissCallback(modCtx(1));
    expect(dismissDispute).toHaveBeenCalledWith(1, 99);
  });

  it('rejects users with role < 50', async () => {
    await handleDisputeConfirmCallback(modCtx(1, 0));
    expect(confirmDuplicate).not.toHaveBeenCalled();
  });

  it('rejects malformed dispute id', async () => {
    const ctx = modCtx(0);
    ctx.match = [undefined, '0'];
    await handleDisputeConfirmCallback(ctx);
    expect(confirmDuplicate).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run**

Run: `npx jest tests/dedupeCallbacks.disputeMod.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 3: Commit**

```bash
git add tests/dedupeCallbacks.disputeMod.test.ts
git commit -m "test(callbacks): dispute mod callbacks (confirm/whitelist/dismiss + gate)"
```

---

## Task 9: Drop `dedupePair` branch from flagNotificationService

**Files:**
- Modify: `src/bot/services/flagNotificationService.ts`

- [ ] **Step 1: Remove the context field and keyboard branch**

Edit `src/bot/services/flagNotificationService.ts`:

1. Delete this block (lines ~36-40):

```typescript
export interface FlagNotificationContext {
  /** If set, the flag was created via a dedupe dispute. The whitelist button
   *  is rendered with this pair. file_id_a + file_id_b are unordered. */
  dedupePair?: { fileIdA: number; fileIdB: number };
}
```

2. Remove the `context?: FlagNotificationContext` parameter from `sendFlagNotification` and update callers (search the codebase first):

```bash
grep -rn "sendFlagNotification" src --include="*.ts" | grep -v "\.d\.ts"
```

Update any caller passing a `context` argument. After Task 7, the only caller passing `{ dedupePair: ... }` was the old `dedupeCallbacks.ts` — already removed.

3. Delete the keyboard branch (~lines 88-96):

```typescript
    // Dedupe-dispute flags get an extra row with the whitelist action.
    if (context?.dedupePair) {
      keyboard
        .row()
        .text(
          "✅ Whitelist pair",
          `dedupe_whitelist:${context.dedupePair.fileIdA}:${context.dedupePair.fileIdB}:${flag.id}`
        );
    }
```

- [ ] **Step 2: Compile**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add src/bot/services/flagNotificationService.ts
git commit -m "refactor(flags): drop dedupePair context — disputes now have their own system"
```

---

## Task 10: REST routes — disputes (TDD via extracted handlers)

**Files:**
- Create: `src/api/routes/disputesRoutes.ts`
- Create: `tests/api/disputesRoutes.test.ts`
- Modify: wherever routes are mounted (`src/api/server.ts` or equivalent — search for `moderationRoutes`)

- [ ] **Step 1: Inspect router mount point**

Run: `grep -rn "moderationRoutes\|/moderation" src/api --include="*.ts" | head -20`
Expected: find the `app.use("/api/moderation", moderationRoutes)` (or similar) line — note the file.

- [ ] **Step 2: Write the failing test**

```typescript
// tests/api/disputesRoutes.test.ts
import { describe, it, expect, vi, beforeEach } 

jest.mock('../../src/bot/services/disputeService', () => ({
  listOpenDisputes: jest.fn(),
  getOpenDisputeCount: jest.fn(),
  confirmDuplicate: jest.fn(),
  whitelistDispute: jest.fn(),
  dismissDispute: jest.fn(),
}));
jest.mock('../../src/bot/services/disputeNotificationService', () => ({
  editDisputeNotificationResolved: jest.fn(),
}));
jest.mock('../../src/api/index', () => ({
  getDashboardBot: () => ({}),
}));

import {
  handleListDisputes,
  handleGetCount,
  handleConfirm,
  handleWhitelist,
  handleDismiss,
} from '../../src/api/routes/disputesRoutes';
import {
  listOpenDisputes,
  getOpenDisputeCount,
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from '../../src/bot/services/disputeService';

beforeEach(() => jest.clearAllMocks());

function mkRes() {
  const res: any = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

describe('GET /disputes', () => {
  it('returns paginated open disputes', async () => {
    (listOpenDisputes as any).mockResolvedValueOnce([{ id: 1 }]);
    const req: any = { query: { limit: '50', offset: '0' }, user: { id: 99 } };
    const res = mkRes();
    await handleListDisputes(req, res);
    expect(listOpenDisputes).toHaveBeenCalledWith({ limit: 50, offset: 0 });
    expect(res.json).toHaveBeenCalledWith({ disputes: [{ id: 1 }] });
  });
});

describe('GET /disputes/count', () => {
  it('returns the open count', async () => {
    (getOpenDisputeCount as any).mockResolvedValueOnce(7);
    const res = mkRes();
    await handleGetCount({} as any, res);
    expect(res.json).toHaveBeenCalledWith({ count: 7 });
  });
});

describe('POST /disputes/:id/confirm', () => {
  it('400s if id invalid', async () => {
    const res = mkRes();
    await handleConfirm({ params: { id: 'abc' }, body: {}, user: { id: 99 } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('200s and calls confirmDuplicate', async () => {
    (confirmDuplicate as any).mockResolvedValueOnce({ id: 1, status: 'confirmed_duplicate' });
    const res = mkRes();
    await handleConfirm({ params: { id: '1' }, body: { note: 'k' }, user: { id: 99 } } as any, res);
    expect(confirmDuplicate).toHaveBeenCalledWith(1, 99, 'k');
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
});

describe('POST /disputes/:id/whitelist', () => {
  it('500s with the service error message when file IDs are missing', async () => {
    (whitelistDispute as any).mockRejectedValueOnce(new Error('missing file IDs'));
    const res = mkRes();
    await handleWhitelist({ params: { id: '1' }, body: {}, user: { id: 99 } } as any, res);
    expect(res.status).toHaveBeenCalledWith(500);
  });
});

describe('POST /disputes/:id/dismiss', () => {
  it('calls dismissDispute', async () => {
    (dismissDispute as any).mockResolvedValueOnce({ id: 1, status: 'dismissed' });
    const res = mkRes();
    await handleDismiss({ params: { id: '1' }, body: {}, user: { id: 99 } } as any, res);
    expect(dismissDispute).toHaveBeenCalledWith(1, 99, undefined);
  });
});
```

- [ ] **Step 3: Run to verify failure**

Run: `npx jest tests/api/disputesRoutes.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement routes**

```typescript
// src/api/routes/disputesRoutes.ts
import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireMod } from "../middleware/roleMiddleware";
import {
  listOpenDisputes,
  getOpenDisputeCount,
  confirmDuplicate,
  whitelistDispute,
  dismissDispute,
} from "../../bot/services/disputeService";
import { editDisputeNotificationResolved } from "../../bot/services/disputeNotificationService";
import { getDashboardBot } from "../index";

const router = Router();
router.use(requireAuthOrApiKey, requireMod);

function userIdFrom(req: Request): number {
  // Repo convention: req.user is set by auth middleware; falls back to query.modUserId for tests
  return (req as any).user?.id ?? parseInt((req.query as any).modUserId as string, 10);
}

export async function handleListDisputes(req: Request, res: Response): Promise<void> {
  try {
    const limit = Math.min(parseInt((req.query.limit as string) || "50", 10), 100);
    const offset = Math.max(parseInt((req.query.offset as string) || "0", 10), 0);
    const disputes = await listOpenDisputes({ limit, offset });
    res.json({ disputes });
  } catch (error) {
    logger.error("[API] Error listing disputes", { error });
    res.status(500).json({ error: "Failed to list disputes" });
  }
}

export async function handleGetCount(_req: Request, res: Response): Promise<void> {
  try {
    const count = await getOpenDisputeCount();
    res.json({ count });
  } catch (error) {
    logger.error("[API] Error counting disputes", { error });
    res.status(500).json({ error: "Failed to count disputes" });
  }
}

async function resolve(
  req: Request,
  res: Response,
  fn: (id: number, modUserId: number, note?: string) => Promise<any>
): Promise<void> {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid dispute id" });
    return;
  }
  try {
    const modUserId = userIdFrom(req);
    const dispute = await fn(id, modUserId, req.body?.note);
    try {
      const bot = getDashboardBot();
      if (bot) await editDisputeNotificationResolved((bot as any).api, dispute);
    } catch (err) {
      logger.warn("Edit-on-resolve notification failed", { err, id });
    }
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Dispute resolution error", { error, id });
    res.status(500).json({ error: (error as Error).message });
  }
}

export const handleConfirm = (req: Request, res: Response) =>
  resolve(req, res, confirmDuplicate);
export const handleWhitelist = (req: Request, res: Response) =>
  resolve(req, res, whitelistDispute);
export const handleDismiss = (req: Request, res: Response) =>
  resolve(req, res, dismissDispute);

router.get("/", handleListDisputes);
router.get("/count", handleGetCount);
router.post("/:id/confirm", handleConfirm);
router.post("/:id/whitelist", handleWhitelist);
router.post("/:id/dismiss", handleDismiss);

export default router;
```

- [ ] **Step 5: Mount the router**

Open the mount file from Step 1 (likely `src/api/server.ts` or `src/api/index.ts`). Add:

```typescript
import disputesRoutes from "./routes/disputesRoutes";
// near where moderationRoutes is mounted:
app.use("/api/disputes", disputesRoutes);
```

- [ ] **Step 6: Run tests**

Run: `npx jest tests/api/disputesRoutes.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 7: Compile**

Run: `npx tsc -p tsconfig.json --noEmit`
Expected: clean.

- [ ] **Step 8: Commit**

```bash
git add src/api/routes/disputesRoutes.ts tests/api/disputesRoutes.test.ts src/api/{server,index}.ts
git commit -m "feat(api): /api/disputes routes (list, count, confirm, whitelist, dismiss)"
```

---

## Task 11: Dashboard API client

**Files:**
- Create: `dashboard/src/api/disputesApi.ts`
- Modify: `dashboard/src/api/client.ts`

- [ ] **Step 1: Inspect existing API module pattern**

Run: `sed -n '1,30p' dashboard/src/api/moderationApi.ts`
Expected: imports `getBotApi` from `./apiBase`.

- [ ] **Step 2: Implement the disputes API module**

```typescript
// dashboard/src/api/disputesApi.ts
import { getBotApi } from './apiBase';

export interface Dispute {
  id: number;
  disputer_user_id: number;
  disputer_alias: string | null;
  disputer_reputation: number | null;
  original_sender_user_id: number;
  original_sender_alias: string | null;
  original_sender_reputation: number | null;
  previous_message_id: number;
  previous_file_id: number | null;
  new_file_id: number | null;
  tier: 1 | 2;
  status: 'open' | 'confirmed_duplicate' | 'whitelisted' | 'dismissed';
  created_at: string;
  previous_message_type: string | null;
  previous_message_caption: string | null;
  previous_message_created_at: string | null;
  previous_telegram_file_id: string | null;
  previous_mime_type: string | null;
  new_telegram_file_id: string | null;
  new_mime_type: string | null;
}

export async function getDisputes(): Promise<{ disputes: Dispute[] }> {
  const { data } = await getBotApi().get('/disputes');
  return data;
}

export async function getDisputeCount(): Promise<{ count: number }> {
  const { data } = await getBotApi().get('/disputes/count');
  return data;
}

export async function confirmDispute(id: number, note?: string): Promise<void> {
  await getBotApi().post(`/disputes/${id}/confirm`, { note });
}

export async function whitelistDispute(id: number, note?: string): Promise<void> {
  await getBotApi().post(`/disputes/${id}/whitelist`, { note });
}

export async function dismissDispute(id: number, note?: string): Promise<void> {
  await getBotApi().post(`/disputes/${id}/dismiss`, { note });
}
```

- [ ] **Step 3: Re-export from client.ts**

Append to `dashboard/src/api/client.ts`:

```typescript
// Disputes (cross-user dedupe)
export {
  getDisputes,
  getDisputeCount,
  confirmDispute,
  whitelistDispute,
  dismissDispute,
} from './disputesApi';
export type { Dispute } from './disputesApi';
```

- [ ] **Step 4: Typecheck the dashboard**

Run: `cd dashboard && npx tsc -p tsconfig.app.json --noEmit`
Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/api/disputesApi.ts dashboard/src/api/client.ts
git commit -m "feat(dashboard): disputes API client"
```

---

## Task 12: DisputesTab component

**Files:**
- Create: `dashboard/src/components/moderation/DisputesTab.tsx`

- [ ] **Step 1: Build the component**

```tsx
// dashboard/src/components/moderation/DisputesTab.tsx
import { useState } from 'react';
import { getMediaProxyUrl } from '../../api/client';
import type { Dispute } from '../../api/client';
import { FlagIcon, ShieldCheckIcon, XMarkIcon } from './icons';

function FilePane({
  title,
  alias,
  reputation,
  telegramFileId,
  mimeType,
  sentAt,
  placeholder,
}: {
  title: string;
  alias: string | null;
  reputation: number | null;
  telegramFileId: string | null;
  mimeType: string | null;
  sentAt: string | null;
  placeholder: string;
}) {
  const [imageError, setImageError] = useState(false);
  const isVideo = (mimeType ?? '').startsWith('video/');
  const url = telegramFileId ? getMediaProxyUrl(telegramFileId) : null;

  return (
    <div className="flex-1 min-w-0 p-3 rounded-xl border border-[var(--color-border-default)] bg-white/[0.02]">
      <p className="text-[11px] uppercase tracking-wider text-[var(--color-text-tertiary)] font-medium mb-2">
        {title}
      </p>
      <div className="text-[13px] text-[var(--color-text-secondary)] mb-2">
        <span className="font-medium text-[var(--color-text-primary)]">
          {alias ?? 'unknown'}
        </span>
        {reputation !== null && (
          <span className="ml-2 text-[12px] text-[var(--color-text-tertiary)]">
            rep {reputation}
          </span>
        )}
      </div>
      {url && !imageError ? (
        isVideo ? (
          <video
            src={url}
            className="max-w-full max-h-[200px] rounded-lg object-cover"
            controls
            preload="metadata"
            onError={() => setImageError(true)}
          />
        ) : (
          <img
            src={url}
            alt={title}
            className="max-w-full max-h-[200px] rounded-lg object-cover"
            onError={() => setImageError(true)}
          />
        )
      ) : (
        <div className="w-full h-[120px] bg-[var(--color-surface-tertiary)] rounded-lg flex items-center justify-center">
          <span className="text-[12px] text-[var(--color-text-tertiary)]">
            {placeholder}
          </span>
        </div>
      )}
      {sentAt && (
        <p className="text-[11px] text-[var(--color-text-tertiary)] mt-2">
          Sent {new Date(sentAt).toLocaleString()}
        </p>
      )}
    </div>
  );
}

export default function DisputesTab({
  disputes,
  isLoading,
  onConfirm,
  onWhitelist,
  onDismiss,
  isPending,
}: {
  disputes: Dispute[];
  isLoading: boolean;
  onConfirm: (id: number) => void;
  onWhitelist: (id: number) => void;
  onDismiss: (id: number) => void;
  isPending: boolean;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent" />
      </div>
    );
  }

  if (!disputes.length) {
    return (
      <div className="glass-panel rounded-2xl p-12 text-center">
        <div className="text-[var(--color-border-strong)] mb-4 flex justify-center">
          <FlagIcon />
        </div>
        <p className="text-[15px] font-medium text-[var(--color-text-secondary)]">
          No open disputes
        </p>
        <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">
          Cross-user duplicate disputes will appear here
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {disputes.map((d) => {
        const canWhitelist =
          d.previous_file_id !== null && d.new_file_id !== null;
        return (
          <div key={d.id} className="glass-panel rounded-2xl p-4 sm:p-6">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-[13px] font-semibold text-amber-400">
                Cross-user duplicate dispute
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]">
                tier {d.tier}
              </span>
              <span className="text-[12px] text-[var(--color-text-tertiary)]">
                {new Date(d.created_at).toLocaleString()}
              </span>
            </div>

            <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">
              The system matched these as the same media.{' '}
              <span className="text-[var(--color-text-primary)]">
                {d.disputer_alias ?? 'A user'}
              </span>{' '}
              says they are not duplicates.
            </p>

            <div className="flex flex-col sm:flex-row gap-3">
              <FilePane
                title="Previous post"
                alias={d.original_sender_alias}
                reputation={d.original_sender_reputation}
                telegramFileId={d.previous_telegram_file_id}
                mimeType={d.previous_mime_type}
                sentAt={d.previous_message_created_at}
                placeholder="Media no longer available"
              />
              <FilePane
                title="New post (disputed)"
                alias={d.disputer_alias}
                reputation={d.disputer_reputation}
                telegramFileId={d.new_telegram_file_id}
                mimeType={d.new_mime_type}
                sentAt={d.created_at}
                placeholder={
                  d.tier === 1
                    ? 'New file not yet stored (tier-1 candidate path)'
                    : 'Media no longer available'
                }
              />
            </div>

            <div className="flex flex-wrap gap-2 mt-4">
              <button
                onClick={() => onConfirm(d.id)}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors"
                title="Reviewer agrees these are duplicates"
              >
                <ShieldCheckIcon />
                Confirm duplicate
              </button>
              <button
                onClick={() => onWhitelist(d.id)}
                disabled={isPending || !canWhitelist}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors"
                title={
                  canWhitelist
                    ? 'Add the pair to the dedupe whitelist'
                    : 'Cannot whitelist — one or both files are unavailable'
                }
              >
                Whitelist pair
              </button>
              <button
                onClick={() => onDismiss(d.id)}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] rounded-xl hover:bg-[var(--color-border-strong)] disabled:opacity-50 transition-colors"
                title="Junk dispute — close without whitelisting"
              >
                <XMarkIcon />
                Dismiss
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: Typecheck**

Run: `cd dashboard && npx tsc -p tsconfig.app.json --noEmit`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/moderation/DisputesTab.tsx
git commit -m "feat(dashboard): DisputesTab component"
```

---

## Task 13: Wire DisputesTab into ModerationPage

**Files:**
- Modify: `dashboard/src/pages/ModerationPage.tsx`

- [ ] **Step 1: Re-read the page to confirm the tab pattern**

Run: `sed -n '1,80p' dashboard/src/pages/ModerationPage.tsx`
Expected: see the `Tab` union (`'approvals' | 'flags' | 'actions'`) and the `useQuery` pattern.

- [ ] **Step 2: Apply the changes**

In `dashboard/src/pages/ModerationPage.tsx`:

1. Extend imports near the top:

```tsx
import {
  // …existing imports…
  getDisputes,
  getDisputeCount,
  confirmDispute,
  whitelistDispute,
  dismissDispute,
} from '../api/client';
import DisputesTab from '../components/moderation/DisputesTab';
```

2. Extend the `Tab` union:

```tsx
type Tab = 'approvals' | 'flags' | 'disputes' | 'actions';
```

3. Add queries (next to the `flags` query):

```tsx
const { data: disputes, isLoading: disputesLoading } = useQuery({
  queryKey: ['disputes', currentBot?.id],
  queryFn: getDisputes,
  enabled: !!currentBot?.id,
});

const { data: disputeCount } = useQuery({
  queryKey: ['disputeCount', currentBot?.id],
  queryFn: getDisputeCount,
  enabled: !!currentBot?.id,
  refetchInterval: 30_000,
});
```

4. Add mutations (alongside the flag mutations):

```tsx
const confirmDisputeMut = useMutation({
  mutationFn: (id: number) => confirmDispute(id),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ['disputes'] });
    queryClient.invalidateQueries({ queryKey: ['disputeCount'] });
  },
});
const whitelistDisputeMut = useMutation({
  mutationFn: (id: number) => whitelistDispute(id),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ['disputes'] });
    queryClient.invalidateQueries({ queryKey: ['disputeCount'] });
  },
});
const dismissDisputeMut = useMutation({
  mutationFn: (id: number) => dismissDispute(id),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: ['disputes'] });
    queryClient.invalidateQueries({ queryKey: ['disputeCount'] });
  },
});
```

5. Add the tab button next to the Flags button. Find the existing tab nav (search for `setActiveTab('flags')`) and add immediately after the Flags tab:

```tsx
<button
  onClick={() => setActiveTab('disputes')}
  className={/* mirror the existing flag-tab classNames here */}
>
  Disputes
  {disputeCount?.count ? (
    <Badge>{disputeCount.count}</Badge>
  ) : null}
</button>
```

(Use the exact classNames from the Flags tab in the same file — copy them.)

6. Add the tab body alongside the other `{activeTab === '...' && (...)}` blocks:

```tsx
{activeTab === 'disputes' && (
  <DisputesTab
    disputes={disputes?.disputes ?? []}
    isLoading={disputesLoading}
    onConfirm={(id) => confirmDisputeMut.mutate(id)}
    onWhitelist={(id) => whitelistDisputeMut.mutate(id)}
    onDismiss={(id) => dismissDisputeMut.mutate(id)}
    isPending={
      confirmDisputeMut.isPending ||
      whitelistDisputeMut.isPending ||
      dismissDisputeMut.isPending
    }
  />
)}
```

- [ ] **Step 3: Typecheck**

Run: `cd dashboard && npx tsc -p tsconfig.app.json --noEmit`
Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/pages/ModerationPage.tsx
git commit -m "feat(dashboard): wire Disputes tab + badge into ModerationPage"
```

---

## Task 14: Backfill migration 137

**Files:**
- Create: `db/migrations/137_backfill_dedupe_disputes.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 137_backfill_dedupe_disputes.sql
-- One-shot backfill: convert legacy "Cross-user duplicate dispute" open flags
-- to dedupe_disputes rows so reviewers see them in the new UI.

BEGIN;

WITH legacy AS (
  SELECT
    f.id            AS flag_id,
    f.flagged_by_user_id AS disputer,
    f.message_id    AS previous_message_id,
    m.sender_user_id AS original_sender,
    -- Parse "(newFileId=NN, previousFileId=PP)" from the reason text.
    NULLIF((regexp_match(f.reason, 'newFileId=(\d+)'))[1], '')::INTEGER AS new_fid,
    NULLIF((regexp_match(f.reason, 'previousFileId=(\d+)'))[1], '')::INTEGER AS prev_fid
  FROM flags f
  JOIN messages m ON f.message_id = m.id
  WHERE f.status = 'open'
    AND f.reason LIKE 'Cross-user duplicate dispute:%'
),
inserted AS (
  INSERT INTO dedupe_disputes
    (disputer_user_id, original_sender_user_id, previous_message_id,
     previous_file_id, new_file_id, tier, status)
  SELECT
    disputer, original_sender, previous_message_id,
    prev_fid, new_fid,
    CASE WHEN prev_fid IS NULL THEN 1 ELSE 2 END,
    'open'
  FROM legacy
  ON CONFLICT (disputer_user_id, previous_message_id) DO NOTHING
  RETURNING id, previous_message_id, disputer_user_id
)
UPDATE flags f
   SET status = 'dismissed',
       resolved_at = NOW(),
       resolution = 'migrated to dispute system (see dedupe_disputes)'
 WHERE f.id IN (SELECT flag_id FROM legacy);

COMMIT;
```

- [ ] **Step 2: Confirm flags table has a `resolution` column**

Run: `psql "$DATABASE_URL" -c "\d flags"`
Expected: column list. If `resolution` doesn't exist but a similarly-named column does (e.g. `resolution_note` or `notes`), update the migration's `UPDATE` clause to match.

- [ ] **Step 3: Apply migration**

Run: `npm run migrate`
Expected: "Applied 137_backfill_dedupe_disputes.sql".

- [ ] **Step 4: Verify backfill**

Run:
```bash
psql "$DATABASE_URL" -c "SELECT COUNT(*) FROM dedupe_disputes;"
psql "$DATABASE_URL" -c "SELECT COUNT(*) FROM flags WHERE reason LIKE 'Cross-user duplicate dispute:%' AND status = 'open';"
```
Expected: dispute count >= 0; remaining open dispute-flags = 0.

- [ ] **Step 5: Commit**

```bash
git add db/migrations/137_backfill_dedupe_disputes.sql
git commit -m "feat(db): migration 137 — backfill legacy dispute flags into disputes"
```

---

## Task 15: Version bump + manual verification

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump version**

Open `package.json` and change `"version": "3.30.0"` → `"version": "3.31.0"`.

- [ ] **Step 2: Run the full test suite**

Run: `npx jest`
Expected: all PASS. If anything from earlier tasks broke unrelated tests, fix before continuing.

- [ ] **Step 3: Typecheck both**

Run: `npx tsc -p tsconfig.json --noEmit && cd dashboard && npx tsc -p tsconfig.app.json --noEmit && cd -`
Expected: clean both passes.

- [ ] **Step 4: Manual verification (use the `verify` skill)**

Spin up the bot and dashboard locally per [CLAUDE.md](../../CLAUDE.md):

Tier-1 path:
1. As user A, send a media file. It posts normally.
2. As user B, send the **same** file. B's DM shows "⚠️ Duplicate Media Detected" with "This isn't a duplicate" button.
3. Check `psql -c "SELECT id, sender_user_id, tier, expires_at FROM dispute_candidates ORDER BY id DESC LIMIT 1;"` — one row, sender = B's user_id.
4. As B, click "This isn't a duplicate". DM acknowledges "Reported to moderators."
5. Check `psql -c "SELECT id, tier, status, previous_file_id, new_file_id FROM dedupe_disputes ORDER BY id DESC LIMIT 1;"` — row exists, status=open, both file_id columns populated.
6. Open dashboard `/moderation` → Disputes tab → see the dispute card with both files, both aliases, both timestamps.
7. Click "Whitelist pair" → dispute disappears; admin group message is edited to "Whitelisted ✅"; `dedupe_whitelist` has a new row.
8. As B, re-send the same file → relays normally (whitelist works).

Tier-2 path (currently requires manually triggering tier-2 inline; if the relay doesn't pass tier2Ctx today this can be skipped and marked as future-proofed):
- Document in commit message that tier-2 inline path is plumbed but not exercised end-to-end until the relay-time perceptual-hash inline call ships.

- [ ] **Step 5: Commit version bump + finish**

```bash
git add package.json
git commit -m "chore: bump version to 3.31.0 for dedupe disputes system"
```

- [ ] **Step 6: Push branch + open PR per project workflow**

Per project memory: this repo uses **codeberg**, not GitHub — `gh` doesn't work. Push the branch and let the user open the PR manually:

```bash
git push -u origin HEAD
```

Print the branch name and a one-line summary so the user can open the PR on codeberg.

---

## Done criteria

- All 15 tasks complete with green tests and clean tsc on both root and dashboard projects.
- `dedupe_disputes` populated by both new disputes (tier 1) and backfill (legacy flags).
- Disputes tab visible on dashboard with both files rendered side-by-side.
- Telegram admin group receives dispute notifications with three buttons.
- Whitelisting via dashboard or Telegram both succeed; the admin-group message is edited.
- No remaining open flags whose reason starts with `Cross-user duplicate dispute:`.
- `flagNotificationService.ts` no longer references `dedupePair` / `FlagNotificationContext`.
- `dedupeCallbacks.ts` no longer exports `handleWhitelistCallback`.
