# Multi-use admin invite links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let admins mint invite links that allow N joins instead of always 1, via a new `/createinvite` bot command and an extended dashboard `POST /api/bots/:id/invitations` endpoint. The existing `/recommend` → admin-approve flow stays single-use.

**Architecture:** Add `max_uses` and `uses_count` columns to `invitations`, plus a child `invitation_uses` table that records every joiner. Rewrite `consumeInviteCode` as a transaction that increments the counter and only flips `status` to `used` when the link is fully consumed. The strike system joins through the new child table so per-joiner accountability is preserved.

**Tech Stack:** Node 20 + TypeScript, PostgreSQL via `pg`, grammY for the bot, Express + Mongoose for the dashboard, React for the dashboard UI, Jest + ts-jest for tests.

**Spec:** [`docs/superpowers/specs/2026-05-10-multi-use-admin-invites-design.md`](../specs/2026-05-10-multi-use-admin-invites-design.md)

---

## Conventions used in this plan

- All paths are relative to the repo root `/Users/sebastiankuprat/GitHub/AnonLobby/`.
- The bot codebase has **no `withTransaction`** export; the helper is named `transaction(callback, timeoutMs?)` in `src/db/transactions.ts`. Use that.
- Admin role check pattern (per `src/bot/handlers/moderation/admin/voucherCommands.ts:32-36`): `if (user.role !== "admin") { reply ❌; return; }`. There is also a permissions system, but existing admin commands use the simple role check — follow that convention.
- "Run lint" steps are intentionally omitted: per repo convention (`feedback_no_lint_gate`), `npm run lint` is broken and we rely on `tsc` + Jest. Each task ends with a TypeScript compile check via `npx tsc --noEmit -p .` before commit.
- The dashboard is a separate sub-project under `dashboard/` with its own `tsconfig.json`. Use `cd dashboard && npx tsc --noEmit` for dashboard type checks.

---

## Task 1: Database migration

**Files:**
- Create: `db/migrations/133_multi_use_invitations.sql`

- [ ] **Step 1: Write the migration file**

```sql
-- Migration 133: multi-use admin invite links
-- Created: 2026-05-10
-- Description: Adds max_uses + uses_count to invitations, plus an
--   invitation_uses child table that records every joiner. Enables
--   admin-created invite links that can be claimed by N people.

-- Add per-invitation usage limits and counter
ALTER TABLE invitations
  ADD COLUMN IF NOT EXISTS max_uses   INTEGER NOT NULL DEFAULT 1 CHECK (max_uses   >= 1),
  ADD COLUMN IF NOT EXISTS uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0);

-- Per-joiner record. The legacy invitations.used_by_user_id column is
-- preserved for back-compat and continues to point at the FIRST joiner.
CREATE TABLE IF NOT EXISTS invitation_uses (
  id              SERIAL PRIMARY KEY,
  invitation_id   INTEGER NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  used_by_user_id INTEGER NOT NULL REFERENCES users(id)       ON DELETE CASCADE,
  used_at         TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  UNIQUE (invitation_id, used_by_user_id)
);

CREATE INDEX IF NOT EXISTS idx_invitation_uses_invitation ON invitation_uses(invitation_id);
CREATE INDEX IF NOT EXISTS idx_invitation_uses_user       ON invitation_uses(used_by_user_id);
```

- [ ] **Step 2: Run the migration against the local dev database**

Run: `npm run migrate`
Expected: prints `Applied 133_multi_use_invitations.sql` (or equivalent — exact log line depends on the runner). No errors.

- [ ] **Step 3: Verify the schema**

Run:
```bash
psql "$DATABASE_URL" -c "\d invitations" | grep -E "max_uses|uses_count"
psql "$DATABASE_URL" -c "\d invitation_uses"
```
Expected: `max_uses` and `uses_count` rows in invitations; `invitation_uses` table with the four columns and the unique index.

- [ ] **Step 4: Commit**

```bash
git add db/migrations/133_multi_use_invitations.sql
git commit -m "feat(db): add max_uses + invitation_uses for multi-use invites"
```

---

## Task 2: Update TypeScript types

**Files:**
- Modify: `src/types/database.ts:519-533`

- [ ] **Step 1: Extend the `Invitation` interface and add `InvitationUse`**

Find the existing block at `src/types/database.ts:519`:

```typescript
export interface Invitation {
  id: number;
  recommender_user_id: number;
  reason: string | null;
  invite_code: string;
  status: InvitationStatus;
  reviewed_by_user_id: number | null;
  reviewed_at: Date | null;
  used_by_user_id: number | null;
  used_at: Date | null;
  admin_notification_message_id: number | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}
```

Replace with:

```typescript
export interface Invitation {
  id: number;
  recommender_user_id: number;
  reason: string | null;
  invite_code: string;
  status: InvitationStatus;
  reviewed_by_user_id: number | null;
  reviewed_at: Date | null;
  used_by_user_id: number | null;
  used_at: Date | null;
  admin_notification_message_id: number | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
  max_uses: number;
  uses_count: number;
}

export interface InvitationUse {
  id: number;
  invitation_id: number;
  used_by_user_id: number;
  used_at: Date;
}
```

- [ ] **Step 2: Verify the project compiles**

Run: `npx tsc --noEmit -p .`
Expected: clean exit (0).

- [ ] **Step 3: Commit**

```bash
git add src/types/database.ts
git commit -m "feat(types): extend Invitation with max_uses/uses_count + add InvitationUse"
```

---

## Task 3: Add `createAdminInvitation` helper to invitationService

**Files:**
- Modify: `src/bot/services/invitationService.ts` (append a new exported function near the other CRUD helpers, after `createInvitation`)

- [ ] **Step 1: Add the helper**

Append after `createInvitation` (currently ends at line ~94):

```typescript
/**
 * Admin-only direct creation. Creates an already-approved invitation with a
 * configurable usage cap. Bypasses canUserInvite (admins are minting links on
 * behalf of the lobby, not as personal recommendations) and bypasses the
 * pending-invite quota.
 *
 * Caller MUST verify the user is an admin before invoking.
 */
export async function createAdminInvitation(
  adminUserId: number,
  reason: string | null,
  maxUses: number
): Promise<{ success: boolean; invitation?: Invitation; error?: string }> {
  if (!Number.isInteger(maxUses) || maxUses < 1) {
    return { success: false, error: "max_uses must be a positive integer." };
  }

  const inviteCode = generateInviteCode();
  const expiryHours = settingsManager.getInviteLinkExpiryHours();

  try {
    const invitation = await queryOne<Invitation>(
      `INSERT INTO invitations
         (recommender_user_id, reason, invite_code, status, expires_at,
          reviewed_by_user_id, reviewed_at, max_uses)
       VALUES ($1, $2, $3, 'approved',
               NOW() + INTERVAL '1 hour' * $4,
               $1, NOW(), $5)
       RETURNING *`,
      [adminUserId, reason, inviteCode, expiryHours, maxUses]
    );

    if (!invitation) {
      return { success: false, error: "Failed to create invitation." };
    }

    logger.info("Admin invitation created", {
      invitationId: invitation.id,
      adminUserId,
      maxUses,
      inviteCode,
    });

    return { success: true, invitation };
  } catch (error: any) {
    if (error?.code === "23505") {
      logger.warn("Invite code collision, retrying", { inviteCode });
      return createAdminInvitation(adminUserId, reason, maxUses);
    }
    logger.error("Failed to create admin invitation", { error, adminUserId });
    return { success: false, error: "An error occurred creating the invitation." };
  }
}
```

- [ ] **Step 2: Verify the project compiles**

Run: `npx tsc --noEmit -p .`
Expected: clean exit.

- [ ] **Step 3: Commit**

```bash
git add src/bot/services/invitationService.ts
git commit -m "feat(invites): add createAdminInvitation helper for multi-use links"
```

---

## Task 4: Rewrite `consumeInviteCode` for multi-use

**Files:**
- Modify: `src/bot/services/invitationService.ts:188-238` (the existing `consumeInviteCode` function)
- Add: import of `transaction` helper at the top of the file

- [ ] **Step 1: Write the failing test**

Create `tests/invitationConsume.test.ts`:

```typescript
/**
 * Unit tests for consumeInviteCode (multi-use behavior).
 * Mocks the pg pool's `transaction` wrapper so each test can drive client.query
 * responses sequentially.
 */

jest.mock("../src/db", () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
  queryCount: jest.fn(),
}));

jest.mock("../src/db/transactions", () => ({
  transaction: jest.fn(),
}));

jest.mock("../src/utils/settingsManager", () => ({
  settingsManager: { getInviteLinkExpiryHours: () => 168, getMaxPendingInvites: () => 3, getInviteStrikeThreshold: () => 3 },
}));

import { consumeInviteCode } from "../src/bot/services/invitationService";
import { transaction } from "../src/db/transactions";
import { query } from "../src/db";

const mockedTransaction = transaction as jest.MockedFunction<typeof transaction>;
const mockedQuery = query as jest.MockedFunction<typeof query>;

function makeClient(responses: any[]) {
  const fn = jest.fn();
  responses.forEach((r) => fn.mockResolvedValueOnce(r));
  return { query: fn };
}

describe("consumeInviteCode (multi-use)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("first use of a max_uses=3 link leaves status approved", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 0, expires_at: new Date(Date.now() + 3600_000),
      invite_code: "abc", used_by_user_id: null, used_at: null,
    };
    const updated = { ...inv, uses_count: 1, used_by_user_id: 99, used_at: new Date() };
    const client = makeClient([
      { rows: [inv] },           // SELECT FOR UPDATE
      { rows: [] },              // dup-claim check
      { rows: [{ id: 1 }] },     // INSERT invitation_uses
      { rows: [updated] },       // UPDATE invitations RETURNING *
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));
    mockedQuery.mockResolvedValueOnce({} as any); // users UPDATE

    const result = await consumeInviteCode("abc", 99);

    expect(result.success).toBe(true);
    expect(result.invitation?.status).toBe("approved");
    expect(result.invitation?.uses_count).toBe(1);
  });

  it("final use of a max_uses=3 link flips status to used", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 2, expires_at: new Date(Date.now() + 3600_000),
      invite_code: "abc", used_by_user_id: 7, used_at: new Date(),
    };
    const updated = { ...inv, uses_count: 3, status: "used" };
    const client = makeClient([
      { rows: [inv] },
      { rows: [] },
      { rows: [{ id: 3 }] },
      { rows: [updated] },
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));
    mockedQuery.mockResolvedValueOnce({} as any);

    const result = await consumeInviteCode("abc", 200);

    expect(result.success).toBe(true);
    expect(result.invitation?.status).toBe("used");
    expect(result.invitation?.uses_count).toBe(3);
  });

  it("exhausted link is rejected", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "used",
      max_uses: 3, uses_count: 3, expires_at: new Date(Date.now() + 3600_000),
      invite_code: "abc",
    };
    const client = makeClient([{ rows: [inv] }]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await consumeInviteCode("abc", 99);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/already been used|usage limit/i);
  });

  it("same user replaying an already-claimed link is rejected idempotently", async () => {
    const inv = {
      id: 1, recommender_user_id: 10, status: "approved",
      max_uses: 3, uses_count: 1, expires_at: new Date(Date.now() + 3600_000),
      invite_code: "abc",
    };
    const client = makeClient([
      { rows: [inv] },
      { rows: [{ id: 7 }] }, // dup-claim hit
    ]);
    mockedTransaction.mockImplementationOnce(async (cb: any) => cb(client as any));

    const result = await consumeInviteCode("abc", 99);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/already used this/i);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest tests/invitationConsume.test.ts --no-coverage`
Expected: FAIL — current `consumeInviteCode` doesn't use `transaction` or check `uses_count`/`max_uses`, so behaviors won't match.

- [ ] **Step 3: Replace `consumeInviteCode`**

In `src/bot/services/invitationService.ts`, add to the imports at the top:

```typescript
import { transaction } from "../../db/transactions";
```

Replace the existing `consumeInviteCode` function (currently `src/bot/services/invitationService.ts:192-238`) with:

```typescript
/**
 * Validate and consume an invite code atomically. Supports multi-use links
 * (max_uses > 1): increments uses_count, only flips status='used' when the
 * link is fully consumed. Idempotent for the same (code, user) pair.
 */
export async function consumeInviteCode(
  code: string,
  usedByUserId: number
): Promise<{ success: boolean; invitation?: Invitation; error?: string }> {
  let outcome: { success: boolean; invitation?: Invitation; error?: string };

  try {
    outcome = await transaction(async (client) => {
      const sel = await client.query<Invitation>(
        `SELECT * FROM invitations WHERE invite_code = $1 FOR UPDATE`,
        [code]
      );
      const inv = sel.rows[0];

      if (!inv) return { success: false, error: "Invalid invite code." };
      if (inv.status === "rejected" || inv.status === "cancelled") {
        return { success: false, error: "This invite link is no longer valid." };
      }
      if (inv.status === "expired" || new Date(inv.expires_at) < new Date()) {
        return { success: false, error: "This invite link has expired." };
      }
      if (inv.uses_count >= inv.max_uses) {
        return { success: false, error: "This invite link has reached its usage limit." };
      }
      if (inv.status !== "approved") {
        return { success: false, error: "This invite link is not approved." };
      }

      // Idempotency: same user re-claiming the same link
      const dup = await client.query(
        `SELECT id FROM invitation_uses
         WHERE invitation_id = $1 AND used_by_user_id = $2`,
        [inv.id, usedByUserId]
      );
      if (dup.rows.length > 0) {
        return { success: false, error: "You have already used this invite link." };
      }

      await client.query(
        `INSERT INTO invitation_uses (invitation_id, used_by_user_id)
         VALUES ($1, $2)`,
        [inv.id, usedByUserId]
      );

      const upd = await client.query<Invitation>(
        `UPDATE invitations
            SET uses_count       = uses_count + 1,
                used_by_user_id  = COALESCE(used_by_user_id, $2),
                used_at          = COALESCE(used_at, NOW()),
                status           = CASE WHEN uses_count + 1 >= max_uses
                                        THEN 'used' ELSE status END,
                updated_at       = NOW()
          WHERE id = $1
          RETURNING *`,
        [inv.id, usedByUserId]
      );

      return { success: true, invitation: upd.rows[0] };
    });
  } catch (error: any) {
    logger.error("consumeInviteCode transaction failed", { error, code, usedByUserId });
    return { success: false, error: "An error occurred consuming the invite code." };
  }

  // Outside the txn: link the new user to the recommender (existing behavior).
  if (outcome.success && outcome.invitation) {
    await query(
      `UPDATE users SET invited_by_user_id = $2 WHERE id = $1`,
      [usedByUserId, outcome.invitation.recommender_user_id]
    );
    logger.info("Invite code consumed", {
      invitationId: outcome.invitation.id,
      inviteCode: code,
      usedByUserId,
      recommenderUserId: outcome.invitation.recommender_user_id,
      usesCount: outcome.invitation.uses_count,
      maxUses: outcome.invitation.max_uses,
      status: outcome.invitation.status,
    });
  }

  return outcome;
}
```

- [ ] **Step 4: Run the tests**

Run: `npx jest tests/invitationConsume.test.ts --no-coverage`
Expected: all 4 tests PASS.

- [ ] **Step 5: Run the full test suite to catch regressions**

Run: `npx jest --no-coverage`
Expected: PASS (or only pre-existing failures unrelated to invitations).

- [ ] **Step 6: Verify the project compiles**

Run: `npx tsc --noEmit -p .`
Expected: clean exit.

- [ ] **Step 7: Commit**

```bash
git add src/bot/services/invitationService.ts tests/invitationConsume.test.ts
git commit -m "feat(invites): support multi-use claims in consumeInviteCode"
```

---

## Task 5: Update strike lookup to join through `invitation_uses`

**Files:**
- Modify: `src/bot/services/invitationService.ts:341-349` (the `invitation` lookup inside `checkAndIssueStrike`)

- [ ] **Step 1: Write the failing test**

Append to `tests/invitationConsume.test.ts` (or create `tests/invitationStrike.test.ts` — same mock setup):

Create `tests/invitationStrike.test.ts`:

```typescript
jest.mock("../src/db", () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  queryMany: jest.fn(),
  queryCount: jest.fn(),
}));

jest.mock("../src/utils/settingsManager", () => ({
  settingsManager: {
    getInviteLinkExpiryHours: () => 168,
    getMaxPendingInvites: () => 3,
    getInviteStrikeThreshold: () => 3,
  },
}));

import { checkAndIssueStrike } from "../src/bot/services/invitationService";
import { queryOne, queryCount, query } from "../src/db";

const mockedQueryOne = queryOne as jest.MockedFunction<typeof queryOne>;
const mockedQueryCount = queryCount as jest.MockedFunction<typeof queryCount>;
const mockedQuery = query as jest.MockedFunction<typeof query>;

describe("checkAndIssueStrike (multi-use)", () => {
  beforeEach(() => jest.clearAllMocks());

  it("issues a strike for joiner #2 of a multi-use link", async () => {
    // 1) Look up invited user's inviter
    mockedQueryOne.mockResolvedValueOnce({ invited_by_user_id: 10 } as any);
    // 2) Find invitation joining inviter+invited via invitation_uses
    mockedQueryOne.mockResolvedValueOnce({
      id: 7, recommender_user_id: 10, max_uses: 5, uses_count: 2, status: "approved",
    } as any);
    // 3) Insert strike
    mockedQueryOne.mockResolvedValueOnce({
      id: 1, inviter_user_id: 10, invited_user_id: 99, warning_id: 50, invitation_id: 7,
    } as any);
    // 4) Strike count
    mockedQueryCount.mockResolvedValueOnce(1);

    const result = await checkAndIssueStrike(99, 50, 2);
    expect(result.strikeIssued).toBe(true);
    expect(result.inviterUserId).toBe(10);

    // The 2nd queryOne is the one we changed — it must reference invitation_uses
    const sql = mockedQueryOne.mock.calls[1][0] as string;
    expect(sql).toMatch(/invitation_uses/);
  });
});
```

- [ ] **Step 2: Run the test to see the SQL-shape assertion fail**

Run: `npx jest tests/invitationStrike.test.ts --no-coverage`
Expected: FAIL on the `expect(sql).toMatch(/invitation_uses/)` assertion (current SQL queries `invitations.used_by_user_id` directly).

- [ ] **Step 3: Replace the lookup query**

In `src/bot/services/invitationService.ts`, find the block at line ~342:

```typescript
  // Find the invitation that links these users
  const invitation = await queryOne<Invitation>(
    `SELECT * FROM invitations
     WHERE recommender_user_id = $1
       AND used_by_user_id = $2
       AND status = 'used'
     LIMIT 1`,
    [inviterUserId, warnedUserId]
  );
```

Replace with:

```typescript
  // Find the invitation that links these users. Joins through invitation_uses
  // so multi-use links match every joiner, not just the first.
  const invitation = await queryOne<Invitation>(
    `SELECT i.*
       FROM invitations i
       JOIN invitation_uses u ON u.invitation_id = i.id
      WHERE i.recommender_user_id = $1
        AND u.used_by_user_id    = $2
      LIMIT 1`,
    [inviterUserId, warnedUserId]
  );
```

- [ ] **Step 4: Run the tests**

Run: `npx jest tests/invitationStrike.test.ts --no-coverage`
Expected: PASS.

- [ ] **Step 5: Verify the project compiles**

Run: `npx tsc --noEmit -p .`
Expected: clean exit.

- [ ] **Step 6: Commit**

```bash
git add src/bot/services/invitationService.ts tests/invitationStrike.test.ts
git commit -m "feat(invites): join through invitation_uses for strike lookup"
```

---

## Task 6: New bot command `/createinvite`

**Files:**
- Create: `src/bot/handlers/moderation/admin/createInviteCommand.ts`
- Modify: `src/bot/handlers/moderation/admin/index.ts` (register the new handler)

- [ ] **Step 1: Write the handler**

Create `src/bot/handlers/moderation/admin/createInviteCommand.ts`:

```typescript
import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { createAdminInvitation } from "../../../services/invitationService";
import { logger } from "../../../../utils/logger";

export const createInviteCommandHandler = new Composer<BotContext>();

/**
 * /createinvite [count] [reason...]
 *
 * Admin-only. Creates an already-approved invite link with a configurable
 * usage cap. Defaults: count=1, reason=null. Bypasses the recommender
 * review queue and the per-user pending-invite quota.
 */
createInviteCommandHandler.command("createinvite", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  const tail = (ctx.message?.text ?? "").split(/\s+/).slice(1);
  let count = 1;
  let reasonParts = tail;

  if (tail.length > 0) {
    const maybe = parseInt(tail[0], 10);
    if (!Number.isNaN(maybe) && String(maybe) === tail[0]) {
      count = maybe;
      reasonParts = tail.slice(1);
    }
  }

  if (!Number.isInteger(count) || count < 1) {
    await ctx.reply(
      "❌ <b>Invalid count</b>\n\n" +
        "<b>Usage:</b> <code>/createinvite [count] [reason]</code>\n" +
        "<b>Examples:</b>\n" +
        "<code>/createinvite</code> — single-use\n" +
        "<code>/createinvite 5</code> — five uses\n" +
        "<code>/createinvite 3 Discord raid night</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const reason = reasonParts.join(" ").trim() || null;

  const result = await createAdminInvitation(user.id, reason, count);
  if (!result.success || !result.invitation) {
    await ctx.reply(`❌ ${result.error ?? "Failed to create invitation."}`);
    return;
  }

  let link = `(Code: ${result.invitation.invite_code})`;
  try {
    const me = await ctx.api.getMe();
    link = `https://t.me/${me.username}?start=invite_${result.invitation.invite_code}`;
  } catch (error) {
    logger.error("Failed to get bot username for invite link", { error });
  }

  const expires = new Date(result.invitation.expires_at).toLocaleString();
  const usesCopy =
    count === 1
      ? "⚠️ This link can only be used once."
      : `⚠️ This link can be used by up to ${count} people.`;

  await ctx.reply(
    `🎟 <b>Invite link created</b>\n\n` +
      `📎 <b>Link:</b>\n${link}\n\n` +
      `⏳ Expires: ${expires}\n` +
      `${usesCopy}`,
    { parse_mode: "HTML" }
  );
});
```

- [ ] **Step 2: Register the handler**

In `src/bot/handlers/moderation/admin/index.ts`, after the existing imports add:

```typescript
import { createInviteCommandHandler } from "./createInviteCommand";
```

After the existing `adminCommandsHandler.use(invitesCommandHandler);` line (~line 29), add:

```typescript
adminCommandsHandler.use(createInviteCommandHandler);
```

- [ ] **Step 3: Verify the project compiles**

Run: `npx tsc --noEmit -p .`
Expected: clean exit.

- [ ] **Step 4: Commit**

```bash
git add src/bot/handlers/moderation/admin/createInviteCommand.ts src/bot/handlers/moderation/admin/index.ts
git commit -m "feat(bot): add /createinvite admin command for multi-use links"
```

---

## Task 7: Extend dashboard `POST /:id/invitations`

**Files:**
- Modify: `dashboard/server/routes/bots/invitationRoutes.ts:211-260`

- [ ] **Step 1: Add `max_uses` parsing and INSERT column**

Find the route handler at `dashboard/server/routes/bots/invitationRoutes.ts:211`:

```typescript
router.post('/:id/invitations', requireAuth, requirePermission('moderation.actions'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : null;
  const expiryHours = Math.max(1, Math.min(8760, Number(req.body?.expiry_hours) || 168));
```

Replace with (note the new `maxUses` lines plus the explicit 400 on bad input):

```typescript
router.post('/:id/invitations', requireAuth, requirePermission('moderation.actions'), async (req: Request, res: Response) => {
  const botId = req.params.id;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : null;
  const expiryHours = Math.max(1, Math.min(8760, Number(req.body?.expiry_hours) || 168));

  // max_uses: positive integer, default 1, no upper cap (admin-trusted endpoint).
  const rawMaxUses = req.body?.max_uses;
  const maxUses =
    rawMaxUses === undefined || rawMaxUses === null || rawMaxUses === ''
      ? 1
      : Number(rawMaxUses);
  if (!Number.isInteger(maxUses) || maxUses < 1) {
    res.status(400).json({ error: 'invalid_max_uses' });
    return;
  }
```

Then update the INSERT statement (currently lines ~238-248):

```typescript
    const code = generateInviteCode();
    const inserted = await pool.query(
      `INSERT INTO invitations
         (recommender_user_id, reason, invite_code, status, expires_at,
          reviewed_by_user_id, reviewed_at, max_uses)
       VALUES ($1, $2, $3, 'approved',
               NOW() + (INTERVAL '1 hour' * $4),
               $1, NOW(), $5)
       RETURNING *`,
      [adminUserId, reason, code, expiryHours, maxUses]
    );
```

- [ ] **Step 2: Verify the dashboard compiles**

Run: `cd dashboard && npx tsc --noEmit && cd ..`
Expected: clean exit.

- [ ] **Step 3: Smoke-test by hand (optional but encouraged)**

Run the dashboard locally per `dashboard/README.md`. POST with curl:

```bash
curl -X POST 'http://localhost:<port>/api/bots/<botId>/invitations' \
  -H 'Content-Type: application/json' \
  -H 'Cookie: <auth cookie>' \
  -d '{"max_uses": 5, "reason": "test"}'
```

Expected: 201 with `invitation.max_uses === 5`. Repeat with `"max_uses": 0` → 400 `invalid_max_uses`.

- [ ] **Step 4: Commit**

```bash
git add dashboard/server/routes/bots/invitationRoutes.ts
git commit -m "feat(dashboard): accept max_uses in POST /api/bots/:id/invitations"
```

---

## Task 8: Dashboard UI — "Allowed uses" input + list-view counter

**Files:**
- Modify: `dashboard/src/api/botClient.ts:511-560` (extend type + create signature)
- Modify: `dashboard/src/pages/InvitationsPage.tsx:40-145` (state, body, modal) and `:230-260` (table cell)

- [ ] **Step 1: Extend the `DashboardInvitation` type and the `createDirectInvitation` signature**

In `dashboard/src/api/botClient.ts`, find the `DashboardInvitation` interface at line 511 and add `max_uses` and `uses_count`:

```typescript
export interface DashboardInvitation {
  id: number;
  recommender_user_id: number;
  recommender_alias: string | null;
  recommender_reputation: number | null;
  reason: string | null;
  invite_code: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'used' | 'expired' | 'cancelled';
  used_by_user_id: number | null;
  used_by_alias: string | null;
  used_at: string | null;
  expires_at: string;
  created_at: string;
  reviewed_by_user_id: number | null;
  reviewed_at: string | null;
  max_uses: number;
  uses_count: number;
}
```

Update `createDirectInvitation` (line 554) to accept `max_uses`:

```typescript
export async function createDirectInvitation(
  botId: string,
  body: { reason?: string; expiry_hours?: number; max_uses?: number }
): Promise<{ invitation: DashboardInvitation; link: string }> {
  const { data } = await api.post(`/bots/${botId}/invitations`, body);
  return data;
}
```

- [ ] **Step 2: Add "Allowed uses" state and input to `InvitationsPage.tsx`**

In `dashboard/src/pages/InvitationsPage.tsx`, near the existing modal state (line ~40):

```typescript
  const [createMaxUses, setCreateMaxUses] = useState<number>(1);
```

Update `onCreate` (line ~123):

```typescript
  async function onCreate() {
    if (!botId) return;
    setCreateLoading(true);
    try {
      const res = await createDirectInvitation(botId, {
        reason: createReason.trim() || undefined,
        expiry_hours: createExpiryHours,
        max_uses: createMaxUses,
      });
      setCreatedLink(res.link);
      showToast('Direct invite created');
      load();
    } catch {
      showToast('Failed to create invitation');
    } finally {
      setCreateLoading(false);
    }
  }
```

Update `onCloseCreate` (line ~141) to reset the new field:

```typescript
  function onCloseCreate() {
    setCreateOpen(false);
    setCreatedLink(null);
    setCreateReason('');
    setCreateExpiryHours(168);
    setCreateMaxUses(1);
  }
```

In the modal body (line ~339), insert a new `<Input>` immediately AFTER the existing "Expiry (hours)" input and BEFORE the action row:

```tsx
            <Input
              label="Allowed uses"
              type="number"
              min={1}
              value={createMaxUses}
              onChange={(e) => setCreateMaxUses(Math.max(1, parseInt(e.target.value) || 1))}
            />
```

- [ ] **Step 3: Show `uses_count / max_uses` in the table when `max_uses > 1`**

In `dashboard/src/pages/InvitationsPage.tsx`, find the status cell (line ~252):

```tsx
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge variant={STATUS_BADGE_VARIANT[r.status] ?? 'neutral'} dot>
                        {r.status.replaceAll('_', ' ')}
                      </Badge>
                    </td>
```

Replace with:

```tsx
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <Badge variant={STATUS_BADGE_VARIANT[r.status] ?? 'neutral'} dot>
                          {r.status.replaceAll('_', ' ')}
                        </Badge>
                        {r.max_uses > 1 && (
                          <span className="text-[11px] text-slate-400 font-mono">
                            {r.uses_count}/{r.max_uses}
                          </span>
                        )}
                      </div>
                    </td>
```

- [ ] **Step 4: Verify the dashboard compiles**

Run: `cd dashboard && npx tsc --noEmit && cd ..`
Expected: clean exit.

- [ ] **Step 5: Smoke-test in the browser**

Start the dashboard dev server per `dashboard/README.md`. Open the Invitations page for a bot, click "+ Create Direct Invite", confirm the new "Allowed uses" field appears with default `1`, set it to `3`, submit. The created row should show `0/3` next to the status badge.

- [ ] **Step 6: Commit**

```bash
git add dashboard/src/api/botClient.ts dashboard/src/pages/InvitationsPage.tsx
git commit -m "feat(dashboard): expose max_uses in create modal + list view"
```

---

## Task 9: Bump version

**Files:**
- Modify: `package.json` (version field)

- [ ] **Step 1: Bump the minor version**

The current version is `3.25.0`. This is a backwards-compatible feature addition → bump to `3.26.0`.

In `package.json`, change `"version": "3.25.0"` to `"version": "3.26.0"`.

- [ ] **Step 2: Verify the project compiles**

Run: `npx tsc --noEmit -p .`
Expected: clean exit.

- [ ] **Step 3: Commit**

```bash
git add package.json
git commit -m "chore: bump version to 3.26.0 for multi-use admin invites"
```

---

## Task 10: Final verification

- [ ] **Step 1: Run the full test suite**

Run: `npx jest --no-coverage`
Expected: all invite-related tests pass; pre-existing failures (if any) are unchanged from `main`.

- [ ] **Step 2: Verify both projects compile**

Run:
```bash
npx tsc --noEmit -p .
cd dashboard && npx tsc --noEmit && cd ..
```
Expected: both clean.

- [ ] **Step 3: Manual end-to-end smoke (bot path)**

Against a local bot in dev mode (`npm run dev`):

1. As an admin, send `/createinvite 3 smoke test` in the bot DM.
2. Confirm the bot replies with the deep link and "up to 3 people".
3. From three different test Telegram accounts, click the link and complete onboarding.
4. After joiner #2 joins, query `SELECT id, status, uses_count, max_uses FROM invitations ORDER BY id DESC LIMIT 1;` — expect `status='approved'`, `uses_count=2`.
5. After joiner #3 joins, expect `status='used'`, `uses_count=3`.
6. From a fourth test account, click the link → bot replies with "usage limit" error and the user is not onboarded.

- [ ] **Step 4: Manual end-to-end smoke (dashboard path)**

In the dashboard, create a direct invite with `max_uses=2`. Confirm the modal accepts the value, the row shows `0/2`, and the link works for two distinct test accounts. After the second use, the row updates to `2/2 · used`.

- [ ] **Step 5: No commit needed**

All work has already been committed. If the final verification surfaces issues, fix them and create new commits — do NOT amend prior commits.

---

## Spec coverage check (self-review notes)

- DB migration → Task 1 ✓
- Types → Task 2 ✓
- `consumeInviteCode` rewrite + idempotency + exhausted error → Task 4 ✓
- Strike lookup through `invitation_uses` → Task 5 ✓
- New `/createinvite` admin command + `createAdminInvitation` helper → Tasks 3 + 6 ✓
- Dashboard `POST /:id/invitations` accepts `max_uses` (with 400 on bad input) → Task 7 ✓
- Dashboard UI: "Allowed uses" input + `uses_count/max_uses` in list → Task 8 ✓
- Conditional copy (`max_uses === 1` vs `> 1`) — implemented in Task 6's bot reply ✓
- Version bump per repo convention → Task 9 ✓
- Test plan items: consume first/last/exhausted/dup → Task 4; strike on joiner #2 → Task 5; dashboard route smoke → Task 7 ✓
