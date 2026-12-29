# Repoint Bot Token (paste-token identity change) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an admin deliberately repoint a managed-bot record to a different existing Telegram bot by pasting that bot's token, behind a confirm-on-mismatch guardrail.

**Architecture:** The dashboard's `manual` (paste-token) replace flow currently hard-blocks any token whose `getMe` username differs from the stored one. We relax that block behind an explicit `allowIdentityChange` flag: the server returns a structured `username_mismatch` 400 (default), and the modal catches it to show a "Repoint anyway" confirmation that resubmits with the flag set. No new persisted fields — federation/dedup key off the stable dashboard `_id`, and the username swap rides the existing persist path.

**Tech Stack:** Express (dashboard/server, TS, ESM `.js` imports), Mongoose (`BotModel`), React + react-query + Tailwind (dashboard/src), Vitest for tests.

---

### Task 1: Extract the replace-token handler into a named export (pure refactor)

**Files:**
- Modify: `dashboard/server/routes/bots/lifecycleRoutes.ts:274-487`

- [ ] **Step 1: Replace the inline route registration with a named exported handler**

In `dashboard/server/routes/bots/lifecycleRoutes.ts`, change the current block that starts at line 274:

```typescript
router.post(
  '/:id/replace-token',
  requireAdmin,
  requireManagedBot,
  async (req: Request, res: Response) => {
    try {
      const botId = req.params.id;
```

into a standalone exported function, and register it separately. The opening becomes:

```typescript
export async function replaceBotTokenHandler(req: Request, res: Response) {
  try {
    const botId = req.params.id;
```

…and the closing of the handler (currently lines 485-487):

```typescript
    }
  },
);
```

becomes:

```typescript
  }
}

router.post('/:id/replace-token', requireAdmin, requireManagedBot, replaceBotTokenHandler);
```

Do not change any logic inside the handler body in this task — only the function wrapper and the registration line. Interior indentation may stay as-is (TypeScript doesn't care); a follow-up formatter pass is fine but not required.

- [ ] **Step 2: Verify the server still typechecks**

Run: `cd dashboard && npx tsc --noEmit`
Expected: no new errors referencing `lifecycleRoutes.ts`.

- [ ] **Step 3: Verify existing dashboard tests still pass**

Run: `cd dashboard && npx vitest run server/routes/adminGroupRoutes.test.ts`
Expected: PASS (sanity that the server test harness still loads).

- [ ] **Step 4: Commit**

```bash
git add dashboard/server/routes/bots/lifecycleRoutes.ts
git commit -m "refactor(dashboard): extract replaceBotTokenHandler for testability"
```

---

### Task 2: Server — allow repoint behind `allowIdentityChange`, with structured mismatch response

**Files:**
- Modify: `dashboard/server/routes/bots/lifecycleRoutes.ts` (inside `replaceBotTokenHandler`)
- Create: `dashboard/server/routes/bots/lifecycleRoutes.test.ts`

- [ ] **Step 1: Write the failing test**

Create `dashboard/server/routes/bots/lifecycleRoutes.test.ts`:

```typescript
/**
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../middleware/auth.js', () => ({
  requireAdmin: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../../middleware/permissions.js', () => ({
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));
vi.mock('./helpers.js', () => ({
  requireManagedBot: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../../services/botRegistry.js', () => ({
  getBotById: vi.fn(),
}));
vi.mock('../../services/lifecycleService.js', () => ({
  startBot: vi.fn(), stopBot: vi.fn(), restartBot: vi.fn(),
  getBotProcessStatus: vi.fn(), getBotLogs: vi.fn(), getBotEnvConfig: vi.fn(),
  updateBotEnvConfig: vi.fn(), runBotMigrations: vi.fn(), deleteFullBot: vi.fn(),
  deactivateBot: vi.fn(), activateBot: vi.fn(), isBotDeactivated: vi.fn(),
}));
vi.mock('../../services/auditLogService.js', () => ({ logAuditEvent: vi.fn() }));
vi.mock('../../services/botFatherService.js', () => ({
  createBotViaBotFather: vi.fn(), revokeBotToken: vi.fn(),
}));
vi.mock('../../services/encryptionService.js', () => ({
  encryptToString: vi.fn((s: string) => `enc(${s})`),
}));
vi.mock('../../services/botProfileService.js', () => ({ consumeUsernameNumber: vi.fn() }));
vi.mock('../../db/models.js', () => ({
  BotModel: { updateOne: vi.fn().mockResolvedValue({}) },
}));

const { replaceBotTokenHandler } = await import('./lifecycleRoutes');
const { getBotById } = await import('../../services/botRegistry.js');
const { updateBotEnvConfig } = await import('../../services/lifecycleService.js');
const { logAuditEvent } = await import('../../services/auditLogService.js');
const { BotModel } = await import('../../db/models.js');

function makeRes() {
  const res: any = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

const fetchMock = vi.fn();
(globalThis as any).fetch = fetchMock;

const VALID_TOKEN = '1234567890:abcdefghij1234567890abcdefghij1234';

function getMeOk(username: string, id = 555) {
  return { ok: true, json: async () => ({ ok: true, result: { id, username } }) };
}

describe('replaceBotTokenHandler — manual mode identity change', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (getBotById as any).mockResolvedValue({ name: 'Pulse', telegramBotUsername: 'PulseBoysBot' });
  });

  it('blocks a mismatched token without allowIdentityChange and returns structured fields', async () => {
    fetchMock.mockResolvedValue(getMeOk('PulseBoyBot', 999));
    const res = makeRes();
    await replaceBotTokenHandler(
      { params: { id: 'b1' }, body: { mode: 'manual', token: VALID_TOKEN, restart: false } } as any,
      res,
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'username_mismatch',
      pastedUsername: 'PulseBoyBot',
      oldUsername: 'PulseBoysBot',
      newBotId: 999,
    }));
    expect(updateBotEnvConfig).not.toHaveBeenCalled();
    expect(BotModel.updateOne).not.toHaveBeenCalled();
  });

  it('repoints when allowIdentityChange is true: persists token + new username, audits identityChanged', async () => {
    fetchMock.mockResolvedValue(getMeOk('PulseBoyBot', 999));
    const res = makeRes();
    await replaceBotTokenHandler(
      { params: { id: 'b1' }, body: { mode: 'manual', token: VALID_TOKEN, restart: false, allowIdentityChange: true },
        dashboardUser: { telegramId: 7 } } as any,
      res,
    );
    expect(updateBotEnvConfig).toHaveBeenCalledWith('b1', { BOT_TOKEN: VALID_TOKEN });
    expect(BotModel.updateOne).toHaveBeenCalledWith(
      { _id: 'b1' },
      { $set: expect.objectContaining({ telegramBotUsername: 'PulseBoyBot' }) },
    );
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ identityChanged: true }),
    }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, botUsername: 'PulseBoyBot' }));
  });

  it('matching identity persists normally with identityChanged false', async () => {
    fetchMock.mockResolvedValue(getMeOk('PulseBoysBot', 555));
    const res = makeRes();
    await replaceBotTokenHandler(
      { params: { id: 'b1' }, body: { mode: 'manual', token: VALID_TOKEN, restart: false },
        dashboardUser: { telegramId: 7 } } as any,
      res,
    );
    expect(updateBotEnvConfig).toHaveBeenCalledWith('b1', { BOT_TOKEN: VALID_TOKEN });
    expect(logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ identityChanged: false }),
    }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd dashboard && npx vitest run server/routes/bots/lifecycleRoutes.test.ts`
Expected: FAIL — the first test gets `code: 'username_mismatch'` but WITHOUT `pastedUsername`/`oldUsername`/`newBotId`; the second test FAILS because the mismatch is still blocked (no `allowIdentityChange` handling) so `updateBotEnvConfig` is never called.

- [ ] **Step 3: Add `allowIdentityChange` to the destructured body**

In `replaceBotTokenHandler`, the body destructure (currently lines ~281-289) becomes:

```typescript
      const {
        telegramAccountId,
        restart = true,
        mode = 'revoke',
        newBotName,
        newBotUsername,
        profileId,
        token: pastedToken,
        allowIdentityChange = false,
      } = req.body || {};
```

- [ ] **Step 4: Track identity change and relax the mismatch block**

Just after `const oldUsername = bot.telegramBotUsername;` (currently line ~309), add a tracking flag:

```typescript
      const oldUsername = bot.telegramBotUsername;
      let identityChanged = false;
```

Then replace the mismatch block in the `manual` branch (currently lines ~339-349):

```typescript
        const pastedUsername = String(getMeData.result?.username || '');
        if (oldUsername && pastedUsername && pastedUsername.toLowerCase() !== oldUsername.toLowerCase()) {
          res.status(400).json({
            error: `Pasted token belongs to @${pastedUsername} but this bot is @${oldUsername}. Use mode="newbot" to change identity.`,
            code: 'username_mismatch',
          });
          return;
        }
        console.log(`[Bots] replace-token mode=manual bot=${botId} username=@${pastedUsername}`);
        newToken = trimmed;
        newUsername = pastedUsername || oldUsername || '';
```

with:

```typescript
        const pastedUsername = String(getMeData.result?.username || '');
        const isMismatch = !!(oldUsername && pastedUsername && pastedUsername.toLowerCase() !== oldUsername.toLowerCase());
        if (isMismatch && !allowIdentityChange) {
          res.status(400).json({
            error: `Pasted token belongs to @${pastedUsername} but this bot is @${oldUsername}. Confirm to repoint this bot to the new identity.`,
            code: 'username_mismatch',
            pastedUsername,
            oldUsername,
            newBotId: getMeData.result?.id,
          });
          return;
        }
        if (isMismatch) {
          identityChanged = true;
          console.log(`[Bots] replace-token mode=manual REPOINT bot=${botId} @${oldUsername} -> @${pastedUsername}`);
        } else {
          console.log(`[Bots] replace-token mode=manual bot=${botId} username=@${pastedUsername}`);
        }
        newToken = trimmed;
        newUsername = pastedUsername || oldUsername || '';
```

- [ ] **Step 5: Record `identityChanged` in the audit log**

In the `logAuditEvent` call's `data` object (currently lines ~461-468), add the `identityChanged` field:

```typescript
        data: {
          botName: bot.name,
          telegramAccountId,
          mode,
          oldUsername,
          newUsername,
          restarted: !!restart,
          identityChanged,
        },
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `cd dashboard && npx vitest run server/routes/bots/lifecycleRoutes.test.ts`
Expected: PASS (all three tests).

- [ ] **Step 7: Commit**

```bash
git add dashboard/server/routes/bots/lifecycleRoutes.ts dashboard/server/routes/bots/lifecycleRoutes.test.ts
git commit -m "feat(dashboard): allow paste-token repoint behind allowIdentityChange flag"
```

---

### Task 3: Frontend API client — send `allowIdentityChange` for manual mode

**Files:**
- Modify: `dashboard/src/api/telegramAccountApi.ts:247-294`

- [ ] **Step 1: Add the field to `ReplaceTokenArgs`**

In `dashboard/src/api/telegramAccountApi.ts`, extend the interface (currently lines 247-259) so the manual-mode section gains the flag:

```typescript
export interface ReplaceTokenArgs {
  botId: string;
  /** Required for "revoke" and "newbot"; not used for "manual". */
  telegramAccountId?: string;
  restart?: boolean;
  mode?: ReplaceTokenMode;
  // newbot-mode only:
  newBotName?: string;
  newBotUsername?: string;
  profileId?: string;
  // manual-mode only:
  token?: string;
  /** manual-mode only: confirm a deliberate identity repoint to a different bot. */
  allowIdentityChange?: boolean;
}
```

- [ ] **Step 2: Include the flag in the request body**

In `replaceBotToken`, change the manual-mode block (currently lines 282-284):

```typescript
  if (args.mode === 'manual') {
    body.token = args.token;
  }
```

to:

```typescript
  if (args.mode === 'manual') {
    body.token = args.token;
    if (args.allowIdentityChange) body.allowIdentityChange = true;
  }
```

- [ ] **Step 3: Verify typecheck**

Run: `cd dashboard && npx tsc --noEmit`
Expected: no errors referencing `telegramAccountApi.ts`.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/api/telegramAccountApi.ts
git commit -m "feat(dashboard): plumb allowIdentityChange through replaceBotToken client"
```

---

### Task 4: Modal — confirm-on-mismatch repoint UI

**Files:**
- Modify: `dashboard/src/components/ReplaceTokenModal.tsx`
- Create: `dashboard/src/components/ReplaceTokenModal.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/components/ReplaceTokenModal.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ReplaceTokenModal from './ReplaceTokenModal';

vi.mock('../api/telegramAccountApi', async () => {
  const actual = await vi.importActual<any>('../api/telegramAccountApi');
  return {
    ...actual,
    listTelegramAccounts: vi.fn().mockResolvedValue([]),
    replaceBotToken: vi.fn(),
  };
});
vi.mock('../api/botProfileApi', () => ({ listBotProfiles: vi.fn().mockResolvedValue([]) }));
vi.mock('../api/botClient', () => ({
  getBots: vi.fn().mockResolvedValue({ bots: [{ id: 'b1', telegramBotUsername: 'PulseBoysBot' }] }),
}));

const { replaceBotToken } = await import('../api/telegramAccountApi');

function renderModal() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onReplaced = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <ReplaceTokenModal botId="b1" onClose={vi.fn()} onReplaced={onReplaced} />
    </QueryClientProvider>,
  );
  return { onReplaced };
}

const VALID_TOKEN = '1234567890:abcdefghij1234567890abcdefghij1234';

describe('ReplaceTokenModal — repoint confirmation', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows a repoint confirmation on username_mismatch and resubmits with allowIdentityChange', async () => {
    (replaceBotToken as any)
      .mockRejectedValueOnce({
        response: { data: { code: 'username_mismatch', pastedUsername: 'PulseBoyBot', oldUsername: 'PulseBoysBot' } },
      })
      .mockResolvedValueOnce({ success: true, botUsername: 'PulseBoyBot' });

    const { onReplaced } = renderModal();

    fireEvent.click(screen.getByRole('button', { name: /paste token/i }));
    fireEvent.change(screen.getByLabelText(/bot token/i), { target: { value: VALID_TOKEN } });
    fireEvent.click(screen.getByRole('button', { name: /^save token$/i }));

    // Confirmation panel appears naming both bots.
    const repointBtn = await screen.findByRole('button', { name: /repoint anyway/i });
    expect(screen.getByText(/PulseBoyBot/)).toBeInTheDocument();

    fireEvent.click(repointBtn);

    await waitFor(() => {
      expect(replaceBotToken).toHaveBeenLastCalledWith(
        expect.objectContaining({ mode: 'manual', allowIdentityChange: true }),
      );
    });
    await waitFor(() => expect(onReplaced).toHaveBeenCalled());
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd dashboard && npx vitest run src/components/ReplaceTokenModal.test.tsx`
Expected: FAIL — no "Repoint anyway" button exists; the mismatch is shown as a plain error string.

- [ ] **Step 3: Add repoint-confirm state**

In `dashboard/src/components/ReplaceTokenModal.tsx`, after the `error` state (line 42) add:

```typescript
  const [repointConfirm, setRepointConfirm] = useState<{ pastedUsername: string; oldUsername: string } | null>(null);
```

- [ ] **Step 4: Make the mutation accept an `allow` variable and handle the mismatch error**

Replace the `mutation` definition (currently lines 53-73) with:

```typescript
  const mutation = useMutation({
    mutationFn: (vars: { allow?: boolean } = {}) => replaceBotToken({
      botId,
      telegramAccountId: mode === 'manual' ? undefined : accountId,
      restart,
      mode,
      ...(mode === 'newbot' ? {
        newBotName: newBotName.trim(),
        newBotUsername: newBotUsername.trim(),
        profileId: profileId || undefined,
      } : {}),
      ...(mode === 'manual' ? {
        token: pastedToken.trim(),
        allowIdentityChange: vars.allow ?? false,
      } : {}),
    }),
    onSuccess: (res) => {
      if (res.success) onReplaced();
      else setError(res.error || 'Failed to replace token');
    },
    onError: (err: any) => {
      const data = err.response?.data;
      if (data?.code === 'username_mismatch') {
        setRepointConfirm({
          pastedUsername: data.pastedUsername || '',
          oldUsername: data.oldUsername || currentUsername || '',
        });
        return;
      }
      setError(data?.error || 'Failed to replace token');
    },
  });
```

- [ ] **Step 5: Reset confirm/error state when mode or token changes**

Add a mode-switch helper after `onPickProfile` (around line 80):

```typescript
  const switchMode = (m: ReplaceTokenMode) => {
    setMode(m);
    setRepointConfirm(null);
    setError(null);
  };
```

Change the three mode-toggle buttons (lines 104, 112, 120) from `onClick={() => setMode('revoke')}` / `setMode('newbot')` / `setMode('manual')` to `onClick={() => switchMode('revoke')}` / `switchMode('newbot')` / `switchMode('manual')` respectively.

Change the token input's `onChange` (line 191) from:

```tsx
                onChange={(e) => setPastedToken(e.target.value)}
```

to:

```tsx
                onChange={(e) => { setPastedToken(e.target.value); setRepointConfirm(null); }}
```

- [ ] **Step 6: Update the manual-mode helper note and add an id for the token input**

The token `<input>` (lines 188-196) needs an `id` so the test's `getByLabelText` resolves; add `id="replace-bot-token"` to the input and `htmlFor="replace-bot-token"` to its label (line 185). Then change the helper `<p>` (lines 197-199) to:

```tsx
              <p className="text-[12px] text-slate-500 mt-1">
                Verified via <code>getMe</code> before saving. A token for a different bot will ask you to confirm a repoint.
              </p>
```

- [ ] **Step 7: Render the repoint confirmation panel**

Just before the `{error && ...}` line (line 253), insert:

```tsx
          {repointConfirm && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 space-y-2">
              <p className="text-[13px] text-amber-200">
                This token belongs to <strong>@{repointConfirm.pastedUsername}</strong>, not{' '}
                <strong>@{repointConfirm.oldUsername}</strong>. Repointing changes this bot's Telegram
                identity — @{repointConfirm.oldUsername}'s lobby members won't carry over, since they
                haven't started @{repointConfirm.pastedUsername}. The bot will restart on the new token.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => setRepointConfirm(null)}
                  className="px-3 py-1.5 text-[13px] text-slate-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  onClick={() => { setRepointConfirm(null); setError(null); mutation.mutate({ allow: true }); }}
                  disabled={mutation.isPending}
                  className="px-3 py-1.5 bg-red-500 hover:bg-red-600 text-white text-[13px] rounded-lg font-medium disabled:opacity-50"
                >
                  Repoint anyway
                </button>
              </div>
            </div>
          )}
```

- [ ] **Step 8: Run the modal test to verify it passes**

Run: `cd dashboard && npx vitest run src/components/ReplaceTokenModal.test.tsx`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add dashboard/src/components/ReplaceTokenModal.tsx dashboard/src/components/ReplaceTokenModal.test.tsx
git commit -m "feat(dashboard): confirm-on-mismatch repoint UI in ReplaceTokenModal"
```

---

### Task 5: Version bump + full verification

**Files:**
- Modify: `package.json` (version)

- [ ] **Step 1: Bump the patch version**

In `package.json`, increment the patch version (e.g. `3.x.y` → `3.x.(y+1)`) per repo policy.

- [ ] **Step 2: Run the full relevant test set**

Run: `cd dashboard && npx vitest run server/routes/bots/lifecycleRoutes.test.ts src/components/ReplaceTokenModal.test.tsx`
Expected: PASS (all tests).

- [ ] **Step 3: Typecheck the whole dashboard**

Run: `cd dashboard && npx tsc --noEmit`
Expected: no new errors.

- [ ] **Step 4: Commit**

```bash
git add package.json
git commit -m "chore: bump version for bot-token repoint feature"
```

---

## Notes for the implementer

- **ESM imports:** dashboard/server uses `.js` extensions in TypeScript import specifiers — keep them. Tests mock with the same `.js` specifiers (see `adminGroupRoutes.test.ts`).
- **No lint gate:** Do not block on `npm run lint` (repo-level lint config is known-broken). Rely on `tsc --noEmit` and the vitest runs above.
- **Why no new DB field:** federation/dedup/`relayed_messages` key off the dashboard's stable `_id`, and the numeric Telegram id is never persisted — see the spec at `docs/superpowers/specs/2026-06-02-repoint-bot-token-design.md`.
- **Error-message wording:** Task 2 intentionally updates the `username_mismatch` message away from `Use mode="newbot"` (that no longer fits — repoint is now possible). The modal builds its own copy from the structured fields, so the string only affects logs/non-modal API callers.
```
