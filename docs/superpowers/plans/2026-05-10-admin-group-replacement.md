# Admin Group Replacement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewire the existing dashboard "Change Admin Group" wizard to write through the bot's settings HTTP API (atomically, with audit) instead of env-file writes that the running bot ignores. Move the wizard's entry point into Phase 2's `SettingsPage` (Groups category). Lock out wizard-managed keys from bot `/settings` text-input.

**Architecture:** A new bot HTTP endpoint `PUT /api/settings/batch` updates N settings inside a single Postgres transaction, then fires post-commit side-effects (cache refresh once, audit log per key). A new dashboard server route `POST /api/admin-group/apply` validates the chat with Telegram, then calls the batch endpoint. Frontend gets a new `AdminGroupCard` injected into `SettingsPage` for the `groups` category that opens the existing `ChangeAdminGroupModal` (rewired to use the new API). The wizard-managed keys are marked read-only in the settings list and refused by the bot's `/settings` text-input handler.

**Tech Stack:** TypeScript, grammy (bot), Express (bot HTTP API + dashboard server), React + Vitest + React Testing Library (dashboard frontend), Jest (bot tests), PostgreSQL (`pg` `transaction()` helper).

**Reference spec:** [`docs/superpowers/specs/2026-05-10-admin-group-replacement-design.md`](../specs/2026-05-10-admin-group-replacement-design.md).

**Branch:** `fix/admin-group-replacement` (already created off `main` after task #2 merged; spec doc commit is `0624a5ea`).

**Constraints:**
- No local Postgres or Docker. DB-bound tests must be `it.skip` with a TODO comment, matching `tests/hubGroupService.test.ts` pattern.
- `npm run lint` is broken at the repo level — DO NOT gate on it. Use `npm run build:backend`, `cd dashboard && npm run build`, and per-file jest/vitest invocations.
- `dist/`, `tsconfig.tsbuildinfo`, `logs/*` are gitignored noise. Always `git add` specific paths; never `git add -A`.
- Co-author trailer on every commit: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`

---

## File structure

### Created

| Path | Responsibility |
| --- | --- |
| `dashboard/server/services/botTokenResolver.ts` | Extracted bot-token resolver (currently lives in `telegramRoutes.ts`). |
| `dashboard/server/routes/adminGroupRoutes.ts` | `POST /api/admin-group/apply`: validate chat + proxy batch update to bot. |
| `dashboard/server/routes/adminGroupRoutes.test.ts` | Mock-based route tests. |
| `dashboard/src/api/adminGroupClient.ts` | Frontend client: `applyAdminGroup(botId, payload)`. |
| `dashboard/src/components/settings/AdminGroupCard.tsx` | Card shown above SettingsList when `groups` category is active. |
| `dashboard/src/components/settings/AdminGroupCard.test.tsx` | Vitest + RTL test for the card. |
| `dashboard/src/components/ChangeAdminGroupModal.test.tsx` | Vitest + RTL test verifying the rewired save path. |
| `tests/api/settingsRoutes.batch.test.ts` | Bot-side jest test for the new batch endpoint. |
| `tests/handlers/settingsTextHandler.lockout.test.ts` | Bot-side jest test for the wizard-key lockout. |
| `tests/services/settingsService.batch.test.ts` | Bot-side jest test for `updateSettingsBatch`. |

### Modified

| Path | Why |
| --- | --- |
| `src/bot/services/settingsService.ts` | Extract `validateSettingValue()` helper; add `updateSettingsBatch()`; add `admin_group_chat_id` audit side-effect inside the existing per-key block in `updateSetting()`. |
| `src/api/routes/settingsRoutes.ts` | Add `PUT /api/settings/batch`. |
| `src/bot/handlers/settingsTextHandler.ts` | Refuse text edits for wizard-locked keys with a friendly message. |
| `dashboard/server/routes/telegramRoutes.ts` | Replace inline `getBotTokenById()` with import from new shared module. |
| `dashboard/server/index.ts` | Mount `adminGroupRoutes` at `/api/admin-group`. |
| `dashboard/src/utils/settingsMeta.ts` | Add `editorMode?: 'wizard'` to the meta type; mark the five wizard-locked keys with it. |
| `dashboard/src/components/settings/SettingsList.tsx` | Render disabled state with "Use the wizard above" hint when `meta.editorMode === 'wizard'`. |
| `dashboard/src/pages/SettingsPage.tsx` | Conditionally render `<AdminGroupCard />` when active category is `groups`. |
| `dashboard/src/components/ChangeAdminGroupModal.tsx` | Replace `updateEnvValues(...)` save with `applyAdminGroup(...)`; drop the "restart required" alert text. |
| `dashboard/src/pages/BotEnvironmentPage.tsx` | Add a banner card on the "Group Chat IDs" category pointing operators to Settings → Groups. |
| `package.json` | Patch bump 3.23.1 → 3.23.2. |

---

## Tasks

### Task 1: Extract `validateSettingValue` helper from `updateSetting`

**Files:**
- Modify: `src/bot/services/settingsService.ts` (top of file, around the existing `updateSetting`)

The new batch path needs the same constraint validation `updateSetting` does today (number range, boolean coercion, log_level enum, approval_mode enum, JSON schema). Pull it out so both call sites stay consistent.

- [ ] **Step 1: Inspect existing validation**

Read `src/bot/services/settingsService.ts:44-132`. Identify the validation block (`setting.type === 'number'` range check, boolean coercion, `log_level` enum, `approval_mode` enum, `setting.type === 'json'` schema validation, JSONB serialization).

- [ ] **Step 2: Extract a private helper**

Insert above `updateSetting`:

```typescript
/**
 * Validate a value against a setting's type constraints and return the
 * JSONB-serialized form ready for UPDATE. Throws Error on failure.
 *
 * Used by both updateSetting() (single-key path) and updateSettingsBatch()
 * (multi-key transactional path).
 */
function validateAndSerializeSettingValue(
  setting: BotSetting,
  value: any
): string {
  // Numeric constraints
  if (setting.type === "number") {
    const numValue = parseFloat(value);
    if (isNaN(numValue)) {
      throw new Error(`Value must be a number for setting '${setting.key}'`);
    }
    if (setting.min_value !== null && numValue < setting.min_value) {
      throw new Error(
        `Value must be at least ${setting.min_value} for setting '${setting.key}'`
      );
    }
    if (setting.max_value !== null && numValue > setting.max_value) {
      throw new Error(
        `Value must be at most ${setting.max_value} for setting '${setting.key}'`
      );
    }
  }

  // Boolean coercion
  if (setting.type === "boolean") {
    if (typeof value !== "boolean" && value !== "true" && value !== "false") {
      throw new Error(`Value must be true or false for setting '${setting.key}'`);
    }
  }

  // log_level enum
  if (setting.key === "log_level") {
    const validLevels = ["error", "warn", "info", "debug"];
    if (!validLevels.includes(value)) {
      throw new Error(
        `Invalid log level '${value}'. Valid levels: ${validLevels.join(", ")}`
      );
    }
  }

  // approval_mode enum
  if (setting.key === "approval_mode") {
    const validModes = ["media", "text", "instant", "hybrid"];
    if (!validModes.includes(value)) {
      throw new Error(
        `Invalid approval mode '${value}'. Valid modes: ${validModes.join(", ")}`
      );
    }
  }

  // JSON: validate against schema, return original string or JSON.stringify-d
  if (setting.type === "json") {
    let parsed: any;
    let jsonbValue: string;
    if (typeof value === "string") {
      parsed = JSON.parse(value);
      jsonbValue = value;
    } else {
      parsed = value;
      jsonbValue = JSON.stringify(value);
    }
    validateJsonSetting(setting.key, parsed);
    return jsonbValue;
  }

  return JSON.stringify(value);
}
```

- [ ] **Step 3: Replace the inline validation in `updateSetting`**

In `updateSetting` (around lines 60-132), delete the inline validation block and the JSONB-conversion block, and replace with:

```typescript
let jsonbValue: string;
try {
  jsonbValue = validateAndSerializeSettingValue(setting, value);
} catch (error) {
  if (error instanceof Error) {
    throw new Error(error.message);
  }
  throw new Error(`Invalid value for setting '${key}'`);
}
```

Keep the rest of `updateSetting` (the UPDATE query, settingsManager refresh, side-effect blocks for log_level / spam_detection / approval_mode / hub / etc.) unchanged.

- [ ] **Step 4: Build and run the existing settings tests**

Run:
```bash
npm run build:backend
npx jest tests/dynamicSettings.test.ts --silent --forceExit
```
Expected: build passes; 11 tests pass.

(There may not be a direct unit test for `updateSetting`'s validation. That's fine — the next task adds one for the batch path that exercises the same helper.)

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/settingsService.ts
git commit -m "$(cat <<'EOF'
refactor(settings): extract validateAndSerializeSettingValue helper

Pulls the per-setting validation + JSONB-serialization logic out of
updateSetting into a private helper. No behavior change here — sets up
the batch update path in the next commit, which needs the same
validation without duplicating.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Add `updateSettingsBatch` service function

**Files:**
- Modify: `src/bot/services/settingsService.ts`
- Create: `tests/services/settingsService.batch.test.ts`

The batch path runs all updates in a Postgres transaction, then fires post-commit side-effects (one settingsManager refresh; per-key audit-log entries for the new `admin_group_chat_id` clause and existing per-key clauses).

- [ ] **Step 1: Write the failing test**

Create `tests/services/settingsService.batch.test.ts`:

```typescript
import * as settingsService from '../../src/bot/services/settingsService';
import { transaction } from '../../src/db';
import { settingsManager } from '../../src/utils/settingsManager';
import { auditSystemEvent } from '../../src/utils/auditLog';

jest.mock('../../src/db', () => ({
  transaction: jest.fn(),
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
}));
jest.mock('../../src/utils/settingsManager', () => ({
  settingsManager: { refresh: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../../src/utils/auditLog', () => ({
  auditSystemEvent: jest.fn().mockResolvedValue(undefined),
}));

const mockTransaction = transaction as jest.MockedFunction<typeof transaction>;

describe('updateSettingsBatch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('calls transaction() once with all updates inside the callback', async () => {
    const fakeClient = {
      query: jest.fn()
        // SELECT for admin_group_chat_id (old value)
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100old"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        // UPDATE for admin_group_chat_id
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100new"', type: 'string' }], rowCount: 1 })
        // SELECT for approval_topic_id (old value)
        .mockResolvedValueOnce({ rows: [{ key: 'approval_topic_id', value: '""', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        // UPDATE for approval_topic_id
        .mockResolvedValueOnce({ rows: [{ key: 'approval_topic_id', value: '"7"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    const result = await settingsService.updateSettingsBatch(
      [
        { key: 'admin_group_chat_id', value: '-100new' },
        { key: 'approval_topic_id', value: '7' },
      ],
      999
    );

    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(fakeClient.query).toHaveBeenCalledTimes(4);
    expect(result).toHaveLength(2);
    expect(result[0].key).toBe('admin_group_chat_id');
    expect(result[1].key).toBe('approval_topic_id');
  });

  it('refreshes settingsManager once after the transaction commits', async () => {
    const fakeClient = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ key: 'lobby_name', value: '"old"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'lobby_name', value: '"new"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await settingsService.updateSettingsBatch(
      [{ key: 'lobby_name', value: 'new' }],
      999
    );

    expect(settingsManager.refresh).toHaveBeenCalledTimes(1);
  });

  it('fires admin_group_chat_id audit event when that key changed', async () => {
    const fakeClient = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100old"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100new"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await settingsService.updateSettingsBatch(
      [{ key: 'admin_group_chat_id', value: '-100new' }],
      999
    );

    expect(auditSystemEvent).toHaveBeenCalledWith(
      expect.stringContaining('Admin Group Changed'),
      expect.stringContaining('-100new')
    );
  });

  it('does not fire admin_group audit when value unchanged', async () => {
    const fakeClient = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100same"', type: 'string', min_value: null, max_value: null }], rowCount: 1 })
        .mockResolvedValueOnce({ rows: [{ key: 'admin_group_chat_id', value: '"-100same"', type: 'string' }], rowCount: 1 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await settingsService.updateSettingsBatch(
      [{ key: 'admin_group_chat_id', value: '-100same' }],
      999
    );

    expect(auditSystemEvent).not.toHaveBeenCalled();
  });

  it('rejects when updates array is empty', async () => {
    await expect(
      settingsService.updateSettingsBatch([], 999)
    ).rejects.toThrow(/at least one update/i);
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it('throws when a setting key is unknown', async () => {
    const fakeClient = {
      query: jest.fn().mockResolvedValueOnce({ rows: [], rowCount: 0 }),
    };
    mockTransaction.mockImplementation(async (cb: any) => cb(fakeClient));

    await expect(
      settingsService.updateSettingsBatch(
        [{ key: 'nonexistent_key', value: 1 }],
        999
      )
    ).rejects.toThrow(/not found/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest tests/services/settingsService.batch.test.ts --silent --forceExit
```
Expected: FAIL — `updateSettingsBatch` is not exported.

- [ ] **Step 3: Implement `updateSettingsBatch`**

In `src/bot/services/settingsService.ts`, after `updateMultipleSettings`, add:

```typescript
/**
 * Batch update settings inside a single Postgres transaction.
 * On any failure, the transaction rolls back and no rows are written.
 *
 * Post-commit side-effects: one settingsManager.refresh() call, and
 * per-key audit-log entries for keys that have side-effect logic
 * (currently: admin_group_chat_id only — others fire via the per-key
 * updateSetting() block, which this path bypasses for atomicity).
 */
export async function updateSettingsBatch(
  updates: Array<{ key: string; value: any }>,
  adminTelegramId: number
): Promise<BotSetting[]> {
  if (updates.length === 0) {
    throw new Error("Batch update requires at least one update");
  }

  const oldValues: Record<string, any> = {};
  const newRows: BotSetting[] = [];

  await transaction(async (client) => {
    for (const u of updates) {
      const oldRes = await client.query<BotSetting>(
        "SELECT * FROM bot_settings WHERE key = $1",
        [u.key]
      );
      if (oldRes.rows.length === 0) {
        throw new Error(`Setting '${u.key}' not found`);
      }
      const oldRow = oldRes.rows[0];
      oldValues[u.key] = parseSettingValue(oldRow);

      const jsonbValue = validateAndSerializeSettingValue(oldRow, u.value);

      const updRes = await client.query<BotSetting>(
        `UPDATE bot_settings
           SET value = $1::jsonb, updated_by = $2
         WHERE key = $3
         RETURNING *`,
        [jsonbValue, adminTelegramId, u.key]
      );
      if (updRes.rows.length === 0) {
        throw new Error(`Failed to update setting '${u.key}'`);
      }
      newRows.push(updRes.rows[0]);
    }
  });

  // Post-commit: refresh cache once
  try {
    const { settingsManager } = await import("../../utils/settingsManager");
    await settingsManager.refresh();
  } catch (refreshErr) {
    logger.warn("[SETTINGS] Failed to refresh settingsManager cache after batch update", {
      error: (refreshErr as Error).message,
    });
  }

  // Post-commit: per-key audit events
  for (const row of newRows) {
    const oldVal = oldValues[row.key];
    const newVal = parseSettingValue(row);

    if (row.key === "admin_group_chat_id" && oldVal !== newVal) {
      await auditSystemEvent(
        "🏢 Admin Group Changed",
        `Old: ${oldVal || "(empty)"}, New: ${newVal || "(empty)"}`
      );
    }
  }

  logger.info(`Batch updated ${newRows.length} settings by ${adminTelegramId}`, {
    keys: newRows.map((r) => r.key),
  });

  return newRows;
}
```

Make sure `transaction` is imported from `"../../db"` at the top of the file. If not already, add: `import { queryOne, queryMany, transaction } from "../../db";`.

- [ ] **Step 4: Run test to verify it passes**

```bash
npm run build:backend
npx jest tests/services/settingsService.batch.test.ts --silent --forceExit
```
Expected: build passes; 6/6 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/bot/services/settingsService.ts tests/services/settingsService.batch.test.ts
git commit -m "$(cat <<'EOF'
feat(settings): add transactional updateSettingsBatch service

New service path that updates N settings atomically in a Postgres
transaction. On any failure mid-loop, rollback is automatic. Post-
commit side-effects: one settingsManager.refresh and per-key audit
events (currently admin_group_chat_id; others fire only on the
single-key updateSetting path by design — those don't need atomic
multi-key semantics).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Add `PUT /api/settings/batch` HTTP endpoint

**Files:**
- Modify: `src/api/routes/settingsRoutes.ts`
- Create: `tests/api/settingsRoutes.batch.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/api/settingsRoutes.batch.test.ts`:

```typescript
import express from 'express';
import request from 'supertest';
import settingsRoutes from '../../src/api/routes/settingsRoutes';
import * as settingsService from '../../src/bot/services/settingsService';

jest.mock('../../src/bot/services/settingsService', () => ({
  ...jest.requireActual('../../src/bot/services/settingsService'),
  updateSettingsBatch: jest.fn(),
  getSetting: jest.fn(),
  getAllSettings: jest.fn().mockResolvedValue([]),
}));
jest.mock('../../src/utils/settingsManager', () => ({
  settingsManager: { refresh: jest.fn(), get: jest.fn() },
  parseSettingValue: (s: any) => s.value,
}));
jest.mock('../../src/api/middleware/roleMiddleware', () => ({
  requireAdmin: (_req: any, _res: any, next: any) => next(),
  requireAuthOrApiKey: (_req: any, _res: any, next: any) => next(),
}));

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/settings', settingsRoutes);
  return app;
}

describe('PUT /api/settings/batch', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 400 when body has no updates', async () => {
    const res = await request(makeApp()).put('/api/settings/batch').send({});
    expect(res.status).toBe(400);
  });

  it('returns 400 when updates is empty', async () => {
    const res = await request(makeApp()).put('/api/settings/batch').send({ updates: [] });
    expect(res.status).toBe(400);
  });

  it('returns 400 when an update is missing key or value', async () => {
    const res = await request(makeApp()).put('/api/settings/batch').send({
      updates: [{ key: 'foo' }],
    });
    expect(res.status).toBe(400);
  });

  it('calls updateSettingsBatch and returns the updated rows', async () => {
    (settingsService.updateSettingsBatch as jest.Mock).mockResolvedValue([
      { key: 'admin_group_chat_id', value: '"-100new"', type: 'string' },
      { key: 'approval_topic_id', value: '"7"', type: 'string' },
    ]);

    const res = await request(makeApp())
      .put('/api/settings/batch')
      .send({
        updates: [
          { key: 'admin_group_chat_id', value: '-100new' },
          { key: 'approval_topic_id', value: '7' },
        ],
      });

    expect(res.status).toBe(200);
    expect(settingsService.updateSettingsBatch).toHaveBeenCalledWith(
      [
        { key: 'admin_group_chat_id', value: '-100new' },
        { key: 'approval_topic_id', value: '7' },
      ],
      expect.any(Number)
    );
    expect(res.body.success).toBe(true);
    expect(res.body.updated).toHaveLength(2);
  });

  it('returns 400 when service throws', async () => {
    (settingsService.updateSettingsBatch as jest.Mock).mockRejectedValue(
      new Error("Setting 'bogus' not found")
    );
    const res = await request(makeApp())
      .put('/api/settings/batch')
      .send({ updates: [{ key: 'bogus', value: 1 }] });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not found/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
npx jest tests/api/settingsRoutes.batch.test.ts --silent --forceExit
```
Expected: FAIL — endpoint not registered.

- [ ] **Step 3: Add the endpoint**

In `src/api/routes/settingsRoutes.ts`, add this **before** the `PUT /:key` route (Express matches in order; `/batch` would otherwise be matched as a `:key` value):

```typescript
/**
 * PUT /api/settings/batch
 * Update multiple settings atomically in a single transaction.
 * Body: { updates: Array<{ key: string, value: any }> }
 */
router.put("/batch", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { updates } = req.body;

    if (!Array.isArray(updates) || updates.length === 0) {
      res.status(400).json({ error: "Body must include a non-empty 'updates' array" });
      return;
    }

    for (const u of updates) {
      if (!u || typeof u.key !== "string" || u.value === undefined) {
        res.status(400).json({ error: "Each update must include 'key' (string) and 'value'" });
        return;
      }
    }

    const adminTelegramId = req.user?.telegram_id ?? 0;

    const updated = await updateSettingsBatch(updates, adminTelegramId);

    logger.info("[API] Settings batch updated", {
      keys: updated.map((u) => u.key),
      updatedBy: adminTelegramId || "dashboard-api-key",
    });

    res.json({
      success: true,
      updated: updated.map((u) => ({
        key: u.key,
        value: parseSettingValue(u),
      })),
    });
  } catch (error) {
    logger.error("[API] Error in batch settings update", { error });
    const errorMessage = error instanceof Error ? error.message : "Failed to update settings";
    res.status(400).json({ error: errorMessage });
  }
});
```

Add `updateSettingsBatch` to the existing import from `settingsService`:

```typescript
import { updateSetting, updateSettingsBatch, getAllSettings, getSetting } from "../../bot/services/settingsService";
```

- [ ] **Step 4: Run test to verify it passes**

```bash
npm run build:backend
npx jest tests/api/settingsRoutes.batch.test.ts --silent --forceExit
```
Expected: 5/5 tests pass.

- [ ] **Step 5: Commit**

```bash
git add src/api/routes/settingsRoutes.ts tests/api/settingsRoutes.batch.test.ts
git commit -m "$(cat <<'EOF'
feat(api): add PUT /api/settings/batch transactional endpoint

Wraps updateSettingsBatch behind the admin-protected settings router.
Validates body shape (non-empty updates array, each entry has key +
value) before calling the service. Used by the dashboard's new
admin-group apply route to atomically update admin_group_chat_id +
topic IDs in one round-trip.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Wizard-locked keys lockout in bot `/settings` text-input

**Files:**
- Modify: `src/bot/handlers/settingsTextHandler.ts`
- Create: `tests/handlers/settingsTextHandler.lockout.test.ts`

- [ ] **Step 1: Locate the handler**

Read `src/bot/handlers/settingsTextHandler.ts`. Find the function that processes the user's text reply for a pending setting key — likely a single exported function or a Composer-attached `bot.on('message:text', ...)`. Identify the line where, after pulling the pending key from the in-memory session, it calls `updateSetting(key, value, adminTelegramId)`.

- [ ] **Step 2: Write the failing test**

Create `tests/handlers/settingsTextHandler.lockout.test.ts`. The test only needs to verify the lockout branch — mock the session lookup to return a wizard-locked key and assert `updateSetting` is NOT called and the user gets the lockout reply.

```typescript
import * as settingsService from '../../src/bot/services/settingsService';
// IMPORTANT: import path may be settingsTextHandler or its session module —
// adapt based on what Step 1 reveals. Mock the session module.

jest.mock('../../src/bot/services/settingsService', () => ({
  updateSetting: jest.fn(),
  getSetting: jest.fn(),
}));

// Adjust this import to wherever startSession / getSession actually live.
const { handleSettingsText, setPendingSetting } = require('../../src/bot/handlers/settingsTextHandler');

describe('settingsTextHandler — wizard-locked keys', () => {
  const wizardKeys = [
    'admin_group_chat_id',
    'approval_topic_id',
    'audit_log_topic_id',
    'bot_log_topic_id',
    'flag_topic_id',
  ];

  beforeEach(() => jest.clearAllMocks());

  for (const key of wizardKeys) {
    it(`refuses text edits for ${key} without calling updateSetting`, async () => {
      const reply = jest.fn();
      const adminTelegramId = 12345;
      setPendingSetting?.(adminTelegramId, key);

      const ctx = {
        from: { id: adminTelegramId },
        dbUser: { telegram_id: adminTelegramId, role: 'admin' },
        message: { text: '-100bogus' },
        reply,
      };

      await handleSettingsText(ctx);

      expect(settingsService.updateSetting).not.toHaveBeenCalled();
      expect(reply).toHaveBeenCalledWith(expect.stringMatching(/dashboard/i));
    });
  }
});
```

If the actual file does not export `setPendingSetting`/`handleSettingsText` with those names, adapt the test to the real exports. The intent is invariant: when a wizard-locked key is pending, refuse and don't call `updateSetting`.

- [ ] **Step 3: Run test to verify it fails**

```bash
npx jest tests/handlers/settingsTextHandler.lockout.test.ts --silent --forceExit
```
Expected: FAIL — lockout branch doesn't exist yet.

- [ ] **Step 4: Add the lockout**

In `src/bot/handlers/settingsTextHandler.ts`, near the top of the file (module scope):

```typescript
const WIZARD_LOCKED_KEYS = new Set([
  'admin_group_chat_id',
  'approval_topic_id',
  'audit_log_topic_id',
  'bot_log_topic_id',
  'flag_topic_id',
]);
```

Inside the handler, immediately after resolving the pending setting key (and before calling `updateSetting`), add:

```typescript
if (WIZARD_LOCKED_KEYS.has(pendingKey)) {
  await ctx.reply(
    "🔒 This setting is configured via the dashboard wizard.\n\n" +
    "Open <b>Settings → Groups</b> in the dashboard and use 'Validate & configure' " +
    "to change the admin group and its forum topics together.",
    { parse_mode: "HTML" }
  );
  // Clear the pending session so the user can navigate back to /settings cleanly.
  clearPendingSession(adminTelegramId); // adapt to the file's actual session API
  return;
}
```

Adjust `clearPendingSession(...)` to whatever the file already does to clear sessions on completion.

- [ ] **Step 5: Run test to verify it passes**

```bash
npm run build:backend
npx jest tests/handlers/settingsTextHandler.lockout.test.ts --silent --forceExit
```
Expected: 5/5 tests pass.

- [ ] **Step 6: Commit**

```bash
git add src/bot/handlers/settingsTextHandler.ts tests/handlers/settingsTextHandler.lockout.test.ts
git commit -m "$(cat <<'EOF'
feat(settings): refuse /settings text input for wizard-managed keys

Adds WIZARD_LOCKED_KEYS = { admin_group_chat_id + 4 topic_ids }.
When an admin replies with new text for one of these keys, the
handler refuses and points them to the dashboard's admin-group
wizard. Prevents validation-bypass footguns where someone could
type a bogus chat_id and break notification routing.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Extract `getBotTokenById` into a shared helper

**Files:**
- Create: `dashboard/server/services/botTokenResolver.ts`
- Modify: `dashboard/server/routes/telegramRoutes.ts`

Pure refactor — no behavior change. Sets up Task 6 to import it without depending on `telegramRoutes.ts`.

- [ ] **Step 1: Create the shared module**

Create `dashboard/server/services/botTokenResolver.ts` with the existing helper from `telegramRoutes.ts:24-52`:

```typescript
/**
 * Bot Token Resolver
 * Resolves a bot's Telegram token from DB (encrypted) or .env file.
 * Never trusts client-provided tokens.
 */

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { BotModel } from '../db/models.js';
import { decryptFromString, isEncryptionConfigured } from './encryptionService.js';

export async function getBotTokenById(botId: string): Promise<string | null> {
  const bot = await BotModel.findById(botId, {
    botTokenEncrypted: 1,
    installDir: 1,
  }).lean();
  if (!bot) return null;

  if (bot.botTokenEncrypted) {
    if (isEncryptionConfigured()) {
      return decryptFromString(bot.botTokenEncrypted);
    }
    return bot.botTokenEncrypted;
  }

  if (bot.installDir) {
    const envPath = join(bot.installDir, '.env');
    if (existsSync(envPath)) {
      try {
        const envContent = readFileSync(envPath, 'utf8');
        const match = envContent.match(/^BOT_TOKEN=(.+)$/m);
        if (match) return match[1].trim();
      } catch { /* ignore */ }
    }
  }

  return null;
}
```

- [ ] **Step 2: Replace inline definition in telegramRoutes.ts**

In `dashboard/server/routes/telegramRoutes.ts`:
- Delete the local `async function getBotTokenById(...)` (lines 24-52).
- Delete now-unused imports: `readFileSync`, `existsSync`, `join`, `decryptFromString`, `isEncryptionConfigured`, `BotModel`.
- Add: `import { getBotTokenById } from '../services/botTokenResolver.js';`

- [ ] **Step 3: Build to verify the refactor compiles**

```bash
cd dashboard && npm run build && cd ..
```
Expected: build passes.

- [ ] **Step 4: Commit**

```bash
git add dashboard/server/services/botTokenResolver.ts dashboard/server/routes/telegramRoutes.ts
git commit -m "$(cat <<'EOF'
refactor(dashboard): extract getBotTokenById into shared service

Pulls the helper out of telegramRoutes so the new admin-group route
can reuse it without the routes coupling. Pure refactor.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Dashboard server — `POST /api/admin-group/apply` route

**Files:**
- Create: `dashboard/server/routes/adminGroupRoutes.ts`
- Create: `dashboard/server/routes/adminGroupRoutes.test.ts`
- Modify: `dashboard/server/index.ts`

- [ ] **Step 1: Write the failing test**

Create `dashboard/server/routes/adminGroupRoutes.test.ts`:

```typescript
import express from 'express';
import request from 'supertest';

jest.mock('../middleware/auth.js', () => ({
  requireAuth: (_req: any, _res: any, next: any) => next(),
}));
jest.mock('../middleware/permissions.js', () => ({
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));
jest.mock('../middleware/csrf.js', () => ({
  csrfProtection: (_req: any, _res: any, next: any) => next(),
}));
jest.mock('../services/botTokenResolver.js', () => ({
  getBotTokenById: jest.fn(),
}));
jest.mock('../services/telegramValidationService.js', () => ({
  validateAdminGroupAccess: jest.fn(),
}));
jest.mock('../db/models.js', () => ({
  BotModel: { findById: jest.fn(() => ({ select: () => ({ lean: () => ({ apiUrl: 'http://bot.local' }) }) })) },
}));
jest.mock('../services/encryptionService.js', () => ({
  decryptFromString: (s: string) => s,
  isEncryptionConfigured: () => false,
}));

const { getBotTokenById } = require('../services/botTokenResolver.js');
const { validateAdminGroupAccess } = require('../services/telegramValidationService.js');
const adminGroupRoutes = require('./adminGroupRoutes').default;

// Module-level fetch stub
const fetchMock = jest.fn();
(global as any).fetch = fetchMock;

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin-group', adminGroupRoutes);
  return app;
}

describe('POST /api/admin-group/apply', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getBotTokenById as jest.Mock).mockResolvedValue('test-token');
  });

  it('returns 400 when chatId is missing', async () => {
    const res = await request(makeApp()).post('/api/admin-group/apply').send({ botId: 'b1' });
    expect(res.status).toBe(400);
  });

  it('returns 400 when validateAdminGroupAccess says invalid', async () => {
    (validateAdminGroupAccess as jest.Mock).mockResolvedValue({ valid: false, error: 'Bot is not a member' });
    const res = await request(makeApp())
      .post('/api/admin-group/apply')
      .send({ botId: 'b1', chatId: '-100bogus', topicIds: {} });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not a member/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards validated update to bot batch endpoint and returns success', async () => {
    (validateAdminGroupAccess as jest.Mock).mockResolvedValue({ valid: true, isForum: true, chatTitle: 'Test' });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, updated: [{ key: 'admin_group_chat_id', value: '-100new' }] }),
    });

    const res = await request(makeApp())
      .post('/api/admin-group/apply')
      .send({
        botId: 'b1',
        chatId: '-100new',
        topicIds: { approval: '7', auditLog: '8', botLog: '9', flag: '10' },
      });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://bot.local/api/settings/batch',
      expect.objectContaining({
        method: 'PUT',
        headers: expect.objectContaining({ 'X-Dashboard-API-Key': expect.any(String) }),
      })
    );

    const callBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(callBody.updates).toEqual(
      expect.arrayContaining([
        { key: 'admin_group_chat_id', value: '-100new' },
        { key: 'approval_topic_id', value: '7' },
        { key: 'audit_log_topic_id', value: '8' },
        { key: 'bot_log_topic_id', value: '9' },
        { key: 'flag_topic_id', value: '10' },
      ])
    );
  });

  it('returns 502 when bot HTTP responds non-OK', async () => {
    (validateAdminGroupAccess as jest.Mock).mockResolvedValue({ valid: true });
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: 'rejected' }) });

    const res = await request(makeApp())
      .post('/api/admin-group/apply')
      .send({ botId: 'b1', chatId: '-100new', topicIds: {} });

    expect(res.status).toBe(502);
  });

  it('returns 404 when token cannot be resolved', async () => {
    (getBotTokenById as jest.Mock).mockResolvedValue(null);
    const res = await request(makeApp())
      .post('/api/admin-group/apply')
      .send({ botId: 'unknown', chatId: '-100', topicIds: {} });
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd dashboard && npx jest server/routes/adminGroupRoutes.test.ts --silent --forceExit && cd ..
```
Expected: FAIL — module doesn't exist.

(If `dashboard` doesn't have jest configured separately, run from repo root with the appropriate config. Inspect `dashboard/package.json` for the test runner — it's likely vitest for src/ but jest for server/ — and adapt. If it's vitest, rename file to `*.test.ts` and use `vi.mock` instead of `jest.mock`.)

- [ ] **Step 3: Implement the route**

Create `dashboard/server/routes/adminGroupRoutes.ts`:

```typescript
/**
 * Admin Group Routes
 * Validate + atomically apply admin_group_chat_id and forum topic IDs
 * via the bot's settings batch endpoint.
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import { getBotTokenById } from '../services/botTokenResolver.js';
import { validateAdminGroupAccess } from '../services/telegramValidationService.js';
import { BotModel } from '../db/models.js';
import { decryptFromString, isEncryptionConfigured } from '../services/encryptionService.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('topics.manage'));
router.use(csrfProtection);

interface ApplyBody {
  botId: string;
  chatId: string;
  topicIds?: {
    approval?: string;
    auditLog?: string;
    botLog?: string;
    flag?: string;
  };
}

router.post('/apply', async (req: Request, res: Response) => {
  try {
    const { botId, chatId, topicIds = {} } = req.body as ApplyBody;

    if (!botId || !chatId) {
      res.status(400).json({ ok: false, error: 'botId and chatId are required' });
      return;
    }

    // 1. Resolve token (server-side only — never trust client)
    const token = await getBotTokenById(botId);
    if (!token) {
      res.status(404).json({ ok: false, error: 'Bot not found or token not available' });
      return;
    }

    // 2. Re-validate the chat with Telegram (catches races between user click and save)
    const validation = await validateAdminGroupAccess(token, chatId);
    if (!validation.valid) {
      res.status(400).json({ ok: false, error: validation.error || 'Validation failed' });
      return;
    }

    // 3. Build the updates list (only include topic IDs that were provided)
    const updates: Array<{ key: string; value: string }> = [
      { key: 'admin_group_chat_id', value: chatId },
    ];
    if (topicIds.approval !== undefined) updates.push({ key: 'approval_topic_id', value: topicIds.approval });
    if (topicIds.auditLog !== undefined) updates.push({ key: 'audit_log_topic_id', value: topicIds.auditLog });
    if (topicIds.botLog !== undefined) updates.push({ key: 'bot_log_topic_id', value: topicIds.botLog });
    if (topicIds.flag !== undefined) updates.push({ key: 'flag_topic_id', value: topicIds.flag });

    // 4. Resolve bot's apiUrl + dashboard API key
    const bot = await BotModel.findById(botId).select('apiUrl dashboardApiKeyEncrypted').lean();
    if (!bot?.apiUrl) {
      res.status(404).json({ ok: false, error: 'Bot apiUrl not configured' });
      return;
    }
    const apiKey = bot.dashboardApiKeyEncrypted
      ? (isEncryptionConfigured() ? decryptFromString(bot.dashboardApiKeyEncrypted) : bot.dashboardApiKeyEncrypted)
      : '';

    // 5. POST to bot's batch endpoint
    const botResponse = await fetch(`${bot.apiUrl}/api/settings/batch`, {
      method: 'PUT',
      headers: {
        'X-Dashboard-API-Key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ updates }),
    });

    if (!botResponse.ok) {
      const errBody: any = await botResponse.json().catch(() => ({}));
      res.status(502).json({
        ok: false,
        error: errBody?.error || `Bot returned ${botResponse.status}`,
      });
      return;
    }

    const data = await botResponse.json() as any;
    res.json({ ok: true, applied: data.updated });
  } catch (error) {
    console.error('[AdminGroup] apply error:', error);
    res.status(500).json({ ok: false, error: 'Failed to apply admin group changes' });
  }
});

export default router;
```

(If `BotModel` doesn't actually have a `dashboardApiKeyEncrypted` field, adapt — the field name in your codebase may be `apiKeyEncrypted` or similar. Inspect `dashboard/server/db/models.ts` and `dashboard/server/routes/federation/adminRoutes.ts:345` for the existing `getDecryptedApiKey(botId)` pattern and use whichever helper is canonical.)

- [ ] **Step 4: Mount the router**

In `dashboard/server/index.ts`, near the existing route mounts (search for `proxyRoutes` import to find the area):

```typescript
import adminGroupRoutes from './routes/adminGroupRoutes.js';

// ...
app.use('/api/admin-group', adminGroupRoutes);
```

- [ ] **Step 5: Run tests to verify**

```bash
cd dashboard && npx jest server/routes/adminGroupRoutes.test.ts --silent --forceExit && cd ..
cd dashboard && npm run build && cd ..
```
Expected: tests pass; build passes.

- [ ] **Step 6: Commit**

```bash
git add dashboard/server/routes/adminGroupRoutes.ts dashboard/server/routes/adminGroupRoutes.test.ts dashboard/server/index.ts
git commit -m "$(cat <<'EOF'
feat(dashboard): add POST /api/admin-group/apply route

Validates the new admin group chat with Telegram (catches races where
the bot was kicked between the user's validate click and save), then
proxies an atomic update to the bot's PUT /api/settings/batch with
admin_group_chat_id + any provided topic IDs. Returns 400 on
Telegram validation failure, 502 on bot HTTP error.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Frontend `applyAdminGroup` API client

**Files:**
- Create: `dashboard/src/api/adminGroupClient.ts`

- [ ] **Step 1: Inspect the existing client conventions**

Read `dashboard/src/api/client.ts` and `dashboard/src/api/settingsApi.ts` to see how outbound POST is wrapped (likely an axios instance via `getApi()` or `getBotApi()`). The new client uses `getApi()` (dashboard-server-targeted), not `getBotApi()`.

- [ ] **Step 2: Create the client**

Create `dashboard/src/api/adminGroupClient.ts`:

```typescript
import { getApi } from './client'; // adjust to whatever exports the dashboard-server axios instance

export interface AdminGroupApplyPayload {
  botId: string;
  chatId: string;
  topicIds?: {
    approval?: string;
    auditLog?: string;
    botLog?: string;
    flag?: string;
  };
}

export interface AdminGroupApplyResult {
  ok: boolean;
  applied?: Array<{ key: string; value: any }>;
  error?: string;
}

export async function applyAdminGroup(
  payload: AdminGroupApplyPayload
): Promise<AdminGroupApplyResult> {
  const { data } = await getApi().post('/admin-group/apply', payload);
  return data;
}
```

(Adjust the import to match the existing dashboard-server axios export name. If the convention is `dashboardApi` or `api`, use that.)

- [ ] **Step 3: Build to verify**

```bash
cd dashboard && npm run build && cd ..
```
Expected: build passes.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/api/adminGroupClient.ts
git commit -m "$(cat <<'EOF'
feat(dashboard): add applyAdminGroup API client

Wraps the new POST /api/admin-group/apply route. Used by the rewired
ChangeAdminGroupModal in the next commit.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: Mark wizard-managed keys read-only in settingsMeta

**Files:**
- Modify: `dashboard/src/utils/settingsMeta.ts`
- Modify: `dashboard/src/components/settings/SettingsList.tsx`

- [ ] **Step 1: Extend the meta type**

In `dashboard/src/utils/settingsMeta.ts`, find the `SettingMeta` (or similar) type definition. Add the optional field:

```typescript
export interface SettingMeta {
  // ...existing fields...
  /** When set, the inline editor is replaced by a read-only display + hint. */
  editorMode?: 'wizard';
}
```

If the type is implicit (object literal annotation), formalize it now or add the field where each entry is defined.

- [ ] **Step 2: Mark the five keys**

For each of `admin_group_chat_id`, `approval_topic_id`, `audit_log_topic_id`, `bot_log_topic_id`, `flag_topic_id`, add `editorMode: 'wizard'`:

```typescript
admin_group_chat_id: {
  label: 'Admin Group Chat ID',
  subGroup: 'Group IDs',
  description: 'Telegram chat ID for the admin group.',
  editorMode: 'wizard',
},
approval_topic_id: {
  label: 'Approval Topic ID',
  subGroup: 'Topic IDs',
  description: 'Topic ID for new-user approvals.',
  editorMode: 'wizard',
},
// ...etc for audit_log_topic_id, bot_log_topic_id, flag_topic_id
```

- [ ] **Step 3: Render disabled state in SettingsList**

In `dashboard/src/components/settings/SettingsList.tsx`, find the line that renders the `<SettingEditor ... />` (inside the per-row JSX). Replace the conditional with a three-way:

```tsx
<div className="w-72 flex-shrink-0">
  {meta?.editorMode === 'wizard' ? (
    <WizardManagedHint />
  ) : s.is_masked ? (
    <SecretReveal value={typeof s.value === 'string' ? s.value : ''} />
  ) : (
    <SettingEditor setting={s} onSave={onSave} isSaving={isSaving} />
  )}
</div>
```

Add a small helper component above the default export (or as a separate file if your team prefers):

```tsx
function WizardManagedHint() {
  return (
    <div className="text-xs text-gray-500 dark:text-gray-400 italic px-2 py-2 border border-dashed border-gray-300 dark:border-gray-600 rounded">
      Managed via the Admin Group wizard above.
    </div>
  );
}
```

- [ ] **Step 4: Build to verify**

```bash
cd dashboard && npm run build && cd ..
```
Expected: build passes.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/utils/settingsMeta.ts dashboard/src/components/settings/SettingsList.tsx
git commit -m "$(cat <<'EOF'
feat(dashboard): mark wizard-managed settings read-only in SettingsList

admin_group_chat_id and the four notification topic IDs now render a
'Managed via the Admin Group wizard above' hint instead of an inline
editor. Prevents bypassing the wizard's Telegram validation by raw-
editing a setting value.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: `AdminGroupCard` component

**Files:**
- Create: `dashboard/src/components/settings/AdminGroupCard.tsx`
- Create: `dashboard/src/components/settings/AdminGroupCard.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/components/settings/AdminGroupCard.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AdminGroupCard } from './AdminGroupCard';

vi.mock('../ChangeAdminGroupModal', () => ({
  default: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? <div data-testid="modal-open"><button onClick={onClose}>close</button></div> : null,
}));

function renderWith(settings: any) {
  const qc = new QueryClient();
  qc.setQueryData(['settings'], { settings });
  return render(
    <QueryClientProvider client={qc}>
      <AdminGroupCard botId="b1" />
    </QueryClientProvider>
  );
}

describe('AdminGroupCard', () => {
  it('shows current admin_group_chat_id', () => {
    renderWith({ groups: [{ key: 'admin_group_chat_id', value: '-100abc' }] });
    expect(screen.getByText('-100abc')).toBeInTheDocument();
  });

  it('shows "(not configured)" when value is empty', () => {
    renderWith({ groups: [{ key: 'admin_group_chat_id', value: '' }] });
    expect(screen.getByText(/not configured/i)).toBeInTheDocument();
  });

  it('opens the modal on button click', () => {
    renderWith({ groups: [{ key: 'admin_group_chat_id', value: '-100abc' }] });
    fireEvent.click(screen.getByRole('button', { name: /validate/i }));
    expect(screen.getByTestId('modal-open')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd dashboard && npm test -- AdminGroupCard --run && cd ..
```
Expected: FAIL — component doesn't exist.

- [ ] **Step 3: Implement the card**

Create `dashboard/src/components/settings/AdminGroupCard.tsx`:

```tsx
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import ChangeAdminGroupModal from '../ChangeAdminGroupModal';
import type { Setting } from '../../types';

interface Props {
  botId: string;
}

export function AdminGroupCard({ botId }: Props) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();

  const settingsByCategory = qc.getQueryData<{ settings: Record<string, Setting[]> }>(['settings'])?.settings;
  const groupsList = settingsByCategory?.groups ?? [];
  const topicsList = settingsByCategory?.topics ?? [];

  const find = (key: string) =>
    [...groupsList, ...topicsList].find((s) => s.key === key)?.value ?? '';

  const adminGroupChatId = String(find('admin_group_chat_id') || '');
  const currentTopicIds = {
    APPROVAL_TOPIC_ID:  String(find('approval_topic_id')  || ''),
    AUDIT_LOG_TOPIC_ID: String(find('audit_log_topic_id') || ''),
    BOT_LOG_TOPIC_ID:   String(find('bot_log_topic_id')   || ''),
    FLAG_TOPIC_ID:      String(find('flag_topic_id')      || ''),
    PURCHASE_TOPIC_ID:  '', // env-only; not editable here
  };

  return (
    <>
      <div className="rounded-xl border border-blue-200 dark:border-blue-700/40 bg-blue-50 dark:bg-blue-900/10 p-4 mb-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold mb-1">Admin Group</h3>
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Current chat ID:{' '}
              <code className="font-mono">{adminGroupChatId || '(not configured)'}</code>
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
              Validates the bot's membership and topic IDs together. Atomic update on save.
            </p>
          </div>
          <button
            onClick={() => setOpen(true)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-lg whitespace-nowrap"
          >
            Validate &amp; configure
          </button>
        </div>
      </div>

      <ChangeAdminGroupModal
        isOpen={open}
        botId={botId}
        currentAdminGroupId={adminGroupChatId}
        currentTopicIds={currentTopicIds}
        onClose={() => setOpen(false)}
        onSaved={() => {
          qc.invalidateQueries({ queryKey: ['settings'] });
        }}
      />
    </>
  );
}
```

- [ ] **Step 4: Run test to verify**

```bash
cd dashboard && npm test -- AdminGroupCard --run && cd ..
```
Expected: 3/3 tests pass.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/components/settings/AdminGroupCard.tsx dashboard/src/components/settings/AdminGroupCard.test.tsx
git commit -m "$(cat <<'EOF'
feat(dashboard): add AdminGroupCard component

Card shown above SettingsList when the operator selects the 'Groups'
category. Surfaces the current admin_group_chat_id and a 'Validate &
configure' button that opens the existing ChangeAdminGroupModal.
Wired to invalidate the settings query on successful save.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: Inject `AdminGroupCard` into `SettingsPage`

**Files:**
- Modify: `dashboard/src/pages/SettingsPage.tsx`

- [ ] **Step 1: Locate render site**

Read `dashboard/src/pages/SettingsPage.tsx`. Find the line that renders `<SettingsList ... />` (right pane). Identify the variable holding the active `categoryId`.

- [ ] **Step 2: Conditionally inject the card**

Just above `<SettingsList ... />`, add:

```tsx
{categoryId === 'groups' && currentBot?.id && (
  <AdminGroupCard botId={currentBot.id} />
)}
```

(The variable names depend on what the page already uses — `activeCategoryId`, `selectedCategory`, etc. Adapt to match.)

Add the import at the top:

```tsx
import { AdminGroupCard } from '../components/settings/AdminGroupCard';
```

- [ ] **Step 3: Build to verify**

```bash
cd dashboard && npm run build && cd ..
```
Expected: build passes.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/pages/SettingsPage.tsx
git commit -m "$(cat <<'EOF'
feat(dashboard): inject AdminGroupCard into SettingsPage 'groups' category

Operators visiting Settings → Groups now see a dedicated card with the
current admin chat ID and a button to open the validation wizard,
above the read-only setting rows.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 11: Rewire `ChangeAdminGroupModal.handleSave`

**Files:**
- Modify: `dashboard/src/components/ChangeAdminGroupModal.tsx`
- Create: `dashboard/src/components/ChangeAdminGroupModal.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/components/ChangeAdminGroupModal.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ChangeAdminGroupModal from './ChangeAdminGroupModal';

vi.mock('../api/telegramClient', () => ({
  validateAdminGroupAccess: vi.fn(),
  createForumTopics: vi.fn(),
}));
vi.mock('../api/envClient', () => ({
  updateEnvValues: vi.fn(),
}));
vi.mock('../api/adminGroupClient', () => ({
  applyAdminGroup: vi.fn(),
}));

const { validateAdminGroupAccess } = await import('../api/telegramClient');
const { applyAdminGroup } = await import('../api/adminGroupClient');
const { updateEnvValues } = await import('../api/envClient');

describe('ChangeAdminGroupModal — save path', () => {
  beforeEach(() => vi.clearAllMocks());

  it('calls applyAdminGroup, NOT updateEnvValues, when saving', async () => {
    (validateAdminGroupAccess as any).mockResolvedValue({ valid: true, isForum: false });
    (applyAdminGroup as any).mockResolvedValue({ ok: true });

    const onSaved = vi.fn();
    render(
      <ChangeAdminGroupModal
        isOpen={true}
        botId="b1"
        currentAdminGroupId=""
        currentTopicIds={{ APPROVAL_TOPIC_ID: '', AUDIT_LOG_TOPIC_ID: '', BOT_LOG_TOPIC_ID: '', FLAG_TOPIC_ID: '', PURCHASE_TOPIC_ID: '' }}
        onClose={() => {}}
        onSaved={onSaved}
      />
    );

    // Step 1: enter chat id, click Validate
    fireEvent.change(screen.getByPlaceholderText(/-100/), { target: { value: '-100new' } });
    fireEvent.click(screen.getByRole('button', { name: /validate/i }));

    // Step 2 (skipped: not a forum) → confirm
    await waitFor(() => screen.getByRole('button', { name: /save changes/i }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(applyAdminGroup).toHaveBeenCalledWith({
        botId: 'b1',
        chatId: '-100new',
        topicIds: {},
      });
      expect(updateEnvValues).not.toHaveBeenCalled();
      expect(onSaved).toHaveBeenCalled();
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd dashboard && npm test -- ChangeAdminGroupModal --run && cd ..
```
Expected: FAIL — `applyAdminGroup` not yet called.

- [ ] **Step 3: Rewire the save handler**

In `dashboard/src/components/ChangeAdminGroupModal.tsx`:

1. Replace the import at the top:

   ```tsx
   import { applyAdminGroup } from '../api/adminGroupClient';
   ```
   And **remove**:
   ```tsx
   import { updateEnvValues } from '../api/envClient';
   ```

2. Replace the `handleSave` function body. The current body builds an `updates: Record<string, string>` keyed by env-var names and calls `updateEnvValues`. Replace with a `topicIds` object keyed by the four logical names and call `applyAdminGroup`:

   ```tsx
   const handleSave = async () => {
     setSaving(true);
     setError('');

     try {
       const topicIds: AdminGroupApplyPayload['topicIds'] = {};
       if (validation?.isForum) {
         if (topicMappings.approval)  topicIds.approval  = topicMappings.approval;
         if (topicMappings.auditLog)  topicIds.auditLog  = topicMappings.auditLog;
         if (topicMappings.botLog)    topicIds.botLog    = topicMappings.botLog;
         if (topicMappings.flag)      topicIds.flag      = topicMappings.flag;
       }

       const result = await applyAdminGroup({
         botId,
         chatId: chatId.trim(),
         topicIds,
       });

       if (!result.ok) {
         setError(result.error || 'Failed to apply admin group changes');
         return;
       }

       onSaved();
       onClose();
     } catch (err: any) {
       setError(err.message || 'Failed to save changes');
     } finally {
       setSaving(false);
     }
   };
   ```

   Add the type import:
   ```tsx
   import type { AdminGroupApplyPayload } from '../api/adminGroupClient';
   ```

3. Find the Step 3 confirm pane that says "A bot restart is required for these changes to take effect." Replace its text with:

   ```tsx
   <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-xl">
     <p className="text-sm text-blue-400">
       Changes apply immediately. The bot's settings cache is refreshed automatically.
     </p>
   </div>
   ```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd dashboard && npm test -- ChangeAdminGroupModal --run && cd ..
```
Expected: 1/1 test passes.

- [ ] **Step 5: Build everything**

```bash
cd dashboard && npm run build && cd ..
```
Expected: build passes.

- [ ] **Step 6: Commit**

```bash
git add dashboard/src/components/ChangeAdminGroupModal.tsx dashboard/src/components/ChangeAdminGroupModal.test.tsx
git commit -m "$(cat <<'EOF'
fix(dashboard): rewire ChangeAdminGroupModal to settings API

The wizard now calls applyAdminGroup (POST /api/admin-group/apply)
which validates the chat with Telegram server-side and proxies an
atomic batch update to the bot. Drops updateEnvValues, which Phase 1
made ineffective for these keys (bot reads from bot_settings, not
env). Replaces the 'restart required' notice with 'changes apply
immediately' since settingsManager refreshes after the batch update.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 12: Banner on `BotEnvironmentPage` Group Chat IDs category

**Files:**
- Modify: `dashboard/src/pages/BotEnvironmentPage.tsx`

- [ ] **Step 1: Locate the right render block**

Read `dashboard/src/pages/BotEnvironmentPage.tsx`. Find where `activeCategory` is rendered (around the "Variables Card" section near line 360-422). The category id `'Group Chat IDs'` is the one this banner targets.

- [ ] **Step 2: Add the banner**

Inside the "Variables Card" `<div className="glass-panel ...">`, just above the `<div className="space-y-4">` that maps over `categoryVars`, add:

```tsx
{activeCategory === 'Group Chat IDs' && (
  <div className="mb-4 p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl">
    <p className="text-sm text-yellow-400 font-medium mb-1">
      ⚠️ Now managed in the dashboard settings
    </p>
    <p className="text-sm text-[var(--color-text-secondary)]">
      <code>ADMIN_GROUP_CHAT_ID</code>, <code>APPROVAL_TOPIC_ID</code>,{' '}
      <code>AUDIT_LOG_TOPIC_ID</code>, <code>BOT_LOG_TOPIC_ID</code>, and{' '}
      <code>FLAG_TOPIC_ID</code> are now stored in <code>bot_settings</code>.{' '}
      Use <strong>Settings → Groups</strong> to change them with validation.
      Edits here are kept as a one-release env fallback only.
    </p>
  </div>
)}
```

- [ ] **Step 3: Build to verify**

```bash
cd dashboard && npm run build && cd ..
```
Expected: build passes.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/pages/BotEnvironmentPage.tsx
git commit -m "$(cat <<'EOF'
feat(dashboard): add deprecation banner on env-page Group Chat IDs

Phase 1 moved these keys into bot_settings; Phase 2 surfaces them in
the Settings page. Edits on the env page no longer affect the running
bot. Banner directs operators to Settings → Groups for the validated
flow. Full removal of these env-var fields is deferred to the Phase 2
cleanup pass.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 13: Final verification + version bump + push

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump the version**

Edit `package.json` `"version"` from `"3.23.1"` to `"3.23.2"` (patch bump — bug fix; no behavior changes for non-admin users).

- [ ] **Step 2: Full build and test sweep**

Run, in order:

```bash
npm run build:backend
cd dashboard && npm run build && cd ..
npx jest tests/services/settingsService.batch.test.ts tests/api/settingsRoutes.batch.test.ts tests/handlers/settingsTextHandler.lockout.test.ts tests/dynamicSettings.test.ts --silent --forceExit
cd dashboard && npm test -- --run && cd ..
cd dashboard && npx jest server/routes/adminGroupRoutes.test.ts --silent --forceExit && cd ..
```

Expected: all builds pass; all tests pass.

If `dashboard/server/` doesn't have its own jest config, the `adminGroupRoutes.test.ts` line may need a different runner — adapt based on what's present.

- [ ] **Step 3: Commit version bump**

```bash
git add package.json
git commit -m "$(cat <<'EOF'
chore: bump version to 3.23.2 for admin-group replacement fix

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

- [ ] **Step 4: Push**

```bash
git push -u origin fix/admin-group-replacement
```

Expected: branch pushes; the codeberg server prints the compare URL.

- [ ] **Step 5: Stop and surface to user**

Report:
- Branch + final commit SHA.
- Codeberg compare URL.
- Per-task ✅ status.
- Output of the build commands (last 5 lines each).
- Output of test runs (one line each: `<file>: N passed`).
- Anything you adapted inline because the codebase didn't match the plan exactly.

Do NOT open a PR — the user does that.

---

## Self-review

1. **Spec coverage:**
   - ✅ `AdminGroupCard` component (Task 9), injected for `groups` category (Task 10).
   - ✅ `ChangeAdminGroupModal.handleSave` rewired (Task 11), drops `updateEnvValues`.
   - ✅ Read-only-via-wizard rendering for the five wizard-managed keys (Task 8).
   - ✅ `BotEnvironmentPage` deprecation banner (Task 12).
   - ✅ `POST /api/admin-group/apply` with bot-token resolution + Telegram re-validation (Task 6); shared `getBotTokenById` extracted (Task 5).
   - ✅ `PUT /api/settings/batch` with body validation (Task 3).
   - ✅ Transactional `updateSettingsBatch` (Task 2); validation helper extracted from `updateSetting` (Task 1).
   - ✅ `admin_group_chat_id` audit side-effect after commit (Task 2).
   - ✅ Bot `/settings` text-input lockout for the five keys (Task 4).

2. **Placeholder scan:** No "TBD" or "implement later". A few places require the engineer to adapt to the codebase's actual variable/import names (SettingsPage's `categoryId` variable, `client.ts` axios instance name, jest-vs-vitest in `dashboard/server/`). Those are noted explicitly in each task.

3. **Type consistency:**
   - `AdminGroupApplyPayload` shape matches between client (`adminGroupClient.ts`), modal (`ChangeAdminGroupModal.handleSave`), and server route (`adminGroupRoutes.ts:ApplyBody`).
   - `topicIds` keys (`approval`, `auditLog`, `botLog`, `flag`) consistent across client → server → bot updates list.
   - `WIZARD_LOCKED_KEYS` (bot) and the five `editorMode: 'wizard'` keys (frontend) are the same five strings.
   - `validateAndSerializeSettingValue` signature consistent between Task 1 (extraction) and Task 2 (use).

4. **Out of scope, deferred:**
   - Removing the admin-group section from `BotEnvironmentPage` entirely.
   - Migrating `purchase_topic_id` env → DB.
   - Adding a generic `locked_via_wizard` schema field on `bot_settings`.
   - Telegram-side `/admin-group` wizard command.
   - DB-bound integration tests for `updateSettingsBatch` (waiting on test infra with PG).
