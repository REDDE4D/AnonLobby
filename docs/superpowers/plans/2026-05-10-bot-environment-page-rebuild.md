# BotEnvironmentPage Rebuild Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 833-line full-editor `BotEnvironmentPage.tsx` with a ~80-line read-only presence view of 9 bootstrap env vars plus a `RotateBotTokenModal` for the one mutation this page still needs.

**Architecture:** Two files change in `dashboard/src/`. No server changes — both endpoints (`GET /api/bots/:id/environment` which masks sensitive values with `***`, and `PUT /api/bots/:id/environment` for rotation) already exist. New `RotateBotTokenModal` follows the existing modal pattern (`Modal` from `components/ui`, `vi.mock` testing à la `ChangeAdminGroupModal.test.tsx`).

**Tech Stack:** React + TypeScript + @tanstack/react-query + vitest + @testing-library/react + Tailwind. Existing `Modal`, `Badge`, `Button`, `Input`, `PageHeader` primitives from `dashboard/src/components/ui`.

**Spec:** [docs/superpowers/specs/2026-05-10-bot-environment-page-rebuild-design.md](../specs/2026-05-10-bot-environment-page-rebuild-design.md)

**Branch:** `refactor/bot-environment-page` (already created off `main`).

**Working directory:** `/Users/sebastiankuprat/GitHub/AnonLobby`. All commands run from there unless noted. Dashboard tests run from `dashboard/` per the CLAUDE.md note.

---

## File Structure

| File | Status | Purpose |
|---|---|---|
| `dashboard/src/components/RotateBotTokenModal.tsx` | new | Confirmation-gated form to rotate `BOT_TOKEN`. ~120 lines. |
| `dashboard/src/components/RotateBotTokenModal.test.tsx` | new | vitest + RTL coverage of the modal. |
| `dashboard/src/pages/BotEnvironmentPage.tsx` | rewrite | Read-only presence list + Rotate button. Down from 833 lines to ~80. |
| `dashboard/src/pages/BotEnvironmentPage.test.tsx` | new | vitest + RTL coverage of the page. |
| `package.json` | modify | Version bump (whatever main is at + 1 patch). |

Files **deliberately unchanged** even though referenced:
- `dashboard/src/api/envClient.ts` — `getEnvValues` and `updateEnvValues` reused.
- `dashboard/server/routes/envRoutes.ts`, `dashboard/server/services/envManagementService.ts` — no endpoint changes.
- `dashboard/src/components/telegram/{AdminGroupValidationCard,TopicCreationModal,TopicMappingReviewModal}.tsx` — still imported by `createBot/Step2GroupsForm.tsx`.
- `dashboard/src/components/ChangeAdminGroupModal.tsx` — still imported by `settings/AdminGroupCard.tsx`.

---

## Task 1: Scaffold the RotateBotTokenModal test

**Files:**
- Create: `dashboard/src/components/RotateBotTokenModal.test.tsx`

This task writes the failing test for the disabled-button-when-empty case. We'll grow the test file across Tasks 1-5 (one behavior per task) and only build the implementation in Task 6.

- [ ] **Step 1: Create the test file with the empty-input case**

```tsx
// dashboard/src/components/RotateBotTokenModal.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RotateBotTokenModal from './RotateBotTokenModal';

vi.mock('../api/envClient', () => ({
  updateEnvValues: vi.fn(),
}));

const { updateEnvValues } = await import('../api/envClient');

const baseProps = {
  isOpen: true,
  botId: 'b1',
  onClose: vi.fn(),
  onSuccess: vi.fn(),
};

describe('RotateBotTokenModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('disables the Rotate button when the token field is empty', () => {
    render(<RotateBotTokenModal {...baseProps} />);
    const submit = screen.getByRole('button', { name: /^rotate$/i });
    expect(submit).toBeDisabled();
  });
});
```

- [ ] **Step 2: Run the test, verify it fails**

```bash
cd dashboard && npx vitest run src/components/RotateBotTokenModal.test.tsx 2>&1 | tail -15
```

Expected: FAIL — "Cannot find module './RotateBotTokenModal'" (the component doesn't exist yet). This confirms the test would catch a missing component, and we're starting from RED correctly.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/RotateBotTokenModal.test.tsx
git commit -m "test(dashboard): scaffold RotateBotTokenModal test (RED)"
```

---

## Task 2: Add the invalid-format test case

**Files:**
- Modify: `dashboard/src/components/RotateBotTokenModal.test.tsx`

- [ ] **Step 1: Append the invalid-format test inside the existing `describe` block**

Add this `it` block right after the empty-input test (before the closing `});` of the describe):

```tsx
  it('keeps Rotate disabled when the token does not match the bot-token shape', () => {
    render(<RotateBotTokenModal {...baseProps} />);
    const input = screen.getByLabelText(/new token/i);
    fireEvent.change(input, { target: { value: 'not-a-bot-token' } });
    const submit = screen.getByRole('button', { name: /^rotate$/i });
    expect(submit).toBeDisabled();
  });
```

- [ ] **Step 2: Run the test, expect FAIL (component still missing)**

```bash
cd dashboard && npx vitest run src/components/RotateBotTokenModal.test.tsx 2>&1 | tail -15
```

Expected: still failing on missing module. Same RED.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/RotateBotTokenModal.test.tsx
git commit -m "test(dashboard): cover invalid-token-format case"
```

---

## Task 3: Add the valid-token-format test case

**Files:**
- Modify: `dashboard/src/components/RotateBotTokenModal.test.tsx`

- [ ] **Step 1: Append the valid-format test**

Use a token that matches the regex `^\d+:[A-Za-z0-9_-]{30,}$`. Example: `1234567890:abcdefghij1234567890abcdefghij1234`.

```tsx
  it('enables Rotate once a syntactically valid token is entered', () => {
    render(<RotateBotTokenModal {...baseProps} />);
    const input = screen.getByLabelText(/new token/i);
    fireEvent.change(input, {
      target: { value: '1234567890:abcdefghij1234567890abcdefghij1234' },
    });
    const submit = screen.getByRole('button', { name: /^rotate$/i });
    expect(submit).not.toBeDisabled();
  });
```

- [ ] **Step 2: Run, expect FAIL**

```bash
cd dashboard && npx vitest run src/components/RotateBotTokenModal.test.tsx 2>&1 | tail -15
```

Expected: still failing on missing module.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/RotateBotTokenModal.test.tsx
git commit -m "test(dashboard): cover valid-token-format case"
```

---

## Task 4: Add the success-path test case

**Files:**
- Modify: `dashboard/src/components/RotateBotTokenModal.test.tsx`

- [ ] **Step 1: Append the success test**

```tsx
  it('calls updateEnvValues with the new token + restart=true and closes on success', async () => {
    (updateEnvValues as any).mockResolvedValue({
      success: true,
      hotReloadable: [],
      requiresRestart: ['BOT_TOKEN'],
      restarted: true,
    });

    const onClose = vi.fn();
    const onSuccess = vi.fn();
    render(<RotateBotTokenModal {...baseProps} onClose={onClose} onSuccess={onSuccess} />);

    const validToken = '1234567890:abcdefghij1234567890abcdefghij1234';
    fireEvent.change(screen.getByLabelText(/new token/i), { target: { value: validToken } });
    fireEvent.click(screen.getByRole('button', { name: /^rotate$/i }));

    await waitFor(() => {
      expect(updateEnvValues).toHaveBeenCalledWith('b1', { BOT_TOKEN: validToken }, true);
    });
    await waitFor(() => {
      expect(onSuccess).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  });
```

- [ ] **Step 2: Run, expect FAIL**

```bash
cd dashboard && npx vitest run src/components/RotateBotTokenModal.test.tsx 2>&1 | tail -15
```

Expected: still failing on missing module.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/RotateBotTokenModal.test.tsx
git commit -m "test(dashboard): cover successful-rotation path"
```

---

## Task 5: Add the error-path test case

**Files:**
- Modify: `dashboard/src/components/RotateBotTokenModal.test.tsx`

- [ ] **Step 1: Append the error test**

```tsx
  it('renders the server error inline and stays open on failure', async () => {
    (updateEnvValues as any).mockRejectedValue({
      response: { data: { error: 'invalid token format' } },
    });

    const onClose = vi.fn();
    render(<RotateBotTokenModal {...baseProps} onClose={onClose} />);

    const validToken = '1234567890:abcdefghij1234567890abcdefghij1234';
    fireEvent.change(screen.getByLabelText(/new token/i), { target: { value: validToken } });
    fireEvent.click(screen.getByRole('button', { name: /^rotate$/i }));

    await waitFor(() => {
      expect(screen.getByText(/invalid token format/i)).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run, expect FAIL**

```bash
cd dashboard && npx vitest run src/components/RotateBotTokenModal.test.tsx 2>&1 | tail -15
```

Expected: still failing on missing module. The five `it` blocks now describe the full contract.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/RotateBotTokenModal.test.tsx
git commit -m "test(dashboard): cover error-path on rotation failure"
```

---

## Task 6: Implement RotateBotTokenModal (GREEN)

**Files:**
- Create: `dashboard/src/components/RotateBotTokenModal.tsx`

Now write the smallest implementation that turns all five tests green. Match the existing `Modal` primitive pattern (controlled via `isOpen` + `onClose`).

- [ ] **Step 1: Create the component**

```tsx
// dashboard/src/components/RotateBotTokenModal.tsx
import { useState } from 'react';
import { Modal, Button, Input } from './ui';
import { updateEnvValues } from '../api/envClient';

interface RotateBotTokenModalProps {
  isOpen: boolean;
  botId: string;
  onClose: () => void;
  onSuccess?: (result: { restarted: boolean }) => void;
}

const TOKEN_REGEX = /^\d+:[A-Za-z0-9_-]{30,}$/;

export default function RotateBotTokenModal({
  isOpen,
  botId,
  onClose,
  onSuccess,
}: RotateBotTokenModalProps) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const valid = TOKEN_REGEX.test(token);

  async function handleSubmit() {
    setError(null);
    setSubmitting(true);
    try {
      const result = await updateEnvValues(botId, { BOT_TOKEN: token }, true);
      if (!result.success) {
        const first = result.errors?.[0]?.error ?? 'Rotation failed';
        setError(first);
        return;
      }
      onSuccess?.({ restarted: result.restarted });
      onClose();
    } catch (err: any) {
      setError(err?.response?.data?.error ?? err?.message ?? 'Rotation failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Rotate BOT_TOKEN"
      size="md"
      footer={
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!valid || submitting}>
            {submitting ? 'Rotating…' : 'Rotate'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-slate-400">
          This replaces <code>BOT_TOKEN</code> in <code>.env</code> and restarts the bot.
          Active webhook sessions will reconnect.
        </p>
        <label className="block">
          <span className="block text-sm font-medium text-slate-300 mb-1">New token</span>
          <Input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="123456789:AA..."
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
```

- [ ] **Step 2: Verify the `Input` component accepts these props**

```bash
grep -n "interface InputProps\|type.*=\|onChange\|value" dashboard/src/components/ui/Input.tsx | head -20
```

If `Input` doesn't expose `type`, `value`, `onChange` directly, replace `<Input ... />` with a plain `<input type="password" .../>` styled with the same classes the page uses. (The current dashboard `Input` is a thin wrapper — confirm before assuming.)

- [ ] **Step 3: Run all five tests, expect GREEN**

```bash
cd dashboard && npx vitest run src/components/RotateBotTokenModal.test.tsx 2>&1 | tail -20
```

Expected: 5 passed. If any fail, fix the implementation (not the test) and re-run. Common failure modes:
  - Test for "valid token enables button" fails → check the regex; remember `_` and `-` must be allowed.
  - Test for "stays open on error" fails → make sure `onClose` is only called inside the success branch.

- [ ] **Step 4: Run dashboard build to catch type errors**

```bash
cd dashboard && npm run build 2>&1 | tail -10
```

Expected: build succeeds.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/components/RotateBotTokenModal.tsx
git commit -m "feat(dashboard): RotateBotTokenModal — confirmation-gated BOT_TOKEN rotation"
```

---

## Task 7: Scaffold the BotEnvironmentPage test

**Files:**
- Create: `dashboard/src/pages/BotEnvironmentPage.test.tsx`

Same TDD shape as the modal: write the failing tests first, then rewrite the page.

- [ ] **Step 1: Create the test file**

```tsx
// dashboard/src/pages/BotEnvironmentPage.test.tsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BotEnvironmentPage from './BotEnvironmentPage';

vi.mock('../api/envClient', () => ({
  getEnvValues: vi.fn(),
  updateEnvValues: vi.fn(),
}));

vi.mock('../context/BotContext', () => ({
  useBot: () => ({ currentBot: { id: 'b1' } }),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAdmin: true }),
}));

const { getEnvValues } = await import('../api/envClient');

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const allPresent: Record<string, string> = {
  BOT_TOKEN: '***',
  DATABASE_URL: '***',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6379',
  REDIS_PASSWORD: '***',
  REDIS_DB: '0',
  NODE_ENV: 'production',
  DASHBOARD_JWT_SECRET: '***',
  DASHBOARD_API_KEY: '***',
  INITIAL_ADMIN_TELEGRAM_ID: '12345',
};

describe('BotEnvironmentPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders all 9 bootstrap keys with "set" badges when populated', async () => {
    (getEnvValues as any).mockResolvedValue(allPresent);
    renderWithClient(<BotEnvironmentPage />);

    for (const key of Object.keys(allPresent)) {
      await waitFor(() => {
        expect(screen.getByText(key)).toBeInTheDocument();
      });
    }
    const setBadges = await screen.findAllByText(/^set$/i);
    expect(setBadges).toHaveLength(10);
  });
});
```

Note: 10 badges, not 9 — the spec lists 10 keys (the spec heading says "9 bootstrap keys" colloquially but the BOOTSTRAP_KEYS array has 10 entries). Count matters here; the page renders one badge per `BOOTSTRAP_KEYS` entry.

- [ ] **Step 2: Run, expect FAIL**

```bash
cd dashboard && npx vitest run src/pages/BotEnvironmentPage.test.tsx 2>&1 | tail -20
```

Expected: FAIL — current `BotEnvironmentPage` doesn't render the bootstrap-keys list yet (it renders the old category-tabbed editor). This is what RED looks like for a rewrite: the existing implementation is still there, but it doesn't satisfy the new contract.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/pages/BotEnvironmentPage.test.tsx
git commit -m "test(dashboard): scaffold BotEnvironmentPage presence test (RED)"
```

---

## Task 8: Add the unset-key test case

**Files:**
- Modify: `dashboard/src/pages/BotEnvironmentPage.test.tsx`

- [ ] **Step 1: Append a test that confirms unset keys render the muted badge**

Add inside the existing `describe`:

```tsx
  it('renders an "unset" badge for missing keys', async () => {
    const { INITIAL_ADMIN_TELEGRAM_ID, ...rest } = allPresent;
    (getEnvValues as any).mockResolvedValue(rest);
    renderWithClient(<BotEnvironmentPage />);

    await waitFor(() => {
      expect(screen.getByText('INITIAL_ADMIN_TELEGRAM_ID')).toBeInTheDocument();
    });
    expect(await screen.findByText(/^unset$/i)).toBeInTheDocument();
  });
```

- [ ] **Step 2: Run, expect FAIL**

```bash
cd dashboard && npx vitest run src/pages/BotEnvironmentPage.test.tsx 2>&1 | tail -20
```

Expected: still failing — page hasn't been rewritten.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/pages/BotEnvironmentPage.test.tsx
git commit -m "test(dashboard): cover unset-key presence rendering"
```

---

## Task 9: Add the rotate-button test case

**Files:**
- Modify: `dashboard/src/pages/BotEnvironmentPage.test.tsx`

- [ ] **Step 1: Append a test for the rotate-button → modal flow**

```tsx
  it('opens the RotateBotTokenModal when the Rotate button is clicked', async () => {
    (getEnvValues as any).mockResolvedValue(allPresent);
    renderWithClient(<BotEnvironmentPage />);

    const button = await screen.findByRole('button', { name: /rotate bot_token/i });
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByLabelText(/new token/i)).toBeInTheDocument();
    });
  });
```

- [ ] **Step 2: Run, expect FAIL**

```bash
cd dashboard && npx vitest run src/pages/BotEnvironmentPage.test.tsx 2>&1 | tail -20
```

Expected: still failing on the rewrite.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/pages/BotEnvironmentPage.test.tsx
git commit -m "test(dashboard): cover Rotate button -> modal open"
```

---

## Task 10: Rewrite BotEnvironmentPage (GREEN)

**Files:**
- Modify (full rewrite): `dashboard/src/pages/BotEnvironmentPage.tsx`

- [ ] **Step 1: Replace the file's entire contents**

```tsx
// dashboard/src/pages/BotEnvironmentPage.tsx
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBot } from '../context/BotContext';
import { getEnvValues } from '../api/envClient';
import { Button, PageHeader, Badge } from '../components/ui';
import RotateBotTokenModal from '../components/RotateBotTokenModal';

interface BootstrapKey {
  key: string;
  description: string;
  secret?: boolean;
}

const BOOTSTRAP_KEYS: BootstrapKey[] = [
  { key: 'BOT_TOKEN',                 description: 'Telegram bot token from @BotFather.', secret: true },
  { key: 'DATABASE_URL',              description: 'PostgreSQL connection string.', secret: true },
  { key: 'REDIS_HOST',                description: 'Redis hostname for BullMQ.' },
  { key: 'REDIS_PORT',                description: 'Redis port.' },
  { key: 'REDIS_PASSWORD',            description: 'Redis password.', secret: true },
  { key: 'REDIS_DB',                  description: 'Redis database index.' },
  { key: 'NODE_ENV',                  description: '"development" or "production".' },
  { key: 'DASHBOARD_JWT_SECRET',      description: 'JWT signing secret for dashboard sessions.', secret: true },
  { key: 'DASHBOARD_API_KEY',         description: 'API key for bot↔dashboard auth.', secret: true },
  { key: 'INITIAL_ADMIN_TELEGRAM_ID', description: 'Auto-promote first admin (one-shot bootstrap).' },
];

export default function BotEnvironmentPage() {
  const { isAdmin } = useAuth();
  const { currentBot } = useBot();
  const queryClient = useQueryClient();
  const [showRotate, setShowRotate] = useState(false);

  const { data: env = {}, isLoading, error } = useQuery({
    queryKey: ['env-values', currentBot?.id],
    queryFn: () => getEnvValues(currentBot!.id),
    enabled: !!currentBot?.id,
  });

  if (!isAdmin) return <Navigate to="/" replace />;
  if (!currentBot) return <div className="p-8 text-slate-400">No bot selected.</div>;

  return (
    <div className="p-8">
      <PageHeader
        title="Bootstrap secrets"
        description="The only env vars still required at the bootstrap layer. Edit them on the host in .env. Other operator settings live under Settings."
      />

      {isLoading && <p className="text-slate-400">Loading…</p>}
      {error && (
        <p className="text-red-400" role="alert">
          Failed to load environment.
        </p>
      )}

      {!isLoading && !error && (
        <ul className="divide-y divide-slate-800 border border-slate-800 rounded-md mb-6">
          {BOOTSTRAP_KEYS.map(({ key, description, secret }) => {
            const value = (env as Record<string, string>)[key];
            const present = value !== undefined && value !== '';
            return (
              <li key={key} className="p-4 flex items-start justify-between gap-4">
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-medium text-slate-200">{key}</span>
                    {secret && <Badge variant="danger">secret</Badge>}
                  </div>
                  <p className="text-sm text-slate-500 mt-1">{description}</p>
                </div>
                <Badge variant={present ? 'success' : 'muted'}>
                  {present ? 'set' : 'unset'}
                </Badge>
              </li>
            );
          })}
        </ul>
      )}

      <Button onClick={() => setShowRotate(true)}>Rotate BOT_TOKEN</Button>

      <RotateBotTokenModal
        isOpen={showRotate}
        botId={currentBot.id}
        onClose={() => setShowRotate(false)}
        onSuccess={({ restarted }) => {
          queryClient.invalidateQueries({ queryKey: ['env-values', currentBot.id] });
          alert(
            restarted
              ? 'BOT_TOKEN rotated and bot restarted.'
              : 'BOT_TOKEN rotated, but the restart did not complete — check bot status.'
          );
        }}
      />
    </div>
  );
}
```

- [ ] **Step 2: Verify Badge variants**

```bash
grep -n "variant\|danger\|success\|muted" dashboard/src/components/ui/Badge.tsx | head -20
```

If `Badge` does not accept `variant="danger"` or `variant="muted"`, swap to whatever the local component supports — common alternatives are `variant="error"`, `variant="default"`. Check the file and adjust the JSX above to match. The two tests do not depend on variant names; they only assert on the text "set"/"unset".

- [ ] **Step 3: Run the page tests, expect GREEN**

```bash
cd dashboard && npx vitest run src/pages/BotEnvironmentPage.test.tsx 2>&1 | tail -20
```

Expected: 3 passed.

- [ ] **Step 4: Run the modal tests too — make sure the rewrite didn't break them**

```bash
cd dashboard && npx vitest run src/components/RotateBotTokenModal.test.tsx 2>&1 | tail -20
```

Expected: 5 passed.

- [ ] **Step 5: Run the full dashboard test suite to catch unrelated regressions**

```bash
cd dashboard && npm test -- --run 2>&1 | tail -30
```

Expected: all dashboard tests pass. If something unrelated breaks — most likely a test that imports `BotEnvironmentPage` indirectly — investigate; do not paper over. If something tested the OLD page contract (category tabs, history modal, etc.), delete that test file as part of this commit and note it in the message.

- [ ] **Step 6: Run the dashboard build to catch type errors and broken lazy imports**

```bash
cd dashboard && npm run build 2>&1 | tail -10
```

Expected: build succeeds. The lazy import in `App.tsx:35` (`const BotEnvironmentPage = lazy(() => import('./pages/BotEnvironmentPage'))`) keeps working because we kept the default export.

- [ ] **Step 7: Run the backend build for the same reason**

```bash
npm run build:backend 2>&1 | tail -5
```

Expected: build succeeds (no backend changes, but worth confirming nothing broke transitively).

- [ ] **Step 8: Commit**

```bash
git add dashboard/src/pages/BotEnvironmentPage.tsx
git commit -m "refactor(dashboard): slim BotEnvironmentPage to read-only bootstrap-secrets view

Replaces the 833-line full-editor page with a ~85-line presence list of the
9 bootstrap env vars. The only mutation kept is BOT_TOKEN rotation, gated
behind a confirmation modal (RotateBotTokenModal). Per-variable validation,
category tabs, hot-reload detection, change history, and admin-group/topic
flows are removed — the admin-group wizard moved to settings/AdminGroupCard
in v3.24.3 and other env vars migrated to the bot_settings table during
Phase 1+2 of the operator-config overhaul."
```

---

## Task 11: Bump version

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Check the current version**

```bash
grep '"version"' package.json
```

- [ ] **Step 2: Bump the patch number**

Edit `package.json` and increment the patch (e.g., `3.24.5` → `3.24.6`, or whatever the next patch is given current `main`).

- [ ] **Step 3: Commit**

```bash
git add package.json
git commit -m "chore: bump version for BotEnvironmentPage rebuild"
```

---

## Task 12: Push and surface PR URL

- [ ] **Step 1: Confirm branch is clean**

```bash
git status
```

Expected: `On branch refactor/bot-environment-page` and "nothing to commit, working tree clean" (apart from gitignored noise like `logs/combined.log` and `tsconfig.tsbuildinfo`).

- [ ] **Step 2: Confirm log shape**

```bash
git log origin/main..HEAD --oneline
```

Expected: ~12 commits — the test scaffolding tasks, the two implementations, and the version bump. Spec doc commit is already on this branch from brainstorming.

- [ ] **Step 3: Push**

```bash
git push -u origin refactor/bot-environment-page
```

- [ ] **Step 4: Surface the Codeberg compare URL**

The push output prints the URL. If it's missing or fails, fall back to:

```
https://codeberg.org/redde4d/AnonLobby/compare/main...refactor/bot-environment-page
```

If the compare page 500s with the JSON.parse error, use the `/branches` page or do a local merge per the workflow notes.

---

## Self-Review Notes

After writing the plan, I checked it against the spec. Coverage:

- ✅ Read-only presence view (Task 10)
- ✅ All 9/10 bootstrap keys rendered (Task 7 + 10)
- ✅ `present` check survives `'***'` masking (Task 7 mocks `'***'` for sensitive keys)
- ✅ Rotate Token modal with regex validation (Tasks 1-6)
- ✅ Submit calls `updateEnvValues` with `performRestart=true` (Task 4 + 6)
- ✅ Modal stays open on error (Task 5 + 6)
- ✅ Page invalidates the env-values query on success (Task 10 step 1)
- ✅ Restart-failure surfaced in alert (Task 10 step 1)
- ✅ Permission stays `environment.manage` (page is still mounted via `<PermissionGuard permission="environment.manage">` in `App.tsx:116`; this plan doesn't change that)
- ✅ Three telegram modal components and `ChangeAdminGroupModal` left intact (no task touches them)
- ✅ Server endpoints unchanged (no task touches `dashboard/server/`)
- ✅ Version bump (Task 11)
- ✅ Push + surface compare URL (Task 12)

Type consistency: `RotateBotTokenModalProps` uses `onSuccess?: (result: { restarted: boolean }) => void`. The page passes `({ restarted }) => { ... }` matching that shape. The tests in Task 4 and 5 use `onSuccess: vi.fn()` which is compatible.

No placeholders, no "similar to Task N", every code step has runnable code.
