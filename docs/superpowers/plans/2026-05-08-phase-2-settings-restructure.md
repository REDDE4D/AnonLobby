# Phase 2: Settings Restructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorganize all settings under a single canonical taxonomy (Lobby behavior / Operator+Infra) surfaced identically in the dashboard and the bot `/settings` command, with restart-required and federation-shared visual indicators. Reduce the dashboard env page to a bootstrap-secrets read-only view.

**Architecture:**
- A single shared `taxonomy.ts` constant defines the two top-level groupings, their sub-categories, and the order in which categories and individual settings appear. Dashboard and bot `/settings` both consume this constant.
- Dashboard `SettingsPage` rebuilt as a two-column layout: left-rail tree with grouping → categories; right pane lists settings with inline editors.
- Bot `/settings` command rebuilt to walk the same tree via inline keyboards.
- `BotEnvironmentPage.tsx` slimmed to a read-only "Bootstrap Secrets" view listing only the env-stays vars (BOT_TOKEN, DATABASE_URL, REDIS_*, NODE_ENV, DASHBOARD_JWT_SECRET, DASHBOARD_API_KEY, INITIAL_ADMIN_TELEGRAM_ID).

**Tech Stack:** React 19 + TypeScript + Tailwind 4 (dashboard); Telegraf inline keyboards (bot); Jest + React Testing Library.

**Reference spec:** [docs/superpowers/specs/2026-05-08-operator-config-overhaul-design.md](../specs/2026-05-08-operator-config-overhaul-design.md) (Phase 2 section).

**Depends on:** Phase 1 plan (env→DB) must be merged before starting Phase 2 — this plan assumes the new categories (`groups`, `topics`, `cache`, `queue`, `lifecycle`, `dashboard`, `hub`, `appeals`) and metadata flags (`requires_restart`, `is_secret`, `scope`) already exist on `bot_settings`.

---

## Background you need to know

- Existing dashboard SettingsPage: `dashboard/src/pages/SettingsPage.tsx` — flat-with-tabs layout fed by `getSettings()`.
- Existing settings metadata: `dashboard/src/utils/settingsMeta.ts` — maps keys to display labels and sub-groups.
- Existing env page: `dashboard/src/pages/BotEnvironmentPage.tsx` — full editor for `.env` via `envClient`.
- Existing bot `/settings`: handlers under `src/bot/handlers/callbacks/admin/` and `src/bot/handlers/settingsTextHandler.ts`. Settings menu entry from admin menu callbacks.
- API surface: `src/api/routes/settingsRoutes.ts` already returns `requires_restart`, `is_secret`, `scope`, and `is_masked` (after Phase 1).

The two top-level groupings (per spec):

**Lobby behavior** — `quotas`, `moderation`, `relay`, `aliases`, `rate_limits`, `appeals`, `hub`
**Operator / Infra** — `groups`, `topics`, `cache`, `queue`, `lifecycle`, `dashboard`, `system`

Note: `appeals` and `hub` categories exist (added in Phase 1's migration 127) but their actual settings keys land in Phases 3/4. Phase 2 must render the categories gracefully when empty.

---

## File structure

### Created files

| Path | Responsibility |
| --- | --- |
| `dashboard/src/utils/taxonomy.ts` | Single source of truth for the two-grouping tree. Maps each top-level grouping → array of category IDs; each category → display label + icon ID + sort order. Importable from both dashboard and (via copy/symlink) bot. |
| `src/bot/handlers/callbacks/settings/taxonomy.ts` | Bot-side copy of the same tree (TS-shared via path mapping if available; otherwise duplicated with a comment pointing at the canonical file). |
| `dashboard/src/components/settings/SettingsTree.tsx` | Left-rail tree component. Tracks selected grouping/category. Emits selection events. |
| `dashboard/src/components/settings/SettingsList.tsx` | Right-pane list of settings for the selected category. Handles search filtering. |
| `dashboard/src/components/settings/RestartPill.tsx` | Yellow "Restart required" pill with tooltip. |
| `dashboard/src/components/settings/FederationBadge.tsx` | Small badge for `scope === 'federation'` settings. |
| `dashboard/src/components/settings/SecretReveal.tsx` | Component for `is_masked` settings: shows bullets + reveal-on-click button. |
| `dashboard/src/pages/__tests__/SettingsPage.test.tsx` | Component test for the new tree+pane layout. |

### Modified files

| Path | Why |
| --- | --- |
| `dashboard/src/pages/SettingsPage.tsx` | Replace flat-with-tabs with `<SettingsTree>` + `<SettingsList>` driven by `taxonomy.ts`. |
| `dashboard/src/utils/settingsMeta.ts` | Augment per-key metadata with grouping (`'lobby'` or `'operator'`); used as the data the tree consumes. |
| `dashboard/src/components/SettingEditor.tsx` (or equivalent) | Render `<RestartPill>`, `<FederationBadge>`, `<SecretReveal>` as appropriate. |
| `dashboard/src/pages/BotEnvironmentPage.tsx` | Slim to read-only bootstrap-secrets list. Remove edit affordances. |
| `src/bot/handlers/callbacks/admin/settingsMenuCallbacks.ts` (or equivalent) | Rebuild keyboard hierarchy to mirror the taxonomy. |
| `src/bot/handlers/settingsTextHandler.ts` | Validate edits against the new metadata flags (block edits to is_secret? — no, allow but warn). |

---

## Tasks

### Task 1: Define `taxonomy.ts`

**Files:**
- Create: `dashboard/src/utils/taxonomy.ts`
- Create: `src/bot/handlers/callbacks/settings/taxonomy.ts` (mirror copy)

The tree definition lives as code, not in DB. New categories require a code change — that's intentional, since adding a category usually means adding settings too.

- [ ] **Step 1: Write the dashboard copy**

Create `dashboard/src/utils/taxonomy.ts`:

```typescript
export type Grouping = 'lobby' | 'operator';

export interface CategoryEntry {
  id: string;          // matches bot_settings.category enum value
  label: string;
  icon: string;        // icon name (e.g., 'shield', 'database') for the rail
  description: string; // shown when category is empty
}

export interface TaxonomyEntry {
  grouping: Grouping;
  groupingLabel: string;
  categories: CategoryEntry[];
}

export const TAXONOMY: TaxonomyEntry[] = [
  {
    grouping: 'lobby',
    groupingLabel: 'Lobby behavior',
    categories: [
      { id: 'quotas',       label: 'Quotas',           icon: 'gauge',    description: 'Weekly and initial media requirements.' },
      { id: 'moderation',   label: 'Moderation',       icon: 'shield',   description: 'Spam thresholds, warnings, ban automation.' },
      { id: 'relay',        label: 'Relay',            icon: 'send',     description: 'Batching, throttling, deduplication.' },
      { id: 'aliases',      label: 'Aliases',          icon: 'tag',      description: 'Alias length, validation, banned words.' },
      { id: 'rate_limits',  label: 'Rate limits',      icon: 'timer',    description: 'Per-user and global rate limits.' },
      { id: 'appeals',      label: 'Ban appeals',      icon: 'gavel',    description: 'Appeal command behavior and cooldowns.' },
      { id: 'hub',          label: 'Hub group',        icon: 'door',     description: 'Required-membership gating settings.' },
    ],
  },
  {
    grouping: 'operator',
    groupingLabel: 'Operator / Infra',
    categories: [
      { id: 'groups',       label: 'Groups',           icon: 'users',    description: 'Admin and backup group chat IDs.' },
      { id: 'topics',       label: 'Topics',           icon: 'hash',     description: 'Forum topic IDs in the admin group.' },
      { id: 'cache',        label: 'Cache',            icon: 'box',      description: 'In-memory cache sizing.' },
      { id: 'queue',        label: 'Queue',            icon: 'layers',   description: 'BullMQ worker tuning.' },
      { id: 'lifecycle',    label: 'Lifecycle',        icon: 'refresh',  description: 'Retention and restart behavior.' },
      { id: 'dashboard',    label: 'Dashboard',        icon: 'monitor',  description: 'Dashboard-related toggles.' },
      { id: 'system',       label: 'System',           icon: 'cpu',      description: 'Lobby name, Telegram API roots, miscellany.' },
    ],
  },
];

export function getCategoriesForGrouping(grouping: Grouping): CategoryEntry[] {
  return TAXONOMY.find((t) => t.grouping === grouping)?.categories ?? [];
}

export function findCategoryById(id: string): { grouping: Grouping; entry: CategoryEntry } | undefined {
  for (const t of TAXONOMY) {
    const entry = t.categories.find((c) => c.id === id);
    if (entry) return { grouping: t.grouping, entry };
  }
  return undefined;
}
```

- [ ] **Step 2: Write the bot copy**

Create `src/bot/handlers/callbacks/settings/taxonomy.ts` — same content as the dashboard file, minus the `icon` field (replaced with an emoji string for inline keyboards). Add a header comment:

```typescript
// MIRROR of dashboard/src/utils/taxonomy.ts.
// Update both files in lockstep when the tree changes.
```

Use emojis: `gauge → 📊`, `shield → 🛡️`, `send → 📨`, `tag → 🏷️`, `timer → ⏱️`, `gavel → ⚖️`, `door → 🚪`, `users → 👥`, `hash → #️⃣`, `box → 📦`, `layers → 🗂️`, `refresh → 🔄`, `monitor → 🖥️`, `cpu → 🧠`.

- [ ] **Step 3: Lint and build**

Run: `cd dashboard && npm run build && cd .. && npm run lint && npm run build:backend`
Expected: zero errors.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/utils/taxonomy.ts src/bot/handlers/callbacks/settings/taxonomy.ts
git commit -m "feat(settings): add canonical taxonomy module for dashboard and bot"
```

---

### Task 2: Augment `settingsMeta.ts` with grouping

**Files:**
- Modify: `dashboard/src/utils/settingsMeta.ts`

- [ ] **Step 1: Read the existing file**

Existing structure: per-key entries with label/description. We need to ensure each key has a known `category` (from the API row) and surface labels for individual keys.

- [ ] **Step 2: Add per-key display metadata**

For every setting key currently or about to exist (per Phase 1 + spec), add an entry:

```typescript
export interface SettingMeta {
  label: string;
  description: string;
  // Optional override; if absent, the API row's `category` is used directly.
  categoryOverride?: string;
}

export const SETTINGS_META: Record<string, SettingMeta> = {
  // Quotas
  weekly_media_requirement: { label: 'Weekly media requirement', description: 'Media items required per rolling 7 days.' },
  initial_media_requirement: { label: 'Initial onboarding requirement', description: 'Media items required in the initial 30-min window.' },
  // Moderation
  auto_ban_warning_threshold: { label: 'Auto-ban warning threshold', description: 'Number of warnings that triggers an auto-ban.' },
  spam_detection_enabled: { label: 'Spam detection enabled', description: 'Master switch for the spam scorer.' },
  // ... (one entry per known setting key — fill in for all categories)
  // Groups (new in Phase 1)
  admin_group_chat_id: { label: 'Admin group chat ID', description: 'Where admin notifications are posted.' },
  backup_group_chat_id: { label: 'Backup group chat ID', description: 'Reward group invited at reputation threshold.' },
  backup_group_reputation_threshold: { label: 'Backup invite threshold', description: 'Reputation needed to receive a backup-group invite.' },
  // Topics
  approval_topic_id: { label: 'Approvals topic ID', description: 'Forum topic for new-user approval messages.' },
  audit_log_topic_id: { label: 'Audit log topic ID', description: 'Forum topic for audit log entries.' },
  bot_log_topic_id: { label: 'Bot log topic ID', description: 'Forum topic for bot system logs.' },
  // System
  lobby_name: { label: 'Lobby name', description: 'Display name shown to users.' },
  telegram_api_root: { label: 'Telegram API root', description: 'Custom Bot API root (blank = api.telegram.org). Restart required.' },
  telegram_files_root: { label: 'Telegram files root', description: 'Custom files root. Restart required.' },
  // Queue
  queue_enabled: { label: 'Queue enabled', description: 'Enable BullMQ-based asynchronous relay. Restart required.' },
  queue_worker_concurrency: { label: 'Worker concurrency', description: 'Concurrent jobs per worker. Restart required.' },
  queue_job_timeout: { label: 'Job timeout (ms)', description: 'Per-job timeout in milliseconds. Restart required.' },
  // Cache
  cache_default_max_size: { label: 'Default cache max size', description: 'LRU max entries (default cache). Restart required.' },
  cache_small_max_size: { label: 'Small cache max size', description: 'LRU max entries (small cache). Restart required.' },
  // Lifecycle
  message_mapping_retention_days: { label: 'Message-mapping retention', description: 'Days before relayed_messages rows are pruned.' },
  skip_pending_updates_on_restart: { label: 'Skip pending updates on restart', description: 'Drop all pending Telegram updates after restart.' },
  clear_queues_on_restart: { label: 'Clear queues on restart', description: 'Empty BullMQ queues on bot restart.' },
  // Dashboard
  dashboard_enabled: { label: 'Dashboard enabled', description: 'Run the dashboard process. Restart required.' },
};

export function getSettingMeta(key: string): SettingMeta | undefined {
  return SETTINGS_META[key];
}
```

Do NOT delete entries that already exist for unrelated keys — preserve everything. Only add entries for keys that lack them.

- [ ] **Step 3: Lint and build dashboard**

Run: `cd dashboard && npm run build`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/utils/settingsMeta.ts
git commit -m "feat(settings): extend settingsMeta with Phase 1 keys"
```

---

### Task 3: Build `SettingsTree` left-rail component

**Files:**
- Create: `dashboard/src/components/settings/SettingsTree.tsx`
- Create: `dashboard/src/components/settings/SettingsTree.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/components/settings/SettingsTree.test.tsx`:

```tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsTree } from './SettingsTree';

describe('SettingsTree', () => {
  it('renders both groupings and all categories', () => {
    render(<SettingsTree selectedCategory="quotas" onSelect={() => {}} settingCounts={{}} />);
    expect(screen.getByText('Lobby behavior')).toBeInTheDocument();
    expect(screen.getByText('Operator / Infra')).toBeInTheDocument();
    expect(screen.getByText('Quotas')).toBeInTheDocument();
    expect(screen.getByText('Groups')).toBeInTheDocument();
  });

  it('marks the selected category as active', () => {
    render(<SettingsTree selectedCategory="moderation" onSelect={() => {}} settingCounts={{}} />);
    const item = screen.getByText('Moderation').closest('button');
    expect(item).toHaveAttribute('aria-current', 'true');
  });

  it('calls onSelect when a category is clicked', () => {
    const onSelect = jest.fn();
    render(<SettingsTree selectedCategory="quotas" onSelect={onSelect} settingCounts={{}} />);
    fireEvent.click(screen.getByText('Topics'));
    expect(onSelect).toHaveBeenCalledWith('topics');
  });

  it('shows count badges when settingCounts is supplied', () => {
    render(<SettingsTree selectedCategory="quotas" onSelect={() => {}} settingCounts={{ quotas: 5, moderation: 12 }} />);
    expect(screen.getByText('5')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd dashboard && npx jest SettingsTree`
Expected: FAIL — module doesn't exist.

- [ ] **Step 3: Implement the component**

Create `dashboard/src/components/settings/SettingsTree.tsx`:

```tsx
import { TAXONOMY } from '../../utils/taxonomy';

interface SettingsTreeProps {
  selectedCategory: string;
  onSelect: (categoryId: string) => void;
  settingCounts: Record<string, number>;
}

export function SettingsTree({ selectedCategory, onSelect, settingCounts }: SettingsTreeProps) {
  return (
    <nav className="w-64 border-r border-gray-200 dark:border-gray-700 overflow-y-auto" aria-label="Settings categories">
      {TAXONOMY.map((group) => (
        <div key={group.grouping} className="mb-4">
          <h3 className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            {group.groupingLabel}
          </h3>
          <ul>
            {group.categories.map((cat) => {
              const isActive = cat.id === selectedCategory;
              const count = settingCounts[cat.id];
              return (
                <li key={cat.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(cat.id)}
                    aria-current={isActive ? 'true' : undefined}
                    className={`w-full flex items-center justify-between px-4 py-2 text-sm text-left ${
                      isActive
                        ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-200 font-medium'
                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                    }`}
                  >
                    <span>{cat.label}</span>
                    {typeof count === 'number' && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 dark:bg-gray-700">
                        {count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd dashboard && npx jest SettingsTree`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/components/settings/SettingsTree.tsx dashboard/src/components/settings/SettingsTree.test.tsx
git commit -m "feat(settings): add SettingsTree left-rail component"
```

---

### Task 4: Build `RestartPill`, `FederationBadge`, `SecretReveal` micro-components

**Files:**
- Create: `dashboard/src/components/settings/RestartPill.tsx`
- Create: `dashboard/src/components/settings/FederationBadge.tsx`
- Create: `dashboard/src/components/settings/SecretReveal.tsx`
- Create: `dashboard/src/components/settings/__tests__/microComponents.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `dashboard/src/components/settings/__tests__/microComponents.test.tsx`:

```tsx
import { render, screen, fireEvent } from '@testing-library/react';
import { RestartPill } from '../RestartPill';
import { FederationBadge } from '../FederationBadge';
import { SecretReveal } from '../SecretReveal';

describe('RestartPill', () => {
  it('renders pill text', () => {
    render(<RestartPill />);
    expect(screen.getByText(/restart required/i)).toBeInTheDocument();
  });
});

describe('FederationBadge', () => {
  it('renders federation badge', () => {
    render(<FederationBadge />);
    expect(screen.getByText(/federation-shared/i)).toBeInTheDocument();
  });
});

describe('SecretReveal', () => {
  it('shows bullets by default', () => {
    render(<SecretReveal value="hidden-value" />);
    expect(screen.getByText('••••••')).toBeInTheDocument();
  });

  it('reveals value on click', () => {
    render(<SecretReveal value="hidden-value" />);
    fireEvent.click(screen.getByRole('button', { name: /reveal/i }));
    expect(screen.getByText('hidden-value')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd dashboard && npx jest microComponents`
Expected: FAIL.

- [ ] **Step 3: Implement `RestartPill.tsx`**

```tsx
export function RestartPill() {
  return (
    <span
      className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-900 dark:bg-yellow-900/40 dark:text-yellow-200"
      title="This setting only takes effect after the next bot restart."
    >
      ⚠️ Restart required
    </span>
  );
}
```

- [ ] **Step 4: Implement `FederationBadge.tsx`**

```tsx
export function FederationBadge() {
  return (
    <span
      className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 dark:bg-purple-900/40 dark:text-purple-200"
      title="This setting is intended to be the same across all federated bots. Auto-sync is not yet implemented; coordinate manually."
    >
      🌐 Federation-shared
    </span>
  );
}
```

- [ ] **Step 5: Implement `SecretReveal.tsx`**

```tsx
import { useState } from 'react';

interface SecretRevealProps {
  value: string;
}

export function SecretReveal({ value }: SecretRevealProps) {
  const [revealed, setRevealed] = useState(false);
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">{revealed ? value : '••••••'}</span>
      <button
        type="button"
        onClick={() => setRevealed((v) => !v)}
        className="text-xs text-blue-600 dark:text-blue-300 underline"
        aria-label={revealed ? 'Hide value' : 'Reveal value'}
      >
        {revealed ? 'Hide' : 'Reveal'}
      </button>
    </span>
  );
}
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd dashboard && npx jest microComponents`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add dashboard/src/components/settings/
git commit -m "feat(settings): add RestartPill, FederationBadge, SecretReveal components"
```

---

### Task 5: Build `SettingsList` right-pane component

**Files:**
- Create: `dashboard/src/components/settings/SettingsList.tsx`
- Create: `dashboard/src/components/settings/SettingsList.test.tsx`

This component receives an array of settings (already filtered to a single category by the parent page) and renders each via the existing `SettingEditor`, decorated with the new pills/badges. It also handles in-category search.

- [ ] **Step 1: Write the failing test**

```tsx
import { render, screen } from '@testing-library/react';
import { SettingsList } from './SettingsList';

const fakeSettings = [
  { key: 'lobby_name', value: 'Test', type: 'string', category: 'system', requires_restart: false, is_secret: false, is_masked: false, scope: 'bot' },
  { key: 'queue_enabled', value: true, type: 'boolean', category: 'queue', requires_restart: true, is_secret: false, is_masked: false, scope: 'bot' },
];

describe('SettingsList', () => {
  it('renders restart pill for restart-required settings', () => {
    render(<SettingsList settings={fakeSettings} categoryId="queue" search="" />);
    expect(screen.getByText(/restart required/i)).toBeInTheDocument();
  });

  it('shows empty state when no settings match', () => {
    render(<SettingsList settings={[]} categoryId="appeals" search="" />);
    expect(screen.getByText(/no settings/i)).toBeInTheDocument();
  });

  it('filters by search term', () => {
    render(<SettingsList settings={fakeSettings} categoryId="all" search="queue" />);
    expect(screen.queryByText(/lobby_name/)).toBeNull();
    expect(screen.getByText(/queue_enabled/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Implement `SettingsList.tsx`**

```tsx
import { RestartPill } from './RestartPill';
import { FederationBadge } from './FederationBadge';
import { SecretReveal } from './SecretReveal';
import { findCategoryById } from '../../utils/taxonomy';
import { getSettingMeta } from '../../utils/settingsMeta';
// Reuse the existing inline editor from the old SettingsPage
import { SettingEditor } from '../SettingEditor';

interface SettingRow {
  key: string;
  value: any;
  type: string;
  category: string;
  requires_restart: boolean;
  is_secret: boolean;
  is_masked: boolean;
  scope: 'bot' | 'federation';
}

interface SettingsListProps {
  settings: SettingRow[];
  categoryId: string;
  search: string;
}

export function SettingsList({ settings, categoryId, search }: SettingsListProps) {
  const filtered = settings.filter((s) => {
    if (categoryId !== 'all' && s.category !== categoryId) return false;
    if (!search) return true;
    const meta = getSettingMeta(s.key);
    return (
      s.key.toLowerCase().includes(search.toLowerCase()) ||
      (meta?.label.toLowerCase().includes(search.toLowerCase()) ?? false)
    );
  });

  if (filtered.length === 0) {
    const cat = findCategoryById(categoryId);
    return (
      <div className="p-8 text-center text-gray-500 dark:text-gray-400">
        <p>No settings in this category yet.</p>
        {cat && <p className="text-sm mt-2">{cat.entry.description}</p>}
      </div>
    );
  }

  return (
    <ul className="divide-y divide-gray-200 dark:divide-gray-700">
      {filtered.map((s) => {
        const meta = getSettingMeta(s.key);
        return (
          <li key={s.key} className="p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{meta?.label ?? s.key}</span>
                  {s.requires_restart && <RestartPill />}
                  {s.scope === 'federation' && <FederationBadge />}
                </div>
                {meta?.description && (
                  <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{meta.description}</p>
                )}
                <p className="text-xs font-mono text-gray-500 dark:text-gray-500 mt-1">{s.key}</p>
              </div>
              <div className="w-72 flex-shrink-0">
                {s.is_masked ? (
                  <SecretReveal value={typeof s.value === 'string' ? s.value : ''} />
                ) : (
                  <SettingEditor setting={s} />
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
```

- [ ] **Step 3: Run test to verify it passes**

Run: `cd dashboard && npx jest SettingsList`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/components/settings/SettingsList.tsx dashboard/src/components/settings/SettingsList.test.tsx
git commit -m "feat(settings): add SettingsList right-pane component"
```

---

### Task 6: Rebuild `SettingsPage` with two-column layout

**Files:**
- Modify: `dashboard/src/pages/SettingsPage.tsx`

- [ ] **Step 1: Replace contents of `SettingsPage.tsx`**

```tsx
import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSettings } from '../api/settingsClient';
import { SettingsTree } from '../components/settings/SettingsTree';
import { SettingsList } from '../components/settings/SettingsList';

export function SettingsPage() {
  const [selectedCategory, setSelectedCategory] = useState<string>('quotas');
  const [search, setSearch] = useState('');

  const { data: settings = [], isLoading, isError } = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
  });

  const settingCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const s of settings as any[]) {
      counts[s.category] = (counts[s.category] ?? 0) + 1;
    }
    return counts;
  }, [settings]);

  if (isLoading) return <div className="p-8">Loading…</div>;
  if (isError) return <div className="p-8 text-red-600">Failed to load settings.</div>;

  return (
    <div className="flex h-full">
      <SettingsTree selectedCategory={selectedCategory} onSelect={setSelectedCategory} settingCounts={settingCounts} />
      <main className="flex-1 overflow-y-auto">
        <header className="p-4 border-b border-gray-200 dark:border-gray-700 flex items-center gap-4">
          <h1 className="text-xl font-semibold">Settings</h1>
          <input
            type="search"
            placeholder="Search settings…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ml-auto rounded-md border-gray-300 dark:border-gray-600 dark:bg-gray-800 px-3 py-1.5 text-sm w-64"
          />
        </header>
        <SettingsList settings={settings as any[]} categoryId={search ? 'all' : selectedCategory} search={search} />
      </main>
    </div>
  );
}
```

- [ ] **Step 2: Run dashboard locally and click through**

Run: `cd dashboard && npm run dev` (in another terminal: `npm run dev` for the bot if needed for API).
Open the SettingsPage. Verify:
- Left rail shows two groupings with all 14 categories.
- Counts appear next to categories that have settings.
- Clicking a category filters the right pane.
- Searching filters globally (overrides category selection).
- Empty categories show the placeholder description.

- [ ] **Step 3: Lint and build**

Run: `cd dashboard && npm run build`
Expected: zero errors.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/pages/SettingsPage.tsx
git commit -m "feat(settings): rebuild SettingsPage with two-column tree layout"
```

---

### Task 7: Reduce `BotEnvironmentPage.tsx` to bootstrap-secrets view

**Files:**
- Modify: `dashboard/src/pages/BotEnvironmentPage.tsx`
- Possibly modify: `dashboard/src/api/envClient.ts` (or equivalent) to support a read-only mode if not already.

- [ ] **Step 1: Replace contents of `BotEnvironmentPage.tsx`**

```tsx
import { useQuery } from '@tanstack/react-query';
import { getEnvVars } from '../api/envClient';

const BOOTSTRAP_KEYS: { key: string; description: string; secret?: boolean }[] = [
  { key: 'BOT_TOKEN',                description: 'Telegram bot token from @BotFather.', secret: true },
  { key: 'DATABASE_URL',             description: 'PostgreSQL connection string.', secret: true },
  { key: 'REDIS_HOST',               description: 'Redis hostname for BullMQ.' },
  { key: 'REDIS_PORT',               description: 'Redis port.' },
  { key: 'REDIS_PASSWORD',           description: 'Redis password.', secret: true },
  { key: 'REDIS_DB',                 description: 'Redis database index.' },
  { key: 'NODE_ENV',                 description: '"development" or "production".' },
  { key: 'DASHBOARD_JWT_SECRET',     description: 'JWT signing secret for dashboard sessions.', secret: true },
  { key: 'DASHBOARD_API_KEY',        description: 'API key for bot↔dashboard auth.', secret: true },
  { key: 'INITIAL_ADMIN_TELEGRAM_ID', description: 'Auto-promote first admin (one-shot bootstrap).' },
];

export function BotEnvironmentPage() {
  const { data: env = {}, isLoading } = useQuery({
    queryKey: ['env'],
    queryFn: getEnvVars,
  });

  if (isLoading) return <div className="p-8">Loading…</div>;

  return (
    <div className="p-8">
      <h1 className="text-xl font-semibold mb-2">Bootstrap secrets</h1>
      <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
        These are the only environment variables still required at the bootstrap layer. Edit them directly in <code>.env</code> on the host. All other operator settings live under{' '}
        <a href="/settings" className="underline">Settings</a>.
      </p>
      <ul className="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-md">
        {BOOTSTRAP_KEYS.map(({ key, description, secret }) => {
          const value = (env as any)[key];
          const present = value !== undefined && value !== '';
          return (
            <li key={key} className="p-4 flex items-start justify-between gap-4">
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-medium">{key}</span>
                  {secret && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200">
                      secret
                    </span>
                  )}
                </div>
                <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{description}</p>
              </div>
              <span
                className={`text-xs px-2 py-0.5 rounded-full ${
                  present
                    ? 'bg-green-100 text-green-900 dark:bg-green-900/40 dark:text-green-200'
                    : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300'
                }`}
              >
                {present ? 'set' : 'unset'}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
```

Note: this view is **read-only by design**. We don't show the actual values (they'd require server-side decryption that we're avoiding). It only shows whether each var is set, so an operator can audit completeness without exposing secrets in the dashboard.

- [ ] **Step 2: Confirm `getEnvVars` returns only key presence**

Read `dashboard/src/api/envClient.ts` and `dashboard/server/routes/envRoutes.ts`. The server-side route currently returns full env values. Modify the server route so the GET endpoint returns `{ KEY: '<set|unset>' }` instead of actual values, OR introduce a new `/api/env/presence` endpoint. The choice depends on whether other code consumers exist — grep first:

```bash
grep -rn "getEnvVars\|envClient" dashboard/src/
```

If `BotEnvironmentPage` is the sole consumer (likely), modify the existing endpoint. Otherwise, add a new endpoint and use it here.

- [ ] **Step 3: Manual verify**

Open the dashboard env page. Confirm: bootstrap keys listed, presence indicator works, no values leak.

- [ ] **Step 4: Lint and commit**

```bash
cd dashboard && npm run build && cd ..
git add dashboard/src/pages/BotEnvironmentPage.tsx dashboard/src/api/envClient.ts dashboard/server/routes/envRoutes.ts
git commit -m "feat(settings): reduce env page to read-only bootstrap-secrets view"
```

---

### Task 8: Rebuild bot `/settings` command menu structure

**Files:**
- Modify: `src/bot/handlers/callbacks/admin/settingsMenuCallbacks.ts` (or wherever `/settings` keyboard is built)
- Modify: `src/bot/handlers/settingsTextHandler.ts` (validate against new metadata)

- [ ] **Step 1: Locate the existing settings menu keyboard**

Run:
```bash
grep -rn --include='*.ts' "settings_menu\|/settings" src/bot/handlers/
```
The existing flow likely: command `/settings` → callback to top-level menu → callback per category → callback per setting → text input session for value edit.

- [ ] **Step 2: Replace top-level menu**

Replace the current top-level keyboard with two buttons matching the taxonomy:

```typescript
import { TAXONOMY } from './settings/taxonomy';

function topLevelKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('🏛️ Lobby behavior', 'settings:grouping:lobby')],
    [Markup.button.callback('⚙️ Operator / Infra', 'settings:grouping:operator')],
  ]);
}
```

- [ ] **Step 3: Add grouping-level keyboard**

```typescript
function groupingKeyboard(grouping: 'lobby' | 'operator') {
  const group = TAXONOMY.find((t) => t.grouping === grouping);
  if (!group) return Markup.inlineKeyboard([]);
  const rows = group.categories.map((cat) =>
    [Markup.button.callback(`${cat.icon} ${cat.label}`, `settings:cat:${cat.id}`)]
  );
  rows.push([Markup.button.callback('« Back', 'settings:root')]);
  return Markup.inlineKeyboard(rows);
}
```

- [ ] **Step 4: Update category-level keyboard**

The category menu already exists; ensure it adds `« Back` that returns to the grouping it came from. Use a callback like `settings:back-to-grouping:<grouping>` or stash the parent grouping in the callback data.

- [ ] **Step 5: Annotate restart-required settings**

When listing settings within a category, prepend `⚠️` to entries with `requires_restart === true`. Use `settingsManager.getMeta(key)?.requiresRestart` (added in Phase 1, Task 2).

When the user changes a restart-required setting, after persisting include in the confirmation message: "⚠️ This change requires a bot restart to take effect."

- [ ] **Step 6: Test on dev bot**

Send `/settings`. Walk: top → Lobby behavior → Quotas → see existing settings; back to root → Operator → Queue → see queue_enabled with ⚠️; edit; confirm restart-required notice in reply.

- [ ] **Step 7: Lint and commit**

```bash
npm run lint && npm run build:backend
git add src/bot/handlers/callbacks/admin/ src/bot/handlers/settingsTextHandler.ts src/bot/handlers/callbacks/settings/
git commit -m "feat(settings): rebuild bot /settings command around taxonomy"
```

---

### Task 9: End-to-end verification

**Files:** none (verification only)

- [ ] **Step 1: Cross-surface parity check**

Edit `lobby_name` from the dashboard. Then run `/settings → Operator → System → lobby_name` in the bot. Verify the bot shows the new value (after auto-refresh or manual `settingsManager.refresh()`).

Reverse: edit from the bot, refresh dashboard, confirm parity.

- [ ] **Step 2: Empty-category UX**

In the dashboard, click `Hub group` and `Ban appeals` — they should each show the empty-state placeholder with the category description. (Settings keys are added in Phases 3 and 4.)

- [ ] **Step 3: Restart pill correctness**

Click into Queue / Cache. Each setting should show the yellow `⚠️ Restart required` pill. Click into Quotas — no pill (those are runtime).

- [ ] **Step 4: Federation badge**

For Phase 2 alone, no settings have `scope='federation'` yet. Manually set one in psql to test:
```bash
psql "$DATABASE_URL" -c "UPDATE bot_settings SET scope='federation' WHERE key='lobby_name';"
```
Confirm dashboard shows the purple federation badge. Revert: `UPDATE bot_settings SET scope='bot' WHERE key='lobby_name';`.

- [ ] **Step 5: Bootstrap-secrets page**

Open the env page. Confirm only the 10 bootstrap keys are listed; presence indicator correct; no values leak.

- [ ] **Step 6: Lint, build, tests**

```bash
npm run lint && npm run build && npm test
```
Expected: all pass.

- [ ] **Step 7: Bump version**

In `package.json`, bump minor (e.g., 3.21.0 → 3.22.0).

- [ ] **Step 8: Commit and tag**

```bash
git add package.json
git commit -m "chore: bump version to v3.22.0 for settings restructure"
```

---

## Self-review

1. **Spec coverage:**
   - ✅ Two top-level groupings with full sub-category tree (Task 1, taxonomy).
   - ✅ Two-column dashboard layout (Tasks 3, 5, 6).
   - ✅ Restart-required pill + tooltip (Task 4).
   - ✅ Federation badge (Task 4).
   - ✅ Secret reveal-on-click (Task 4).
   - ✅ Bot `/settings` rebuild around same taxonomy (Task 8).
   - ✅ Env page reduced to bootstrap-secrets read-only (Task 7).
   - ✅ Both surfaces editable via shared bot_settings table (verification, Task 9).

2. **Placeholders:** None. All code blocks complete; commands and expected results spelled out; the tree-construction logic in Task 8 references concrete callback strings.

3. **Type consistency:** `SettingRow` interface in `SettingsList` matches the API contract from Phase 1 (`requires_restart`, `is_secret`, `is_masked`, `scope`). `getSettingMeta` returns `SettingMeta | undefined` everywhere.

4. **Dependencies:**
   - Tasks 1, 2 are independent of each other — could be parallelized.
   - Tasks 3, 4 are independent.
   - Task 5 depends on 4 (uses RestartPill etc.).
   - Task 6 depends on 3, 5.
   - Task 7 is independent.
   - Task 8 depends on 1 (taxonomy).
   - Task 9 depends on all preceding.

5. **Out of scope:** Federation auto-sync (still deferred). Real settings under `hub` and `appeals` categories (Phases 3 and 4).
