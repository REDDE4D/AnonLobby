# Phase 4: /appeal Command Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a permanent-ban appeal command. Permanently-banned users can run `/appeal <reason>` to request reinstatement. Appeals surface in a dedicated admin-group topic and the dashboard `AppealsPage`. Approve auto-unbans; reject prompts the admin for a reason and DMs the user.

**Architecture:**
- New `ban_appeals` table tracks `pending|approved|rejected` records keyed by user.
- New `appeal_enabled` (bool, default true), `appeal_cooldown_hours` (int, default 24), and `appeals_topic_id` (string) settings.
- New `appealService` is the single backend handler shared by command, callback, and dashboard API.
- `/appeal` command bypasses `checkBannedMiddleware` for permanently-banned users only.
- Approve/reject available from inline keyboard in admin group AND from dashboard. Both paths call the same service methods.
- Reject opens a text-input session in the bot to capture the reason; dashboard uses a modal with the same input.

**Tech Stack:** TypeScript, Telegraf, PostgreSQL, React, Express, socket.io.

**Reference spec:** [docs/superpowers/specs/2026-05-08-operator-config-overhaul-design.md](../specs/2026-05-08-operator-config-overhaul-design.md) (Phase 4 section).

**Depends on:** Phase 1 plan merged (gives `appeals` category and `appeals_topic_id` slot in topics category). Phase 2 plan merged (so the new settings show up in the right category). Phase 3 plan merged (so `/appeal` exemption is already wired through `hubGateMiddleware`).

---

## Background you need to know

- Existing ban services live in `src/bot/services/user/banManagement.ts` (`banUser`, `tempBanUser`, `unbanUser`).
- `checkBannedMiddleware` is at `src/bot/middleware/auth.ts:193`. It currently returns early for any banned user. We modify it to let `/appeal` through if the user is permanently banned (perm = `is_banned = true AND banned_until IS NULL`).
- `bot.telegram.sendMessage(userId, …)` skips middleware (it's an outgoing send), so DMing a banned user is straightforward.
- Existing approval workflow (new-user approvals) uses inline keyboards posted to a topic in the admin group — mirror that pattern.
- Text-input sessions: see `src/bot/handlers/textInput/` and `moderationTextHandler.ts` for the existing pattern.
- Real-time dashboard: `socket.io` integration is in `dashboard/server/`. Existing pattern: emit on settings change. Mirror for new-appeal events.

---

## File structure

### Created files

| Path | Responsibility |
| --- | --- |
| `db/migrations/130_add_ban_appeals.sql` | `ban_appeals` table, indexes, and seed for `appeal_enabled`, `appeal_cooldown_hours`, `appeals_topic_id` settings. |
| `src/bot/services/appealService.ts` | All appeal business logic: `createAppeal`, `approve`, `reject`, `listPending`, `listDecided`, `getEligibility`, `findActiveAppeal`. |
| `src/bot/handlers/commands/appealCommand.ts` | The `/appeal` command handler. |
| `src/bot/handlers/callbacks/appeal/approveCallback.ts` | Approve inline button handler. |
| `src/bot/handlers/callbacks/appeal/rejectCallback.ts` | Reject inline button handler — opens text-input session. |
| `src/bot/handlers/textInput/appealRejectTextInput.ts` | Captures admin's rejection reason. |
| `src/api/routes/appealsRoutes.ts` | Express routes: `GET /api/appeals`, `POST /api/appeals/:id/approve`, `POST /api/appeals/:id/reject`. |
| `dashboard/src/pages/AppealsPage.tsx` | Dashboard appeals page (Pending / Decided tabs). |
| `dashboard/src/api/appealsClient.ts` | Frontend client for the appeal endpoints. |
| `tests/appealService.test.ts` | Service-level unit tests. |
| `tests/appealCommand.test.ts` | Command eligibility tests. |

### Modified files

| Path | Why |
| --- | --- |
| `src/bot/middleware/auth.ts` | `checkBannedMiddleware`: allow `/appeal` through for permanently-banned users only. |
| `src/bot/handlers/commands/index.ts` | Register the new command. |
| `src/bot/handlers/callbacks/index.ts` | Register the new callbacks. |
| `src/bot/handlers/textInput/index.ts` | Register the rejection text-input handler. |
| `src/api/index.ts` (or wherever routes mount) | Mount `appealsRoutes`. |
| `dashboard/src/App.tsx` (or routing config) | Add `/appeals` route. |
| `dashboard/src/utils/settingsMeta.ts` | Add labels for `appeal_enabled`, `appeal_cooldown_hours`, `appeals_topic_id`. |

---

## Tasks

### Task 1: Migration 130 — `ban_appeals` table and settings seed

**Files:**
- Create: `db/migrations/130_add_ban_appeals.sql`

- [ ] **Step 1: Write the migration**

```sql
-- 130_add_ban_appeals.sql
-- Phase 4: ban appeals table and related settings.

BEGIN;

-- 1. Status enum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'appeal_status') THEN
    CREATE TYPE appeal_status AS ENUM ('pending', 'approved', 'rejected');
  END IF;
END$$;

-- 2. Table
CREATE TABLE IF NOT EXISTS ban_appeals (
  id              SERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason          TEXT NOT NULL,
  status          appeal_status NOT NULL DEFAULT 'pending',
  decision_reason TEXT,
  decided_by      BIGINT,
  created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  decided_at      TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_ban_appeals_user_status_created
  ON ban_appeals (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ban_appeals_status_created
  ON ban_appeals (status, created_at DESC);

-- 3. Settings
INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope, min_value, max_value)
VALUES
  ('appeal_enabled',         'true'::jsonb, 'appeals', 'boolean', 'Enable the /appeal command for permanently-banned users.', false, false, 'bot', NULL, NULL),
  ('appeal_cooldown_hours',  '24'::jsonb,   'appeals', 'integer', 'Hours a user must wait between rejected appeals.',         false, false, 'bot', 1,    720),
  ('appeals_topic_id',       '""'::jsonb,   'topics',  'string',  'Forum topic ID in the admin group where appeals are posted.', false, false, 'bot', NULL, NULL)
ON CONFLICT (key) DO NOTHING;

COMMIT;
```

- [ ] **Step 2: Run and verify**

```bash
npm run migrate
psql "$DATABASE_URL" -c "\d ban_appeals"
psql "$DATABASE_URL" -c "SELECT key, value FROM bot_settings WHERE key IN ('appeal_enabled', 'appeal_cooldown_hours', 'appeals_topic_id');"
```
Expected: table created with three indexes; three settings rows visible.

- [ ] **Step 3: Commit**

```bash
git add db/migrations/130_add_ban_appeals.sql
git commit -m "feat(appeals): migration 130 - ban_appeals table and settings"
```

---

### Task 2: Build `appealService`

**Files:**
- Create: `src/bot/services/appealService.ts`
- Create: `tests/appealService.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
import * as appealService from '../src/bot/services/appealService';
import { query, queryOne } from '../src/db';

describe('appealService', () => {
  let permBannedUserId: number;
  let tempBannedUserId: number;
  let unbannedUserId: number;

  beforeAll(async () => {
    // Set up three users with different ban states
    const u1 = await queryOne<{ id: number }>(
      "INSERT INTO users (telegram_id, first_name, alias, role, is_banned, ban_reason) VALUES (888001, 'Perm', 'perm1', 'user', true, 'rule break') RETURNING id"
    );
    permBannedUserId = u1!.id;

    const u2 = await queryOne<{ id: number }>(
      "INSERT INTO users (telegram_id, first_name, alias, role, is_banned, banned_until, ban_reason) VALUES (888002, 'Temp', 'temp1', 'user', true, NOW() + INTERVAL '7 days', 'spam') RETURNING id"
    );
    tempBannedUserId = u2!.id;

    const u3 = await queryOne<{ id: number }>(
      "INSERT INTO users (telegram_id, first_name, alias, role) VALUES (888003, 'Free', 'free1', 'user') RETURNING id"
    );
    unbannedUserId = u3!.id;
  });

  afterAll(async () => {
    await query('DELETE FROM ban_appeals WHERE user_id IN ($1, $2, $3)', [permBannedUserId, tempBannedUserId, unbannedUserId]);
    await query('DELETE FROM users WHERE id IN ($1, $2, $3)', [permBannedUserId, tempBannedUserId, unbannedUserId]);
  });

  beforeEach(async () => {
    await query('DELETE FROM ban_appeals WHERE user_id IN ($1, $2, $3)', [permBannedUserId, tempBannedUserId, unbannedUserId]);
  });

  describe('getEligibility', () => {
    it('rejects when user is not permanently banned', async () => {
      expect(await appealService.getEligibility(unbannedUserId)).toMatchObject({ allowed: false, reason: 'not_perm_banned' });
      expect(await appealService.getEligibility(tempBannedUserId)).toMatchObject({ allowed: false, reason: 'not_perm_banned' });
    });

    it('allows perm-banned user with no prior appeal', async () => {
      expect(await appealService.getEligibility(permBannedUserId)).toMatchObject({ allowed: true });
    });

    it('rejects when a pending appeal already exists', async () => {
      await appealService.createAppeal(permBannedUserId, 'first try');
      expect(await appealService.getEligibility(permBannedUserId)).toMatchObject({ allowed: false, reason: 'already_pending' });
    });

    it('rejects within cooldown after rejection', async () => {
      const a = await appealService.createAppeal(permBannedUserId, 'first try');
      await appealService.reject(a.id, 999, 'no');
      const eligibility = await appealService.getEligibility(permBannedUserId, 24);
      expect(eligibility).toMatchObject({ allowed: false, reason: 'cooldown' });
      expect(eligibility.cooldownRemainingHours).toBeGreaterThan(0);
    });

    it('allows after cooldown expires', async () => {
      const a = await appealService.createAppeal(permBannedUserId, 'first try');
      await appealService.reject(a.id, 999, 'no');
      // Force decided_at into the past
      await query("UPDATE ban_appeals SET decided_at = NOW() - INTERVAL '48 hours' WHERE id = $1", [a.id]);
      expect(await appealService.getEligibility(permBannedUserId, 24)).toMatchObject({ allowed: true });
    });
  });

  describe('approve', () => {
    it('marks appeal approved and unbans the user', async () => {
      const a = await appealService.createAppeal(permBannedUserId, 'please');
      await appealService.approve(a.id, 999);
      const row = await queryOne<{ status: string; is_banned: boolean }>(
        'SELECT a.status, u.is_banned FROM ban_appeals a JOIN users u ON u.id = a.user_id WHERE a.id = $1',
        [a.id]
      );
      expect(row?.status).toBe('approved');
      expect(row?.is_banned).toBe(false);
    });
  });

  describe('reject', () => {
    it('marks rejected with reason and decided metadata', async () => {
      const a = await appealService.createAppeal(permBannedUserId, 'please');
      await appealService.reject(a.id, 999, 'insufficient justification');
      const row = await queryOne<any>('SELECT * FROM ban_appeals WHERE id = $1', [a.id]);
      expect(row.status).toBe('rejected');
      expect(row.decision_reason).toBe('insufficient justification');
      expect(row.decided_by).toBe(999);
      expect(row.decided_at).toBeInstanceOf(Date);
    });
  });

  describe('listPending and listDecided', () => {
    it('returns pending and decided in expected order', async () => {
      const a1 = await appealService.createAppeal(permBannedUserId, 'first');
      await appealService.reject(a1.id, 999, 'no');
      await query("UPDATE ban_appeals SET decided_at = NOW() - INTERVAL '48 hours' WHERE id = $1", [a1.id]);
      const a2 = await appealService.createAppeal(permBannedUserId, 'second');

      const pending = await appealService.listPending();
      expect(pending.find((p) => p.id === a2.id)).toBeDefined();

      const decided = await appealService.listDecided({ limit: 10 });
      expect(decided.find((d) => d.id === a1.id)).toBeDefined();
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/appealService.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the service**

Create `src/bot/services/appealService.ts`:

```typescript
import { query, queryOne, queryMany } from '../../db';
import { unbanUser } from './user/banManagement';
import { auditLog } from '../../utils/auditLog';

export interface AppealRow {
  id: number;
  user_id: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  decision_reason: string | null;
  decided_by: number | null;
  created_at: Date;
  decided_at: Date | null;
}

export type EligibilityResult =
  | { allowed: true }
  | { allowed: false; reason: 'not_perm_banned' | 'already_pending' | 'cooldown' | 'feature_disabled'; cooldownRemainingHours?: number };

export async function getEligibility(userId: number, cooldownHours = 24): Promise<EligibilityResult> {
  const user = await queryOne<{ is_banned: boolean; banned_until: Date | null }>(
    'SELECT is_banned, banned_until FROM users WHERE id = $1',
    [userId]
  );
  if (!user || !user.is_banned || user.banned_until !== null) {
    return { allowed: false, reason: 'not_perm_banned' };
  }

  const pending = await queryOne<{ id: number }>(
    "SELECT id FROM ban_appeals WHERE user_id = $1 AND status = 'pending' LIMIT 1",
    [userId]
  );
  if (pending) return { allowed: false, reason: 'already_pending' };

  const lastReject = await queryOne<{ decided_at: Date }>(
    "SELECT decided_at FROM ban_appeals WHERE user_id = $1 AND status = 'rejected' ORDER BY decided_at DESC LIMIT 1",
    [userId]
  );
  if (lastReject) {
    const elapsedMs = Date.now() - lastReject.decided_at.getTime();
    const cooldownMs = cooldownHours * 60 * 60 * 1000;
    if (elapsedMs < cooldownMs) {
      const remaining = Math.ceil((cooldownMs - elapsedMs) / (60 * 60 * 1000));
      return { allowed: false, reason: 'cooldown', cooldownRemainingHours: remaining };
    }
  }

  return { allowed: true };
}

export async function createAppeal(userId: number, reason: string): Promise<AppealRow> {
  const row = await queryOne<AppealRow>(
    `INSERT INTO ban_appeals (user_id, reason, status)
     VALUES ($1, $2, 'pending')
     RETURNING *`,
    [userId, reason]
  );
  if (!row) throw new Error('Failed to create appeal');
  return row;
}

export async function approve(appealId: number, decidedByTelegramId: number): Promise<AppealRow> {
  const row = await queryOne<AppealRow>(
    `UPDATE ban_appeals
       SET status = 'approved', decided_at = NOW(), decided_by = $1
     WHERE id = $2 AND status = 'pending'
     RETURNING *`,
    [decidedByTelegramId, appealId]
  );
  if (!row) throw new Error('Appeal not found or already decided');

  await unbanUser(row.user_id);
  await auditLog(`Ban appeal #${appealId} approved by ${decidedByTelegramId}; user ${row.user_id} unbanned.`);
  return row;
}

export async function reject(appealId: number, decidedByTelegramId: number, decisionReason: string): Promise<AppealRow> {
  const row = await queryOne<AppealRow>(
    `UPDATE ban_appeals
       SET status = 'rejected', decided_at = NOW(), decided_by = $1, decision_reason = $2
     WHERE id = $3 AND status = 'pending'
     RETURNING *`,
    [decidedByTelegramId, decisionReason, appealId]
  );
  if (!row) throw new Error('Appeal not found or already decided');

  await auditLog(`Ban appeal #${appealId} rejected by ${decidedByTelegramId}: ${decisionReason}`);
  return row;
}

export async function listPending(): Promise<AppealRow[]> {
  return queryMany<AppealRow>(
    "SELECT * FROM ban_appeals WHERE status = 'pending' ORDER BY created_at ASC"
  );
}

export async function listDecided(options: { limit?: number; offset?: number } = {}): Promise<AppealRow[]> {
  const { limit = 50, offset = 0 } = options;
  return queryMany<AppealRow>(
    "SELECT * FROM ban_appeals WHERE status IN ('approved', 'rejected') ORDER BY decided_at DESC LIMIT $1 OFFSET $2",
    [limit, offset]
  );
}

export async function findActiveAppeal(userId: number): Promise<AppealRow | null> {
  return queryOne<AppealRow>(
    "SELECT * FROM ban_appeals WHERE user_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    [userId]
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/appealService.test.ts`
Expected: PASS.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint && npm run build:backend
git add src/bot/services/appealService.ts tests/appealService.test.ts
git commit -m "feat(appeals): add appealService with eligibility, create, approve, reject, list helpers"
```

---

### Task 3: Modify `checkBannedMiddleware` to allow `/appeal` through

**Files:**
- Modify: `src/bot/middleware/auth.ts`

- [ ] **Step 1: Locate the middleware**

Read `src/bot/middleware/auth.ts`. Find `export const checkBannedMiddleware: MiddlewareFn<BotContext>` near line 193.

- [ ] **Step 2: Add the bypass**

At the very top of the middleware body, before any ban-state checks:

```typescript
// /appeal bypass: only for permanently-banned users (banned_until IS NULL).
// Lets the appeal command reach the command handler so eligibility is checked there.
const text = (ctx.message as any)?.text;
if (
  typeof text === 'string' &&
  text.startsWith('/appeal') &&
  ctx.dbUser?.is_banned === true &&
  ctx.dbUser?.banned_until == null
) {
  return next();
}
```

Note: this matches `/appeal` AND `/appealfoo` — that's intentional. Telegram normalizes `/appeal@botname`, and we want both `/appeal` and `/appeal please reconsider` to pass. The downstream command handler does the real eligibility validation.

If the codebase has a stricter pattern for command matching (e.g., regex `/^\/appeal(@\w+)?(\s|$)/`), use that instead.

- [ ] **Step 3: Manual smoke test**

Spin up dev bot. Manually ban a test user permanently (`UPDATE users SET is_banned=true, ban_reason='test' WHERE id=N`). The user sends `/appeal test`. They should reach the (still-unimplemented) command handler — for now, expect a "command not registered" silent or generic response. Once Task 4 is done, the command handler will respond.

- [ ] **Step 4: Commit**

```bash
git add src/bot/middleware/auth.ts
git commit -m "feat(appeals): allow /appeal through checkBannedMiddleware for perm-banned users"
```

---

### Task 4: Implement `/appeal` command handler

**Files:**
- Create: `src/bot/handlers/commands/appealCommand.ts`
- Modify: `src/bot/handlers/commands/index.ts`
- Create: `tests/appealCommand.test.ts`

- [ ] **Step 1: Write the failing test**

Test the eligibility branches; the actual fan-out to admin group can be tested with mocks.

```typescript
import { handleAppealCommand } from '../src/bot/handlers/commands/appealCommand';
import * as appealService from '../src/bot/services/appealService';
import { settingsManager } from '../src/utils/settingsManager';

jest.mock('../src/utils/settingsManager');
jest.mock('../src/bot/services/appealService');

describe('handleAppealCommand', () => {
  let ctx: any;

  beforeEach(() => {
    ctx = {
      dbUser: { id: 1 },
      message: { text: '/appeal please reconsider my case' },
      reply: jest.fn(),
      telegram: { sendMessage: jest.fn() },
    };
    (settingsManager.get as jest.Mock).mockImplementation((key: string) => {
      if (key === 'appeal_enabled') return true;
      if (key === 'appeal_cooldown_hours') return 24;
      if (key === 'admin_group_chat_id') return '-100456';
      if (key === 'appeals_topic_id') return '789';
      return undefined;
    });
  });

  it('replies "feature disabled" when appeal_enabled=false', async () => {
    (settingsManager.get as jest.Mock).mockImplementation((key: string) =>
      key === 'appeal_enabled' ? false : undefined
    );
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith('Appeals are not available.');
  });

  it('rejects empty reason', async () => {
    ctx.message.text = '/appeal';
    (appealService.getEligibility as jest.Mock).mockResolvedValue({ allowed: true });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/usage/i));
  });

  it('rejects too-long reason', async () => {
    ctx.message.text = '/appeal ' + 'x'.repeat(501);
    (appealService.getEligibility as jest.Mock).mockResolvedValue({ allowed: true });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/too long/i));
  });

  it('rejects when ineligible (not perm banned)', async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({ allowed: false, reason: 'not_perm_banned' });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/active permanent ban/i));
  });

  it('rejects when already pending', async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({ allowed: false, reason: 'already_pending' });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/pending appeal/i));
  });

  it('rejects when in cooldown', async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({ allowed: false, reason: 'cooldown', cooldownRemainingHours: 12 });
    await handleAppealCommand(ctx);
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/12/));
  });

  it('creates appeal and posts to admin group when eligible', async () => {
    (appealService.getEligibility as jest.Mock).mockResolvedValue({ allowed: true });
    (appealService.createAppeal as jest.Mock).mockResolvedValue({ id: 42, user_id: 1, reason: 'please reconsider my case' });
    await handleAppealCommand(ctx);
    expect(appealService.createAppeal).toHaveBeenCalledWith(1, 'please reconsider my case');
    expect(ctx.telegram.sendMessage).toHaveBeenCalledWith(
      '-100456',
      expect.stringContaining('Appeal #42'),
      expect.objectContaining({
        message_thread_id: 789,
        reply_markup: expect.any(Object),
      })
    );
    expect(ctx.reply).toHaveBeenCalledWith(expect.stringMatching(/submitted/i));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/appealCommand.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the command**

Create `src/bot/handlers/commands/appealCommand.ts`:

```typescript
import { Markup } from 'telegraf';
import type { BotContext } from '../../../types/context';
import { settingsManager } from '../../../utils/settingsManager';
import * as appealService from '../../services/appealService';
import { logger } from '../../../utils/logger';

const MAX_REASON_LENGTH = 500;

export async function handleAppealCommand(ctx: BotContext): Promise<void> {
  if (!ctx.dbUser) return;

  const enabled = settingsManager.get<boolean>('appeal_enabled');
  if (!enabled) {
    await ctx.reply('Appeals are not available.');
    return;
  }

  const cooldownHours = settingsManager.get<number>('appeal_cooldown_hours') ?? 24;
  const text = (ctx.message as any)?.text ?? '';
  const reasonRaw = text.replace(/^\/appeal(@\w+)?\s*/i, '').trim();

  if (reasonRaw.length === 0) {
    await ctx.reply('Usage: /appeal <reason>\n\nExplain briefly why you should be unbanned (max 500 chars).');
    return;
  }
  if (reasonRaw.length > MAX_REASON_LENGTH) {
    await ctx.reply(`Your reason is too long (${reasonRaw.length}/${MAX_REASON_LENGTH} chars).`);
    return;
  }

  const eligibility = await appealService.getEligibility(ctx.dbUser.id, cooldownHours);
  if (!eligibility.allowed) {
    switch (eligibility.reason) {
      case 'not_perm_banned':
        await ctx.reply("You don't have an active permanent ban to appeal.");
        return;
      case 'already_pending':
        await ctx.reply('You already have a pending appeal. Please wait for a decision.');
        return;
      case 'cooldown':
        await ctx.reply(`Please wait ${eligibility.cooldownRemainingHours} more hour(s) before submitting another appeal.`);
        return;
      case 'feature_disabled':
        await ctx.reply('Appeals are not available.');
        return;
    }
  }

  const appeal = await appealService.createAppeal(ctx.dbUser.id, reasonRaw);

  // Fan out to admin group
  const adminChatId = settingsManager.get<string>('admin_group_chat_id');
  const appealsTopicId = settingsManager.get<string>('appeals_topic_id');
  if (adminChatId) {
    const adminMsg =
      `📢 <b>Appeal #${appeal.id}</b>\n` +
      `User ID: <code>${ctx.dbUser.id}</code>\n` +
      `Telegram: <a href="tg://user?id=${ctx.from?.id}">user</a>\n\n` +
      `<b>Appeal:</b>\n${escapeHtml(reasonRaw)}`;
    const opts: any = {
      parse_mode: 'HTML',
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback('✅ Approve', `appeal:approve:${appeal.id}`),
          Markup.button.callback('❌ Reject',  `appeal:reject:${appeal.id}`),
        ],
      ]).reply_markup,
    };
    if (appealsTopicId) {
      opts.message_thread_id = parseInt(appealsTopicId, 10);
    }
    try {
      await ctx.telegram.sendMessage(adminChatId, adminMsg, opts);
    } catch (err) {
      logger.error('[appealCommand] Failed to post to admin group', err);
    }
  } else {
    logger.warn('[appealCommand] admin_group_chat_id is not configured; appeal created but not posted');
  }

  await ctx.reply("Your appeal has been submitted. You'll be notified of the decision.");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
```

- [ ] **Step 4: Register the command**

Edit `src/bot/handlers/commands/index.ts`. Add:

```typescript
import { handleAppealCommand } from './appealCommand';

// inside the handler-registration function:
bot.command('appeal', handleAppealCommand);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test -- tests/appealCommand.test.ts`
Expected: PASS.

- [ ] **Step 6: Lint and commit**

```bash
npm run lint && npm run build:backend
git add src/bot/handlers/commands/appealCommand.ts src/bot/handlers/commands/index.ts tests/appealCommand.test.ts
git commit -m "feat(appeals): add /appeal command with eligibility checks and admin-group fan-out"
```

---

### Task 5: Approve callback

**Files:**
- Create: `src/bot/handlers/callbacks/appeal/approveCallback.ts`
- Modify: `src/bot/handlers/callbacks/index.ts`

- [ ] **Step 1: Implement**

Create `src/bot/handlers/callbacks/appeal/approveCallback.ts`:

```typescript
import type { BotContext } from '../../../../types/context';
import * as appealService from '../../../services/appealService';
import { queryOne } from '../../../../db';
import { logger } from '../../../../utils/logger';

export async function handleAppealApprove(ctx: BotContext): Promise<void> {
  const data = (ctx.callbackQuery as any)?.data ?? '';
  const match = data.match(/^appeal:approve:(\d+)$/);
  if (!match) return;
  const appealId = parseInt(match[1], 10);
  const adminTelegramId = ctx.from?.id;
  if (!adminTelegramId) return;

  try {
    const row = await appealService.approve(appealId, adminTelegramId);

    // Update the original admin-group message
    try {
      await ctx.editMessageText(
        ((ctx.callbackQuery as any).message?.text ?? '') + `\n\n✅ Approved by ${ctx.from?.first_name ?? adminTelegramId}.`,
      );
    } catch {
      // editMessageText fails if the message is too old or unchanged; not fatal.
    }

    // DM the user
    const userRow = await queryOne<{ telegram_id: number }>(
      'SELECT telegram_id FROM users WHERE id = $1',
      [row.user_id]
    );
    if (userRow) {
      try {
        await ctx.telegram.sendMessage(
          userRow.telegram_id,
          "Your appeal was approved. You're unbanned. Welcome back."
        );
      } catch (err) {
        logger.warn(`[appealApprove] Could not DM user ${userRow.telegram_id}`, err);
      }
    }

    await ctx.answerCbQuery('Appeal approved.');
  } catch (err: any) {
    logger.error('[appealApprove] Failed', err);
    await ctx.answerCbQuery(err?.message ?? 'Approval failed.');
  }
}
```

- [ ] **Step 2: Register**

Edit `src/bot/handlers/callbacks/index.ts`:

```typescript
import { handleAppealApprove } from './appeal/approveCallback';

// inside callback registration:
bot.action(/^appeal:approve:\d+$/, handleAppealApprove);
```

- [ ] **Step 3: Lint, build, commit**

```bash
npm run lint && npm run build:backend
git add src/bot/handlers/callbacks/appeal/approveCallback.ts src/bot/handlers/callbacks/index.ts
git commit -m "feat(appeals): add approve callback handler"
```

---

### Task 6: Reject callback + text-input session

**Files:**
- Create: `src/bot/handlers/callbacks/appeal/rejectCallback.ts`
- Create: `src/bot/handlers/textInput/appealRejectTextInput.ts`
- Modify: `src/bot/handlers/callbacks/index.ts`
- Modify: `src/bot/handlers/textInput/index.ts` (or wherever text-input sessions are dispatched)

- [ ] **Step 1: Implement reject callback**

The reject button starts a text-input session keyed by admin's Telegram ID and the appeal ID. We use the existing pattern in `moderationTextHandler` / `settingsTextHandler` — likely a `Map<number, { type, payload }>` of pending sessions.

Create `src/bot/handlers/callbacks/appeal/rejectCallback.ts`:

```typescript
import type { BotContext } from '../../../../types/context';
import { startAppealRejectSession } from '../../textInput/appealRejectTextInput';

export async function handleAppealReject(ctx: BotContext): Promise<void> {
  const data = (ctx.callbackQuery as any)?.data ?? '';
  const match = data.match(/^appeal:reject:(\d+)$/);
  if (!match) return;
  const appealId = parseInt(match[1], 10);
  const adminTelegramId = ctx.from?.id;
  if (!adminTelegramId) return;

  startAppealRejectSession(adminTelegramId, appealId);
  await ctx.answerCbQuery();
  await ctx.reply(
    `Reply with the rejection reason for appeal #${appealId} (max 500 chars).`,
    { reply_markup: { force_reply: true, selective: true } as any }
  );
}
```

- [ ] **Step 2: Implement the text-input session**

Create `src/bot/handlers/textInput/appealRejectTextInput.ts`:

```typescript
import type { BotContext } from '../../../types/context';
import * as appealService from '../../services/appealService';
import { queryOne } from '../../../db';
import { logger } from '../../../utils/logger';

interface PendingReject {
  appealId: number;
  startedAt: number;
}

const sessions: Map<number, PendingReject> = new Map();
const SESSION_TTL_MS = 5 * 60 * 1000;

export function startAppealRejectSession(adminTelegramId: number, appealId: number): void {
  sessions.set(adminTelegramId, { appealId, startedAt: Date.now() });
}

export function hasPendingAppealRejectSession(adminTelegramId: number): boolean {
  const s = sessions.get(adminTelegramId);
  if (!s) return false;
  if (Date.now() - s.startedAt > SESSION_TTL_MS) {
    sessions.delete(adminTelegramId);
    return false;
  }
  return true;
}

export async function handleAppealRejectInput(ctx: BotContext): Promise<boolean> {
  const adminTelegramId = ctx.from?.id;
  if (!adminTelegramId) return false;
  const session = sessions.get(adminTelegramId);
  if (!session) return false;
  if (Date.now() - session.startedAt > SESSION_TTL_MS) {
    sessions.delete(adminTelegramId);
    await ctx.reply('Rejection input timed out. Click Reject again to retry.');
    return true;
  }

  const text = ((ctx.message as any)?.text ?? '').trim();
  if (text.length === 0) {
    await ctx.reply('Reason cannot be empty. Try again.');
    return true;
  }
  if (text.length > 500) {
    await ctx.reply(`Reason too long (${text.length}/500 chars). Try again.`);
    return true;
  }

  sessions.delete(adminTelegramId);

  try {
    const row = await appealService.reject(session.appealId, adminTelegramId, text);
    await ctx.reply(`Appeal #${session.appealId} rejected.`);

    const userRow = await queryOne<{ telegram_id: number }>(
      'SELECT telegram_id FROM users WHERE id = $1',
      [row.user_id]
    );
    if (userRow) {
      try {
        await ctx.telegram.sendMessage(
          userRow.telegram_id,
          `Your appeal was rejected: ${text}`
        );
      } catch (err) {
        logger.warn(`[appealReject] Could not DM user ${userRow.telegram_id}`, err);
      }
    }
  } catch (err: any) {
    logger.error('[appealReject] Failed', err);
    await ctx.reply(err?.message ?? 'Rejection failed.');
  }
  return true;
}
```

- [ ] **Step 3: Register the callback**

Edit `src/bot/handlers/callbacks/index.ts`:

```typescript
import { handleAppealReject } from './appeal/rejectCallback';

// inside callback registration:
bot.action(/^appeal:reject:\d+$/, handleAppealReject);
```

- [ ] **Step 4: Wire the text-input dispatcher**

Find the text-input dispatcher (likely in `src/bot/index.ts` or `src/bot/setup.ts` — search for `moderationTextHandler` or `settingsTextHandler`). Add `appealRejectTextInput` to the chain. Sketch:

```typescript
import { hasPendingAppealRejectSession, handleAppealRejectInput } from './handlers/textInput/appealRejectTextInput';

// In the text-input middleware chain (BEFORE relay), after settings/moderation:
bot.use(async (ctx, next) => {
  if (!ctx.from?.id) return next();
  if (hasPendingAppealRejectSession(ctx.from.id)) {
    const handled = await handleAppealRejectInput(ctx);
    if (handled) return;
  }
  return next();
});
```

Match the exact pattern used by other text-input handlers — there's typically an existing dispatcher function rather than ad-hoc `bot.use()` in setup. Inspect and integrate accordingly.

- [ ] **Step 5: Manual smoke test**

With a perm-banned dev user: send `/appeal test`. Click Reject in admin group. Bot prompts for reason. Reply with reason. Confirm:
- Appeal status updates to rejected.
- Banned user receives DM with the reason.
- Admin sees confirmation.

- [ ] **Step 6: Lint, build, commit**

```bash
npm run lint && npm run build:backend
git add src/bot/handlers/callbacks/appeal/rejectCallback.ts src/bot/handlers/textInput/appealRejectTextInput.ts src/bot/handlers/callbacks/index.ts src/bot/setup.ts
git commit -m "feat(appeals): add reject callback + text-input session for rejection reason"
```

---

### Task 7: API routes for dashboard

**Files:**
- Create: `src/api/routes/appealsRoutes.ts`
- Modify: `src/api/index.ts` (or wherever routes mount)

- [ ] **Step 1: Implement routes**

Create `src/api/routes/appealsRoutes.ts`:

```typescript
import { Router } from 'express';
import * as appealService from '../../bot/services/appealService';
import { requireAdmin } from '../middleware/authMiddleware'; // existing pattern; adjust import

export const appealsRouter = Router();

appealsRouter.get('/', requireAdmin, async (req, res) => {
  const status = (req.query.status as string) ?? 'pending';
  if (status === 'pending') {
    const rows = await appealService.listPending();
    res.json(rows);
    return;
  }
  if (status === 'decided') {
    const limit = parseInt(String(req.query.limit ?? 50), 10);
    const offset = parseInt(String(req.query.offset ?? 0), 10);
    const rows = await appealService.listDecided({ limit, offset });
    res.json(rows);
    return;
  }
  res.status(400).json({ error: 'invalid status' });
});

appealsRouter.post('/:id/approve', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const adminTgId = (req as any).adminTelegramId; // set by requireAdmin middleware
  try {
    const row = await appealService.approve(id, adminTgId);
    // TODO(plan-followup): emit socket event so the bot can DM the user from a single source
    res.json(row);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

appealsRouter.post('/:id/reject', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const adminTgId = (req as any).adminTelegramId;
  const reason = String(req.body?.reason ?? '').trim();
  if (!reason || reason.length > 500) {
    res.status(400).json({ error: 'reason required, max 500 chars' });
    return;
  }
  try {
    const row = await appealService.reject(id, adminTgId, reason);
    res.json(row);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});
```

Note on the admin-action DM-to-user: when an admin acts via dashboard, the bot process must DM the banned user. The simplest pattern: have the bot subscribe to a socket-event-or-DB-poll on appeal status changes and DM accordingly. For Phase 4 v1, **do NOT add socket plumbing** — instead, the dashboard's reject/approve handler also calls a bot-API endpoint that triggers the DM. Inspect the existing `dashboard ↔ bot` IPC pattern (likely an `internalApiRouter` proxied through `proxyRoutes.ts`) and adapt: when approve/reject completes server-side, post a small `{ userId, message }` to the bot's existing DM endpoint.

If no such endpoint exists, the simplest fallback: after approve/reject in the API route, call `bot.telegram.sendMessage` directly (the Express server runs in the same Node process as the bot, so the Telegraf instance is accessible via a singleton import from `src/bot/index.ts`). Recommended path.

Update `appealsRoutes.ts` accordingly:

```typescript
import { getBotInstance } from '../../bot'; // returns the singleton Telegraf instance
import { queryOne } from '../../db';

async function dmUserAfterDecision(userId: number, message: string) {
  const userRow = await queryOne<{ telegram_id: number }>(
    'SELECT telegram_id FROM users WHERE id = $1', [userId]
  );
  if (!userRow) return;
  try {
    const bot = getBotInstance();
    await bot.telegram.sendMessage(userRow.telegram_id, message);
  } catch (err) {
    // ignore — user may have blocked the bot
  }
}

// inside approve handler, after row = await appealService.approve(...):
await dmUserAfterDecision(row.user_id, "Your appeal was approved. You're unbanned. Welcome back.");

// inside reject handler:
await dmUserAfterDecision(row.user_id, `Your appeal was rejected: ${reason}`);
```

If `getBotInstance()` doesn't exist in your codebase, add it as a small accessor: in `src/bot/index.ts`, export the `bot` instance. (Inspect first; many setups already do this.)

- [ ] **Step 2: Mount the router**

Edit `src/api/index.ts`. Add:

```typescript
import { appealsRouter } from './routes/appealsRoutes';

app.use('/api/appeals', appealsRouter);
```

- [ ] **Step 3: Smoke test**

With the bot running and a pending appeal in the DB, run:
```bash
curl -H "Authorization: Bearer $DASHBOARD_API_KEY" http://localhost:3000/api/appeals?status=pending
```
Expected: JSON array containing your pending appeal.

- [ ] **Step 4: Commit**

```bash
git add src/api/routes/appealsRoutes.ts src/api/index.ts src/bot/index.ts
git commit -m "feat(appeals): add API routes and bot-instance singleton accessor"
```

---

### Task 8: Dashboard `AppealsPage`

**Files:**
- Create: `dashboard/src/pages/AppealsPage.tsx`
- Create: `dashboard/src/api/appealsClient.ts`
- Modify: `dashboard/src/App.tsx` (or routing config)
- Modify: `dashboard/src/utils/settingsMeta.ts` (add labels for appeal settings)

- [ ] **Step 1: Implement the API client**

Create `dashboard/src/api/appealsClient.ts`:

```typescript
import { apiFetch } from './apiClient'; // existing helper

export interface Appeal {
  id: number;
  user_id: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  decision_reason: string | null;
  decided_by: number | null;
  created_at: string;
  decided_at: string | null;
}

export async function listAppeals(status: 'pending' | 'decided'): Promise<Appeal[]> {
  return apiFetch(`/api/appeals?status=${status}`);
}

export async function approveAppeal(id: number): Promise<Appeal> {
  return apiFetch(`/api/appeals/${id}/approve`, { method: 'POST' });
}

export async function rejectAppeal(id: number, reason: string): Promise<Appeal> {
  return apiFetch(`/api/appeals/${id}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
}
```

- [ ] **Step 2: Implement the page**

Create `dashboard/src/pages/AppealsPage.tsx`:

```tsx
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Appeal, listAppeals, approveAppeal, rejectAppeal } from '../api/appealsClient';

export function AppealsPage() {
  const [tab, setTab] = useState<'pending' | 'decided'>('pending');
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const qc = useQueryClient();

  const { data: appeals = [], isLoading } = useQuery({
    queryKey: ['appeals', tab],
    queryFn: () => listAppeals(tab),
  });

  const approveMut = useMutation({
    mutationFn: (id: number) => approveAppeal(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['appeals'] }),
  });

  const rejectMut = useMutation({
    mutationFn: (params: { id: number; reason: string }) => rejectAppeal(params.id, params.reason),
    onSuccess: () => {
      setRejectingId(null);
      setRejectReason('');
      qc.invalidateQueries({ queryKey: ['appeals'] });
    },
  });

  return (
    <div className="p-6 max-w-4xl">
      <h1 className="text-2xl font-semibold mb-4">Ban appeals</h1>
      <div className="flex gap-2 border-b mb-4">
        <TabButton active={tab === 'pending'} onClick={() => setTab('pending')}>Pending</TabButton>
        <TabButton active={tab === 'decided'} onClick={() => setTab('decided')}>Decided</TabButton>
      </div>

      {isLoading && <p>Loading…</p>}
      {!isLoading && appeals.length === 0 && <p className="text-gray-500">No {tab} appeals.</p>}

      <ul className="space-y-3">
        {appeals.map((a) => (
          <li key={a.id} className="rounded border border-gray-200 dark:border-gray-700 p-4">
            <div className="flex justify-between items-start gap-4">
              <div className="flex-1">
                <p className="text-xs text-gray-500">Appeal #{a.id} — user_id {a.user_id} — {new Date(a.created_at).toLocaleString()}</p>
                <p className="mt-2 whitespace-pre-wrap">{a.reason}</p>
                {a.status !== 'pending' && (
                  <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
                    {a.status === 'approved' ? '✅ Approved' : '❌ Rejected'} by tg:{a.decided_by}
                    {a.decided_at && ` on ${new Date(a.decided_at).toLocaleString()}`}
                    {a.decision_reason && <><br/>Reason: {a.decision_reason}</>}
                  </p>
                )}
              </div>
              {a.status === 'pending' && (
                <div className="flex gap-2">
                  <button
                    onClick={() => approveMut.mutate(a.id)}
                    disabled={approveMut.isPending}
                    className="px-3 py-1 bg-green-600 text-white rounded text-sm"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => setRejectingId(a.id)}
                    className="px-3 py-1 bg-red-600 text-white rounded text-sm"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
            {rejectingId === a.id && (
              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  maxLength={500}
                  placeholder="Rejection reason (required, max 500 chars)"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  className="flex-1 rounded border-gray-300 dark:border-gray-600 dark:bg-gray-800 px-3 py-1 text-sm"
                />
                <button
                  onClick={() => rejectMut.mutate({ id: a.id, reason: rejectReason })}
                  disabled={!rejectReason.trim() || rejectMut.isPending}
                  className="px-3 py-1 bg-red-600 text-white rounded text-sm disabled:opacity-50"
                >
                  Confirm reject
                </button>
                <button onClick={() => { setRejectingId(null); setRejectReason(''); }} className="px-3 py-1 text-sm">Cancel</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 text-sm border-b-2 ${active ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600'}`}
    >
      {children}
    </button>
  );
}
```

- [ ] **Step 3: Register the route**

Edit `dashboard/src/App.tsx` (or routing config). Add:

```tsx
import { AppealsPage } from './pages/AppealsPage';

// inside the routing config:
<Route path="/appeals" element={<AppealsPage />} />
```

Also add a navigation link wherever the dashboard's main nav lives (under "Lobby behavior").

- [ ] **Step 4: Update settings metadata**

Edit `dashboard/src/utils/settingsMeta.ts`:

```typescript
appeal_enabled:        { label: 'Appeals enabled',          description: 'Allow permanently-banned users to use /appeal.' },
appeal_cooldown_hours: { label: 'Appeal cooldown (hours)',  description: 'Hours users must wait between rejected appeals.' },
appeals_topic_id:      { label: 'Appeals topic ID',         description: 'Forum topic in the admin group where appeals are posted.' },
```

- [ ] **Step 5: Manual verify**

Open `/appeals` in the dashboard. Submit a `/appeal` from a perm-banned dev user. Confirm:
- Pending appeal appears in the dashboard.
- Approve from dashboard → user gets DM, ban is removed.
- Reject from dashboard → user gets DM with reason.

- [ ] **Step 6: Build and commit**

```bash
cd dashboard && npm run build && cd ..
npm run lint && npm run build:backend
git add dashboard/src/pages/AppealsPage.tsx dashboard/src/api/appealsClient.ts dashboard/src/App.tsx dashboard/src/utils/settingsMeta.ts
git commit -m "feat(appeals): add AppealsPage to dashboard with approve/reject flows"
```

---

### Task 9: End-to-end verification

**Files:** none (verification only)

Setup: dev bot, a perm-banned test user, an admin in the admin group.

- [ ] **Step 1: Configure**

In `/settings`: confirm `appeal_enabled = true`, `appeal_cooldown_hours = 24`, `appeals_topic_id` set to a real topic in the admin group (or blank to use the topic root).

- [ ] **Step 2: Submit appeal (happy path)**

Test user `/appeal please reconsider`. Confirm:
- User receives "Your appeal has been submitted."
- Admin group `appeals_topic_id` shows the appeal post with two buttons.
- DB: `SELECT * FROM ban_appeals;` shows the pending row.
- Dashboard `/appeals` shows the appeal in Pending tab.

- [ ] **Step 3: Approve from admin group**

Click Approve. Confirm:
- Test user receives unban DM.
- `users.is_banned = false` for that user.
- DB: appeal status = approved.
- Admin-group post shows "Approved by …" appended.
- Dashboard moves the appeal to Decided tab.

- [ ] **Step 4: Reject from dashboard**

Re-ban the test user (`UPDATE users SET is_banned=true, ban_reason='test2' WHERE id=N`). User submits another appeal (cooldown only applies after rejection, so this works).
From dashboard: click Reject, type reason, Confirm. Confirm:
- User receives DM with reason.
- DB: appeal rejected.

- [ ] **Step 5: Cooldown enforcement**

User tries `/appeal another shot` immediately. Expected reply: "Please wait 23 more hour(s) before submitting another appeal."

- [ ] **Step 6: Edge cases**

- Non-banned user tries `/appeal`: "You don't have an active permanent ban to appeal."
- Temp-banned user tries `/appeal`: same response.
- Empty reason: usage hint.
- 600-char reason: too-long error.
- `appeal_enabled = false`: "Appeals are not available."

- [ ] **Step 7: Lint, build, tests**

```bash
npm run lint && npm run build && npm test
```
Expected: all pass.

- [ ] **Step 8: Bump version and commit**

```bash
# Edit package.json: bump minor (e.g., 3.22.0 -> 3.23.0)
git add package.json
git commit -m "chore: bump version for /appeal command (Phase 4)"
```

---

## Self-review

1. **Spec coverage:**
   - ✅ `ban_appeals` table with status enum (Task 1).
   - ✅ Settings: `appeal_enabled`, `appeal_cooldown_hours`, `appeals_topic_id` (Task 1).
   - ✅ `/appeal` command with eligibility, cooldown, length validation (Task 4).
   - ✅ `/appeal` bypass in `checkBannedMiddleware` for perm-banned only (Task 3).
   - ✅ Admin-group post with Approve/Reject inline buttons in dedicated topic (Task 4).
   - ✅ Approve auto-unbans + DMs user (Task 5, Task 7).
   - ✅ Reject prompts admin for reason + DMs user (Task 6, Task 7).
   - ✅ Dashboard `AppealsPage` with Pending/Decided tabs (Task 8).
   - ✅ Both surfaces converge on the same backend service (Task 7).

2. **Placeholders:** No code "TBD"s. The "TODO(plan-followup)" in Task 7 was intentionally retained, then resolved in the same task. If you spot the comment in code, remove it before merging.

3. **Type consistency:** `AppealRow` interface used consistently in service, routes, and `Appeal` (frontend mirror). Status enum values match between SQL and TS.

4. **Out of scope:**
   - Real-time socket events for appeals (use TanStack Query `invalidateQueries` after mutations instead).
   - Appeal history per-user view inside `UserDetailPage` (could be a follow-up).
   - Auto-mute or rate limit on `/appeal` spam beyond the per-user cooldown.
