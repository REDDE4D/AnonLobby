# Cross-Bot Copy Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (1) Make the existing cross-bot user copy stop copying stats (reputation + media counts); (2) add an optional "copy settings from an existing bot" step to the managed bot-provisioning wizard.

**Architecture:** Feature 1 is a surgical change to one already-existing bot-side endpoint (`POST /api/users/import-profile`) — the whole dashboard route, modal, target picker, conflict flow, audit log, and federation-independence already exist and stay untouched. Feature 2 adds a best-effort settings-copy helper + one new step at the end of the existing `provisionBot` pipeline, plus wizard UI to select a template bot and setting categories.

**Tech Stack:** TypeScript, Express (bot API `src/api`), React + Vite + axios + react-query (dashboard `dashboard/src`), Express + Mongoose (dashboard server `dashboard/server`). Tests: Jest + ts-jest (bot side, `tests/`), Vitest (dashboard side, colocated `*.test.ts`).

**Key conventions (verified in repo):**
- Bot endpoints authenticate dashboard calls via the `X-Dashboard-API-Key` header.
- Settings writes go through the bot's HTTP settings API (`PUT /api/settings/batch`), never direct Postgres.
- Do NOT gate on `npm run lint` (repo lint config is broken). Verify with builds + jest/vitest.
- Bump `package.json` version (minor) before finishing.

---

## File Structure

**Feature 1 (modify):**
- `src/api/routes/users/userTransferRoutes.ts` — extract `import-profile` into an exported `handleImportProfile(req, res)` and strip stats.
- `tests/importProfile.test.ts` — new Jest unit tests.

**Feature 2 (create + modify):**
- `dashboard/server/services/copyBotSettings.ts` — **create**: `copyBotSettings()` + `COPY_SAFE_CATEGORIES`.
- `dashboard/server/services/copyBotSettings.test.ts` — **create**: Vitest unit tests.
- `dashboard/server/services/provisioningService.ts` — add `templateBotId?`/`settingsCategories?` to `ProvisioningConfig`; append a "Copying settings from template" step.
- `dashboard/src/api/botClient.ts` — add `templateBotId?`/`settingsCategories?` to the frontend `ProvisioningConfig` interface.
- `dashboard/src/components/createBot/types.ts` — add `templateBotId`/`settingsCategories` to `WizardState` + `initialWizardState`.
- `dashboard/src/components/createBot/CreateBotModal.tsx` — pass the two new fields into the deploy config.
- `dashboard/src/components/createBot/Step4SettingsForm.tsx` — template-bot dropdown + category checkboxes.

---

## FEATURE 1 — Strip stats from cross-bot user copy

### Task 1: Make `import-profile` testable and stat-free

**Files:**
- Modify: `src/api/routes/users/userTransferRoutes.ts`
- Test: `tests/importProfile.test.ts` (create)

Context: `import-profile` currently fetches `reputation`/`weeklyMediaCount`/`initialMediaCount` and writes them to the target. Per spec, copies must carry **no stats**: new users start at 0; overwrites leave the target's existing stats untouched. The handler is registered inline on the router today — extract it to an exported function so it's unit-testable with mocked `req`/`res` (mirrors `handleBatchUpdate` in `src/api/routes/settingsRoutes.ts`).

- [ ] **Step 1: Write the failing test**

Create `tests/importProfile.test.ts`:

```typescript
/**
 * Unit tests for POST /api/users/import-profile handler.
 * Verifies cross-bot copy carries NO stats (reputation / media counts).
 */

const mockQuery = jest.fn();
const mockQueryOne = jest.fn();

jest.mock('../src/db/queries', () => ({
  query: mockQuery,
  queryOne: mockQueryOne,
}));

jest.mock('../src/bot/services/roleService', () => ({
  roleCache: {
    getByName: jest.fn((name: string) =>
      name === 'mod' ? { id: 2, name: 'mod' } : { id: 1, name: 'user' }),
    getById: jest.fn(),
  },
}));

jest.mock('../src/bot/services/user/recipientFilter', () => ({
  invalidateRecipientCache: jest.fn(),
}));

jest.mock('../src/bot/services/user', () => ({
  getUserByTelegramId: jest.fn(),
}));

import { handleImportProfile } from '../src/api/routes/users/userTransferRoutes';

function makeRes() {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

beforeEach(() => {
  mockQuery.mockReset();
  mockQueryOne.mockReset();
});

test('new user copy zeroes stats even when body supplies non-zero values', async () => {
  // 1st queryOne = existing-user lookup -> none; 2nd = alias-owner lookup -> none;
  // 3rd = INSERT ... RETURNING id
  mockQueryOne
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ id: 42 });

  const req: any = {
    body: {
      telegramId: 555, alias: 'NeoCopy', role: 'mod',
      reputation: 999, weeklyMediaCount: 50, initialMediaCount: 7,
      isWhitelisted: true, firstName: 'N', overwrite: false,
    },
  };
  const res = makeRes();

  await handleImportProfile(req, res);

  // The INSERT is the 3rd queryOne call; params are the 2nd arg.
  const insertParams = mockQueryOne.mock.calls[2][1];
  // INSERT param order: telegramId, alias, roleId, roleName, reputation,
  // isWhitelisted, firstName, lastName, username, weeklyMediaCount, initialMediaCount
  expect(insertParams[4]).toBe(0);   // reputation
  expect(insertParams[9]).toBe(0);   // weekly_media_count
  expect(insertParams[10]).toBe(0);  // initial_media_count
  expect(res.json).toHaveBeenCalledWith({ success: true, userId: 42, created: true });
});

test('overwrite leaves existing target stats untouched (no stat columns in UPDATE)', async () => {
  // existing-user lookup -> found; alias-owner lookup -> none
  mockQueryOne
    .mockResolvedValueOnce({ id: 7, alias: 'old', reputation: 500 })
    .mockResolvedValueOnce(null);
  mockQuery.mockResolvedValueOnce(undefined);

  const req: any = {
    body: {
      telegramId: 555, alias: 'NeoCopy', role: 'user',
      reputation: 999, weeklyMediaCount: 50, initialMediaCount: 7,
      overwrite: true,
    },
  };
  const res = makeRes();

  await handleImportProfile(req, res);

  const updateSql: string = mockQuery.mock.calls[0][0];
  expect(updateSql).not.toMatch(/reputation/);
  expect(updateSql).not.toMatch(/weekly_media_count/);
  expect(updateSql).not.toMatch(/initial_media_count/);
  expect(res.json).toHaveBeenCalledWith({ success: true, userId: 7, created: false });
});

test('existing user without overwrite returns user_exists (regression)', async () => {
  mockQueryOne.mockResolvedValueOnce({ id: 7, alias: 'old', reputation: 500 });

  const req: any = { body: { telegramId: 555, alias: 'NeoCopy', overwrite: false } };
  const res = makeRes();

  await handleImportProfile(req, res);

  expect(res.json).toHaveBeenCalledWith({
    success: false,
    error: 'user_exists',
    existingUser: { id: 7, alias: 'old', reputation: 500 },
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest tests/importProfile.test.ts`
Expected: FAIL — `handleImportProfile` is not exported yet (import error / undefined).

- [ ] **Step 3: Extract the handler and strip stats**

In `src/api/routes/users/userTransferRoutes.ts`, replace the inline `router.post("/import-profile", requireAdmin, async (req, res) => { ... })` (lines 52-154) with an exported handler plus a thin registration. Keep all imports as-is.

Replace the block starting at `// POST /api/users/import-profile ...` through the end of that route handler with:

```typescript
// POST /api/users/import-profile - Create or overwrite user from imported profile.
// Cross-bot COPY semantics: carries identity + role + approval, but NO stats.
// New users start at reputation/media-count 0; overwrites leave the target's
// existing stats untouched.
export async function handleImportProfile(req: Request, res: Response): Promise<void> {
  try {
    const {
      telegramId,
      alias,
      role: roleName,
      isWhitelisted,
      overwrite,
      firstName,
      lastName,
      username,
    } = req.body;

    if (!telegramId || !alias) {
      res.status(400).json({ error: "telegramId and alias are required" });
      return;
    }

    // Check if user exists by telegram_id
    const existingUser = await queryOne<any>(
      `SELECT id, alias, reputation FROM users WHERE telegram_id = $1 AND is_archived = FALSE`,
      [telegramId]
    );

    if (existingUser && !overwrite) {
      res.json({
        success: false,
        error: "user_exists",
        existingUser: {
          id: existingUser.id,
          alias: existingUser.alias,
          reputation: existingUser.reputation,
        },
      });
      return;
    }

    // Check alias uniqueness (not taken by a different telegram_id)
    const aliasOwner = await queryOne<any>(
      `SELECT id, telegram_id FROM users WHERE alias = $1 AND is_archived = FALSE`,
      [alias]
    );
    if (aliasOwner && aliasOwner.telegram_id !== telegramId) {
      res.json({
        success: false,
        error: "alias_taken",
        takenBy: { id: aliasOwner.id, telegramId: aliasOwner.telegram_id },
      });
      return;
    }

    // Resolve role_id from role name
    const roleObj = roleCache.getByName(roleName || "user");
    const roleId = roleObj?.id ?? roleCache.getByName("user")!.id;

    if (existingUser) {
      // Overwrite existing user — identity/role/whitelist only. Stats are NOT
      // touched, so the target keeps its own reputation and media counts.
      await query(
        `UPDATE users SET
          alias = $1, role_id = $2, role = $3, is_whitelisted = $4,
          first_name = $5, last_name = $6, username = $7
        WHERE id = $8`,
        [
          alias, roleId, roleName || "user", isWhitelisted ?? false,
          firstName || null, lastName || null, username || null,
          existingUser.id,
        ]
      );
      invalidateRecipientCache();
      logger.info("[API] User profile overwritten via import", { userId: existingUser.id, telegramId });
      res.json({ success: true, userId: existingUser.id, created: false });
    } else {
      // Insert new user — stats hard-defaulted to 0 (no stats copied).
      const result = await queryOne<any>(
        `INSERT INTO users (
          telegram_id, alias, role_id, role, reputation, is_whitelisted,
          first_name, last_name, username,
          weekly_media_count, initial_media_count,
          is_approved, needs_reapproval
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE, FALSE)
        RETURNING id`,
        [
          telegramId, alias, roleId, roleName || "user", 0, isWhitelisted ?? false,
          firstName || null, lastName || null, username || null,
          0, 0,
        ]
      );
      invalidateRecipientCache();
      logger.info("[API] User profile imported", { userId: result!.id, telegramId });
      res.json({ success: true, userId: result!.id, created: true });
    }
  } catch (error) {
    logger.error("[API] Error importing user profile", { error });
    res.status(500).json({ error: "Failed to import user profile" });
  }
}

router.post("/import-profile", requireAdmin, handleImportProfile);
```

Note: the INSERT param order is `telegramId, alias, roleId, roleName, reputation(0), isWhitelisted, firstName, lastName, username, weekly(0), initial(0)` — matching the test's index assertions (`[4]`, `[9]`, `[10]`).

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest tests/importProfile.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Verify the bot build compiles**

Run: `npm run build`
Expected: exits 0, no TypeScript errors.

- [ ] **Step 6: Commit**

```bash
git add src/api/routes/users/userTransferRoutes.ts tests/importProfile.test.ts
git commit -m "fix(cross-bot): copy user without stats (reputation/media counts)"
```

---

## FEATURE 2 — Copy settings from a template bot during provisioning

### Task 2: `copyBotSettings` service (dashboard server)

**Files:**
- Create: `dashboard/server/services/copyBotSettings.ts`
- Test: `dashboard/server/services/copyBotSettings.test.ts`

Context: After a new bot is provisioned and healthy, copy copy-safe settings categories from a template bot. Read via `GET /api/settings` on the template, write via `PUT /api/settings/batch` on the new bot. Drop `is_secret` keys and anything outside the allowlist. This module holds the pure logic so it's unit-testable independent of the provisioning pipeline.

- [ ] **Step 1: Write the failing test**

Create `dashboard/server/services/copyBotSettings.test.ts`:

```typescript
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('axios');
vi.mock('./botRegistry.js', () => ({
  getDecryptedApiKey: vi.fn(async () => 'template-key'),
}));
vi.mock('../db/models.js', () => ({
  BotModel: { findById: vi.fn() },
}));

import axios from 'axios';
import { copyBotSettings, COPY_SAFE_CATEGORIES } from './copyBotSettings.js';
import { BotModel } from '../db/models.js';

beforeEach(() => {
  vi.clearAllMocks();
  (BotModel.findById as any).mockReturnValue({
    select: () => ({ lean: async () => ({ apiUrl: 'http://tmpl:3100' }) }),
  });
});

test('copies only allowlisted categories and drops secrets', async () => {
  (axios.get as any).mockResolvedValue({
    data: {
      settings: {
        quotas: [{ key: 'weekly_media_requirement', value: 30, is_secret: false }],
        moderation: [{ key: 'spam_reject_threshold', value: 71, is_secret: false }],
        system: [{ key: 'lobby_name', value: 'Template', is_secret: false }], // not allowlisted
        groups: [{ key: 'admin_group_chat_id', value: '-100', is_secret: true }], // secret + excluded
      },
    },
  });
  (axios.put as any).mockResolvedValue({ data: { success: true } });

  const result = await copyBotSettings({
    templateBotId: 'tmpl',
    targetApiUrl: 'http://new:3200',
    targetApiKey: 'new-key',
    categories: ['quotas', 'moderation', 'system', 'groups'],
  });

  expect(result.copied).toBe(2);
  const putBody = (axios.put as any).mock.calls[0][1];
  expect(putBody.updates).toEqual([
    { key: 'weekly_media_requirement', value: 30 },
    { key: 'spam_reject_threshold', value: 71 },
  ]);
});

test('no allowlisted categories selected -> no HTTP calls', async () => {
  const result = await copyBotSettings({
    templateBotId: 'tmpl',
    targetApiUrl: 'http://new:3200',
    targetApiKey: 'new-key',
    categories: ['groups', 'topics'],
  });
  expect(result.copied).toBe(0);
  expect(axios.get).not.toHaveBeenCalled();
  expect(axios.put).not.toHaveBeenCalled();
});

test('COPY_SAFE_CATEGORIES excludes identity/secret categories', () => {
  expect(COPY_SAFE_CATEGORIES).not.toContain('groups');
  expect(COPY_SAFE_CATEGORIES).not.toContain('topics');
  expect(COPY_SAFE_CATEGORIES).not.toContain('system');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd dashboard && npx vitest run server/services/copyBotSettings.test.ts`
Expected: FAIL — module `./copyBotSettings.js` does not exist.

- [ ] **Step 3: Implement the service**

Create `dashboard/server/services/copyBotSettings.ts`:

```typescript
/**
 * Copy copy-safe bot settings from a template bot to a freshly provisioned bot.
 * Reads via the template's GET /api/settings, writes via the target's
 * PUT /api/settings/batch. Drops secrets and any non-allowlisted category so a
 * new bot never inherits the template's Telegram identity (group/topic IDs,
 * tokens, api roots, lobby name).
 */

import axios from 'axios';
import { getDecryptedApiKey } from './botRegistry.js';
import { BotModel } from '../db/models.js';

// Categories that are safe to copy between bots. Identity/secret/infra
// categories (groups, topics, system, dashboard, cache, queue, lifecycle, hub)
// are intentionally omitted.
export const COPY_SAFE_CATEGORIES = [
  'quotas',
  'moderation',
  'relay',
  'aliases',
  'rate_limits',
  'appeals',
];

export async function copyBotSettings(opts: {
  templateBotId: string;
  targetApiUrl: string;
  targetApiKey: string;
  categories: string[];
}): Promise<{ copied: number }> {
  const { templateBotId, targetApiUrl, targetApiKey, categories } = opts;

  const safe = categories.filter((c) => COPY_SAFE_CATEGORIES.includes(c));
  if (safe.length === 0) return { copied: 0 };

  const templateApiKey = await getDecryptedApiKey(templateBotId);
  const templateBot = await BotModel.findById(templateBotId).select('apiUrl').lean();
  if (!templateApiKey || !templateBot?.apiUrl) {
    throw new Error('Template bot not accessible');
  }

  const getUrl = new URL('/api/settings', templateBot.apiUrl).toString();
  const resp = await axios.get(getUrl, {
    headers: { 'X-Dashboard-API-Key': templateApiKey },
    timeout: 10000,
  });

  const grouped: Record<string, any[]> = resp.data?.settings || {};
  const updates: { key: string; value: any }[] = [];
  for (const cat of safe) {
    for (const row of grouped[cat] || []) {
      if (row.is_secret) continue;
      updates.push({ key: row.key, value: row.value });
    }
  }
  if (updates.length === 0) return { copied: 0 };

  const putUrl = new URL('/api/settings/batch', targetApiUrl).toString();
  await axios.put(
    putUrl,
    { updates },
    { headers: { 'X-Dashboard-API-Key': targetApiKey }, timeout: 15000 }
  );

  return { copied: updates.length };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd dashboard && npx vitest run server/services/copyBotSettings.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/services/copyBotSettings.ts dashboard/server/services/copyBotSettings.test.ts
git commit -m "feat(provisioning): copyBotSettings service for template-bot settings copy"
```

### Task 3: Wire the settings-copy step into provisioning

**Files:**
- Modify: `dashboard/server/services/provisioningService.ts`

Context: Add the two optional config fields and a new pipeline step. The step is appended at the **end** of the `steps` array (after "Joining federation"), which keeps the positional `if (stepNum === 12)` registration check in `runProvisioning` correct. The step is best-effort: a missing `templateBotId` is a no-op, and any failure logs a warning without failing the deploy.

- [ ] **Step 1: Add config fields to `ProvisioningConfig`**

In `dashboard/server/services/provisioningService.ts`, in the `ProvisioningConfig` interface, add after the `federationId?: string;` field (end of the interface):

```typescript
  // Settings copy: copy copy-safe settings from an existing template bot
  templateBotId?: string;
  settingsCategories?: string[];
```

- [ ] **Step 2: Append the settings-copy step**

In the same file, in the `steps` array, immediately after the "Step 13: Join federation" step object (the one ending `async rollback(cfg, ctx) { ... } },`) and before the closing `];`, add:

```typescript
  // Step 14: Copy settings from template bot (optional, best-effort)
  {
    name: 'Copying settings from template',
    async execute(cfg, ctx) {
      if (!cfg.templateBotId || !cfg.settingsCategories?.length) return;
      try {
        const { copyBotSettings } = await import('./copyBotSettings.js');
        const targetApiUrl = `http://${config.botApiHost}:${cfg.healthCheckPort}`;
        const result = await copyBotSettings({
          templateBotId: cfg.templateBotId,
          targetApiUrl,
          targetApiKey: ctx.apiKey,
          categories: cfg.settingsCategories,
        });
        console.log(
          `[Provisioning] Copied ${result.copied} settings from template ${cfg.templateBotId}`
        );
      } catch (err: any) {
        // Best-effort: never fail a deploy over an optional settings copy.
        console.warn('[Provisioning] Settings copy failed (continuing):', err?.message || err);
      }
    },
    async rollback() {
      /* no-op: settings copy is best-effort and leaves no provisioning artifacts */
    },
  },
```

- [ ] **Step 3: Verify the dashboard server build compiles**

Run: `cd dashboard && npm run build`
Expected: exits 0, no TypeScript errors. (Per memory: dashboard `tsc -b` build mode catches errors `--noEmit` misses.)

- [ ] **Step 4: Commit**

```bash
git add dashboard/server/services/provisioningService.ts
git commit -m "feat(provisioning): append template settings-copy step to pipeline"
```

### Task 4: Frontend — config type + wizard state

**Files:**
- Modify: `dashboard/src/api/botClient.ts`
- Modify: `dashboard/src/components/createBot/types.ts`
- Modify: `dashboard/src/components/createBot/CreateBotModal.tsx`

Context: Thread the two new fields from the wizard form to the deploy request. No tests here (dashboard has no component test harness for these forms); verified by build in Task 6.

- [ ] **Step 1: Add fields to the frontend `ProvisioningConfig`**

In `dashboard/src/api/botClient.ts`, find the `ProvisioningConfig` interface and add (alongside the other optional fields, e.g. after `federationId?: string;`):

```typescript
  templateBotId?: string;
  settingsCategories?: string[];
```

- [ ] **Step 2: Add fields to `WizardState` and `initialWizardState`**

In `dashboard/src/components/createBot/types.ts`, in `WizardState`, after `federationId: string;` (line 37) add:

```typescript
  templateBotId: string;
  settingsCategories: string[];
```

Then in `initialWizardState`, after `federationId: '',` (line 79) add:

```typescript
  templateBotId: '',
  settingsCategories: ['quotas', 'moderation', 'relay', 'aliases', 'rate_limits', 'appeals'],
```

- [ ] **Step 3: Pass fields into the deploy config**

In `dashboard/src/components/createBot/CreateBotModal.tsx`, in the `config: ProvisioningConfig` object, after `federationId: state.federationId || undefined,` (line 80) add:

```typescript
      templateBotId: state.templateBotId || undefined,
      settingsCategories: state.templateBotId ? state.settingsCategories : undefined,
```

(`settingsCategories` is only sent when a template bot is chosen, so a normal deploy is unchanged.)

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/api/botClient.ts dashboard/src/components/createBot/types.ts dashboard/src/components/createBot/CreateBotModal.tsx
git commit -m "feat(createBot): thread templateBotId + settingsCategories through deploy config"
```

### Task 5: Frontend — template-bot dropdown + category checkboxes

**Files:**
- Modify: `dashboard/src/components/createBot/Step4SettingsForm.tsx`

Context: Add a UI block in the "Optional Settings" step mirroring the existing "Join Federation" dropdown. The template dropdown lists all bots via `getBots()`; checkboxes toggle the copy-safe categories. Categories only matter when a template bot is selected.

- [ ] **Step 1: Add imports + bots query**

In `dashboard/src/components/createBot/Step4SettingsForm.tsx`, add to the imports at the top (after the existing `import * as federationApi ...` line):

```typescript
import { getBots } from '../../api/botClient';
```

Then inside the component, after the existing `const { data: federations } = useQuery({...})` block, add:

```typescript
  const { data: botList } = useQuery({
    queryKey: ['bots'],
    queryFn: getBots,
  });

  const COPY_SAFE_CATEGORIES = ['quotas', 'moderation', 'relay', 'aliases', 'rate_limits', 'appeals'];

  const toggleCategory = (cat: string) => {
    const next = state.settingsCategories.includes(cat)
      ? state.settingsCategories.filter((c) => c !== cat)
      : [...state.settingsCategories, cat];
    onChange({ settingsCategories: next });
  };
```

- [ ] **Step 2: Add the UI block**

In the same file, add this block immediately after the federation `{federations && ... }` block (after its closing `)}` near line 108) and before the maintenance-mode `<label>`:

```tsx
 {botList && botList.bots.length > 0 && (
 <div>
 <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1">
 Copy Settings From Bot
 </label>
 <select
 value={state.templateBotId}
 onChange={(e) => onChange({ templateBotId: e.target.value })}
 className="w-full px-4 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent"
 >
 <option value="">None (use defaults)</option>
 {botList.bots.map((b) => (
   <option key={b.id} value={b.id}>{b.lobbyName || b.name}</option>
 ))}
 </select>
 <p className="text-xs text-[var(--color-text-secondary)] mt-1">
 Copy tuned settings from an existing bot. Group/topic IDs, tokens, and other identity settings are never copied.
 </p>

 {state.templateBotId && (
 <div className="mt-3 grid grid-cols-2 gap-2">
 {COPY_SAFE_CATEGORIES.map((cat) => (
   <label key={cat} className="flex items-center gap-2">
     <input
       type="checkbox"
       checked={state.settingsCategories.includes(cat)}
       onChange={() => toggleCategory(cat)}
       className="rounded border-[var(--color-border-strong)]"
     />
     <span className="text-sm text-[var(--color-text-primary)] capitalize">{cat.replace('_', ' ')}</span>
   </label>
 ))}
 </div>
 )}
 </div>
 )}
```

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/createBot/Step4SettingsForm.tsx
git commit -m "feat(createBot): template-bot picker + category checkboxes in deploy wizard"
```

### Task 6: Verify, bump version, finalize

**Files:**
- Modify: `package.json` (version bump)

- [ ] **Step 1: Run the full dashboard build (frontend + server)**

Run: `cd dashboard && npm run build`
Expected: exits 0. Fix any type errors before continuing.

- [ ] **Step 2: Run the bot build + Feature 1 test**

Run: `npm run build && npx jest tests/importProfile.test.ts`
Expected: build exits 0; 3 tests pass.

- [ ] **Step 3: Run the Feature 2 service test**

Run: `cd dashboard && npx vitest run server/services/copyBotSettings.test.ts`
Expected: 3 tests pass.

- [ ] **Step 4: Bump version**

In `package.json`, bump the `version` field by a minor increment (new backwards-compatible features). Example: `3.x.y` → `3.(x+1).0`.

- [ ] **Step 5: Commit**

```bash
git add package.json
git commit -m "chore: bump version for cross-bot copy features"
```

---

## Self-Review Notes (addressed)

- **Spec coverage:** Feature 1 "no stats" → Task 1 (insert zeroes, overwrite omits stat columns). "Identity + role + approval, keep current field set" → Task 1 keeps `is_approved = TRUE` on insert and the existing alias/role/whitelist/name fields, adds nothing. "Federation-independent / collision prompt / audit" → already exist, untouched. Feature 2 wizard step, copy-safe categories, secret exclusion, post-health-check best-effort copy, `PUT /api/settings/batch` → Tasks 2-5.
- **No new endpoint for Feature 1:** the committed spec's earlier `receive-transfer mode:"copy"` idea was discarded after discovering the existing `import-profile` path; this plan corrects course.
- **Positional step check:** new step appended last so `stepNum === 12` (registration) stays valid — called out in Task 3.
- **Type consistency:** `templateBotId`/`settingsCategories` named identically across `ProvisioningConfig` (server + client), `WizardState`, the config object, and `copyBotSettings`. `COPY_SAFE_CATEGORIES` list is identical in server allowlist, frontend checkboxes, and `initialWizardState` default.
