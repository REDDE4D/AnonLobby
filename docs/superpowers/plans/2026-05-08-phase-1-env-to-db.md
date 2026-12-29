# Phase 1: Env → DB Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move operator-tunable env vars (chat/topic IDs, queue/cache tuning, lifecycle toggles, lobby name, Telegram API roots, dashboard toggle) into the `bot_settings` table, with one release of dual-read (DB-first, env fallback) for safe migration.

**Architecture:**
- New SQL migration extends `bot_settings` with `requires_restart`, `is_secret`, `scope` columns and adds new categories (`groups`, `topics`, `cache`, `queue`, `lifecycle`, `dashboard`, `hub`, `appeals`).
- Migration also seeds default rows with placeholder values; a separate idempotent Node script (`scripts/seedSettingsFromEnv.ts`) pulls env values into those rows on first run.
- A new `src/utils/dynamicSettings.ts` module exposes typed getters that read from `settingsManager` cache first, falling back to `process.env`. All call sites for moved keys switch to these getters.
- `settingsService` masks `is_secret` values when formatting for display; the `/api/settings` route returns `requires_restart` and `is_secret` flags so the dashboard can render the yellow pill and reveal-on-click.

**Tech Stack:** TypeScript, PostgreSQL (`pg` library), Express (settings API), Jest (tests), `ts-jest`.

**Reference spec:** [docs/superpowers/specs/2026-05-08-operator-config-overhaul-design.md](../specs/2026-05-08-operator-config-overhaul-design.md) (Phase 1 section).

---

## Background you need to know

**Existing `bot_settings` table** (from `db/migrations/021_add_bot_settings.sql`):
```
key TEXT PRIMARY KEY,
value JSONB,
category category_enum,   -- enum: quotas, moderation, relay, aliases, rate_limits, system
type setting_type_enum,   -- enum: integer, decimal, boolean, string, array
description TEXT,
min_value NUMERIC,
max_value NUMERIC,
updated_at TIMESTAMP WITH TIME ZONE,
updated_by BIGINT
```

**`settingsManager`** (`src/utils/settingsManager.ts`):
- Singleton with in-memory `Map<string, parsedValue>` cache.
- `initialize()` is awaited at bot startup; after that, `get<T>(key)` is sync.
- `refresh()` reloads the cache from DB.
- Used today via `settingsManager.get(key)` returning the parsed JSONB value.

**`config.ts`** (`src/utils/config.ts`):
- Sync module that reads `process.env` once at import time and exports a typed `config` object.
- 50+ env vars currently parsed here.
- Imported throughout the codebase: `import { config } from "./config"; config.adminGroupChatId`.

**Migration runner** (`scripts/migrate.js`): SQL-only, runs `.sql` files in `db/migrations/` in lexicographic order. The next available migration number is **127**.

**Tests** live in `tests/*.test.ts` (Jest + ts-jest). Existing examples: `tests/blockService.test.ts`, `tests/quotaService.test.ts`. Run with `npm test` or `npx jest path/to/file`. Setup file is `tests/setup.ts`.

**Verification toolkit:**
- `npm run lint` — ESLint over `src/`.
- `npm run build:backend` — TypeScript compile (catches type errors).
- `npm test` — Jest.
- Manual dev-bot verification per CLAUDE.md (no mock framework).

---

## File structure

### Created files

| Path | Responsibility |
| --- | --- |
| `db/migrations/127_extend_bot_settings.sql` | Add columns (`requires_restart`, `is_secret`, `scope`); extend `category` enum; seed default rows for moved keys with placeholder values. |
| `scripts/seedSettingsFromEnv.ts` | One-shot idempotent script that copies values from `process.env` into `bot_settings` rows for moved keys, but only if the row's current value is the placeholder default. |
| `src/utils/dynamicSettings.ts` | Typed getters per moved key. Reads `settingsManager` first, falls back to `process.env`. Single import point for all moved keys. |
| `tests/dynamicSettings.test.ts` | Unit tests for the getter behavior (DB-first, env-fallback, type coercion). |

### Modified files

| Path | Why |
| --- | --- |
| `src/utils/settingsManager.ts` | Already loads all rows; verify it preserves new columns where consumers need them (`scope`, `requires_restart`, `is_secret`). Cache stays as parsed-value-only for `get()`; raw row metadata exposed via a new `getMeta(key)` method. |
| `src/bot/services/settingsService.ts` | When formatting for API/display, mask `is_secret` values. Surface `requires_restart` and `scope` in API responses. |
| `src/api/routes/settingsRoutes.ts` | Return new flags in JSON; mask secrets server-side as a defense-in-depth (in addition to the formatter). |
| `src/utils/config.ts` | For each moved key: deprecate the property OR keep it as a thin getter that delegates to `dynamicSettings`. The intent is to eventually delete the env reads; for this phase, keep `config.X` working but have it read DB-first. |
| Various call sites | Replace `config.adminGroupChatId` etc. with `dynamicSettings.getAdminGroupChatId()` for moved keys. Done per category in Tasks 7–12. |
| `package.json` | Add `"seed-settings": "npx tsx scripts/seedSettingsFromEnv.ts"`. |
| `CLAUDE.md` | Document the dual-read window, the seed script, and the deploy order (migrate → seed-settings → restart). |

---

## Tasks

### Task 1: Migration 127 — schema additions and category enum extension

**Files:**
- Create: `db/migrations/127_extend_bot_settings.sql`

- [ ] **Step 1: Write the migration SQL**

```sql
-- 127_extend_bot_settings.sql
-- Phase 1 of operator-config-overhaul: extend bot_settings to host moved env vars.

BEGIN;

-- 1. Add new columns
ALTER TABLE bot_settings
  ADD COLUMN IF NOT EXISTS requires_restart BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE bot_settings
  ADD COLUMN IF NOT EXISTS is_secret BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE bot_settings
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'bot'
  CHECK (scope IN ('bot', 'federation'));

-- 2. Extend category enum
-- (Postgres enum extension cannot run inside a transaction block; we use ALTER TYPE ADD VALUE IF NOT EXISTS)
COMMIT;

ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'groups';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'topics';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'cache';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'queue';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'lifecycle';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'dashboard';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'hub';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'appeals';

-- 3. Seed default rows for moved keys (placeholder values; seedSettingsFromEnv will fill in env values)
BEGIN;

INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope)
VALUES
  -- Groups
  ('admin_group_chat_id',                 '""'::jsonb,    'groups',    'string',  'Telegram chat ID for the admin group.',                                false, false, 'bot'),
  ('backup_group_chat_id',                '""'::jsonb,    'groups',    'string',  'Telegram chat ID for the backup (rep-reward) group.',                  false, false, 'bot'),
  ('backup_group_reputation_threshold',   '250'::jsonb,   'groups',    'integer', 'Reputation points required to receive a backup-group invite.',         false, false, 'bot'),
  -- Topics
  ('approval_topic_id',                   '""'::jsonb,    'topics',    'string',  'Topic ID for new-user approvals.',                                     false, false, 'bot'),
  ('audit_log_topic_id',                  '""'::jsonb,    'topics',    'string',  'Topic ID for audit log messages.',                                     false, false, 'bot'),
  ('bot_log_topic_id',                    '""'::jsonb,    'topics',    'string',  'Topic ID for bot system log messages.',                                false, false, 'bot'),
  -- System
  ('lobby_name',                          '"Anonymous Lobby"'::jsonb, 'system', 'string', 'Display name for this lobby.',                              false, false, 'bot'),
  ('telegram_api_root',                   '""'::jsonb,    'system',    'string',  'Custom Telegram Bot API root (blank = api.telegram.org).',             true,  false, 'bot'),
  ('telegram_files_root',                 '""'::jsonb,    'system',    'string',  'Custom Telegram files root (blank = api.telegram.org file).',          true,  false, 'bot'),
  -- Queue
  ('queue_enabled',                       'true'::jsonb,  'queue',     'boolean', 'Enable BullMQ-based asynchronous relay processing.',                   true,  false, 'bot'),
  ('queue_worker_concurrency',            '5'::jsonb,     'queue',     'integer', 'Concurrent jobs per relay worker.',                                    true,  false, 'bot'),
  ('queue_job_timeout',                   '30000'::jsonb, 'queue',     'integer', 'Per-job timeout in milliseconds.',                                     true,  false, 'bot'),
  -- Cache
  ('cache_default_max_size',              '1000'::jsonb,  'cache',     'integer', 'Default LRU cache max size.',                                          true,  false, 'bot'),
  ('cache_small_max_size',                '100'::jsonb,   'cache',     'integer', 'Small LRU cache max size.',                                            true,  false, 'bot'),
  -- Lifecycle
  ('message_mapping_retention_days',      '30'::jsonb,    'lifecycle', 'integer', 'Days to keep relayed_messages records before cleanup.',                false, false, 'bot'),
  ('skip_pending_updates_on_restart',     'false'::jsonb, 'lifecycle', 'boolean', 'Drop all pending Telegram updates after restart.',                     false, false, 'bot'),
  ('clear_queues_on_restart',             'false'::jsonb, 'lifecycle', 'boolean', 'Clear all message queues on restart.',                                 false, false, 'bot'),
  -- Dashboard
  ('dashboard_enabled',                   'true'::jsonb,  'dashboard', 'boolean', 'Enable the dashboard process.',                                        true,  false, 'bot')
ON CONFLICT (key) DO NOTHING;

COMMIT;
```

- [ ] **Step 2: Run the migration locally**

Run: `npm run migrate`
Expected: stderr shows `[N/M] Running: 127_extend_bot_settings.sql` and no errors. Re-running is safe (`IF NOT EXISTS`, `IF NOT EXISTS` on enum values, `ON CONFLICT DO NOTHING`).

- [ ] **Step 3: Verify schema in psql**

Run:
```bash
psql "$DATABASE_URL" -c "\d bot_settings"
psql "$DATABASE_URL" -c "SELECT enum_range(NULL::setting_category);"
psql "$DATABASE_URL" -c "SELECT key, category, value, requires_restart, is_secret, scope FROM bot_settings WHERE category IN ('groups','topics','queue','cache','lifecycle','dashboard','system','hub','appeals') ORDER BY category, key;"
```
Expected: new columns present; enum contains all 14 values; ~18 new rows visible with placeholder values.

- [ ] **Step 4: Commit**

```bash
git add db/migrations/127_extend_bot_settings.sql
git commit -m "feat(settings): migration 127 - extend bot_settings for env-to-db move"
```

---

### Task 2: Extend `settingsManager` with `getMeta` helper

**Files:**
- Modify: `src/utils/settingsManager.ts`
- Test: `tests/settingsManager.test.ts` (create if absent)

The `get<T>(key)` method already returns parsed values. We need a sibling `getMeta(key)` that returns `{ requiresRestart, isSecret, scope, category }` for the dashboard / API to render the yellow pill and federation badge.

- [ ] **Step 1: Read `src/utils/settingsManager.ts` end-to-end**

The cache currently stores `Map<string, parsedValue>`. We'll add a parallel `Map<string, MetaRecord>`.

- [ ] **Step 2: Write the failing test**

Create `tests/settingsManager.test.ts`:

```typescript
import { settingsManager } from '../src/utils/settingsManager';

// These tests assume the migration has run and seedSettingsFromEnv has NOT.
// Run with: TEST_DATABASE_URL=... npm test -- tests/settingsManager.test.ts
describe('settingsManager.getMeta', () => {
  beforeAll(async () => {
    await settingsManager.initialize();
  });

  it('returns metadata for restart-required keys', () => {
    const meta = settingsManager.getMeta('queue_enabled');
    expect(meta).toBeDefined();
    expect(meta?.requiresRestart).toBe(true);
    expect(meta?.isSecret).toBe(false);
    expect(meta?.scope).toBe('bot');
    expect(meta?.category).toBe('queue');
  });

  it('returns undefined for unknown keys', () => {
    expect(settingsManager.getMeta('not_a_real_key')).toBeUndefined();
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npm test -- tests/settingsManager.test.ts`
Expected: FAIL with `settingsManager.getMeta is not a function` (or similar).

- [ ] **Step 4: Implement `getMeta`**

Edit `src/utils/settingsManager.ts`:

1. Add a private cache field next to `cache`:
```typescript
private metaCache: Map<string, { requiresRestart: boolean; isSecret: boolean; scope: 'bot' | 'federation'; category: string }> = new Map();
```

2. In `refresh()`, after clearing `cache`, also clear `metaCache` and populate it:
```typescript
this.metaCache.clear();
for (const setting of settings.slice(0, MAX_SETTINGS)) {
  this.cache.set(setting.key, parseSettingValue(setting));
  this.metaCache.set(setting.key, {
    requiresRestart: setting.requires_restart ?? false,
    isSecret: setting.is_secret ?? false,
    scope: setting.scope ?? 'bot',
    category: setting.category,
  });
}
```

3. Add the public method:
```typescript
getMeta(key: string) {
  return this.metaCache.get(key);
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npm test -- tests/settingsManager.test.ts`
Expected: PASS.

- [ ] **Step 6: Lint and build**

Run: `npm run lint && npm run build:backend`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/utils/settingsManager.ts tests/settingsManager.test.ts
git commit -m "feat(settings): add settingsManager.getMeta for restart/secret/scope flags"
```

---

### Task 3: Mask `is_secret` values in `settingsService` and API responses

**Files:**
- Modify: `src/bot/services/settingsService.ts`
- Modify: `src/api/routes/settingsRoutes.ts`
- Test: `tests/settingsService.test.ts` (create or extend)

- [ ] **Step 1: Locate `formatSettingValueForDisplay` and `getAllSettings` in `settingsService.ts`**

Read both functions. We need to:
- Have `formatSettingValueForDisplay(setting)` return `'••••••'` (six bullets) when `setting.is_secret === true`.
- Have the API route also strip the raw `value` and replace with the masked string for any setting where `is_secret === true`, before sending to the client. Defense-in-depth.

- [ ] **Step 2: Write the failing test**

Add to `tests/settingsService.test.ts`:

```typescript
import { formatSettingValueForDisplay } from '../src/bot/services/settingsService';

describe('formatSettingValueForDisplay', () => {
  it('masks is_secret settings', () => {
    const setting: any = {
      key: 'test_secret',
      value: '"super-secret-token"',
      type: 'string',
      is_secret: true,
    };
    expect(formatSettingValueForDisplay(setting)).toBe('••••••');
  });

  it('does not mask non-secret settings', () => {
    const setting: any = {
      key: 'lobby_name',
      value: '"My Lobby"',
      type: 'string',
      is_secret: false,
    };
    expect(formatSettingValueForDisplay(setting)).toBe('My Lobby');
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npm test -- tests/settingsService.test.ts`
Expected: FAIL — masking not yet implemented.

- [ ] **Step 4: Implement masking in `settingsService.ts`**

Edit `formatSettingValueForDisplay` to short-circuit when `setting.is_secret`:

```typescript
export function formatSettingValueForDisplay(setting: any): string {
  if (setting.is_secret) {
    return '••••••';
  }
  // ... existing logic
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npm test -- tests/settingsService.test.ts`
Expected: PASS.

- [ ] **Step 6: Mask in API route**

Edit `src/api/routes/settingsRoutes.ts`. In the handler for `GET /api/settings` (and `GET /api/settings/:key`), after fetching rows, map them so secrets have:
- `value` replaced with the masked string
- a new `is_masked: true` flag for the dashboard to render the reveal-on-click affordance.

```typescript
function maskSecrets(rows: any[]): any[] {
  return rows.map((row) => {
    if (row.is_secret) {
      return { ...row, value: '"••••••"', is_masked: true };
    }
    return { ...row, is_masked: false };
  });
}
```

Apply `maskSecrets()` before sending the response. Same on the single-key endpoint.

- [ ] **Step 7: Manual API smoke check**

With the bot running locally (`npm run dev` + dashboard auth):
```bash
curl -H "Authorization: Bearer $DASHBOARD_API_KEY" http://localhost:3000/api/settings | jq '.[] | select(.is_secret==true)'
```
Expected: any secret rows show masked value; non-secret rows unchanged.

(For Phase 1 we have no actual secret settings yet — the test exists to prove the masking path works for when Phase 3/4 add them.)

- [ ] **Step 8: Lint, build, commit**

```bash
npm run lint && npm run build:backend
git add src/bot/services/settingsService.ts src/api/routes/settingsRoutes.ts tests/settingsService.test.ts
git commit -m "feat(settings): mask is_secret values in display and API responses"
```

---

### Task 4: Create `dynamicSettings.ts` with typed getters

**Files:**
- Create: `src/utils/dynamicSettings.ts`
- Test: `tests/dynamicSettings.test.ts`

This module is the single import point that all moved-key call sites switch to. It encapsulates the dual-read logic so the eventual env-fallback removal is a one-file change.

- [ ] **Step 1: Write the failing test**

Create `tests/dynamicSettings.test.ts`:

```typescript
import * as dynamicSettings from '../src/utils/dynamicSettings';
import { settingsManager } from '../src/utils/settingsManager';

describe('dynamicSettings', () => {
  beforeEach(() => {
    // Stub the cache directly to control tests
    (settingsManager as any).cache = new Map();
  });

  describe('getAdminGroupChatId', () => {
    it('returns DB value when present', () => {
      (settingsManager as any).cache.set('admin_group_chat_id', '-100123');
      process.env.ADMIN_GROUP_CHAT_ID = '-100999';
      expect(dynamicSettings.getAdminGroupChatId()).toBe('-100123');
    });

    it('falls back to env when DB value is empty string', () => {
      (settingsManager as any).cache.set('admin_group_chat_id', '');
      process.env.ADMIN_GROUP_CHAT_ID = '-100999';
      expect(dynamicSettings.getAdminGroupChatId()).toBe('-100999');
    });

    it('returns undefined when neither set', () => {
      (settingsManager as any).cache.set('admin_group_chat_id', '');
      delete process.env.ADMIN_GROUP_CHAT_ID;
      expect(dynamicSettings.getAdminGroupChatId()).toBeUndefined();
    });
  });

  describe('getQueueWorkerConcurrency', () => {
    it('returns DB integer when present', () => {
      (settingsManager as any).cache.set('queue_worker_concurrency', 8);
      expect(dynamicSettings.getQueueWorkerConcurrency()).toBe(8);
    });

    it('parses env integer when DB unset', () => {
      (settingsManager as any).cache.delete('queue_worker_concurrency');
      process.env.QUEUE_WORKER_CONCURRENCY = '12';
      expect(dynamicSettings.getQueueWorkerConcurrency()).toBe(12);
    });

    it('uses documented default when both unset', () => {
      (settingsManager as any).cache.delete('queue_worker_concurrency');
      delete process.env.QUEUE_WORKER_CONCURRENCY;
      expect(dynamicSettings.getQueueWorkerConcurrency()).toBe(5);
    });
  });

  describe('getDashboardEnabled', () => {
    it('returns DB boolean when present', () => {
      (settingsManager as any).cache.set('dashboard_enabled', false);
      process.env.DASHBOARD_ENABLED = 'true';
      expect(dynamicSettings.getDashboardEnabled()).toBe(false);
    });

    it('parses env "true"/"false" when DB unset', () => {
      (settingsManager as any).cache.delete('dashboard_enabled');
      process.env.DASHBOARD_ENABLED = 'false';
      expect(dynamicSettings.getDashboardEnabled()).toBe(false);
    });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npm test -- tests/dynamicSettings.test.ts`
Expected: FAIL — module doesn't exist.

- [ ] **Step 3: Implement the module**

Create `src/utils/dynamicSettings.ts`:

```typescript
import { settingsManager } from './settingsManager';

function getString(dbKey: string, envKey: string): string | undefined {
  const fromDb = settingsManager.get<string>(dbKey);
  if (fromDb !== undefined && fromDb !== '') return fromDb;
  const fromEnv = process.env[envKey];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  return undefined;
}

function getStringWithDefault(dbKey: string, envKey: string, fallback: string): string {
  return getString(dbKey, envKey) ?? fallback;
}

function getInteger(dbKey: string, envKey: string, fallback: number): number {
  const fromDb = settingsManager.get<number>(dbKey);
  if (typeof fromDb === 'number' && Number.isFinite(fromDb)) return fromDb;
  const fromEnv = process.env[envKey];
  if (fromEnv !== undefined) {
    const parsed = parseInt(fromEnv, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function getBoolean(dbKey: string, envKey: string, fallback: boolean): boolean {
  const fromDb = settingsManager.get<boolean>(dbKey);
  if (typeof fromDb === 'boolean') return fromDb;
  const fromEnv = process.env[envKey];
  if (fromEnv === 'true') return true;
  if (fromEnv === 'false') return false;
  return fallback;
}

// === Groups ===
export function getAdminGroupChatId(): string | undefined {
  return getString('admin_group_chat_id', 'ADMIN_GROUP_CHAT_ID');
}
export function getBackupGroupChatId(): string | undefined {
  return getString('backup_group_chat_id', 'BACKUP_GROUP_CHAT_ID');
}
export function getBackupGroupReputationThreshold(): number {
  return getInteger('backup_group_reputation_threshold', 'BACKUP_GROUP_REPUTATION_THRESHOLD', 250);
}

// === Topics ===
export function getApprovalTopicId(): string | undefined {
  return getString('approval_topic_id', 'APPROVAL_TOPIC_ID');
}
export function getAuditLogTopicId(): string | undefined {
  return getString('audit_log_topic_id', 'AUDIT_LOG_TOPIC_ID');
}
export function getBotLogTopicId(): string | undefined {
  return getString('bot_log_topic_id', 'BOT_LOG_TOPIC_ID');
}

// === System ===
export function getLobbyName(): string {
  return getStringWithDefault('lobby_name', 'LOBBY_NAME', 'Anonymous Lobby');
}
export function getTelegramApiRoot(): string | undefined {
  return getString('telegram_api_root', 'TELEGRAM_API_ROOT');
}
export function getTelegramFilesRoot(): string | undefined {
  return getString('telegram_files_root', 'TELEGRAM_FILES_ROOT');
}

// === Queue ===
export function getQueueEnabled(): boolean {
  return getBoolean('queue_enabled', 'QUEUE_ENABLED', true);
}
export function getQueueWorkerConcurrency(): number {
  return getInteger('queue_worker_concurrency', 'QUEUE_WORKER_CONCURRENCY', 5);
}
export function getQueueJobTimeout(): number {
  return getInteger('queue_job_timeout', 'QUEUE_JOB_TIMEOUT', 30000);
}

// === Cache ===
export function getCacheDefaultMaxSize(): number {
  return getInteger('cache_default_max_size', 'CACHE_DEFAULT_MAX_SIZE', 1000);
}
export function getCacheSmallMaxSize(): number {
  return getInteger('cache_small_max_size', 'CACHE_SMALL_MAX_SIZE', 100);
}

// === Lifecycle ===
export function getMessageMappingRetentionDays(): number {
  return getInteger('message_mapping_retention_days', 'MESSAGE_MAPPING_RETENTION_DAYS', 30);
}
export function getSkipPendingUpdatesOnRestart(): boolean {
  return getBoolean('skip_pending_updates_on_restart', 'SKIP_PENDING_UPDATES_ON_RESTART', false);
}
export function getClearQueuesOnRestart(): boolean {
  return getBoolean('clear_queues_on_restart', 'CLEAR_QUEUES_ON_RESTART', false);
}

// === Dashboard ===
export function getDashboardEnabled(): boolean {
  return getBoolean('dashboard_enabled', 'DASHBOARD_ENABLED', true);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npm test -- tests/dynamicSettings.test.ts`
Expected: PASS.

- [ ] **Step 5: Lint, build, commit**

```bash
npm run lint && npm run build:backend
git add src/utils/dynamicSettings.ts tests/dynamicSettings.test.ts
git commit -m "feat(settings): add dynamicSettings module for dual-read access"
```

---

### Task 5: Create `seedSettingsFromEnv.ts` script

**Files:**
- Create: `scripts/seedSettingsFromEnv.ts`
- Modify: `package.json`

The script reads each moved env var and writes its value into `bot_settings` IF the row's current `value` matches the migration's placeholder default. Re-runs are no-ops once values are set, except where the env was changed and the DB still holds a placeholder.

- [ ] **Step 1: Write the script**

Create `scripts/seedSettingsFromEnv.ts`:

```typescript
import { Pool } from 'pg';
import 'dotenv/config';

interface SeedSpec {
  dbKey: string;
  envKey: string;
  placeholder: any; // What the migration seeded; used to decide whether to overwrite.
  parse: (raw: string) => any;
}

const SEEDS: SeedSpec[] = [
  // Strings
  { dbKey: 'admin_group_chat_id',           envKey: 'ADMIN_GROUP_CHAT_ID',           placeholder: '',                  parse: (s) => s },
  { dbKey: 'backup_group_chat_id',          envKey: 'BACKUP_GROUP_CHAT_ID',          placeholder: '',                  parse: (s) => s },
  { dbKey: 'approval_topic_id',             envKey: 'APPROVAL_TOPIC_ID',             placeholder: '',                  parse: (s) => s },
  { dbKey: 'audit_log_topic_id',            envKey: 'AUDIT_LOG_TOPIC_ID',            placeholder: '',                  parse: (s) => s },
  { dbKey: 'bot_log_topic_id',              envKey: 'BOT_LOG_TOPIC_ID',              placeholder: '',                  parse: (s) => s },
  { dbKey: 'lobby_name',                    envKey: 'LOBBY_NAME',                    placeholder: 'Anonymous Lobby',   parse: (s) => s },
  { dbKey: 'telegram_api_root',             envKey: 'TELEGRAM_API_ROOT',             placeholder: '',                  parse: (s) => s },
  { dbKey: 'telegram_files_root',           envKey: 'TELEGRAM_FILES_ROOT',           placeholder: '',                  parse: (s) => s },
  // Integers
  { dbKey: 'backup_group_reputation_threshold', envKey: 'BACKUP_GROUP_REPUTATION_THRESHOLD', placeholder: 250,    parse: (s) => parseInt(s, 10) },
  { dbKey: 'queue_worker_concurrency',      envKey: 'QUEUE_WORKER_CONCURRENCY',      placeholder: 5,                   parse: (s) => parseInt(s, 10) },
  { dbKey: 'queue_job_timeout',             envKey: 'QUEUE_JOB_TIMEOUT',             placeholder: 30000,               parse: (s) => parseInt(s, 10) },
  { dbKey: 'cache_default_max_size',        envKey: 'CACHE_DEFAULT_MAX_SIZE',        placeholder: 1000,                parse: (s) => parseInt(s, 10) },
  { dbKey: 'cache_small_max_size',          envKey: 'CACHE_SMALL_MAX_SIZE',          placeholder: 100,                 parse: (s) => parseInt(s, 10) },
  { dbKey: 'message_mapping_retention_days', envKey: 'MESSAGE_MAPPING_RETENTION_DAYS', placeholder: 30,                parse: (s) => parseInt(s, 10) },
  // Booleans
  { dbKey: 'queue_enabled',                 envKey: 'QUEUE_ENABLED',                 placeholder: true,                parse: (s) => s === 'true' },
  { dbKey: 'skip_pending_updates_on_restart', envKey: 'SKIP_PENDING_UPDATES_ON_RESTART', placeholder: false,           parse: (s) => s === 'true' },
  { dbKey: 'clear_queues_on_restart',       envKey: 'CLEAR_QUEUES_ON_RESTART',       placeholder: false,               parse: (s) => s === 'true' },
  { dbKey: 'dashboard_enabled',             envKey: 'DASHBOARD_ENABLED',             placeholder: true,                parse: (s) => s === 'true' },
];

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  let updated = 0;
  let skipped = 0;
  let unchanged = 0;
  try {
    for (const seed of SEEDS) {
      const envVal = process.env[seed.envKey];
      if (envVal === undefined || envVal === '') {
        skipped++;
        continue;
      }
      const parsed = seed.parse(envVal);
      // Read current value
      const { rows } = await pool.query<{ value: any }>(
        'SELECT value FROM bot_settings WHERE key = $1',
        [seed.dbKey]
      );
      if (rows.length === 0) {
        console.warn(`[seed] no row for ${seed.dbKey} — did you run migrations?`);
        continue;
      }
      const currentValue = rows[0].value;
      // Only overwrite if the row still holds the placeholder default
      if (JSON.stringify(currentValue) !== JSON.stringify(seed.placeholder)) {
        unchanged++;
        continue;
      }
      await pool.query(
        'UPDATE bot_settings SET value = $1, updated_at = NOW() WHERE key = $2',
        [JSON.stringify(parsed), seed.dbKey]
      );
      console.log(`[seed] ${seed.dbKey} <- ${envVal}`);
      updated++;
    }
    console.log(`\n[seed] Done. updated=${updated} unchanged=${unchanged} env-skipped=${skipped}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

- [ ] **Step 2: Add npm script**

Edit `package.json` `"scripts"` section, add:
```json
"seed-settings": "npx tsx scripts/seedSettingsFromEnv.ts",
```

- [ ] **Step 3: Run the seed script**

Run: `npm run seed-settings`
Expected: prints `[seed] <key> <- <value>` for each env var that's set; prints final summary line.

- [ ] **Step 4: Verify in psql**

Run:
```bash
psql "$DATABASE_URL" -c "SELECT key, value FROM bot_settings WHERE key IN ('admin_group_chat_id','backup_group_chat_id','queue_worker_concurrency') ORDER BY key;"
```
Expected: values reflect what's in `.env`, not the placeholders.

- [ ] **Step 5: Re-run is idempotent**

Run: `npm run seed-settings`
Expected: summary shows `updated=0 unchanged=N` — no rows are overwritten since values are no longer placeholders.

- [ ] **Step 6: Commit**

```bash
git add scripts/seedSettingsFromEnv.ts package.json
git commit -m "feat(settings): add seedSettingsFromEnv bootstrap script"
```

---

### Task 6: Migrate call sites — Groups + Topics

**Files:**
- Modify: every call site of `config.adminGroupChatId`, `config.backupGroupChatId`, `config.backupGroupReputationThreshold`, `config.approvalTopicId`, `config.auditLogTopicId`, `config.botLogTopicId` (and any other moved topic IDs).

- [ ] **Step 1: Find all usages**

Run:
```bash
grep -rn --include='*.ts' "config\.\(adminGroupChatId\|backupGroupChatId\|backupGroupReputationThreshold\|approvalTopicId\|auditLogTopicId\|botLogTopicId\)" src/ dashboard/server/ scripts/
```
Save the list.

- [ ] **Step 2: Replace each usage**

For each match, replace with the corresponding `dynamicSettings` getter:

| Old | New |
| --- | --- |
| `config.adminGroupChatId` | `dynamicSettings.getAdminGroupChatId()` |
| `config.backupGroupChatId` | `dynamicSettings.getBackupGroupChatId()` |
| `config.backupGroupReputationThreshold` | `dynamicSettings.getBackupGroupReputationThreshold()` |
| `config.approvalTopicId` | `dynamicSettings.getApprovalTopicId()` |
| `config.auditLogTopicId` | `dynamicSettings.getAuditLogTopicId()` |
| `config.botLogTopicId` | `dynamicSettings.getBotLogTopicId()` |

Add `import * as dynamicSettings from '<correct-relative-path>/dynamicSettings';` to each touched file.

Take care: in cases where the old code assumed a non-undefined string (e.g., used `config.adminGroupChatId.length`), update the call site to handle `undefined` (use early-return / null check). The original env reads in `config.ts` may have thrown on missing required values; our new getters return `undefined`. Where required, add a guard: `const id = dynamicSettings.getAdminGroupChatId(); if (!id) { logger.error('admin_group_chat_id not configured'); return; }`.

- [ ] **Step 3: Lint and build**

Run: `npm run lint && npm run build:backend`
Expected: zero errors. If type errors surface (e.g., a function previously typed `string` now receives `string | undefined`), tighten the consumer with the guard above. Do NOT widen types unnecessarily.

- [ ] **Step 4: Manual smoke test**

Start the bot in dev: `npm run dev`. Trigger a code path that uses each moved key:
- New user `/start` should still post to admin group → exercises `getAdminGroupChatId()` and `getApprovalTopicId()`.
- Trigger an audit-log event (e.g., bump a setting from `/settings`) → exercises `getAuditLogTopicId()`.
- A user crossing the rep threshold triggers backup invite → exercises `getBackupGroupChatId()`. (Or unit-test the queue check in isolation.)

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "refactor(settings): migrate group/topic call sites to dynamicSettings"
```

---

### Task 7: Migrate call sites — System (lobby_name, telegram API roots)

**Files:**
- Modify: call sites of `config.lobbyName`, `config.telegramApiRoot`, `config.telegramFilesRoot`.

- [ ] **Step 1: Find usages**

Run:
```bash
grep -rn --include='*.ts' "config\.\(lobbyName\|telegramApiRoot\|telegramFilesRoot\)" src/ dashboard/server/ scripts/
```

- [ ] **Step 2: Replace each usage**

| Old | New |
| --- | --- |
| `config.lobbyName` | `dynamicSettings.getLobbyName()` |
| `config.telegramApiRoot` | `dynamicSettings.getTelegramApiRoot()` |
| `config.telegramFilesRoot` | `dynamicSettings.getTelegramFilesRoot()` |

**Caveat for Telegram API roots:** these are typically read once at Telegraf init in `src/bot/index.ts`. Keep that single-read pattern (they require restart anyway). Just call the getter once at startup.

- [ ] **Step 3: Lint, build, manual verify**

Run: `npm run lint && npm run build:backend`. Start bot. Confirm lobby name still appears in the welcome / approval message.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "refactor(settings): migrate system call sites (lobby_name, telegram_api_root, telegram_files_root) to dynamicSettings"
```

---

### Task 8: Migrate call sites — Queue + Cache + Lifecycle + Dashboard

**Files:**
- Modify: call sites of the remaining moved keys.

These are all "read once at startup" values. The migration pattern is identical to Tasks 6–7.

- [ ] **Step 1: Find usages**

Run:
```bash
grep -rn --include='*.ts' "config\.\(queueEnabled\|queueWorkerConcurrency\|queueJobTimeout\|cacheDefaultMaxSize\|cacheSmallMaxSize\|messageMappingRetentionDays\|skipPendingUpdatesOnRestart\|clearQueuesOnRestart\|dashboardEnabled\)" src/ dashboard/server/ scripts/
```

- [ ] **Step 2: Replace each usage**

| Old | New |
| --- | --- |
| `config.queueEnabled` | `dynamicSettings.getQueueEnabled()` |
| `config.queueWorkerConcurrency` | `dynamicSettings.getQueueWorkerConcurrency()` |
| `config.queueJobTimeout` | `dynamicSettings.getQueueJobTimeout()` |
| `config.cacheDefaultMaxSize` | `dynamicSettings.getCacheDefaultMaxSize()` |
| `config.cacheSmallMaxSize` | `dynamicSettings.getCacheSmallMaxSize()` |
| `config.messageMappingRetentionDays` | `dynamicSettings.getMessageMappingRetentionDays()` |
| `config.skipPendingUpdatesOnRestart` | `dynamicSettings.getSkipPendingUpdatesOnRestart()` |
| `config.clearQueuesOnRestart` | `dynamicSettings.getClearQueuesOnRestart()` |
| `config.dashboardEnabled` | `dynamicSettings.getDashboardEnabled()` |

- [ ] **Step 3: Verify settings load BEFORE these keys are read**

Many of these values are consumed at module-import time (e.g., cache size in a `new LRUCache({ max: ... })` at top level). After this refactor, they must be read only after `settingsManager.initialize()` has completed.

If a call site reads at module-load, refactor to lazy initialization (read on first use) or move the `new LRUCache(...)` instantiation into a function called from the bot startup sequence post-`settingsManager.initialize()`. The pre-existing call site dictates which fix is least invasive — review case by case.

- [ ] **Step 4: Lint, build, manual verify**

Run: `npm run lint && npm run build:backend`. Start bot, observe startup logs — values should appear correctly. Verify cache and queue still operate (send a test message; it should relay).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "refactor(settings): migrate queue/cache/lifecycle/dashboard call sites to dynamicSettings"
```

---

### Task 9: Update `config.ts` to remove moved keys (or stub them as getters)

**Files:**
- Modify: `src/utils/config.ts`

After Tasks 6–8, no callers should reference `config.adminGroupChatId` etc. Now we either:
- **(A)** Remove these properties entirely from the `config` object/type, or
- **(B)** Keep them as deprecated getters that delegate to `dynamicSettings` (one-release safety net for any missed call site).

Choose **(B)** for one release. Engineer's choice between approaches.

- [ ] **Step 1: Replace each moved property in `config.ts`**

For each moved key, change the export to delegate. Example:

Before:
```typescript
export const config = {
  adminGroupChatId: process.env.ADMIN_GROUP_CHAT_ID,
  // ...
};
```

After (if using a function-style config):
```typescript
import * as dynamicSettings from './dynamicSettings';

export const config = {
  get adminGroupChatId() { return dynamicSettings.getAdminGroupChatId(); },
  // ... same getter pattern for every moved key
};
```

If `config.ts` uses a class or factory pattern, adapt accordingly — the goal is that any leftover `config.adminGroupChatId` reference still works.

**Avoid** circular imports: if `dynamicSettings` imports `settingsManager` and `settingsManager` imports `config`, you may need to break the cycle. Inspect the import graph (`grep -n "from.*config" src/utils/`) and refactor only the conflicting edge.

- [ ] **Step 2: Lint and build**

Run: `npm run lint && npm run build:backend`
Expected: zero errors.

- [ ] **Step 3: Sanity grep**

Run:
```bash
grep -rn --include='*.ts' "config\.\(adminGroupChatId\|backupGroupChatId\|approvalTopicId\)" src/ dashboard/server/ scripts/
```
Expected: zero matches in source code (or only matches inside the `config.ts` getter definitions themselves).

- [ ] **Step 4: Commit**

```bash
git add src/utils/config.ts
git commit -m "refactor(config): convert moved keys to dynamicSettings getters"
```

---

### Task 10: Document and version-bump

**Files:**
- Modify: `CLAUDE.md`
- Modify: `package.json` (version)
- Optional: `docs/architecture/operator-guide.md` (if such a guide exists; otherwise add a section to CLAUDE.md)

- [ ] **Step 1: Update CLAUDE.md**

Edit `CLAUDE.md` Configuration section. Replace the env-var list for moved keys with a note like:

```markdown
### Moved to database (Phase 1, version X.Y.0)

The following settings now live in `bot_settings` and are edited via the dashboard or `/settings` command. Env vars are still read as a fallback for one release; remove from `.env` after deploying:

- ADMIN_GROUP_CHAT_ID → admin_group_chat_id
- BACKUP_GROUP_CHAT_ID → backup_group_chat_id
- BACKUP_GROUP_REPUTATION_THRESHOLD → backup_group_reputation_threshold
- APPROVAL_TOPIC_ID → approval_topic_id
- AUDIT_LOG_TOPIC_ID → audit_log_topic_id
- BOT_LOG_TOPIC_ID → bot_log_topic_id
- LOBBY_NAME → lobby_name
- TELEGRAM_API_ROOT → telegram_api_root (requires restart)
- TELEGRAM_FILES_ROOT → telegram_files_root (requires restart)
- QUEUE_ENABLED, QUEUE_WORKER_CONCURRENCY, QUEUE_JOB_TIMEOUT (requires restart)
- CACHE_DEFAULT_MAX_SIZE, CACHE_SMALL_MAX_SIZE (requires restart)
- MESSAGE_MAPPING_RETENTION_DAYS, SKIP_PENDING_UPDATES_ON_RESTART, CLEAR_QUEUES_ON_RESTART
- DASHBOARD_ENABLED (requires restart)

Deploy order:
1. `npm run migrate` — applies migration 127.
2. `npm run seed-settings` — copies env values into bot_settings (idempotent).
3. Restart bot.
```

- [ ] **Step 2: Bump version**

Read current `package.json` `version` field and bump the minor version (e.g., 3.20.0 → 3.21.0).

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md package.json
git commit -m "docs(settings): document Phase 1 env-to-db migration; bump to vX.Y.0"
```

---

### Task 11: Final verification checklist

**Files:** none (verification only)

- [ ] **Step 1: Fresh-run validation**

In a clean dev environment:
```bash
npm run migrate
npm run seed-settings
npm run dev
```
Expected: bot starts, no startup errors, admin-group/topic IDs work as before.

- [ ] **Step 2: Edit-then-restart validation**

1. From the dashboard or psql, change `lobby_name` value: `UPDATE bot_settings SET value = '"New Lobby"'::jsonb WHERE key = 'lobby_name';`
2. Trigger `settingsManager.refresh()` (via the existing settings update API path) OR restart the bot.
3. Send `/start` from a test user. Welcome message should reflect the new lobby name.

- [ ] **Step 3: Env-fallback validation**

1. Stop the bot.
2. In psql: `UPDATE bot_settings SET value = '""'::jsonb WHERE key = 'admin_group_chat_id';`
3. Confirm `.env` still has `ADMIN_GROUP_CHAT_ID=...`.
4. Start the bot. New-user approvals should still post to the admin group (env fallback works).

- [ ] **Step 4: Idempotent re-run validation**

Run `npm run seed-settings` twice. Second run should report `updated=0`.

- [ ] **Step 5: Lint + build + tests pass**

```bash
npm run lint
npm run build:backend
npm test
```
Expected: all pass.

- [ ] **Step 6: Commit any verification fixes**

If any issue was found, fix and commit. Otherwise no commit needed.

---

## Self-review

Before declaring Phase 1 done:

1. **Spec coverage:**
   - ✅ Migration adds `requires_restart`, `is_secret`, `scope` columns (Task 1).
   - ✅ Category enum extended with `groups`, `topics`, `cache`, `queue`, `lifecycle`, `dashboard`, `hub`, `appeals` (Task 1).
   - ✅ Default rows seeded (Task 1) + bootstrap script (Task 5).
   - ✅ Dual-read in code (Tasks 4, 6, 7, 8, 9).
   - ✅ Secret masking in display + API (Task 3).
   - ✅ `requires_restart`/`is_secret`/`scope` exposed via `getMeta` (Task 2).
   - ✅ Documentation (Task 10) and verification (Task 11).

2. **No placeholders:** every code block contains complete code; every command has expected output; every file path is exact.

3. **Type consistency:** `dynamicSettings` getters return consistent types (`string | undefined` for IDs, `string` for required-with-default like `lobby_name`, `number` for ints, `boolean` for booleans). Tests cover each type.

4. **Out of scope (intentionally):** `hub_*` and `appeal_*` keys are NOT seeded in this migration — they belong to Phase 3 / Phase 4 plans. The category enum values are added now so those plans can use them without another migration touching the enum.
