# Cross-User Dedupe — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Block media that anyone in the lobby has already sent within a configurable window, ending the failure where user A re-posts user B's content.

**Architecture:** Replace the per-sender `checkForDuplicateMedia` call site with a tiered `evaluateDuplicate` function. Phase 1 adds tier 1 (cross-user `file_unique_id` match) on top of the existing tier 0 (per-user). Adds 9 new settings, a `dedupe_whitelist` table (and `files.phash*` columns now to avoid a second migration in Phase 2), a "this isn't a duplicate" DM button, and three configurable actions: `silent_block`, `block_no_quota`, `block_and_flag`.

**Tech Stack:** TypeScript, PostgreSQL (`pg` library, no ORM), grammy (Telegram bot framework), BullMQ (queue), Jest (tests), Winston (logging).

**Spec:** [docs/superpowers/specs/2026-05-23-cross-user-dedupe-design.md](../specs/2026-05-23-cross-user-dedupe-design.md)

**Scope note:** This plan covers Phase 1 only. Phase 2 (image perceptual hashing) and Phase 3 (video perceptual hashing + UX polish) each warrant a separate plan once Phase 1 is in production and the failure mode is verified resolved.

---

## File Map

**Create:**
- `db/migrations/135_cross_user_dedupe.sql` — schema (incl. unused phash columns for Phase 2) + settings seed
- `src/bot/services/dedupeWhitelistService.ts` — CRUD on `dedupe_whitelist` table
- `src/bot/handlers/callbacks/user/notADuplicateCallback.ts` — handles the "not a duplicate" button
- `tests/dedupeWhitelistService.test.ts`
- `tests/duplicateDetectorEvaluate.test.ts`

**Modify:**
- `src/bot/services/mediaService.ts` — add `checkCrossUserDuplicateFile`
- `src/bot/middleware/relay/duplicateDetector.ts` — add `evaluateDuplicate` returning a `DuplicateResult`
- `src/bot/middleware/relay/index.ts:486-503` — replace call site, dispatch on action
- `src/utils/settingsManager.ts:350-360` — add 4 new typed getters
- `src/utils/settingsMeta.ts:67-107` — add cross-user keys to the `relay → duplicates` sub-group
- `src/bot/handlers/callbacks/index.ts` (or wherever callbacks are registered) — register the new callback
- `tests/mediaService.test.ts` — add cases for cross-user lookup
- `package.json` — version bump

---

## Task 1: Migration 135 — schema + settings seed

**Files:**
- Create: `db/migrations/135_cross_user_dedupe.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 135_cross_user_dedupe.sql
-- Phase 1 of cross-user/perceptual dedupe.
-- Adds:
--   - files.phash* columns (unused until Phase 2; pre-staged here to avoid a
--     second migration when Phase 2 lands)
--   - dedupe_whitelist table (false-positive escape hatch)
--   - performance indexes for cross-user lookup
--   - 9 new bot_settings rows

BEGIN;

-- 1. files: pre-stage perceptual-hash columns (Phase 2 will populate them)
ALTER TABLE files
  ADD COLUMN IF NOT EXISTS phash BYTEA,
  ADD COLUMN IF NOT EXISTS frame_hashes BYTEA[],
  ADD COLUMN IF NOT EXISTS phash_status TEXT
    CHECK (phash_status IN ('pending','computed','failed','skipped')),
  ADD COLUMN IF NOT EXISTS phash_computed_at TIMESTAMP WITH TIME ZONE;

-- 2. Partial index for the Phase 2 lookup; harmless in Phase 1.
CREATE INDEX IF NOT EXISTS idx_files_phash_status_created
  ON files(phash_status, created_at DESC)
  WHERE phash_status = 'computed';

-- 3. Tier 1 lookup uses this to find recent active messages by file_id.
CREATE INDEX IF NOT EXISTS idx_messages_file_created_active
  ON messages(file_id, created_at DESC)
  WHERE is_deleted = FALSE OR is_deleted IS NULL;

-- 4. False-positive whitelist (used in both Phase 1 and Phase 2).
CREATE TABLE IF NOT EXISTS dedupe_whitelist (
  id SERIAL PRIMARY KEY,
  file_id_a INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  file_id_b INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  whitelisted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK (file_id_a < file_id_b),
  UNIQUE (file_id_a, file_id_b)
);

-- 5. New bot_settings rows.
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('cross_user_duplicate_enabled', 'true', 'relay', 'boolean',
   'Block media that any other user already sent within the window', null, null),
  ('cross_user_duplicate_window_days', '30', 'relay', 'number',
   'Cross-user duplicate lookback window in days (0 = forever)', 0, 365),
  ('cross_user_duplicate_action', '"silent_block"', 'relay', 'string',
   'Action when a cross-user duplicate is detected: silent_block, block_no_quota, block_and_flag', null, null),
  ('perceptual_dedupe_enabled', 'true', 'relay', 'boolean',
   '[Phase 2/3] Enable perceptual-hash duplicate detection (no effect until Phase 2 ships)', null, null),
  ('perceptual_dedupe_window_days', '30', 'relay', 'number',
   '[Phase 2/3] Perceptual-hash lookback window in days', 0, 365),
  ('perceptual_dedupe_hamming_threshold_images', '6', 'relay', 'number',
   '[Phase 2] Max Hamming distance to consider images duplicates (0-32, lower = stricter)', 0, 32),
  ('perceptual_dedupe_hamming_threshold_videos', '8', 'relay', 'number',
   '[Phase 3] Max Hamming distance to consider video frames duplicates (0-32)', 0, 32),
  ('perceptual_dedupe_video_frame_count', '5', 'relay', 'number',
   '[Phase 3] Number of frames to sample per video for hashing', 3, 10),
  ('perceptual_dedupe_max_file_mb', '19', 'relay', 'number',
   '[Phase 2/3] Skip perceptual hashing for files larger than this (Bot API caps download at 20MB)', 1, 19)
ON CONFLICT (key) DO NOTHING;

COMMIT;
```

- [ ] **Step 2: Run the migration**

Run: `npm run migrate`
Expected: prints `135_cross_user_dedupe.sql applied` (or equivalent), exits 0.

- [ ] **Step 3: Verify schema**

Run:
```bash
psql "$DATABASE_URL" -c "\d files" | grep phash
psql "$DATABASE_URL" -c "\d dedupe_whitelist"
psql "$DATABASE_URL" -c "SELECT key, value, type FROM bot_settings WHERE key LIKE 'cross_user_%' OR key LIKE 'perceptual_%' ORDER BY key;"
```
Expected: `phash`, `frame_hashes`, `phash_status`, `phash_computed_at` columns exist on `files`; `dedupe_whitelist` table exists with the 5 columns + 2 constraints; 9 new settings rows visible.

- [ ] **Step 4: Commit**

```bash
git add db/migrations/135_cross_user_dedupe.sql
git commit -m "feat(db): migration 135 — cross-user dedupe schema + settings"
```

---

## Task 2: Add typed settings getters

**Files:**
- Modify: `src/utils/settingsManager.ts:350-360`

- [ ] **Step 1: Add the 4 new Phase-1 getters after the existing duplicate-detection getters**

Insert directly after `getDuplicateDetectionWindowDays()` (line 360, after the closing `}`):

```typescript
  getCrossUserDuplicateEnabled(): boolean {
    return this.getOrDefault("cross_user_duplicate_enabled", true);
  }

  getCrossUserDuplicateWindowDays(): number {
    return this.getOrDefault("cross_user_duplicate_window_days", 30);
  }

  getCrossUserDuplicateAction(): "silent_block" | "block_no_quota" | "block_and_flag" {
    const raw = this.getOrDefault<string>("cross_user_duplicate_action", "silent_block");
    if (raw === "block_no_quota" || raw === "block_and_flag" || raw === "silent_block") {
      return raw;
    }
    return "silent_block";
  }
```

(The 5 perceptual-hash getters will be added in Phase 2's plan — no need to add them now since nothing reads them yet.)

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors. If `getOrDefault<string>` syntax doesn't match the existing signature in this file, switch to `this.getOrDefault("cross_user_duplicate_action", "silent_block") as string` (check the signature at the top of the class).

- [ ] **Step 3: Commit**

```bash
git add src/utils/settingsManager.ts
git commit -m "feat(settings): add cross-user duplicate getters"
```

---

## Task 3: Register settings in the in-bot `/settings` menu

**Files:**
- Modify: `src/utils/settingsMeta.ts:78-81`

- [ ] **Step 1: Extend the `relay → duplicates` sub-group keys list**

Find the existing block (around line 77-81):

```typescript
      {
        slug: "duplicates",
        label: "Duplicate Detection",
        icon: "🔍",
        keys: ["duplicate_detection_enabled", "duplicate_detection_window_minutes"],
      },
```

Replace `keys:` with:

```typescript
        keys: [
          "duplicate_detection_enabled",
          "duplicate_detection_window_minutes",
          "cross_user_duplicate_enabled",
          "cross_user_duplicate_window_days",
          "cross_user_duplicate_action",
        ],
```

- [ ] **Step 2: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/utils/settingsMeta.ts
git commit -m "feat(settings): surface cross-user dedupe in /settings menu"
```

---

## Task 4: Add `checkCrossUserDuplicateFile` to `mediaService`

**Files:**
- Modify: `src/bot/services/mediaService.ts` (add after line 458)
- Test: `tests/mediaService.test.ts`

- [ ] **Step 1: Write the failing tests**

Append to `tests/mediaService.test.ts` (inside the `describe('Media Service', ...)` block):

```typescript
  describe('checkCrossUserDuplicateFile', () => {
    beforeEach(() => {
      mockedQueryOne.mockReset();
    });

    it('queries by file_unique_id without sender_user_id filter when windowDays=30', async () => {
      mockedQueryOne.mockResolvedValueOnce(null);
      const { checkCrossUserDuplicateFile } = await import('../src/bot/services/mediaService');

      await checkCrossUserDuplicateFile('abc123', 30);

      expect(mockedQueryOne).toHaveBeenCalledTimes(1);
      const [sql, params] = mockedQueryOne.mock.calls[0];
      expect(sql).toContain('FROM messages m');
      expect(sql).toContain('JOIN files f');
      expect(sql).not.toMatch(/sender_user_id\s*=/i);
      expect(sql).toMatch(/f\.file_unique_id\s*=\s*\$1/);
      expect(sql).toMatch(/m\.created_at\s*>=\s*\$2/);
      expect(params[0]).toBe('abc123');
      expect(params[1]).toBeInstanceOf(Date);
    });

    it('omits the time bound when windowDays=0 (forever)', async () => {
      mockedQueryOne.mockResolvedValueOnce(null);
      const { checkCrossUserDuplicateFile } = await import('../src/bot/services/mediaService');

      await checkCrossUserDuplicateFile('abc123', 0);

      const [sql, params] = mockedQueryOne.mock.calls[0];
      expect(sql).not.toMatch(/created_at\s*>=/i);
      expect(params).toEqual(['abc123']);
    });

    it('returns the matched message when found', async () => {
      const fakeMessage = { id: 42, sender_user_id: 7, file_id: 99 };
      mockedQueryOne.mockResolvedValueOnce(fakeMessage as any);
      const { checkCrossUserDuplicateFile } = await import('../src/bot/services/mediaService');

      const result = await checkCrossUserDuplicateFile('abc123', 30);

      expect(result).toEqual(fakeMessage);
    });
  });
```

- [ ] **Step 2: Run the tests — verify they fail**

Run: `npx jest tests/mediaService.test.ts -t 'checkCrossUserDuplicateFile'`
Expected: 3 failures with `checkCrossUserDuplicateFile is not a function` (or similar import error).

- [ ] **Step 3: Implement `checkCrossUserDuplicateFile`**

Add to `src/bot/services/mediaService.ts` immediately after `checkDuplicateFile` (after the closing `}` of that function around line 458):

```typescript
/**
 * Check whether any user has sent the same file (matched by file_unique_id)
 * within the given lookback window. Unlike checkDuplicateFile, this is NOT
 * filtered by sender_user_id, so it catches cross-user re-uploads.
 *
 * @param fileUniqueId - Telegram's permanent file identifier
 * @param windowDays - Lookback window in days. 0 = unlimited.
 * @returns The most recent matched message row, or null if none.
 */
export async function checkCrossUserDuplicateFile(
  fileUniqueId: string,
  windowDays: number
): Promise<Message | null> {
  if (windowDays === 0) {
    return queryOne<Message>(
      `SELECT m.* FROM messages m
       JOIN files f ON m.file_id = f.id
       WHERE f.file_unique_id = $1
         AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
       ORDER BY m.created_at DESC
       LIMIT 1`,
      [fileUniqueId]
    );
  }

  const timeThreshold = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  return queryOne<Message>(
    `SELECT m.* FROM messages m
     JOIN files f ON m.file_id = f.id
     WHERE f.file_unique_id = $1
       AND m.created_at >= $2
       AND (m.is_deleted IS NULL OR m.is_deleted = FALSE)
     ORDER BY m.created_at DESC
     LIMIT 1`,
    [fileUniqueId, timeThreshold]
  );
}
```

- [ ] **Step 4: Run the tests — verify they pass**

Run: `npx jest tests/mediaService.test.ts -t 'checkCrossUserDuplicateFile'`
Expected: 3 passing.

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/mediaService.ts tests/mediaService.test.ts
git commit -m "feat(media): add checkCrossUserDuplicateFile"
```

---

## Task 5: `dedupeWhitelistService` (false-positive escape hatch)

**Files:**
- Create: `src/bot/services/dedupeWhitelistService.ts`
- Create: `tests/dedupeWhitelistService.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/dedupeWhitelistService.test.ts
jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
}));

import { queryOne } from '../src/db';
import { isWhitelisted, addWhitelistPair } from '../src/bot/services/dedupeWhitelistService';

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;

describe('dedupeWhitelistService', () => {
  beforeEach(() => mockedQueryOne.mockReset());

  describe('isWhitelisted', () => {
    it('returns true when the canonical pair exists', async () => {
      mockedQueryOne.mockResolvedValueOnce({ id: 1 } as any);
      const result = await isWhitelisted(5, 9);
      expect(result).toBe(true);
      const [, params] = mockedQueryOne.mock.calls[0];
      expect(params).toEqual([5, 9]);
    });

    it('canonicalises the pair so order does not matter', async () => {
      mockedQueryOne.mockResolvedValueOnce(null);
      await isWhitelisted(9, 5);
      const [, params] = mockedQueryOne.mock.calls[0];
      expect(params).toEqual([5, 9]);
    });

    it('returns false when no row exists', async () => {
      mockedQueryOne.mockResolvedValueOnce(null);
      expect(await isWhitelisted(1, 2)).toBe(false);
    });
  });

  describe('addWhitelistPair', () => {
    it('inserts with canonical ordering', async () => {
      mockedQueryOne.mockResolvedValueOnce({ id: 7 } as any);
      await addWhitelistPair(9, 5, 42);
      const [sql, params] = mockedQueryOne.mock.calls[0];
      expect(sql).toMatch(/INSERT INTO dedupe_whitelist/);
      expect(params).toEqual([5, 9, 42]);
    });

    it('throws if file_id_a equals file_id_b', async () => {
      await expect(addWhitelistPair(5, 5, 42)).rejects.toThrow(/same file/i);
    });
  });
});
```

- [ ] **Step 2: Run the tests — verify they fail**

Run: `npx jest tests/dedupeWhitelistService.test.ts`
Expected: cannot find module `dedupeWhitelistService`.

- [ ] **Step 3: Implement the service**

```typescript
// src/bot/services/dedupeWhitelistService.ts
import { queryOne } from "../../db";

/**
 * Canonical ordering: file_id_a < file_id_b (matches DB CHECK constraint).
 */
function canonical(a: number, b: number): [number, number] {
  return a < b ? [a, b] : [b, a];
}

/**
 * Returns true if the (unordered) pair has been whitelisted as not-a-duplicate.
 */
export async function isWhitelisted(fileIdA: number, fileIdB: number): Promise<boolean> {
  if (fileIdA === fileIdB) return false;
  const [lo, hi] = canonical(fileIdA, fileIdB);
  const row = await queryOne<{ id: number }>(
    `SELECT id FROM dedupe_whitelist WHERE file_id_a = $1 AND file_id_b = $2 LIMIT 1`,
    [lo, hi]
  );
  return row !== null;
}

/**
 * Add a (unordered) pair to the whitelist. No-op on conflict.
 */
export async function addWhitelistPair(
  fileIdA: number,
  fileIdB: number,
  whitelistedByUserId: number | null
): Promise<void> {
  if (fileIdA === fileIdB) {
    throw new Error("Cannot whitelist a file against itself (same file)");
  }
  const [lo, hi] = canonical(fileIdA, fileIdB);
  await queryOne(
    `INSERT INTO dedupe_whitelist (file_id_a, file_id_b, whitelisted_by_user_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (file_id_a, file_id_b) DO NOTHING
     RETURNING id`,
    [lo, hi, whitelistedByUserId]
  );
}
```

- [ ] **Step 4: Run the tests — verify they pass**

Run: `npx jest tests/dedupeWhitelistService.test.ts`
Expected: 5 passing.

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/dedupeWhitelistService.ts tests/dedupeWhitelistService.test.ts
git commit -m "feat(services): add dedupeWhitelistService for false-positive escape hatch"
```

---

## Task 6: `evaluateDuplicate` — tiered evaluator in `duplicateDetector`

**Files:**
- Modify: `src/bot/middleware/relay/duplicateDetector.ts`
- Create: `tests/duplicateDetectorEvaluate.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
// tests/duplicateDetectorEvaluate.test.ts
jest.mock('../src/utils/settingsManager', () => ({
  settingsManager: {
    getDuplicateDetectionEnabled: jest.fn().mockReturnValue(true),
    getDuplicateDetectionWindowMinutes: jest.fn().mockReturnValue(30),
    getDuplicateDetectionWindowDays: jest.fn().mockReturnValue(7),
    getCrossUserDuplicateEnabled: jest.fn().mockReturnValue(true),
    getCrossUserDuplicateWindowDays: jest.fn().mockReturnValue(30),
    getCrossUserDuplicateAction: jest.fn().mockReturnValue('silent_block'),
  },
}));

jest.mock('../src/bot/services/mediaService', () => ({
  isMediaType: (t: string) => ['photo', 'video', 'animation'].includes(t),
  extractFileData: jest.fn(),
  checkDuplicateFile: jest.fn(),
  checkCrossUserDuplicateFile: jest.fn(),
  checkPreviouslyRejectedMedia: jest.fn(),
}));

import {
  isMediaType,
  extractFileData,
  checkDuplicateFile,
  checkCrossUserDuplicateFile,
} from '../src/bot/services/mediaService';
import { settingsManager } from '../src/utils/settingsManager';
import { evaluateDuplicate } from '../src/bot/middleware/relay/duplicateDetector';

const mockExtract = extractFileData as jest.MockedFunction<typeof extractFileData>;
const mockSelf = checkDuplicateFile as jest.MockedFunction<typeof checkDuplicateFile>;
const mockCross = checkCrossUserDuplicateFile as jest.MockedFunction<typeof checkCrossUserDuplicateFile>;

describe('evaluateDuplicate', () => {
  const fakeMsg = { message_id: 1 } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockExtract.mockReturnValue({ file_id: 'f', file_unique_id: 'u', file_size: 0 } as any);
    mockSelf.mockResolvedValue(null);
    mockCross.mockResolvedValue(null);
  });

  it('returns null for non-media', async () => {
    const result = await evaluateDuplicate(42, fakeMsg, 'text' as any);
    expect(result).toBeNull();
    expect(mockSelf).not.toHaveBeenCalled();
    expect(mockCross).not.toHaveBeenCalled();
  });

  it('returns tier 0 hit when self-dupe matches', async () => {
    mockSelf.mockResolvedValueOnce({ id: 10 } as any);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toEqual({ tier: 0, previousMessageId: 10, action: 'silent_block' });
    expect(mockCross).not.toHaveBeenCalled();
  });

  it('falls through to tier 1 when self-dupe misses', async () => {
    mockSelf.mockResolvedValueOnce(null);
    mockCross.mockResolvedValueOnce({ id: 77 } as any);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toEqual({ tier: 1, previousMessageId: 77, action: 'silent_block' });
  });

  it('reports the configured action on tier 1 hit', async () => {
    (settingsManager.getCrossUserDuplicateAction as jest.Mock).mockReturnValueOnce('block_no_quota');
    mockCross.mockResolvedValueOnce({ id: 77 } as any);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toEqual({ tier: 1, previousMessageId: 77, action: 'block_no_quota' });
  });

  it('skips tier 1 when cross_user_duplicate_enabled=false', async () => {
    (settingsManager.getCrossUserDuplicateEnabled as jest.Mock).mockReturnValueOnce(false);
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toBeNull();
    expect(mockCross).not.toHaveBeenCalled();
  });

  it('returns null when both tiers miss', async () => {
    const result = await evaluateDuplicate(42, fakeMsg, 'photo' as any);
    expect(result).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests — verify they fail**

Run: `npx jest tests/duplicateDetectorEvaluate.test.ts`
Expected: import error — `evaluateDuplicate` not exported.

- [ ] **Step 3: Implement `evaluateDuplicate`**

Append to `src/bot/middleware/relay/duplicateDetector.ts` (and add the new import for `checkCrossUserDuplicateFile`):

In the imports block at top (replace the existing media-service import to include the new function):

```typescript
import {
  isMediaType,
  extractFileData,
  checkDuplicateFile,
  checkCrossUserDuplicateFile,
  checkPreviouslyRejectedMedia,
} from "../../services/mediaService";
```

At the bottom of the file, add:

```typescript
export type CrossUserDuplicateAction =
  | "silent_block"
  | "block_no_quota"
  | "block_and_flag";

export interface DuplicateResult {
  /** 0 = self-dupe (existing behavior), 1 = cross-user file_unique_id. */
  tier: 0 | 1;
  /** Database id of the previous message that matched. */
  previousMessageId: number;
  /** Action to take. For tier 0 this is always 'silent_block' (legacy behavior). */
  action: CrossUserDuplicateAction;
}

/**
 * Tiered duplicate evaluator. Returns the first tier that matches, or null
 * if no duplicate was found.
 *
 * Tier 0: per-user file_unique_id (existing behavior — kept).
 * Tier 1: cross-user file_unique_id within configurable window.
 *
 * Phase 2 will insert tier 2 (perceptual hash) between tier 1 and the null
 * return — see the spec at docs/superpowers/specs/2026-05-23-cross-user-dedupe-design.md.
 */
export async function evaluateDuplicate(
  userId: number,
  msg: TelegramMessage,
  messageType: MessageType
): Promise<DuplicateResult | null> {
  if (!isMediaType(messageType)) return null;

  const fileData = extractFileData(msg);
  if (!fileData || !fileData.file_unique_id) return null;

  // Tier 0: per-user (existing behavior).
  if (settingsManager.getDuplicateDetectionEnabled()) {
    const selfHit = await checkDuplicateFile(
      userId,
      fileData.file_unique_id,
      settingsManager.getDuplicateDetectionWindowMinutes(),
      settingsManager.getDuplicateDetectionWindowDays()
    );
    if (selfHit) {
      return {
        tier: 0,
        previousMessageId: (selfHit as any).id,
        action: "silent_block",
      };
    }
  }

  // Tier 1: cross-user file_unique_id.
  if (settingsManager.getCrossUserDuplicateEnabled()) {
    const crossHit = await checkCrossUserDuplicateFile(
      fileData.file_unique_id,
      settingsManager.getCrossUserDuplicateWindowDays()
    );
    if (crossHit) {
      // Don't flag the user against themselves — that's tier 0 territory.
      if ((crossHit as any).sender_user_id === userId) {
        return {
          tier: 0,
          previousMessageId: (crossHit as any).id,
          action: "silent_block",
        };
      }
      return {
        tier: 1,
        previousMessageId: (crossHit as any).id,
        action: settingsManager.getCrossUserDuplicateAction(),
      };
    }
  }

  return null;
}
```

- [ ] **Step 4: Run the tests — verify they pass**

Run: `npx jest tests/duplicateDetectorEvaluate.test.ts`
Expected: 6 passing.

- [ ] **Step 5: Type-check the whole project**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/bot/middleware/relay/duplicateDetector.ts tests/duplicateDetectorEvaluate.test.ts
git commit -m "feat(relay): add tiered evaluateDuplicate (tier 0 + tier 1)"
```

---

## Task 7: Wire `evaluateDuplicate` into the relay middleware call site

**Files:**
- Modify: `src/bot/middleware/relay/index.ts:486-503`

- [ ] **Step 1: Add the in-memory strike counter for `block_and_flag`**

At the top of `src/bot/middleware/relay/index.ts`, add a new import (alongside the existing `LRUCache` users in the codebase):

```typescript
import { LRUCache } from "../../../utils/lruCache";
```

After the `MEDIA_TYPE_LABELS` constant (around line 64), add:

```typescript
/**
 * Tracks cross-user duplicate strikes per user, for the `block_and_flag` action.
 * Resets on restart — acceptable for a heuristic. 24h TTL via LRU eviction.
 */
const crossUserDuplicateStrikes = new LRUCache<number, number[]>({
  maxSize: 10_000,
  ttlMs: 24 * 60 * 60 * 1000,
});
crossUserDuplicateStrikes.startAutoCleanup();

function recordCrossUserStrike(userId: number): number {
  const now = Date.now();
  const cutoff = now - 24 * 60 * 60 * 1000;
  const recent = (crossUserDuplicateStrikes.get(userId) || []).filter((t) => t >= cutoff);
  recent.push(now);
  crossUserDuplicateStrikes.set(userId, recent);
  return recent.length;
}
```

- [ ] **Step 2: Replace the duplicate-check block**

Replace the block at lines 486-503 (the current `const isDuplicate = await checkForDuplicateMedia(...)` block) with:

```typescript
    // Tiered duplicate evaluator: tier 0 (self) + tier 1 (cross-user file_unique_id).
    const dupResult = await evaluateDuplicate(
      ctx.dbUser!.id,
      msg,
      messageType
    );
    if (dupResult) {
      const isTier0 = dupResult.tier === 0;
      const action = dupResult.action;

      // User-facing DM. Tier 0 keeps the legacy "you already sent this"
      // copy; tier 1+ uses a neutral message that doesn't expose which tier
      // caught them (cheat-aiding signal).
      if (isTier0) {
        const windowMinutes = settingsManager.getDuplicateDetectionWindowMinutes();
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Duplicate Media Detected</b>\n\n" +
            `You already sent this exact media within the last ${windowMinutes} minute${windowMinutes !== 1 ? "s" : ""}.\n` +
            "Please wait before sending it again.",
          { parse_mode: "HTML" }
        );
      } else {
        await sendMessageRateLimited(
          ctx.api,
          chatId,
          "⚠️ <b>Duplicate Media Detected</b>\n\n" +
            "This media was already shared in the lobby recently.",
          {
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [[
                {
                  text: "This isn't a duplicate",
                  callback_data: `dedupe_dispute:${dupResult.previousMessageId}`,
                },
              ]],
            },
          }
        );

        // Strike-counter + auto-flag for block_and_flag.
        if (action === "block_and_flag") {
          const strikeCount = recordCrossUserStrike(ctx.dbUser!.id);
          if (strikeCount >= 3) {
            try {
              const { createFlag } = await import("../../services/flagService");
              await createFlag(
                ctx.dbUser!.id,
                dupResult.previousMessageId,
                `3 cross-user duplicate strikes in 24h (user_id=${ctx.dbUser!.id}, alias=${ctx.dbUser!.alias})`
              );
            } catch (err) {
              logError(err as Error, "flag-on-cross-user-duplicate");
            }
          }
        }
      }

      // Quota crediting:
      //   tier 0 (self-dupe): never credit — preserves current behavior.
      //   tier 1 + silent_block: credit (the "soft" action; user gets credit
      //     for the attempt even though we won't relay).
      //   tier 1 + block_no_quota / block_and_flag: do not credit.
      if (!isTier0 && action === "silent_block") {
        try {
          if (!hasMetInitialQuota(ctx.dbUser!)) {
            await incrementInitialMediaCount(ctx.dbUser!.id, 1);
          } else {
            await incrementWeeklyMediaCount(ctx.dbUser!.id, 1);
          }
        } catch (err) {
          logError(err as Error, "quota-credit-on-silent-block");
        }
      }

      logger.info("Duplicate media blocked", {
        userId: ctx.dbUser!.id,
        alias: ctx.dbUser!.alias,
        tier: dupResult.tier,
        action,
        previousMessageId: dupResult.previousMessageId,
        quotaCredited: !isTier0 && action === "silent_block",
        messageType,
      });

      return;
    }
```

Also update imports near the top of the file:

1. Delete the now-unused import of `checkForDuplicateMedia` from line 45. Keep `checkForBlockedMedia`, `checkForPreviouslyRejectedMedia`, `isForwardedFromBot`. Add `evaluateDuplicate`:

```typescript
import { isForwardedFromBot, evaluateDuplicate } from "./duplicateDetector";
import { checkForBlockedMedia, checkForPreviouslyRejectedMedia } from "./duplicateDetector";
```

2. Extend the existing `quotaService` import (currently `import { hasMetInitialQuota } from "../../services/quotaService";` at line 46) to also pull in the two increment functions:

```typescript
import {
  hasMetInitialQuota,
  incrementInitialMediaCount,
  incrementWeeklyMediaCount,
} from "../../services/quotaService";
```

- [ ] **Step 3: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Run all tests**

Run: `npx jest`
Expected: all tests pass. Existing `duplicateDetector` tests for `checkForDuplicateMedia` continue to pass (the function itself is untouched).

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/index.ts
git commit -m "feat(relay): wire tiered duplicate evaluator into relay middleware"
```

---

## Task 8: "This isn't a duplicate" callback handler

**Files:**
- Create: `src/bot/handlers/callbacks/user/notADuplicateCallback.ts`
- Modify: `src/bot/handlers/callbacks/index.ts` (registration)

- [ ] **Step 1: Identify the callback registration site**

Run:
```bash
grep -rn "callbackQuery\|cb_data\|on('callback_query'\|action(" /Users/sebastiankuprat/GitHub/AnonLobby/src/bot/handlers/callbacks/index.ts | head -20
```

Note the existing pattern (the file may use `bot.callbackQuery('prefix:...')` or a switch on `ctx.callbackQuery.data`).

- [ ] **Step 2: Implement the handler**

```typescript
// src/bot/handlers/callbacks/user/notADuplicateCallback.ts
import { BotContext } from "../../../middleware/auth";
import { addWhitelistPair } from "../../../services/dedupeWhitelistService";
import { createFlag } from "../../../services/flagService";
import { queryOne } from "../../../../db";
import { logger, logError } from "../../../../utils/logger";

/**
 * Handles the "This isn't a duplicate" button shown in the duplicate-block DM.
 *
 * Callback data format: `dedupe_dispute:<previousMessageId>`
 *
 * Action: creates a low-priority flag with both message IDs attached, so a
 * moderator can review and (if appropriate) whitelist the file pair.
 *
 * Note: at the time the button is shown, the *new* message wasn't stored
 * (we blocked before storeMessage). We only have the previous message ID.
 * The flag therefore references the previous message; the dispute text
 * explains it's a false-positive report so mods know to check both files.
 */
export async function handleNotADuplicateCallback(ctx: BotContext): Promise<void> {
  const cb = ctx.callbackQuery;
  if (!cb || !("data" in cb) || !cb.data) {
    await ctx.answerCallbackQuery("Invalid request.");
    return;
  }

  const match = cb.data.match(/^dedupe_dispute:(\d+)$/);
  if (!match) {
    await ctx.answerCallbackQuery("Invalid request.");
    return;
  }

  const previousMessageId = parseInt(match[1], 10);
  const userId = ctx.dbUser?.id;
  if (!userId) {
    await ctx.answerCallbackQuery("Unauthorized.");
    return;
  }

  try {
    // Verify the previous message still exists (defensive against stale buttons).
    const prev = await queryOne<{ id: number }>(
      `SELECT id FROM messages WHERE id = $1 LIMIT 1`,
      [previousMessageId]
    );
    if (!prev) {
      await ctx.answerCallbackQuery("That message no longer exists.");
      return;
    }

    await createFlag(
      userId,
      previousMessageId,
      `Cross-user duplicate dispute: user ${userId} reports this is not a duplicate of their submission`
    );

    await ctx.answerCallbackQuery("Reported to moderators. Thanks!");
    logger.info("Cross-user duplicate disputed", {
      userId,
      previousMessageId,
    });

    // Remove the inline keyboard so the button can't be tapped twice.
    if (cb.message && "message_id" in cb.message) {
      try {
        await ctx.api.editMessageReplyMarkup(
          cb.message.chat.id,
          cb.message.message_id,
          { inline_keyboard: [] }
        );
      } catch {
        // Editing may fail if the message is too old; ignore.
      }
    }
  } catch (err) {
    logError(err as Error, "not-a-duplicate-callback");
    await ctx.answerCallbackQuery("Something went wrong. Try again later.");
  }
}
```

- [ ] **Step 3: Register the handler**

Open `src/bot/handlers/callbacks/index.ts` and follow the existing registration pattern. If callbacks are dispatched by prefix-match on `ctx.callbackQuery.data`, add:

```typescript
import { handleNotADuplicateCallback } from "./user/notADuplicateCallback";

// ...in the dispatch switch/if-chain, alongside other user callbacks:
if (data.startsWith("dedupe_dispute:")) {
  return handleNotADuplicateCallback(ctx);
}
```

If the file uses grammy's `bot.callbackQuery(...)` style, register similarly:

```typescript
bot.callbackQuery(/^dedupe_dispute:\d+$/, handleNotADuplicateCallback);
```

- [ ] **Step 4: Type-check**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/bot/handlers/callbacks/user/notADuplicateCallback.ts src/bot/handlers/callbacks/index.ts
git commit -m "feat(callbacks): handle 'not a duplicate' dispute button"
```

---

## Task 9: Federation verification — confirm tier 1 catches federated content

The spec flags this as an open question: do federated incoming messages populate the local `messages` and `files` tables, or only `relayed_messages`? Tier 1's query joins `messages` × `files`, so if federated content lives elsewhere it would be invisible.

**Files:**
- Read-only: `src/bot/middleware/relay/index.ts`, `src/bot/services/syncedRelay/*`, `db/migrations/125_synced_relay.sql`

- [ ] **Step 1: Trace where federated incoming messages persist**

Run:
```bash
grep -rn "federated\|origin_bot_id" /Users/sebastiankuprat/GitHub/AnonLobby/src/bot/middleware/relay/ /Users/sebastiankuprat/GitHub/AnonLobby/src/bot/services/syncedRelay/ 2>/dev/null | grep -i "insert\|storeMessage\|files\|message" | head -30
```

Read the actual code paths to determine:
- Is `storeMessage` called for federated incoming?
- Is a `files` row created with `file_unique_id` matching the origin bot's value?

- [ ] **Step 2: Document the finding**

If federated messages DO populate `messages` + `files` with the original `file_unique_id`: no further work needed; add a one-line comment above the tier 1 query in `mediaService.checkCrossUserDuplicateFile` noting that federation is covered automatically.

If they do NOT (or use a different `file_unique_id` per bot): add a follow-up task to extend the query with a UNION over `relayed_messages` filtered on `origin_message_id` + matching file metadata. Capture as a one-paragraph note in `docs/superpowers/specs/2026-05-23-cross-user-dedupe-design.md` under "Open Questions" with the resolution.

- [ ] **Step 3: Commit**

```bash
git add src/bot/services/mediaService.ts docs/superpowers/specs/2026-05-23-cross-user-dedupe-design.md
git commit -m "docs: resolve federation question for cross-user tier 1 dedupe"
```

(If no code change was needed, commit only the doc update.)

---

## Task 10: Version bump + manual QA + final commit

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump version**

Per CLAUDE.md: "Whenever any fix or update to the code is made, the version number in `package.json` must be bumped accordingly." This is a backwards-compatible feature → minor version bump.

```bash
npm version minor --no-git-tag-version
```

- [ ] **Step 2: Run the full test suite**

Run: `npx jest`
Expected: all tests pass.

- [ ] **Step 3: Manual QA on dev**

Spin up dev (`npm run dev`) and exercise:

1. Two test accounts in the same lobby. Account A sends a photo. Account B forwards the *relayed* message back into the bot.
   - Expected: B sees the "Duplicate Media Detected — already shared in the lobby recently" DM with the "This isn't a duplicate" button.
2. Account A sends the *same* photo a second time within 30 minutes.
   - Expected: A sees the legacy "you already sent this within the last 30 minutes" DM (tier 0 behavior unchanged).
3. With `cross_user_duplicate_enabled=false` (toggle via `/settings`), repeat scenario 1.
   - Expected: B's send goes through normally (relayed to all).
4a. With `cross_user_duplicate_action=silent_block` (default), scenario 1, recording B's `weekly_media_count` before and after.
   - Expected: B's send is blocked AND B's `weekly_media_count` increments by 1 (soft action — user gets credit).
4b. With `cross_user_duplicate_action=block_no_quota`, scenario 1.
   - Expected: B's send is blocked AND B's `weekly_media_count` does NOT increment (verify via `/stats` or `SELECT weekly_media_count FROM users WHERE id = ...`).
5. With `cross_user_duplicate_action=block_and_flag`, trigger three cross-user duplicates from the same test account within an hour.
   - Expected: third hit creates a flag visible in the admin group / flag topic.
6. Tap "This isn't a duplicate" on a duplicate DM.
   - Expected: callback acknowledges with "Reported to moderators. Thanks!", a flag is created, the button is removed from the DM.

- [ ] **Step 4: Commit version bump**

```bash
git add package.json package-lock.json
git commit -m "chore: bump version for cross-user dedupe (Phase 1)"
```

---

## Out-of-scope for Phase 1 (deferred to Phase 2 / 3 plans)

- Image perceptual hashing (tier 2 for images) — Phase 2.
- Video perceptual hashing with ffmpeg + frame arrays — Phase 3.
- `perceptualHashJob` BullMQ worker — Phase 2.
- Backfill script for existing files — Phase 2.
- Dashboard widget for `phash_status` distribution — Phase 3.
- Mod UI to whitelist a pair from a dispute flag (Phase 1 surfaces the flag; mods resolve manually; structured "whitelist" button is Phase 3).
- The 5 perceptual-related settings getters in `settingsManager.ts` — added in Phase 2 alongside the code that reads them.
