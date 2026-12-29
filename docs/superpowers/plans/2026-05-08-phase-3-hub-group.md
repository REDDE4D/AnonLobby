# Phase 3: Hub Group Gating Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a federation-shared "Hub Group" required-membership gate. Users not in the configured hub group cannot use the bot. Membership is verified on `/start` and revoked when the bot observes `chat_member` updates showing the user left.

**Architecture:**
- Three new `bot_settings` rows (`hub_enabled`, `hub_group_chat_id`, `hub_group_name`) with `scope='federation'`. Operators set the same values across federated peers manually (auto-sync deferred).
- New `users.hub_verified_at` column tracks per-user verification timestamp. NULL = unverified or revoked.
- New `hubGateMiddleware` runs after `checkBannedMiddleware`. It exempts `/appeal` (Phase 4 dependency) and otherwise verifies via `getChatMember` on first hit, caching the result with the timestamp.
- Telegraf `bot.on('chat_member', ...)` listener watches the configured hub group; on `left|kicked|banned` status, clears the user's `hub_verified_at`.
- Toggling `hub_enabled` from false→true OR changing `hub_group_chat_id` clears all `hub_verified_at` rows so existing users are re-gated on next interaction.
- Startup health check confirms the bot is a member of the hub; logs and audit-alerts on misconfiguration but fails open.

**Tech Stack:** TypeScript, Telegraf, PostgreSQL.

**Reference spec:** [docs/superpowers/specs/2026-05-08-operator-config-overhaul-design.md](../specs/2026-05-08-operator-config-overhaul-design.md) (Phase 3 section).

**Depends on:** Phase 1 plan merged (gives us `hub` category, `scope='federation'` column, settings management for new keys). Phase 2 plan helpful but not strictly required (gives the Hub Group category a UI home, but settings are editable from bot `/settings` regardless).

---

## Background you need to know

- `checkBannedMiddleware` lives at `src/bot/middleware/auth.ts:193`, registered in `src/bot/setup.ts:77`. New `hubGateMiddleware` registers immediately after it.
- Telegraf bot exposes `bot.telegram.getChatMember(chatId, userId)` returning `{ status: 'creator'|'administrator'|'member'|'restricted'|'left'|'kicked'|'banned' }`.
- `bot.on('chat_member', handler)` requires the bot to receive `chat_member` updates. By default Telegraf does NOT subscribe to these. Need to call `bot.telegram.setMyDefaultAdministratorRights` is NOT what triggers it — `chat_member` requires `allowed_updates` in `getUpdates` call (or webhook) to include `'chat_member'`. With `bot.launch()`, pass `allowed_updates: ['message','callback_query','chat_member', ...]` in the launch options.
- The bot must be a member of the hub group to call `getChatMember(hubChatId, userId)` and to receive `chat_member` events. Document this in the operator setup.
- `auditLog` exists at `src/utils/auditLog.ts` for audit-trail entries.

---

## File structure

### Created files

| Path | Responsibility |
| --- | --- |
| `db/migrations/129_add_hub_verification.sql` | Add `users.hub_verified_at` column + index; seed three `hub_*` settings rows. |
| `src/bot/services/hubGroupService.ts` | Pure service: `markHubVerified(userId)`, `revokeHubVerification(userId)`, `clearAllHubVerification()`, `isHubVerified(userId)`, `runStartupHealthCheck(bot)`. |
| `src/bot/middleware/hubGate.ts` | Middleware logic per spec pseudocode. |
| `src/bot/handlers/hubChatMemberHandler.ts` | `bot.on('chat_member', ...)` handler that revokes verification on leave. |
| `tests/hubGroupService.test.ts` | Unit tests for service helpers. |
| `tests/hubGate.test.ts` | Unit tests for middleware behavior (`/appeal` exempt, hub disabled bypasses, member status verifies, non-member status blocks, misconfig fails open). |

### Modified files

| Path | Why |
| --- | --- |
| `src/bot/setup.ts` | Register `hubGateMiddleware` after `checkBannedMiddleware`. Register `chat_member` handler. Pass `allowed_updates` including `'chat_member'` in `bot.launch()`. Run startup health check. |
| `src/types/database.ts` | Add `hub_verified_at: Date \| null` to user row type. |
| `src/bot/services/settingsService.ts` | When `hub_enabled` toggles or `hub_group_chat_id` changes, call `clearAllHubVerification()` and audit-log. |

---

## Tasks

### Task 1: Migration 129 — schema column + hub settings seed

**Files:**
- Create: `db/migrations/129_add_hub_verification.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 129_add_hub_verification.sql
-- Phase 3: Hub Group required-membership gating.

BEGIN;

-- 1. Per-user verification timestamp
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS hub_verified_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_users_hub_verified_at
  ON users (hub_verified_at)
  WHERE hub_verified_at IS NOT NULL;

-- 2. Hub-related settings (federation scope)
INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope)
VALUES
  ('hub_enabled',         'false'::jsonb, 'hub', 'boolean', 'Enforce hub-group membership before users can interact with the bot.',         false, false, 'federation'),
  ('hub_group_chat_id',   '""'::jsonb,    'hub', 'string',  'Telegram chat ID of the hub group. Bot must be a member of this group.',      false, false, 'federation'),
  ('hub_group_name',      '""'::jsonb,    'hub', 'string',  'Display name for the hub group (used in audit logs only; gate message is generic).', false, false, 'federation')
ON CONFLICT (key) DO NOTHING;

COMMIT;
```

- [ ] **Step 2: Run migration**

Run: `npm run migrate`
Expected: migration 129 applies cleanly.

- [ ] **Step 3: Verify**

```bash
psql "$DATABASE_URL" -c "\d users" | grep hub_verified_at
psql "$DATABASE_URL" -c "SELECT key, value, scope FROM bot_settings WHERE category='hub';"
```
Expected: column visible; three rows in hub category, all `scope='federation'`.

- [ ] **Step 4: Commit**

```bash
git add db/migrations/129_add_hub_verification.sql
git commit -m "feat(hub): migration 129 - hub_verified_at column and hub settings"
```

---

### Task 2: Build `hubGroupService`

**Files:**
- Create: `src/bot/services/hubGroupService.ts`
- Create: `tests/hubGroupService.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
import { Telegraf } from 'telegraf';
import * as hubGroupService from '../src/bot/services/hubGroupService';
import { query, queryOne } from '../src/db';

describe('hubGroupService', () => {
  // These tests assume a test DB with at least one user row. Adapt setup as needed.
  let testUserId: number;

  beforeAll(async () => {
    const row = await queryOne<{ id: number }>(
      "INSERT INTO users (telegram_id, first_name, alias, role) VALUES (999001, 'Test', 'tester1', 'user') RETURNING id"
    );
    testUserId = row!.id;
  });

  afterAll(async () => {
    await query('DELETE FROM users WHERE id = $1', [testUserId]);
  });

  beforeEach(async () => {
    await query('UPDATE users SET hub_verified_at = NULL WHERE id = $1', [testUserId]);
  });

  describe('markHubVerified', () => {
    it('sets hub_verified_at to NOW()', async () => {
      await hubGroupService.markHubVerified(testUserId);
      const row = await queryOne<{ hub_verified_at: Date }>(
        'SELECT hub_verified_at FROM users WHERE id = $1', [testUserId]
      );
      expect(row?.hub_verified_at).toBeInstanceOf(Date);
    });
  });

  describe('revokeHubVerification', () => {
    it('clears hub_verified_at', async () => {
      await hubGroupService.markHubVerified(testUserId);
      await hubGroupService.revokeHubVerification(testUserId);
      const row = await queryOne<{ hub_verified_at: Date | null }>(
        'SELECT hub_verified_at FROM users WHERE id = $1', [testUserId]
      );
      expect(row?.hub_verified_at).toBeNull();
    });
  });

  describe('isHubVerified', () => {
    it('returns true when timestamp is set', async () => {
      await hubGroupService.markHubVerified(testUserId);
      expect(await hubGroupService.isHubVerified(testUserId)).toBe(true);
    });
    it('returns false when null', async () => {
      expect(await hubGroupService.isHubVerified(testUserId)).toBe(false);
    });
  });

  describe('clearAllHubVerification', () => {
    it('nullifies hub_verified_at for all users', async () => {
      await hubGroupService.markHubVerified(testUserId);
      await hubGroupService.clearAllHubVerification();
      const row = await queryOne<{ hub_verified_at: Date | null }>(
        'SELECT hub_verified_at FROM users WHERE id = $1', [testUserId]
      );
      expect(row?.hub_verified_at).toBeNull();
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/hubGroupService.test.ts`
Expected: FAIL — module doesn't exist.

- [ ] **Step 3: Implement the service**

Create `src/bot/services/hubGroupService.ts`:

```typescript
import { Telegraf } from 'telegraf';
import { query, queryOne } from '../../db';
import { settingsManager } from '../../utils/settingsManager';
import { logger } from '../../utils/logger';
import { auditLog } from '../../utils/auditLog';

export async function markHubVerified(userId: number): Promise<void> {
  await query('UPDATE users SET hub_verified_at = NOW() WHERE id = $1', [userId]);
}

export async function revokeHubVerification(userId: number): Promise<void> {
  await query('UPDATE users SET hub_verified_at = NULL WHERE id = $1', [userId]);
}

export async function isHubVerified(userId: number): Promise<boolean> {
  const row = await queryOne<{ hub_verified_at: Date | null }>(
    'SELECT hub_verified_at FROM users WHERE id = $1',
    [userId]
  );
  return row?.hub_verified_at != null;
}

export async function clearAllHubVerification(): Promise<number> {
  const result = await query('UPDATE users SET hub_verified_at = NULL WHERE hub_verified_at IS NOT NULL');
  return result.rowCount ?? 0;
}

const VERIFIED_STATUSES = new Set(['member', 'administrator', 'creator', 'restricted']);

export async function checkMembership(
  bot: Telegraf<any>,
  chatId: string,
  userId: number
): Promise<{ verified: boolean; status?: string; error?: string }> {
  try {
    const member = await bot.telegram.getChatMember(chatId, userId);
    return { verified: VERIFIED_STATUSES.has(member.status), status: member.status };
  } catch (err: any) {
    return { verified: false, error: err?.message ?? String(err) };
  }
}

export async function runStartupHealthCheck(bot: Telegraf<any>): Promise<void> {
  const enabled = settingsManager.get<boolean>('hub_enabled');
  const chatId = settingsManager.get<string>('hub_group_chat_id');
  if (!enabled) return;
  if (!chatId) {
    logger.warn('[hubGroupService] hub_enabled=true but hub_group_chat_id is empty; gate is misconfigured (fail-open)');
    await auditLog('Hub gate misconfigured: hub_group_chat_id is empty');
    return;
  }
  try {
    const me = await bot.telegram.getMe();
    const result = await checkMembership(bot, chatId, me.id);
    if (!result.verified) {
      logger.error(`[hubGroupService] Bot is not a member of the hub group (status=${result.status}, error=${result.error})`);
      await auditLog(`Hub gate misconfigured: bot not a member of hub group (status=${result.status ?? 'unknown'}, err=${result.error ?? 'none'})`);
    } else {
      logger.info('[hubGroupService] Hub group health check: bot is a member.');
    }
  } catch (err) {
    logger.error('[hubGroupService] Hub health check failed', err);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/hubGroupService.test.ts`
Expected: PASS.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint && npm run build:backend
git add src/bot/services/hubGroupService.ts tests/hubGroupService.test.ts
git commit -m "feat(hub): add hubGroupService with verification helpers and health check"
```

---

### Task 3: Build `hubGateMiddleware`

**Files:**
- Create: `src/bot/middleware/hubGate.ts`
- Create: `tests/hubGate.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
import { hubGateMiddleware } from '../src/bot/middleware/hubGate';
import { settingsManager } from '../src/utils/settingsManager';
import * as hubGroupService from '../src/bot/services/hubGroupService';

jest.mock('../src/utils/settingsManager');
jest.mock('../src/bot/services/hubGroupService');

describe('hubGateMiddleware', () => {
  let next: jest.Mock;
  let ctx: any;

  beforeEach(() => {
    next = jest.fn();
    ctx = {
      from: { id: 12345 },
      message: { text: 'hi' },
      dbUser: { id: 1, hub_verified_at: null },
      reply: jest.fn(),
      telegram: {},
    };
  });

  it('skips when hub_enabled is false', async () => {
    (settingsManager.get as jest.Mock).mockReturnValue(false);
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('skips when user is already verified', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    ctx.dbUser.hub_verified_at = new Date();
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('exempts /appeal command for unverified users', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    ctx.message.text = '/appeal please reconsider';
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
    expect(ctx.reply).not.toHaveBeenCalled();
  });

  it('fails open when hub_enabled but chat_id empty', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : ''
    );
    await hubGateMiddleware(ctx, next);
    expect(next).toHaveBeenCalled();
  });

  it('verifies and continues when user is a member', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    (hubGroupService.checkMembership as jest.Mock).mockResolvedValue({ verified: true, status: 'member' });
    await hubGateMiddleware(ctx, next);
    expect(hubGroupService.markHubVerified).toHaveBeenCalledWith(1);
    expect(next).toHaveBeenCalled();
  });

  it('replies with gate message and stops when not a member', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'hub_enabled' ? true : '-100123'
    );
    (hubGroupService.checkMembership as jest.Mock).mockResolvedValue({ verified: false, status: 'left' });
    await hubGateMiddleware(ctx, next);
    expect(ctx.reply).toHaveBeenCalledWith('This bot is only accessible to verified members.');
    expect(next).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/hubGate.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the middleware**

Create `src/bot/middleware/hubGate.ts`:

```typescript
import { MiddlewareFn } from 'telegraf';
import type { BotContext } from '../../types/context';
import { settingsManager } from '../../utils/settingsManager';
import * as hubGroupService from '../services/hubGroupService';
import { logger } from '../../utils/logger';

const GATE_MESSAGE = 'This bot is only accessible to verified members.';

export const hubGateMiddleware: MiddlewareFn<BotContext> = async (ctx, next) => {
  // Always allow /appeal through (Phase 4 dependency)
  const text = (ctx.message as any)?.text;
  if (typeof text === 'string' && text.startsWith('/appeal')) {
    return next();
  }

  const enabled = settingsManager.get<boolean>('hub_enabled');
  if (!enabled) return next();

  if (!ctx.dbUser || ctx.dbUser.hub_verified_at) return next();

  const chatId = settingsManager.get<string>('hub_group_chat_id');
  if (!chatId) {
    logger.warn('[hubGate] hub_enabled=true but hub_group_chat_id is empty; failing open');
    return next();
  }

  if (!ctx.from?.id) return next();

  const result = await hubGroupService.checkMembership(ctx.telegram as any, chatId, ctx.from.id);
  if (result.verified) {
    await hubGroupService.markHubVerified(ctx.dbUser.id);
    return next();
  }

  if (result.error) {
    logger.warn(`[hubGate] getChatMember failed for user ${ctx.from.id}: ${result.error}`);
  }
  await ctx.reply(GATE_MESSAGE);
  return;
};
```

Note: `(ctx.telegram as any)` — `ctx.telegram` IS the same `Telegraf['telegram']` instance, but the type expected by `checkMembership` is `Telegraf<any>`. Adjust the service signature to accept `Telegram` instead of `Telegraf` if cleaner; the test's mock pattern is unaffected.

Cleanup option: change `checkMembership(bot: Telegraf<any>, ...)` to `checkMembership(telegram: Telegraf<any>['telegram'], ...)` and call `telegram.getChatMember(...)` directly. Update the test mock accordingly.

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/hubGate.test.ts`
Expected: PASS.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint && npm run build:backend
git add src/bot/middleware/hubGate.ts tests/hubGate.test.ts
git commit -m "feat(hub): add hubGateMiddleware with /appeal exemption and fail-open misconfig handling"
```

---

### Task 4: Build `chat_member` handler

**Files:**
- Create: `src/bot/handlers/hubChatMemberHandler.ts`

- [ ] **Step 1: Implement the handler**

```typescript
import { Telegraf } from 'telegraf';
import type { BotContext } from '../../types/context';
import { settingsManager } from '../../utils/settingsManager';
import { revokeHubVerification } from '../services/hubGroupService';
import { queryOne } from '../../db';
import { logger } from '../../utils/logger';

const REVOKE_STATUSES = new Set(['left', 'kicked', 'banned']);

export function registerHubChatMemberHandler(bot: Telegraf<BotContext>) {
  bot.on('chat_member', async (ctx) => {
    const update = ctx.chatMember;
    if (!update) return;

    const hubChatId = settingsManager.get<string>('hub_group_chat_id');
    if (!hubChatId) return;
    if (String(update.chat.id) !== String(hubChatId)) return;

    const newStatus = update.new_chat_member?.status;
    if (!newStatus || !REVOKE_STATUSES.has(newStatus)) return;

    const telegramId = update.new_chat_member.user.id;
    // Look up the bot's user row by telegram_id
    const row = await queryOne<{ id: number }>(
      'SELECT id FROM users WHERE telegram_id = $1',
      [telegramId]
    );
    if (!row) return;

    await revokeHubVerification(row.id);
    logger.info(`[hubChatMemberHandler] Revoked hub verification for user ${row.id} (status=${newStatus})`);
  });
}
```

- [ ] **Step 2: Lint and build**

Run: `npm run lint && npm run build:backend`
Expected: zero errors.

- [ ] **Step 3: Commit**

```bash
git add src/bot/handlers/hubChatMemberHandler.ts
git commit -m "feat(hub): add chat_member handler that revokes verification on leave"
```

---

### Task 5: Wire middleware, handler, and health check into bot setup

**Files:**
- Modify: `src/bot/setup.ts`

- [ ] **Step 1: Inspect existing setup**

Read `src/bot/setup.ts`. Identify:
- The line registering `checkBannedMiddleware` (around line 77 per existing code).
- The `bot.launch(...)` call.
- Where the bot first becomes ready (post-`settingsManager.initialize()`).

- [ ] **Step 2: Register `hubGateMiddleware`**

Add the import and `bot.use()` line directly after `checkBannedMiddleware`:

```typescript
import { hubGateMiddleware } from './middleware/hubGate';
import { registerHubChatMemberHandler } from './handlers/hubChatMemberHandler';
import { runStartupHealthCheck as runHubHealthCheck } from './services/hubGroupService';

// ... existing middleware registration:
bot.use(checkBannedMiddleware);
bot.use(hubGateMiddleware);  // NEW

// ... in handler registration section:
registerHubChatMemberHandler(bot);  // NEW

// ... in startup sequence (after settingsManager.initialize()):
await runHubHealthCheck(bot);  // NEW (non-blocking on failure)
```

- [ ] **Step 3: Update `bot.launch()` allowed_updates**

Find the `bot.launch(...)` call. Telegraf v4 accepts launch options. Update to include `chat_member`:

```typescript
await bot.launch({
  allowedUpdates: ['message', 'callback_query', 'chat_member', 'inline_query', 'edited_message'],
  // ... preserve any existing options like dropPendingUpdates
});
```

If `bot.launch()` is called without options today, add the options object. If options exist, add `'chat_member'` to the array (preserving any existing entries).

- [ ] **Step 4: Update user row type**

Edit `src/types/database.ts`. Find the user row type (search for `is_banned: boolean`) and add:

```typescript
hub_verified_at: Date | null;
```

- [ ] **Step 5: Lint and build**

Run: `npm run lint && npm run build:backend`
Expected: zero errors.

- [ ] **Step 6: Commit**

```bash
git add src/bot/setup.ts src/types/database.ts
git commit -m "feat(hub): wire hubGateMiddleware, chat_member handler, and health check"
```

---

### Task 6: Hook settings change handlers for retroactive enforcement

**Files:**
- Modify: `src/bot/services/settingsService.ts`

When `hub_enabled` flips false→true OR `hub_group_chat_id` changes, all users must re-verify. Add a side effect to `updateSetting`.

- [ ] **Step 1: Locate `updateSetting`**

Read `src/bot/services/settingsService.ts`. Find the function that persists a single setting (`updateSetting`).

- [ ] **Step 2: Add post-update hook**

After persisting and before returning, dispatch side effects:

```typescript
import { clearAllHubVerification } from './hubGroupService';
import { auditLog } from '../../utils/auditLog';

async function applyHubSettingSideEffects(
  key: string,
  oldValue: any,
  newValue: any
): Promise<void> {
  if (key === 'hub_enabled' && oldValue === false && newValue === true) {
    const cleared = await clearAllHubVerification();
    await auditLog(`Hub gate enabled: cleared hub_verified_at for ${cleared} users`);
  }
  if (key === 'hub_group_chat_id' && oldValue !== newValue) {
    const cleared = await clearAllHubVerification();
    await auditLog(`Hub group chat ID changed (${oldValue} -> ${newValue}): cleared hub_verified_at for ${cleared} users`);
  }
}

// inside updateSetting, after the row is persisted:
await applyHubSettingSideEffects(key, oldParsedValue, newParsedValue);
```

`oldParsedValue` is the value before the update; capture it via `getSetting(key)` before the UPDATE statement.

- [ ] **Step 3: Manual verify**

Spin up dev bot. With at least one verified user (`hub_verified_at IS NOT NULL`), set `hub_enabled` to true via `/settings`. Confirm:
- Audit log shows the cleared count.
- `SELECT COUNT(*) FROM users WHERE hub_verified_at IS NOT NULL;` returns 0.

- [ ] **Step 4: Lint and commit**

```bash
npm run lint && npm run build:backend
git add src/bot/services/settingsService.ts
git commit -m "feat(hub): clear all hub verification on hub_enabled or hub_group_chat_id change"
```

---

### Task 7: End-to-end manual verification on dev bot

**Files:** none (verification only)

Setup: a dev bot, a dev hub group (Telegram group/supergroup), and at least two test Telegram users (your account + a test account).

- [ ] **Step 1: Bot membership prerequisite**

Add the dev bot to the dev hub group. Confirm: `psql ... -c "SELECT key, value FROM bot_settings WHERE category='hub';"` shows the chat ID after setting it.

- [ ] **Step 2: Configure**

In dashboard or `/settings`: set `hub_group_chat_id` to the dev hub's chat ID, `hub_group_name` to a label, and `hub_enabled = true`. Audit log should record the retroactive clear.

- [ ] **Step 3: Non-member /start fails**

With a test user NOT in the hub group, send `/start` to the bot. Expect reply: `This bot is only accessible to verified members.` Confirm `hub_verified_at` for that user is still NULL.

- [ ] **Step 4: Non-member /appeal works**

Same test user (still not in hub), send `/appeal test` while permanently banned. Should NOT receive the gate message — should receive the Phase 4 not-banned response (or Phase 4-pending placeholder if Phase 4 is unimplemented). For Phase 3 alone, you can test by manually banning the user first via `psql`. The point: gate exempts `/appeal`.

- [ ] **Step 5: Member /start succeeds**

Add the test user to the hub group. Send `/start`. Expect normal welcome flow. Confirm `hub_verified_at` is now set.

- [ ] **Step 6: Member-leaves revokes**

Remove the test user from the hub group. Watch bot logs: `chat_member` event should fire and log "Revoked hub verification for user X". Confirm `hub_verified_at` is NULL again.

- [ ] **Step 7: Re-verify on next /start**

Test user (still not in hub) sends a message. Expect gate message. Add them back, /start, expect verification renewed.

- [ ] **Step 8: hub_enabled toggle**

In `/settings`, toggle `hub_enabled` false. Even non-members can now use the bot. Toggle true. All users get re-gated.

- [ ] **Step 9: Bot-not-in-hub health check**

Remove the bot from the dev hub. Restart. Audit log should show: `Hub gate misconfigured: bot not a member of hub group`. Bot continues to run; gate fails open until resolved.

- [ ] **Step 10: Lint, build, tests**

```bash
npm run lint && npm run build && npm test
```
Expected: all pass.

- [ ] **Step 11: Bump version**

Bump minor in `package.json`.

- [ ] **Step 12: Commit**

```bash
git add package.json
git commit -m "chore: bump version for Hub Group gating (Phase 3)"
```

---

## Self-review

1. **Spec coverage:**
   - ✅ `hub_enabled`, `hub_group_chat_id`, `hub_group_name` settings with `scope='federation'` (Task 1).
   - ✅ `users.hub_verified_at` column (Task 1).
   - ✅ `hubGateMiddleware` with `/appeal` exemption and fail-open misconfig (Task 3).
   - ✅ `chat_member` subscription that revokes verification on leave (Task 4).
   - ✅ Retroactive clear on toggle / chat_id change (Task 6).
   - ✅ Bot-as-member health check on startup (Task 2 + 5).
   - ✅ Generic gate message (no group name disclosed; Task 3).
   - ✅ Middleware order: after `checkBannedMiddleware` (Task 5).

2. **Placeholders:** None. Pseudocode in spec was translated to concrete code; SQL is concrete; tests have full code.

3. **Type consistency:**
   - `checkMembership` returns `{ verified, status?, error? }` consistently.
   - `markHubVerified(userId: number)` — userId is the bot's internal `users.id`, not Telegram ID. Consistent across service and middleware (which pulls from `ctx.dbUser.id`).
   - The `chat_member` handler converts Telegram ID → internal user ID via lookup. Consistent.

4. **Dependencies and risk:**
   - Telegraf `bot.launch({ allowedUpdates })` correctness is critical — without `'chat_member'` in the list, the leave-detection silently fails. Task 5 Step 3 spells this out.
   - `chat_member` events also require the bot to be a member with sufficient privileges in the hub. Documented in operator guide (CLAUDE.md update belongs here too — fold into Task 7 as needed).

5. **Out of scope:**
   - Federation auto-sync of `scope='federation'` settings. Operators set the same `hub_group_chat_id` on each peer manually.
   - Inviting users to the hub from within the bot. The spec says "no invite link in the gate message"; users find their way to the hub via existing channels.
