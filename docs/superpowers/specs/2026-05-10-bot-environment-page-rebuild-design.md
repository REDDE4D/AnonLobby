# BotEnvironmentPage Rebuild — Design

**Date:** 2026-05-10
**Status:** Approved (brainstormed in conversation)
**Implements:** Phase 2 Task 7 of the operator-config overhaul (modified — adds a Rotate Token affordance not in the original spec).

## Context

`dashboard/src/pages/BotEnvironmentPage.tsx` is currently 833 lines. It originated as a full editor for managed-bot `.env` files: schema-driven category tabs, per-variable inline edit + validation, hot-reload-vs-restart detection, change history modal, and inline admin-group validation + topic creation flows.

Most of that surface is now obsolete:
- The admin-group wizard moved into `settings/AdminGroupCard.tsx` + `ChangeAdminGroupModal.tsx` in v3.24.3.
- `PURCHASE_TOPIC_ID` and the other operator settings (admin/backup/approval/audit/log/flag topics, lobby name, queue/cache settings, etc.) migrated from `.env` to the `bot_settings` table during Phase 1 (v3.21.0) and Phase 2 trickle (v3.24.4).
- What remains in `.env` are bootstrap-only secrets: things needed before the bot can read its own database.

The page should shrink to match. This design rebuilds it as a focused audit panel with a single mutation affordance: **rotate `BOT_TOKEN`**.

## Goal

Replace `BotEnvironmentPage.tsx` with a ~80-line read-only presence view of the 9 bootstrap env vars, plus a confirmation-gated modal to rotate `BOT_TOKEN`. No server-side changes.

## Non-goals

- No edit affordance for any key other than `BOT_TOKEN`. The other 8 stay SSH-edit-only by design — `DASHBOARD_JWT_SECRET` rotation in particular would lock the operator out of the dashboard mid-session.
- No change history view on this page. The existing `env_changes_history` table remains queryable via SQL when an audit is needed; rotation is rare enough that an inline log doesn't earn its line count for a solo maintainer.
- No new server endpoints. Existing `GET /api/bots/:id/environment` (already masks sensitive values with `***`) and `PUT /api/bots/:id/environment` are reused unchanged.
- No new permission. Page stays gated by `environment.manage`.

## Architecture

### Files

| File | Status | Lines (target) |
|---|---|---|
| `dashboard/src/pages/BotEnvironmentPage.tsx` | rewrite | ~80 |
| `dashboard/src/components/RotateBotTokenModal.tsx` | new | ~120 |
| `dashboard/src/api/envClient.ts` | unchanged | — |
| `dashboard/server/routes/envRoutes.ts` | unchanged | — |
| `dashboard/server/services/envManagementService.ts` | unchanged | — |
| `dashboard/src/components/telegram/{AdminGroupValidationCard,TopicCreationModal,TopicMappingReviewModal}.tsx` | unchanged | — (still imported by `createBot/Step2GroupsForm.tsx`) |
| `dashboard/src/components/ChangeAdminGroupModal.tsx` | unchanged | — (still imported by `settings/AdminGroupCard.tsx`) |

### Bootstrap key list (verbatim from Phase 2 spec)

```ts
const BOOTSTRAP_KEYS: { key: string; description: string; secret?: boolean }[] = [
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
```

### Page structure

```
<PageHeader title="Bootstrap secrets" />
<p>
  These are the only environment variables still required at the bootstrap layer.
  Edit them on the host in <code>.env</code>. Other operator settings →
  <a href="/settings">Settings</a>.
</p>

<ul role="list">
  {BOOTSTRAP_KEYS.map(({ key, description, secret }) => (
    <li>
      <span>{key}</span>
      {secret && <Badge>secret</Badge>}
      <p>{description}</p>
      <Badge variant={present ? 'success' : 'muted'}>
        {present ? 'set' : 'unset'}
      </Badge>
    </li>
  ))}
</ul>

<button onClick={() => setShowRotateModal(true)}>Rotate BOT_TOKEN</button>

{showRotateModal && <RotateBotTokenModal botId={...} onClose={...} />}
```

`present` is computed as `value !== '' && value !== undefined`. The server returns `'***'` for sensitive values, which still passes the presence check — no value leak. For non-secret keys (`REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`, `NODE_ENV`, `INITIAL_ADMIN_TELEGRAM_ID`) the real value is returned but only the presence badge is rendered, so no display logic depends on the value.

### Rotate modal

```
┌── Rotate BOT_TOKEN ─────────────────────────┐
│ ⚠ This replaces BOT_TOKEN in .env and       │
│   restarts the bot. Active Telegram         │
│   webhook sessions will reconnect.          │
│                                             │
│ New token: [••••••••••••••••••••••••••••]   │
│ [error message renders here on failure]     │
│                                             │
│ [ Cancel ]                    [ Rotate ]    │
└─────────────────────────────────────────────┘
```

- Input type `password` (browser hides; clipboard still works).
- Client-side regex: `^\d+:[A-Za-z0-9_-]{30,}$` (Telegram bot token format).
- Submit button disabled until token matches the regex.
- On submit:
  1. Call `updateEnvValues(botId, { BOT_TOKEN: token }, /* performRestart */ true)`.
  2. On success: invalidate `['env-values', botId]` query, close modal, show `alert()` confirming rotation (matches the existing dashboard pattern — there is no toast primitive in this codebase).
  3. On error: render server error inline, leave modal open so the operator can retry without re-typing.

### Data flow

```
BotEnvironmentPage mount
  └─ useQuery(['env-values', botId]) → GET /api/bots/:id/environment
      → { BOT_TOKEN: '***', DATABASE_URL: '***', REDIS_HOST: 'localhost', ... }
  └─ render presence list

User clicks Rotate
  └─ setShowRotateModal(true) → modal renders

User submits new token
  └─ updateEnvValues({ BOT_TOKEN }, true) → PUT /api/bots/:id/environment
      → server validates, writes .env, restarts managed bot, returns result
  └─ invalidateQueries(['env-values', botId]) → page re-fetches presence
  └─ modal closes
```

### Error handling

- `getEnvValues` failure: page renders "Failed to load environment" with a retry button (use existing `useQuery` error state — no new error UI primitive needed).
- `updateEnvValues` failure: inline error in modal, modal stays open. The user can fix the token or cancel.
- Restart failure (server-side): `updateEnvValues` returns `{ success: true, restarted: false }` — include this in the success `alert()` text as a warning ("Token updated, but restart failed — check bot status").

### Permissions

Page stays gated by `<PermissionGuard permission="environment.manage">` in `App.tsx:116`. Rotation is a write action — fits the existing permission semantics. No new role or scope.

## Testing

TDD throughout. Patterns mirror `dashboard/src/components/ChangeAdminGroupModal.test.tsx` (vitest + RTL + `vi.mock` of the client module).

### `RotateBotTokenModal.test.tsx`

- Empty input → submit button disabled.
- Invalid format ("not-a-token") → submit disabled, no API call.
- Valid format → submit enabled.
- Submit success → calls `updateEnvValues(botId, { BOT_TOKEN: 'valid' }, true)`, closes (calls `onClose`).
- Submit failure → renders error message, modal stays open (no `onClose` call).

### `BotEnvironmentPage.test.tsx`

- Loading state → renders loading indicator.
- Loaded with all 9 keys present → renders 9 list items, each with "set" badge.
- Loaded with `INITIAL_ADMIN_TELEGRAM_ID` missing → renders "unset" badge for that one only.
- Sensitive keys render the "secret" pill; non-secret keys do not.
- Click "Rotate BOT_TOKEN" → modal opens.

## Migration / Rollout

Single PR, single bump (3.24.5 → 3.24.6 expected; whatever main is at when ready). No data migration. No env schema change. The existing `env_changes_history` audit log continues to record the rotation.

After merge, on the running production bot: nothing required. The page just renders less.

## Risks

1. **Token typo bricks the bot.** Mitigation: client-side format regex (catches obvious shape errors), plus the existing `validateEnvChanges` path inside `updateEnvValues`. The env management service writes a transactional `.env.backup.<timestamp>` before each update and auto-restores it on error — but on success the backup is deleted, so a syntactically-valid-but-wrong token (e.g., a token for a different bot) will land successfully and break the bot at restart. Worst case the operator SSHes in and pastes the correct token. This is the same risk surface as the current full editor; no regression.
2. **Operator panic on first visit.** The page used to do many things; now it does almost none. Mitigation: the descriptive paragraph at the top explains where everything went and links to `/settings`.
3. **Future "I want to edit DASHBOARD_JWT_SECRET from the dashboard" request.** Out of scope. If it comes up, it's a separate spec — and the answer is probably still "no, SSH-edit only" because rotating the JWT secret invalidates the rotator's own session.

## Open questions

None. All design decisions resolved during brainstorming.
