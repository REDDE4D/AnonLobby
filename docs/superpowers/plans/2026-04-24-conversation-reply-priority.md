# Conversation/Reply Priority Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a user sends a reply, the other recent participants in that reply chain receive the relayed message before unrelated lobby members — without disturbing existing role-based priority or the 60s recipient cache.

**Architecture:** Add a `chain_root_id` column to `messages`, populated on insert by copying the parent's root (or using the parent's id if it has none). At relay time, when the current message is a reply, look up the chain's recent participants (cached) and stable-sort the cached recipient list to pull those participants to the front of their own role tier. The reorder is a pure JS function; no SQL ordering changes.

**Tech Stack:** TypeScript, PostgreSQL (`pg`), Jest, existing `LRUCache` utility ([src/utils/lruCache.ts](../../src/utils/lruCache.ts)).

**Spec:** [docs/superpowers/specs/2026-04-24-conversation-reply-priority-design.md](../specs/2026-04-24-conversation-reply-priority-design.md)

---

## File Map

**New files:**
- `db/migrations/124_add_chain_root_id.sql` — schema change
- `src/bot/services/chainParticipantsService.ts` — chain root + participant lookups, with LRU caches
- `src/bot/middleware/relay/conversationBoost.ts` — pure stable-partition reorder
- `tests/chainParticipantsService.test.ts` — service tests with mocked db
- `tests/conversationBoost.test.ts` — pure function tests

**Modified files:**
- `src/bot/services/mediaService.ts` — populate `chain_root_id` in `storeMessage`
- `src/bot/middleware/relay/singleMessageProcessor.ts` — invoke reorder when message is a reply
- `src/bot/middleware/relay/mediaGroup/relay.ts` — accept `replyToMessageId` param, invoke reorder
- `src/bot/middleware/relay/mediaGroup/processor.ts` — pass `replyToMessageId` into `relayMediaGroupToUsers`
- `tests/mediaService.test.ts` — extend with chain_root_id assertions
- `package.json` — version bump to `3.15.0`

---

## Task 1: DB migration for `chain_root_id`

**Files:**
- Create: `db/migrations/124_add_chain_root_id.sql`

- [ ] **Step 1: Write the migration**

```sql
-- Migration 124: Add chain_root_id to messages for conversation/reply priority
-- See docs/superpowers/specs/2026-04-24-conversation-reply-priority-design.md

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS chain_root_id INTEGER
  REFERENCES messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_messages_chain_root_recent
  ON messages(chain_root_id, id DESC)
  WHERE chain_root_id IS NOT NULL;

COMMENT ON COLUMN messages.chain_root_id IS
  'Points to the first message of a reply chain. NULL for chain roots and standalone messages. Populated on insert from parent.chain_root_id ?? parent.id when reply_to_message_id is set.';
```

- [ ] **Step 2: Run the migration**

Run: `npm run migrate`
Expected: migration `124_add_chain_root_id.sql` reported as applied; no errors.

- [ ] **Step 3: Verify column and index exist**

Run: `psql "$DATABASE_URL" -c "\d messages" | grep -E "chain_root_id|idx_messages_chain_root_recent"`
Expected: shows `chain_root_id | integer` column and `idx_messages_chain_root_recent` index.

- [ ] **Step 4: Commit**

```bash
git add db/migrations/124_add_chain_root_id.sql
git commit -m "feat(db): add chain_root_id column to messages

Adds nullable FK + partial index supporting the conversation/reply
priority feature. Populated on insert in a follow-up task; no
backfill needed."
```

---

## Task 2: `conversationBoost.ts` — pure reorder helper (TDD)

**Files:**
- Test: `tests/conversationBoost.test.ts`
- Create: `src/bot/middleware/relay/conversationBoost.ts`

- [ ] **Step 1: Write the failing tests**

Create `tests/conversationBoost.test.ts`:

```ts
/**
 * Unit tests for reorderForConversation
 *
 * The function pulls "boosted" recipient IDs to the front of their own
 * role_id group while keeping the input's tier order intact.
 */

import { reorderForConversation } from '../src/bot/middleware/relay/conversationBoost';
import { User } from '../src/types/database';

function u(id: number, role_id: number): User {
  // Cast — only id and role_id matter for reorder logic.
  return { id, role_id } as unknown as User;
}

describe('reorderForConversation', () => {
  it('returns input unchanged when boostedIds is empty', () => {
    const input = [u(1, 1), u(2, 1), u(3, 2)];
    const result = reorderForConversation(input, new Set());
    expect(result).toBe(input);
  });

  it('returns input unchanged when no boosted ids match recipients', () => {
    const input = [u(1, 1), u(2, 2)];
    const result = reorderForConversation(input, new Set([99, 100]));
    expect(result.map((r) => r.id)).toEqual([1, 2]);
  });

  it('pulls a single boosted user to the front of its role tier', () => {
    // Tier role_id=1: [u1, u2, u3]; tier role_id=2: [u4, u5]
    const input = [u(1, 1), u(2, 1), u(3, 1), u(4, 2), u(5, 2)];
    const result = reorderForConversation(input, new Set([3]));
    expect(result.map((r) => r.id)).toEqual([3, 1, 2, 4, 5]);
  });

  it('preserves stable order among boosted within a tier', () => {
    const input = [u(1, 1), u(2, 1), u(3, 1), u(4, 1)];
    // Boost ids 2 and 4 — they should appear in input order at the front.
    const result = reorderForConversation(input, new Set([2, 4]));
    expect(result.map((r) => r.id)).toEqual([2, 4, 1, 3]);
  });

  it('preserves stable order among non-boosted within a tier', () => {
    const input = [u(1, 1), u(2, 1), u(3, 1), u(4, 1), u(5, 1)];
    const result = reorderForConversation(input, new Set([3]));
    expect(result.map((r) => r.id)).toEqual([3, 1, 2, 4, 5]);
  });

  it('reorders within multiple tiers independently and preserves tier order', () => {
    // Tier 1: [u1, u2]; Tier 2: [u3, u4]; Tier 3: [u5, u6]
    const input = [u(1, 1), u(2, 1), u(3, 2), u(4, 2), u(5, 3), u(6, 3)];
    const result = reorderForConversation(input, new Set([2, 4, 6]));
    expect(result.map((r) => r.id)).toEqual([2, 1, 4, 3, 6, 5]);
  });

  it('does not merge tiers even if they happen to be contiguous', () => {
    // Two distinct tiers — boosting an id from tier 2 must not pull it
    // ahead of any tier 1 recipient.
    const input = [u(1, 1), u(2, 2), u(3, 2)];
    const result = reorderForConversation(input, new Set([3]));
    expect(result.map((r) => r.id)).toEqual([1, 3, 2]);
  });

  it('returns input unchanged when every recipient in a tier is boosted', () => {
    const input = [u(1, 1), u(2, 1), u(3, 2)];
    const result = reorderForConversation(input, new Set([1, 2, 3]));
    expect(result.map((r) => r.id)).toEqual([1, 2, 3]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest tests/conversationBoost.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the helper**

Create `src/bot/middleware/relay/conversationBoost.ts`:

```ts
import { User } from '../../../types/database';

/**
 * Stable-partition recipients within each role_id group: boosted users first,
 * non-boosted second. Tier order itself (the order role_id groups appear in
 * the input) is preserved.
 *
 * The input is expected to be pre-sorted by relay_priority (i.e. the order
 * returned by getRecipientsForRelay), so adjacent recipients sharing the
 * same role_id form a contiguous tier. Distinct role_ids are never merged
 * even if they share a relay_priority — this keeps the existing role
 * priority guarantee strictly intact.
 */
export function reorderForConversation(
  recipients: User[],
  boostedIds: Set<number>
): User[] {
  if (boostedIds.size === 0) return recipients;

  const result: User[] = [];
  let i = 0;
  while (i < recipients.length) {
    const tierRoleId = recipients[i].role_id;
    const boosted: User[] = [];
    const others: User[] = [];
    while (i < recipients.length && recipients[i].role_id === tierRoleId) {
      const r = recipients[i];
      if (boostedIds.has(r.id)) {
        boosted.push(r);
      } else {
        others.push(r);
      }
      i++;
    }
    result.push(...boosted, ...others);
  }
  return result;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest tests/conversationBoost.test.ts`
Expected: PASS — all 8 tests green.

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/conversationBoost.ts tests/conversationBoost.test.ts
git commit -m "feat(relay): add conversationBoost reorder helper

Pure stable-partition function that pulls boosted user ids to the
front of their role_id group. Preserves tier ordering and never
merges distinct role_ids."
```

---

## Task 3: `chainParticipantsService.ts` — `getChainRootForMessage` (TDD)

**Files:**
- Test: `tests/chainParticipantsService.test.ts`
- Create: `src/bot/services/chainParticipantsService.ts`

- [ ] **Step 1: Write the failing tests**

Create `tests/chainParticipantsService.test.ts`:

```ts
/**
 * Unit tests for chainParticipantsService.
 * Mirrors the mocking pattern used in tests/mediaService.test.ts.
 */

jest.mock('../src/db', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));

import { queryOne, queryMany } from '../src/db';
import {
  getChainRootForMessage,
  getChainParticipants,
  __resetChainCachesForTests,
} from '../src/bot/services/chainParticipantsService';

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;
const mockedQueryMany = queryMany as jest.MockedFunction<typeof queryMany>;

beforeEach(() => {
  jest.clearAllMocks();
  __resetChainCachesForTests();
});

describe('getChainRootForMessage', () => {
  it('returns parent.chain_root_id when present', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: 10 } as any);
    const root = await getChainRootForMessage(50);
    expect(root).toBe(10);
    expect(mockedQueryOne).toHaveBeenCalledTimes(1);
  });

  it('falls back to parent.id when parent has no chain_root_id', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: null } as any);
    const root = await getChainRootForMessage(50);
    expect(root).toBe(50);
  });

  it('returns null when parent message does not exist', async () => {
    mockedQueryOne.mockResolvedValueOnce(null as any);
    const root = await getChainRootForMessage(999);
    expect(root).toBeNull();
  });

  it('caches results — second call does not hit the database', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: 10 } as any);
    await getChainRootForMessage(50);
    await getChainRootForMessage(50);
    expect(mockedQueryOne).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest tests/chainParticipantsService.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `getChainRootForMessage` (and stub the participants export)**

Create `src/bot/services/chainParticipantsService.ts`:

```ts
import { queryOne, queryMany } from '../../db';
import { LRUCache } from '../../utils/lruCache';

/**
 * In-process cache for chain root lookups.
 * Keyed by the message id we are resolving (i.e. the parent of the current reply).
 * 60s TTL — chain roots never change after insert, so TTL is just a memory cap.
 */
const chainRootCache = new LRUCache<number, number | null>({
  maxSize: 1000,
  ttlMs: 60 * 1000,
});
chainRootCache.startAutoCleanup(30 * 1000);

/**
 * In-process cache for participant lists.
 * Keyed by chain_root_id. 30s TTL — short enough that new participants
 * appear quickly, long enough to absorb bursts of replies in one chain.
 */
const participantCache = new LRUCache<number, number[]>({
  maxSize: 500,
  ttlMs: 30 * 1000,
});
participantCache.startAutoCleanup(30 * 1000);

/**
 * Given the database id of the message a reply is targeting, return the
 * chain root id (the first message of the conversation chain).
 *
 * - If the parent message has chain_root_id set, returns it.
 * - If the parent has no chain_root_id, the parent IS the root — returns parent.id.
 * - If the parent does not exist (deleted, etc.), returns null.
 */
export async function getChainRootForMessage(
  parentMessageId: number
): Promise<number | null> {
  const cached = chainRootCache.get(parentMessageId);
  if (cached !== undefined) return cached;

  const row = await queryOne<{ id: number; chain_root_id: number | null }>(
    `SELECT id, chain_root_id FROM messages WHERE id = $1`,
    [parentMessageId]
  );
  const result: number | null = row ? (row.chain_root_id ?? row.id) : null;
  chainRootCache.set(parentMessageId, result);
  return result;
}

/**
 * Return up to 6 distinct user ids who have most recently sent a message
 * in the chain rooted at chainRootId, excluding excludeUserId.
 */
export async function getChainParticipants(
  chainRootId: number,
  excludeUserId: number
): Promise<Set<number>> {
  const cached = participantCache.get(chainRootId);
  if (cached) {
    return new Set(cached.filter((id) => id !== excludeUserId));
  }

  const rows = await queryMany<{ sender_user_id: number }>(
    `SELECT sender_user_id
     FROM (
       SELECT DISTINCT ON (sender_user_id) sender_user_id, id
       FROM messages
       WHERE chain_root_id = $1 OR id = $1
       ORDER BY sender_user_id, id DESC
     ) t
     ORDER BY id DESC
     LIMIT 6`,
    [chainRootId]
  );
  const ids = rows.map((r) => r.sender_user_id);
  participantCache.set(chainRootId, ids);
  return new Set(ids.filter((id) => id !== excludeUserId));
}

/**
 * Test-only helper — clears both caches between tests.
 * Not exported from the package barrel; only consumed by jest specs.
 */
export function __resetChainCachesForTests(): void {
  chainRootCache.clear();
  participantCache.clear();
}
```

> **Note:** `LRUCache` exposes `.clear()` (see `src/utils/lruCache.ts`). If your local copy renames this method, adjust `__resetChainCachesForTests` accordingly — the goal is to drop all entries.

- [ ] **Step 4: Verify `LRUCache.clear()` exists**

Run: `grep -n "clear()\b" src/utils/lruCache.ts`
Expected: at least one match, e.g. `clear(): void {`. If absent, replace `chainRootCache.clear(); participantCache.clear();` with `(chainRootCache as any).cache.clear(); (participantCache as any).cache.clear();` — internal `cache: Map` is a `protected` field per the source.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx jest tests/chainParticipantsService.test.ts -t "getChainRootForMessage"`
Expected: PASS — 4 tests for `getChainRootForMessage`.

- [ ] **Step 6: Commit**

```bash
git add src/bot/services/chainParticipantsService.ts tests/chainParticipantsService.test.ts
git commit -m "feat(services): add getChainRootForMessage with LRU cache

Resolves the chain root id for a given parent message, falling back
to parent.id when parent has no chain_root_id (i.e. parent is itself
the root). Cached in-process for 60s."
```

---

## Task 4: `chainParticipantsService.ts` — `getChainParticipants` tests

**Files:**
- Test: `tests/chainParticipantsService.test.ts` (extend)

- [ ] **Step 1: Add the failing tests**

Append to `tests/chainParticipantsService.test.ts`:

```ts
describe('getChainParticipants', () => {
  it('returns up to 6 most-recent distinct senders, excluding the current user', async () => {
    // Mock returns 5 distinct senders, current sender (id=42) is excluded by caller.
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 7 },
      { sender_user_id: 8 },
      { sender_user_id: 9 },
      { sender_user_id: 42 },  // current sender — must be filtered
      { sender_user_id: 11 },
    ] as any);
    const ids = await getChainParticipants(100, 42);
    expect(ids).toEqual(new Set([7, 8, 9, 11]));
  });

  it('returns an empty set when chain has only the current sender', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 42 },
    ] as any);
    const ids = await getChainParticipants(100, 42);
    expect(ids.size).toBe(0);
  });

  it('caches results — second call does not hit the database', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 7 },
    ] as any);
    await getChainParticipants(100, 42);
    await getChainParticipants(100, 42);
    expect(mockedQueryMany).toHaveBeenCalledTimes(1);
  });

  it('applies excludeUserId filter against cached values', async () => {
    mockedQueryMany.mockResolvedValueOnce([
      { sender_user_id: 7 },
      { sender_user_id: 8 },
    ] as any);
    // First call excludes 7
    const a = await getChainParticipants(100, 7);
    expect(a).toEqual(new Set([8]));
    // Second call (cached) excludes 8 — should still return 7
    const b = await getChainParticipants(100, 8);
    expect(b).toEqual(new Set([7]));
    expect(mockedQueryMany).toHaveBeenCalledTimes(1);
  });

  it('issues the correct SQL with chain_root_id filter and LIMIT 6', async () => {
    mockedQueryMany.mockResolvedValueOnce([] as any);
    await getChainParticipants(100, 42);
    const sql = (mockedQueryMany.mock.calls[0][0] as string).replace(/\s+/g, ' ');
    expect(sql).toContain('chain_root_id = $1 OR id = $1');
    expect(sql).toContain('LIMIT 6');
    expect(mockedQueryMany.mock.calls[0][1]).toEqual([100]);
  });
});
```

- [ ] **Step 2: Run tests**

Run: `npx jest tests/chainParticipantsService.test.ts`
Expected: PASS — all tests green (the implementation from Task 3 already covers these).

- [ ] **Step 3: Commit**

```bash
git add tests/chainParticipantsService.test.ts
git commit -m "test(services): cover getChainParticipants behavior

Adds tests for distinct-sender capping, exclusion filter, cache
behavior across different excludeUserIds, and the SQL shape."
```

---

## Task 5: Populate `chain_root_id` in `storeMessage` (TDD)

**Files:**
- Modify: `src/bot/services/mediaService.ts:28-85`
- Modify: `tests/mediaService.test.ts`

- [ ] **Step 1: Read the current `storeMessage` to confirm shape**

Run: `sed -n '28,85p' src/bot/services/mediaService.ts`
Expected: function signature with `replyToMessageId?: number` parameter and the `INSERT INTO messages (...)` statement.

- [ ] **Step 2: Add failing tests**

Append to `tests/mediaService.test.ts` (mock `queryOne` is already set up at the top of the file):

```ts
import { storeMessage } from '../src/bot/services/mediaService';
import { queryOne } from '../src/db';

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;

describe('storeMessage chain_root_id population', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('inserts NULL chain_root_id when message is not a reply', async () => {
    // Single INSERT call returns the new message
    mockedQueryOne.mockResolvedValueOnce({ id: 1 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, undefined, undefined, null, null);

    // Find the INSERT call
    const insertCall = mockedQueryOne.mock.calls.find((c) =>
      typeof c[0] === 'string' && c[0].includes('INSERT INTO messages')
    );
    expect(insertCall).toBeDefined();
    const params = insertCall![1] as any[];
    // chain_root_id is the LAST parameter in the new INSERT — null when not a reply
    expect(params[params.length - 1]).toBeNull();
  });

  it('looks up parent and copies parent.chain_root_id when present', async () => {
    // First call: parent lookup returns chain_root_id=10
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: 10 } as any);
    // Second call: INSERT returns the new message
    mockedQueryOne.mockResolvedValueOnce({ id: 99 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, 50, 'alice', null, null);

    // Parent lookup
    expect(mockedQueryOne.mock.calls[0][0]).toContain('SELECT id, chain_root_id FROM messages WHERE id = $1');
    expect(mockedQueryOne.mock.calls[0][1]).toEqual([50]);
    // INSERT — chain_root_id parameter should be 10
    const insertParams = mockedQueryOne.mock.calls[1][1] as any[];
    expect(insertParams[insertParams.length - 1]).toBe(10);
  });

  it('uses parent.id as chain_root_id when parent has no chain_root_id', async () => {
    mockedQueryOne.mockResolvedValueOnce({ id: 50, chain_root_id: null } as any);
    mockedQueryOne.mockResolvedValueOnce({ id: 99 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, 50, 'alice', null, null);

    const insertParams = mockedQueryOne.mock.calls[1][1] as any[];
    expect(insertParams[insertParams.length - 1]).toBe(50);
  });

  it('inserts NULL chain_root_id when reply target does not exist', async () => {
    mockedQueryOne.mockResolvedValueOnce(null as any);    // parent lookup misses
    mockedQueryOne.mockResolvedValueOnce({ id: 99 } as any);

    await storeMessage(1, 100, 'text', undefined, undefined, 50, 'alice', null, null);

    const insertParams = mockedQueryOne.mock.calls[1][1] as any[];
    expect(insertParams[insertParams.length - 1]).toBeNull();
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `npx jest tests/mediaService.test.ts -t "chain_root_id"`
Expected: FAIL — current `storeMessage` does not look up parent or pass `chain_root_id`.

- [ ] **Step 4: Modify `storeMessage`**

In `src/bot/services/mediaService.ts`, replace the body of `storeMessage` (lines 28-85). The change adds a parent lookup before the INSERT and adds `chain_root_id` as the final column/parameter:

```ts
export async function storeMessage(
  senderUserId: number,
  originalMessageId: number,
  type: MessageType,
  caption?: string,
  mediaGroupId?: string,
  replyToMessageId?: number,
  repliedToAlias?: string,
  fileData?: FileData | null,
  topicId?: number | null
): Promise<Message> {
  // Get or create file record if this is a media message
  let fileId: number | null = null;
  if (fileData) {
    const file = await getOrCreateFile(fileData);
    if (file) {
      fileId = file.id;
    }
  }

  // Resolve chain_root_id when this message is a reply.
  // - If parent has chain_root_id, copy it (we are mid-chain).
  // - Else use parent.id (parent IS the chain root).
  // - If parent doesn't exist (deleted, etc.), leave NULL.
  let chainRootId: number | null = null;
  if (replyToMessageId) {
    const parent = await queryOne<{ id: number; chain_root_id: number | null }>(
      `SELECT id, chain_root_id FROM messages WHERE id = $1`,
      [replyToMessageId]
    );
    if (parent) {
      chainRootId = parent.chain_root_id ?? parent.id;
    }
  }

  const message = await queryOne<Message>(
    `INSERT INTO messages (
      sender_user_id,
      original_message_id,
      type,
      caption,
      media_group_id,
      reply_to_message_id,
      replied_to_alias,
      file_data,
      file_id,
      topic_id,
      chain_root_id
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    RETURNING *`,
    [
      senderUserId,
      originalMessageId,
      type,
      caption || null,
      mediaGroupId || null,
      replyToMessageId || null,
      repliedToAlias || null,
      fileData ? JSON.stringify(fileData) : null,  // Keep for backward compat
      fileId,  // New column
      topicId || null,
      chainRootId,
    ]
  );

  if (!message) {
    throw new Error(
      `Failed to store message for user_id=${senderUserId}, ` +
        `telegram_message_id=${originalMessageId}, type=${type}. ` +
        `Database returned null. Check for constraint violations.`
    );
  }

  return message;
}
```

- [ ] **Step 5: Run tests**

Run: `npx jest tests/mediaService.test.ts`
Expected: PASS — all old tests still pass, 4 new chain_root_id tests pass.

- [ ] **Step 6: Run TypeScript build to confirm no breakage**

Run: `npm run build:backend`
Expected: clean compile (no errors).

- [ ] **Step 7: Commit**

```bash
git add src/bot/services/mediaService.ts tests/mediaService.test.ts
git commit -m "feat(media): populate chain_root_id on storeMessage

When the message is a reply, look up the parent and copy its
chain_root_id (or use parent.id if parent has none). NULL when
not a reply or parent is missing."
```

---

## Task 6: Wire boost into single-message relay

**Files:**
- Modify: `src/bot/middleware/relay/singleMessageProcessor.ts` (around line 459)

The reply context (`replyToMessageId`) is resolved earlier in the same function via `resolveReplyChain` (see line 84-ish: `const { replyToMessageId, ... } = replyResolution;`). It is in scope at line 459.

- [ ] **Step 1: Add the imports near the top of the file**

In `src/bot/middleware/relay/singleMessageProcessor.ts`, add these imports alongside the existing ones (group with other relative-path imports):

```ts
import {
  getChainRootForMessage,
  getChainParticipants,
} from '../../services/chainParticipantsService';
import { reorderForConversation } from './conversationBoost';
```

- [ ] **Step 2: Modify the recipient-fetch block**

Locate this line (around 459):

```ts
let recipients = await getRecipientsForRelay(user.id, lobbyTopicId ?? undefined);
```

Insert immediately after it:

```ts
// Conversation boost: if this is a reply, pull other recent participants
// in the chain to the front of their role tier. Pure post-cache reorder —
// the recipient cache from getRecipientsForRelay is preserved.
if (replyToMessageId) {
  try {
    const chainRootId = await getChainRootForMessage(replyToMessageId);
    if (chainRootId !== null) {
      const participants = await getChainParticipants(chainRootId, user.id);
      if (participants.size > 0) {
        recipients = reorderForConversation(recipients, participants);
        logger.debug(
          `[RELAY] Conversation boost applied: chain_root=${chainRootId}, ` +
            `participants=${participants.size}, sender=${user.id}`
        );
      }
    }
  } catch (err) {
    // Boost is best-effort — never fail the relay because of it.
    logger.warn('[RELAY] Conversation boost failed; continuing with normal order', {
      error: err,
      replyToMessageId,
      userId: user.id,
    });
  }
}
```

- [ ] **Step 3: Verify TypeScript compiles**

Run: `npm run build:backend`
Expected: clean compile.

- [ ] **Step 4: Run the existing test suite to confirm nothing regressed**

Run: `npm test`
Expected: all tests still pass (no test exists for the wired call site itself; coverage is on the helpers).

- [ ] **Step 5: Commit**

```bash
git add src/bot/middleware/relay/singleMessageProcessor.ts
git commit -m "feat(relay): apply conversation boost in singleMessageProcessor

When the current message is a reply, reorder the cached recipient
list so chain participants come first within their role tier.
Boost failure is logged and ignored — relay continues normally."
```

---

## Task 7: Wire boost into media-group relay

**Files:**
- Modify: `src/bot/middleware/relay/mediaGroup/relay.ts` (around line 46-58)
- Modify: `src/bot/middleware/relay/mediaGroup/processor.ts` (around line 908)

`relayMediaGroupToUsers` does not currently take `replyToMessageId`, but the caller in `processor.ts` already has it in scope (resolved at line 264). We add it as an optional parameter and pass it through.

- [ ] **Step 1: Add the parameter to `relayMediaGroupToUsers`**

In `src/bot/middleware/relay/mediaGroup/relay.ts`, modify the function signature (line 46) to add `replyToMessageId` as the last optional parameter:

```ts
export async function relayMediaGroupToUsers(
  minimalCtx: BotContext,
  messages: TelegramMessage[],
  messageType: MessageType,
  user: User,
  dbMessageIds: number[],
  telegram: Api,
  chatId: number,
  mediaGroupId: string,
  topicId?: number | null,
  replyToMessageId?: number
) {
```

- [ ] **Step 2: Add the imports near the top of `relay.ts`**

```ts
import {
  getChainRootForMessage,
  getChainParticipants,
} from '../../../services/chainParticipantsService';
import { reorderForConversation } from '../conversationBoost';
```

- [ ] **Step 3: Apply the boost after `getRecipientsForRelay`**

Locate (line 58):

```ts
let recipients = await getRecipientsForRelay(user.id, topicId ?? undefined);
```

Insert immediately after it:

```ts
// Conversation boost: if this album is a reply, pull other recent
// participants in the chain to the front of their role tier.
if (replyToMessageId) {
  try {
    const chainRootId = await getChainRootForMessage(replyToMessageId);
    if (chainRootId !== null) {
      const participants = await getChainParticipants(chainRootId, user.id);
      if (participants.size > 0) {
        recipients = reorderForConversation(recipients, participants);
        logger.debug(
          `[MEDIA_GROUP] Conversation boost applied: chain_root=${chainRootId}, ` +
            `participants=${participants.size}, sender=${user.id}`
        );
      }
    }
  } catch (err) {
    logger.warn('[MEDIA_GROUP] Conversation boost failed; continuing with normal order', {
      error: err,
      replyToMessageId,
      userId: user.id,
    });
  }
}
```

- [ ] **Step 4: Pass `replyToMessageId` from the caller in `processor.ts`**

In `src/bot/middleware/relay/mediaGroup/processor.ts`, locate the `relayMediaGroupToUsers(` call at line 908. The `replyToMessageId` variable is already in scope (declared at line 211, populated at line 264). Add it as the final argument:

```ts
await relayMediaGroupToUsers(
  // ...existing args (minimalCtx, messages, messageType, user, dbMessageIds,
  //                   telegram, chatId, mediaGroupId, topicId)...,
  replyToMessageId    // NEW — last argument; optional in callee
);
```

> Read the exact existing call (run `sed -n '905,920p' src/bot/middleware/relay/mediaGroup/processor.ts`) and append `replyToMessageId` to the argument list, preserving every existing argument and trailing comma style.

- [ ] **Step 5: TypeScript compile**

Run: `npm run build:backend`
Expected: clean compile.

- [ ] **Step 6: Run the test suite**

Run: `npm test`
Expected: all tests still pass.

- [ ] **Step 7: Commit**

```bash
git add src/bot/middleware/relay/mediaGroup/relay.ts src/bot/middleware/relay/mediaGroup/processor.ts
git commit -m "feat(relay): apply conversation boost in media-group relay

Threads replyToMessageId through to relayMediaGroupToUsers so the
same chain-participant reorder used for single messages applies to
album replies as well."
```

---

## Task 8: Version bump and final verification

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump the version**

In `package.json`, change `"version": "3.14.0"` to `"version": "3.15.0"` (minor bump — new feature, backwards compatible).

- [ ] **Step 2: Full build + test**

Run: `npm run build:backend && npm test`
Expected: clean compile, all tests green.

- [ ] **Step 3: Lint**

Run: `npm run lint`
Expected: no new lint errors in changed files.

- [ ] **Step 4: Manual smoke check (optional but recommended)**

In a dev environment with two test users:

1. User A sends a message; user B replies; user A replies again.
2. In a busy lobby, observe (via debug logs from the new `[RELAY] Conversation boost applied` line) that participants sets grow as expected and reorder runs.

Skip if no dev lobby is available — unit tests cover the logic.

- [ ] **Step 5: Commit**

```bash
git add package.json
git commit -m "chore: bump version to 3.15.0 for conversation/reply priority"
```

---

## Done Criteria

- All tasks above committed.
- `npm test` green.
- `npm run build:backend` clean.
- New `chain_root_id` column populated on every new reply (verified via SQL spot-check after deployment: `SELECT COUNT(*) FROM messages WHERE reply_to_message_id IS NOT NULL AND chain_root_id IS NULL AND created_at > NOW() - INTERVAL '1 hour'` should be 0 for messages created post-deploy).
