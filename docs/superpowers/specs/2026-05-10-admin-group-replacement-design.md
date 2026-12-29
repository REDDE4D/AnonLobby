# Admin Group Replacement — Design

**Date:** 2026-05-10
**Author:** Sebastian (with Claude)
**Status:** Draft, awaiting plan
**Related:** `2026-05-08-operator-config-overhaul-design.md` (Phase 1 moved settings to DB; this spec fixes the workflow that broke as a result)

## Background

Phase 1 of the operator-config overhaul moved `ADMIN_GROUP_CHAT_ID` and three forum topic IDs (`APPROVAL_TOPIC_ID`, `AUDIT_LOG_TOPIC_ID`, `BOT_LOG_TOPIC_ID`) from environment variables to the `bot_settings` table. The bot reads from DB; env values are a one-release fallback.

The dashboard's "switch / replace admin group" wizard predates Phase 1. It still lives on `BotEnvironmentPage` and writes via `updateEnvValues(...)` (an env-file write path). After Phase 1, those env writes go to a place the running bot ignores, so the wizard no longer accomplishes what operators expect.

The wizard's *Telegram interaction logic* (validating bot membership, detecting forum topics, creating missing topics) is sound and stays. The bug is the *write target*.

`flag_topic_id` is still env-only and is being migrated to DB in a separate small PR (task #2 in the work order). This spec assumes that migration lands first; if it slips, the wizard ships without flag in its mapping list.

## Goals

1. Operators can replace the admin group from the dashboard, with bot-membership and topic validation, and have the change actually take effect.
2. Single source of truth for these values: `bot_settings`. No env writes for `admin_group_chat_id` or any DB-backed `*_topic_id`.
3. Fail-closed: invalid chat IDs cannot be saved.
4. No write-path duplication — reuse the existing bot HTTP `settingsService.updateSetting()` path so the audit-log + cache-refresh + Phase 3 hub side-effects continue to fire.

## Non-goals

- Bot `/settings` workflow for admin-group replacement (deliberately dashboard-only; bot just refuses these keys).
- Removing the env-vars page entry point entirely (deferred to Phase 2 cleanup).
- Migrating `purchase_topic_id` env → DB.
- Rewriting the wizard UI; only the save handler is rewired.

## Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│ Dashboard frontend                                                   │
│ SettingsPage → 'groups' category                                     │
│   <AdminGroupCard /> (NEW) renders above SettingsList                │
│       ├── reads admin_group_chat_id, *_topic_id from settings query │
│       └── "Validate & configure" button opens ChangeAdminGroupModal │
│ ChangeAdminGroupModal (existing 3-step wizard, save handler rewired)│
└──────────────────────────────────────────────────────────────────────┘
                                  │ POST /api/admin-group/apply
                                  ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Dashboard server: adminGroupRoutes.ts (NEW)                          │
│ POST /api/admin-group/apply  (auth + topics.manage + CSRF)           │
│   1. Resolve bot token (existing helper, lifted into shared module). │
│   2. validateAdminGroupAccess(token, chatId) — re-check, fail closed.│
│   3. Build updates[]: admin_group_chat_id + each mapped topic_id.    │
│   4. Call bot HTTP: PUT /api/settings/batch (NEW).                   │
│   5. Return { ok, applied }.                                         │
└──────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────┐
│ Bot HTTP API (src/api/routes/settingsRoutes.ts)                      │
│ PUT /api/settings/batch (NEW)                                        │
│   body: { updates: [{ key, value }, ...] }                           │
│   → settingsService.updateMultipleSettings(updates, adminId)         │
│       (refactored to wrap loop in withTransaction)                  │
│   → settingsManager.refresh() once at end                            │
└──────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────┐
│ settingsService.updateSetting() side-effect block (existing)         │
│   ADD: when key === 'admin_group_chat_id' and value changed →        │
│        auditSystemEvent('🏢 Admin Group Changed', `${old} → ${new}`)│
│   All other side-effects (refresh, hub_*) untouched.                 │
└──────────────────────────────────────────────────────────────────────┘
```

## Components

### Frontend (dashboard/src)

**NEW: `src/components/settings/AdminGroupCard.tsx`**
- Renders only when `categoryId === 'groups'`.
- Reads `admin_group_chat_id` (and topic ids) from current settings query.
- Shows current chat id, last-known title (if available from a recent validation run, optional), and a "Validate & configure" button.
- Button opens `ChangeAdminGroupModal`. After modal `onSaved`, invalidates settings query so the card reflects the new value.

**EDIT: `src/pages/SettingsPage.tsx`**
- Inject `<AdminGroupCard />` above `<SettingsList />` when active category is `'groups'`. Conditional rendering only.

**EDIT: `src/components/ChangeAdminGroupModal.tsx`**
- Replace `await updateEnvValues(botId, updates, false)` with `await applyAdminGroup(botId, { chatId, topicIds })`.
- Drop the "A bot restart is required" alert text — settings change is hot-reload.
- Wizard UX (3 steps: validate → topics → confirm) stays.

**NEW: `src/api/adminGroupClient.ts`**
- Exports `applyAdminGroup(botId, payload)` that POSTs to `/api/admin-group/apply`.

**EDIT: `src/utils/settingsMeta.ts`**
- Add `editorMode: 'wizard'` (or equivalent flag) to entries for `admin_group_chat_id`, `approval_topic_id`, `audit_log_topic_id`, `bot_log_topic_id`. (After task #2: `flag_topic_id`.)

**EDIT: `src/components/settings/SettingEditor.tsx`** (or whichever component renders the inline editor)
- When meta has `editorMode === 'wizard'`, render a disabled state with the value + a small "Use the Admin Group wizard above" hint.

**EDIT: `src/pages/BotEnvironmentPage.tsx`**
- Add a small banner at the top of the "Group Chat IDs" category: "These values are now managed via Settings → Groups." Fields stay editable for one release as a safety net (env values are fallback only); full removal is deferred Phase 2 cleanup.

### Dashboard server (dashboard/server)

**NEW: `dashboard/server/routes/adminGroupRoutes.ts`**
- `POST /api/admin-group/apply` with `requireAuth + requirePermission('topics.manage') + csrfProtection`.
- Body: `{ botId: string, chatId: string, topicIds: { approval?: string, auditLog?: string, botLog?: string, flag?: string } }`.
- Steps: resolve token → re-validate → call bot batch endpoint → return.
- Returns 400 with `{ ok: false, error }` on validation failure; 502 if bot HTTP returns an error; 200 `{ ok: true, applied: {...} }` on success.

**EDIT (extract): shared bot-token resolver**
- `getBotTokenById()` currently lives in `dashboard/server/routes/telegramRoutes.ts`. Lift to `dashboard/server/services/botTokenResolver.ts` (or similar) so both routes share it. No behavior change.

**EDIT: `dashboard/server/index.ts`**
- Mount the new router at `/api/admin-group`.

### Bot side (src/)

**EDIT: `src/api/routes/settingsRoutes.ts`**
- Add `PUT /api/settings/batch` (admin-required, same auth as the existing single-key PUT).
- Body: `{ updates: [{ key: string, value: any }, ...] }`. Validate body shape; reject empty arrays.
- Call `updateMultipleSettings(updates, adminTelegramId)` and respond with the array of updated settings.
- One `settingsManager.refresh()` at the end.

**EDIT: `src/bot/services/settingsService.ts`**
- Refactor `updateMultipleSettings()` to wrap its loop in `withTransaction()` (from `src/db/transactions.ts` — existing helper per CLAUDE.md). On any failure, transaction rolls back; the function re-throws as before.
- Add a side-effect clause in `updateSetting()`:
  ```
  if (key === 'admin_group_chat_id' && oldParsedValue !== parseSettingValue(updated)) {
    await auditSystemEvent(
      '🏢 Admin Group Changed',
      `Old: ${oldParsedValue || '(empty)'}, New: ${parseSettingValue(updated) || '(empty)'}`
    );
  }
  ```

**EDIT: `src/bot/handlers/settingsTextHandler.ts`**
- Define a constant `WIZARD_LOCKED_KEYS = new Set(['admin_group_chat_id','approval_topic_id','audit_log_topic_id','bot_log_topic_id','flag_topic_id'])`.
- Before the `updateSetting()` call, if the pending key is in this set, reply with: `🔒 This setting is configured via the dashboard wizard. Open Settings → Groups in the dashboard.` and return early. Do NOT write to DB.

## Data flow

1. Operator opens Settings → Groups in dashboard.
2. `AdminGroupCard` shows current `admin_group_chat_id` and the four topic IDs.
3. Operator clicks "Validate & configure". Modal opens.
4. Operator enters new chat ID. Frontend calls existing `validateAdminGroupAccess` (Telegram check via dashboard server). Validation result drives the next step.
5. If forum: operator maps detected topics or creates missing ones. Topic IDs populated into modal state.
6. On confirm: modal calls `applyAdminGroup(botId, { chatId, topicIds })`.
7. Dashboard server re-validates the chat (catches races), then PUTs to bot's `/api/settings/batch`.
8. Bot's batch route calls `updateMultipleSettings` inside a transaction. Per-key side-effects fire (audit-log entries; one cache refresh at the end). New `admin_group_chat_id` audit event fires.
9. Modal closes. Frontend invalidates settings query. `AdminGroupCard` re-renders with the new values.

## Error handling

| Failure | Response | UX |
|---|---|---|
| Token not found | 404 from dashboard route | Modal shows "Bot token unavailable" |
| Telegram validation fails (chat id wrong, bot not admin, missing perms) | 400 with `{ ok: false, error }` | Modal returns to validate step with error visible |
| Bot HTTP unreachable | 502 from dashboard route | Modal shows generic error; operator retries |
| `updateMultipleSettings` partial failure | Transaction rolls back; bot returns 400 | Modal shows the offending key + error |
| CSRF / permission missing | 403 / 419 | Standard dashboard handling |

## Testing strategy

No local Postgres / Docker available. DB-bound tests use `it.skip` with a TODO comment, matching Phase 3's `tests/hubGroupService.test.ts` pattern.

| Test | Tool | Location | DB? |
|---|---|---|---|
| Bot batch endpoint shape, calls `updateMultipleSettings`, 400 on bad body | Jest, mock service | `tests/api/settingsRoutes.batch.test.ts` (NEW) | mock |
| `updateMultipleSettings` rolls back on mid-loop failure | Jest, mock `withTransaction` and `query` | extend existing settings test or new file | mock |
| `admin_group_chat_id` audit side-effect fires once with old→new | Jest, mock `auditLog` | settings side-effect test file | mock |
| Dashboard route rejects invalid chat | Jest, mock validator + bot client | `dashboard/server/routes/adminGroupRoutes.test.ts` (NEW) | mock |
| Dashboard route forwards updates on success | Jest, mock validator + bot client | same file | mock |
| `ChangeAdminGroupModal.handleSave` calls `applyAdminGroup` not `updateEnvValues` | Vitest + RTL | `dashboard/src/components/ChangeAdminGroupModal.test.tsx` (NEW) | n/a |
| `AdminGroupCard` renders only on `groups` category, opens modal | Vitest + RTL | `dashboard/src/components/settings/AdminGroupCard.test.tsx` (NEW) | n/a |
| `admin_group_chat_id` in SettingsList renders disabled with wizard hint | Vitest + RTL | extend SettingsList tests | n/a |
| Bot `/settings` text-input refuses wizard-locked keys | Jest, mock `updateSetting` | `tests/handlers/settingsTextHandler.test.ts` (NEW or extend) | mock |
| Real `updateMultipleSettings` against PG | — | DB-bound `it.skip` w/ TODO | needs PG |

Verification commands (per Constraints):
- `npm run build:backend`
- `cd dashboard && npm run build`
- `cd dashboard && npm test`
- `npx jest <new test file paths>`

## Migration & rollout

- **No new DB migration in this PR.** Keys already exist in `bot_settings` (added by migration 128). `flag_topic_id` is added by task #2 — assumed to land first.
- **Settings cache**: hot-reload after batch. Operators don't need to restart.
- **`BotEnvironmentPage` entries**: stay editable for one release as a safety net. Banner directs operators to the new path. Full removal is Phase 2 cleanup.
- **Operator runbook update**: Settings → Groups is the new path. Add to docs as part of the implementation PR.

## Risks

| Risk | Mitigation |
|---|---|
| Dashboard server can't reach bot HTTP API | Existing settings UI already uses this path successfully. No new infrastructure. |
| Race: operator validates, group changes (bot kicked) before save | Server re-validates inside `/api/admin-group/apply` before calling bot. |
| Partial settings update | Transaction wrap rolls back on any failure. |
| Operator bypasses lockout via `/settings` text edit | Lockout enforced server-side in bot's text-input handler — refusal regardless of UI. |
| `purchase_topic_id` referenced in wizard `TOPIC_CONFIG` but env-only | Wizard conditionally hides/disables purchase mapping; `purchase` env-vars unchanged. |
| Deferred env-page cleanup leaves stale UX | Banner explicitly directs operators to new path. Cleanup tracked separately. |

## Out of scope (deferred)

- Removing admin-group section from `BotEnvironmentPage` entirely.
- Migrating `purchase_topic_id` env → DB.
- Adding a generic `locked_via_wizard` schema flag on `bot_settings` (this PR uses a hardcoded set).
- Telegram-side `/admin-group` wizard command.

## Implementation ordering

1. **Land task #2 first** (`fix/flag-topic-setting`): adds `flag_topic_id` to DB. Independent, small.
2. **Then this PR** (`fix/admin-group-replacement`): depends on flag_topic_id existing in DB so the wizard can include it from day one.
3. (Then task #3 `feat/operator-config-phase-4` proceeds independently off main.)
