# Design: Operator-Configurability Overhaul

Combined, phased spec covering four related changes to AnonLobby:

1. Env → DB settings migration
2. Settings restructure (dashboard + bot `/settings`)
3. Hub Group gating (federation-shared required group)
4. `/appeal` ban-appeal command (admin group + dashboard)

Phases run in order. Phase 1 and Phase 2 are foundational; Phase 3 and Phase 4 land on the new settings surface.

---

## Goals

- Reduce `.env` to bootstrap-only secrets; make every behavioral knob editable at runtime.
- One canonical settings taxonomy across both dashboard and bot `/settings`, both editable.
- Add a federation-aware required-group gate (Hub Group) without disturbing the existing rep-reward backup-group flow.
- Give permanently-banned users a structured way to request reinstatement, reviewable from admin group AND dashboard.

## Non-goals

- Federation auto-sync of shared settings (operators continue to set values per peer; flagged as follow-up).
- Multi-tenant single-database model. Each bot remains a separate deploy.
- Replacing or refactoring the existing approval (new-user) workflow.
- Adding a formal automated test suite (verification stays manual against a dev bot).

---

## Architecture overview

```
Phase 1 — Env → DB
   └── extends bot_settings table (new columns + categories)
       └── seeds defaults from existing env values at migrate time
           └── config.ts reads DB-first with env fallback for one release

Phase 2 — Settings Restructure
   └── new taxonomy (Lobby behavior / Operator+Infra)
       └── dashboard SettingsPage redesigned around tree
           └── bot /settings rebuilt to mirror tree
               └── dashboard env page reduced to bootstrap-secrets view

Phase 3 — Hub Group
   └── new settings: hub_enabled, hub_group_chat_id, hub_group_name (scope=federation)
       └── new column users.hub_verified_at
           └── new hubGateMiddleware after checkBannedMiddleware
               └── chat_member subscription on hub group revokes verification

Phase 4 — /appeal
   └── new table ban_appeals + settings: appeal_enabled, appeal_cooldown_hours, APPEALS_TOPIC_ID
       └── /appeal command bypasses ban check (perm bans only)
           └── posts to admin group APPEALS_TOPIC_ID + dashboard AppealsPage
               └── approve auto-unbans; reject prompts admin for reason
```

---

## Phase 1 — Env → DB Migration

### Stays in env (bootstrap secrets)

`BOT_TOKEN`, `DATABASE_URL`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`, `NODE_ENV`, `DASHBOARD_JWT_SECRET`, `DASHBOARD_API_KEY`, `INITIAL_ADMIN_TELEGRAM_ID`.

These are either secrets, connection-bootstrap (chicken-egg with DB), or strictly bootstrap-once.

### Moves to `bot_settings`

| Env var | Setting key | Category | requires_restart |
| --- | --- | --- | --- |
| `ADMIN_GROUP_CHAT_ID` | `admin_group_chat_id` | groups | no |
| `BACKUP_GROUP_CHAT_ID` | `backup_group_chat_id` | groups | no |
| `BACKUP_GROUP_REPUTATION_THRESHOLD` | `backup_group_reputation_threshold` | groups | no |
| `LOBBY_NAME` | `lobby_name` | system | no |
| `APPROVAL_TOPIC_ID` | `approval_topic_id` | topics | no |
| `AUDIT_LOG_TOPIC_ID` | `audit_log_topic_id` | topics | no |
| `BOT_LOG_TOPIC_ID` | `bot_log_topic_id` | topics | no |
| (other `*_TOPIC_ID` env vars) | `*_topic_id` | topics | no |
| `TELEGRAM_API_ROOT` | `telegram_api_root` | system | yes |
| `TELEGRAM_FILES_ROOT` | `telegram_files_root` | system | yes |
| `QUEUE_ENABLED` | `queue_enabled` | queue | yes |
| `QUEUE_WORKER_CONCURRENCY` | `queue_worker_concurrency` | queue | yes |
| `QUEUE_JOB_TIMEOUT` | `queue_job_timeout` | queue | yes |
| `CACHE_DEFAULT_MAX_SIZE` | `cache_default_max_size` | cache | yes |
| `CACHE_SMALL_MAX_SIZE` | `cache_small_max_size` | cache | yes |
| `MESSAGE_MAPPING_RETENTION_DAYS` | `message_mapping_retention_days` | lifecycle | no |
| `SKIP_PENDING_UPDATES_ON_RESTART` | `skip_pending_updates_on_restart` | lifecycle | no |
| `CLEAR_QUEUES_ON_RESTART` | `clear_queues_on_restart` | lifecycle | no |
| `DASHBOARD_ENABLED` | `dashboard_enabled` | dashboard | yes |

The migration script reads each env var at migration time and seeds the corresponding row's `value` JSONB. If the env var is unset, the documented default is used.

### `bot_settings` schema additions

New columns (added via migration):

- `requires_restart` (BOOLEAN NOT NULL DEFAULT false)
- `is_secret` (BOOLEAN NOT NULL DEFAULT false) — masks value in API responses; reveal-on-click in UI
- `scope` (TEXT NOT NULL DEFAULT 'bot') — `'bot'` or `'federation'`. Phase 1 only adds the column. Federation auto-sync is out of scope.

Existing `category` enum is extended with: `groups`, `topics`, `cache`, `queue`, `lifecycle`, `dashboard`, `hub`, `appeals`.

### Dual-read transition

For one release after the migration ships, `config.ts` reads via `settingsManager.get(key) ?? envValue`. The env fallback is deleted in the next release. This means:

- Operators can deploy the migration release without immediately wiping their `.env`.
- Editing the dashboard takes precedence over env for moved keys.
- Removing env vars before the cutover release is safe (defaults seeded from env at migration time persist in DB).

### Code changes

- `src/utils/config.ts` — moved keys read via `settingsManager.get` with env fallback (one release).
- `src/utils/settingsManager.ts` — extended to handle the new categories and `requires_restart`/`is_secret` flags.
- `src/bot/services/settingsService.ts` — `formatSettingValueForDisplay` masks secrets; new helpers for scope.
- New migration: `db/migrations/NNN_extend_bot_settings.sql` (column adds, category enum extension, default seeding).

---

## Phase 2 — Settings Restructure

### Taxonomy

Two top-level groupings, each with sub-categories. Both surfaces (dashboard + bot `/settings`) use this exact tree.

**Lobby behavior**
- `quotas` — weekly/initial requirements
- `moderation` — warning/ban automation, spam thresholds
- `relay` — batching, throttling, dedup window
- `aliases` — length, validation, global toggle
- `rate_limits` — per-user/global rate limit settings
- `appeals` (new in Phase 4) — `appeal_enabled`, `appeal_cooldown_hours`
- `hub` (new in Phase 3) — `hub_enabled`, `hub_group_chat_id`, `hub_group_name`

**Operator / Infra**
- `groups` — admin/backup group chat IDs and rep threshold
- `topics` — admin-group topic IDs (audit, approval, appeals, etc.)
- `cache` — cache sizes
- `queue` — queue worker tuning
- `lifecycle` — retention days, restart behavior toggles
- `dashboard` — dashboard-related toggles
- `system` — lobby name, Telegram API roots, miscellany

### Dashboard `SettingsPage`

- Two-column layout: left rail = top-level grouping with sub-category nodes; right pane = settings list with inline editors.
- Existing search bar searches across all settings.
- `is_secret` settings render masked with reveal-on-click.
- `requires_restart` settings show a yellow "Restart required" pill with tooltip explaining the restart constraint.
- Edit access continues to require admin role (existing auth).

### Bot `/settings` command

Rebuilt to mirror the same tree:

- Top-level menu: two buttons — "Lobby behavior" / "Operator". (Operator-tab access: admin only, as today.)
- Drill down to sub-category, then to individual settings.
- Editing in Telegram writes to the same `bot_settings` rows (single source of truth).
- Settings flagged `requires_restart` show a ⚠️ prefix.

### Dashboard env page

Reduced to a "Bootstrap Secrets" view listing only the env-stays vars. Most fields are read-only; values are masked. Operators edit `.env` on the host directly. This page exists for visibility and audit, not editing.

### Code changes

- `dashboard/src/pages/SettingsPage.tsx` — replace flat-with-tabs layout with tree+pane.
- `dashboard/src/utils/settingsMeta.ts` — augment metadata with grouping (Lobby vs Operator).
- `dashboard/src/pages/EnvPage.tsx` (or current equivalent) — slim down to read-only bootstrap list.
- `src/bot/handlers/settings/*` — rebuild `/settings` menu to match the tree.

---

## Phase 3 — Hub Group Gating

### Settings (added in `bot_settings`)

- `hub_enabled` (bool, default false, scope=federation, category=hub)
- `hub_group_chat_id` (string, default "", scope=federation, category=hub)
- `hub_group_name` (string, default "", scope=federation, category=hub) — *not* shown to users (gate message is generic), but useful for operator-side audit log entries and dashboard display.

`scope=federation` is informational in Phase 3. Federation auto-sync is a follow-up; operators must set the same values on each peer for now. The dashboard SettingsPage shows a "Federation-shared" badge on `scope=federation` keys.

### Schema

New migration adds:

```sql
ALTER TABLE users
  ADD COLUMN hub_verified_at TIMESTAMP WITH TIME ZONE;
CREATE INDEX idx_users_hub_verified_at ON users (hub_verified_at);
```

`hub_verified_at IS NULL` ⇒ not verified (or revoked).

### Middleware order

Updated chain in `src/bot/index.ts`:

1. `privateOnlyMiddleware`
2. `authMiddleware`
3. `checkBannedMiddleware` — modified to allow `/appeal` through for permanently-banned users (Phase 4).
4. **`hubGateMiddleware`** (NEW) — runs only if `settingsManager.get('hub_enabled') === true`.
5. `commandsHandler` (existing)
6. … (rest unchanged)

### `hubGateMiddleware` behavior

```
# Always exempt /appeal so a banned non-hub-member can still submit an appeal
if ctx.message?.text and ctx.message.text.startsWith('/appeal'):
    return next()

if hub_enabled and ctx.dbUser.hub_verified_at is null:
    chatId = settings.hub_group_chat_id
    if not chatId:
        log error "hub_enabled but no hub_group_chat_id"; allow through (fail-open on misconfig)
        return next()
    try:
        member = await ctx.telegram.getChatMember(chatId, ctx.from.id)
    except err:
        log error; reply with gate message; stop
        return
    if member.status in {member, administrator, creator, restricted}:
        await markHubVerified(ctx.dbUser.id)
        return next()
    else:
        await replyGateMessage(ctx)
        return
return next()
```

Notes:

- "restricted" counts as a member (Telegram still considers them in the chat, just limited). "left", "kicked" do not count.
- `markHubVerified` sets `hub_verified_at = NOW()`.
- Misconfiguration (enabled but no chat ID) fails open with a logged error rather than locking everyone out.

### Gate message (generic)

Plain text reply, no buttons, no invite link:

> "This bot is only accessible to verified members."

(Per design decision: entirely generic — no group name disclosed.)

### `chat_member` subscription

- Bot subscribes to `chat_member` updates from the hub group via Telegraf's `bot.on('chat_member', …)`.
- On status transition to `left | kicked | banned`, set `users.hub_verified_at = NULL` for that user. The user is soft-blocked on next interaction.
- Bot must be a member of the hub group. If not, the subscription receives no events — flagged in audit log on hub-enable if a startup health check fails.

### Retroactive enforcement

- Toggling `hub_enabled` from false → true OR changing `hub_group_chat_id` triggers a single SQL update: `UPDATE users SET hub_verified_at = NULL`.
- All users hit the gate on their next interaction (per the "Verify all on next interaction" decision).
- Audit-logged so operators see a clear "verification reset for N users" entry.

### Bot-as-hub-member health check

On bot startup (or when `hub_enabled` flips to true), call `getChatMember(hub_group_chat_id, bot.id)`:

- If bot is not a member or not allowed to read membership, log error, post audit-log alert, and proceed in fail-open mode for the gate (with a noisy warning) until the operator fixes setup.

### Interaction with bans and `/appeal`

`hubGateMiddleware` runs after `checkBannedMiddleware`. Banned users never reach the gate for normal traffic — they're blocked first. The exception is `/appeal` (Phase 4): it's allowed past the ban check AND past the hub gate, so a permanently-banned user who isn't hub-verified can still submit an appeal. This is enforced by the early `/appeal`-prefix exemption at the top of `hubGateMiddleware` (see pseudocode above).

### Code changes

- New: `src/bot/middleware/hubGate.ts`
- New: `src/bot/services/hubGroupService.ts` (helpers: `markHubVerified`, `revokeHubVerification`, `isHubVerified`, startup health check)
- New: `src/bot/handlers/chatMember.ts` (or extend existing chat_member handler) for subscription
- Modified: `src/bot/index.ts` — register middleware + chat_member listener
- Modified: `src/bot/services/settingsService.ts` — handle `hub_enabled` toggle (clear `hub_verified_at` retroactively)
- New migration: `db/migrations/NNN_add_hub_verification.sql`

---

## Phase 4 — `/appeal` Command

### Settings

- `appeal_enabled` (bool, default true, category=appeals)
- `appeal_cooldown_hours` (int, default 24, min 1, max 720, category=appeals)
- `appeals_topic_id` (string, default "", category=topics) — dedicated topic in admin group for appeals (per design decision)

### Schema

New migration:

```sql
CREATE TYPE appeal_status AS ENUM ('pending', 'approved', 'rejected');

CREATE TABLE ban_appeals (
  id              SERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason          TEXT NOT NULL,
  status          appeal_status NOT NULL DEFAULT 'pending',
  decision_reason TEXT,
  decided_by      BIGINT,
  created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  decided_at      TIMESTAMP WITH TIME ZONE
);

CREATE INDEX idx_ban_appeals_user_status_created
  ON ban_appeals (user_id, status, created_at DESC);
CREATE INDEX idx_ban_appeals_status_created
  ON ban_appeals (status, created_at DESC);
```

### `/appeal` command

Routed in `commandsHandler`. Special-cased to bypass `checkBannedMiddleware`: the simplest implementation is to handle `/appeal` inside `checkBannedMiddleware` itself — when `ctx.message?.text?.startsWith('/appeal')` and the user is permanently banned, fall through to `next()` instead of returning the ban notice.

#### Eligibility checks (in order)

1. `appeal_enabled` is true → otherwise reply: "Appeals are not available."
2. User is permanently banned (`is_banned = true AND banned_until IS NULL`) → otherwise reply: "You don't have an active permanent ban to appeal."
3. No `pending` appeal exists for this user → otherwise reply: "You already have a pending appeal. Please wait for a decision."
4. Latest `rejected` appeal (if any) is older than `appeal_cooldown_hours` → otherwise reply with remaining cooldown time.
5. Reason text is provided (`/appeal <reason>`) and `1 <= len(reason) <= 500` → otherwise reply with usage hint.

#### On success

- Insert row with `status='pending'`, `reason`, `created_at=NOW()`.
- Reply to user: "Your appeal has been submitted. You'll be notified of the decision."
- Fan out:
  - Post to admin group `appeals_topic_id` (or `admin_group_chat_id` thread root if topic ID unset) with: user's display info (anonymized as in current admin notifications), original ban reason + date, the appeal reason verbatim, and two inline buttons `Approve` / `Reject`.
  - Emit a websocket event so the dashboard `AppealsPage` shows the new pending appeal in real time.

### Approve flow

- Inline button `Approve` (admin group) OR dashboard "Approve" action.
- Both call the same backend handler (`appealService.approve(appealId, decidedBy)`):
  - Set `status='approved'`, `decided_at=NOW()`, `decided_by=adminId`.
  - Call existing `unbanUser(userId)` service.
  - DM the user: "Your appeal was approved. You're unbanned." (Sent via `bot.telegram.sendMessage` directly, bypassing middleware so no ban check applies.)
  - Audit-log the action.
  - Edit the original admin-group post to show "Approved by {admin}".

### Reject flow

- Inline button `Reject` opens a text-input session (existing pattern in `moderationTextHandler`) prompting admin for `decision_reason` (max 500 chars).
- Dashboard reject opens a modal with the same input.
- Backend handler `appealService.reject(appealId, decidedBy, decisionReason)`:
  - Set `status='rejected'`, `decided_at`, `decided_by`, `decision_reason`.
  - DM user: "Your appeal was rejected: {decision_reason}".
  - Cooldown clock starts from `decided_at`.
  - Audit-log.
  - Edit the admin-group post to show "Rejected by {admin}: {reason}".

### Notifying banned user

`bot.telegram.sendMessage(userId, …)` skips the middleware chain and reaches a banned user. Used here for both approval and rejection notifications.

### Dashboard `AppealsPage`

- New page nested under "Lobby behavior" → "Appeals" in dashboard navigation.
- Tabs: Pending | Decided.
- Pending tab: list of pending appeals with user info, ban context, appeal text, age, Approve/Reject buttons.
- Decided tab: filterable by status, date range, decided_by; read-only.
- Real-time updates via existing socket.io.

### Code changes

- New: `src/bot/services/appealService.ts` (createAppeal, approve, reject, listPending, getEligibility, isCooldownActive)
- New: `src/bot/handlers/commands/appealCommand.ts`
- Modified: `src/bot/middleware/auth.ts` (`checkBannedMiddleware`) — let `/appeal` through for permanently-banned users
- New: `src/bot/handlers/callbacks/appeal/` (approveCallback, rejectCallback, rejectTextInputHandler)
- New: `src/api/routes/appealsRoutes.ts` (list, approve, reject)
- New: `dashboard/src/pages/AppealsPage.tsx` (+ supporting components)
- New: `dashboard/src/api/appealsClient.ts`
- New migration: `db/migrations/NNN_add_ban_appeals.sql`

---

## Cross-cutting concerns

### Audit logging

All settings changes already audit-log via `auditLog`. Phase 3 hub events (verification, revocation, retroactive reset) and Phase 4 appeal decisions are added to the same audit-log surface. Bot writes audit events to the existing `AUDIT_LOG_TOPIC_ID` (now `audit_log_topic_id` setting).

### Versioning

Per project policy in CLAUDE.md, each phase bumps the patch version. Phase 1 + 2 likely roll into one minor (3.21.0). Phase 3 → 3.22.0. Phase 4 → 3.23.0. Final numbers TBD at release.

### Verification

Manual against a dev bot. The plan should include explicit dev-bot test scripts per phase:

- Phase 1: edit a moved setting in dashboard, confirm bot picks it up; remove the env var, confirm DB value still applies.
- Phase 2: edit each category from both dashboard and bot `/settings`; confirm parity.
- Phase 3: enable hub on a dev bot with a dev hub group; verify gate fires for new user, retroactively for existing users; leave hub group, confirm revocation; rejoin, confirm re-verification.
- Phase 4: ban a test user permanently, run `/appeal`, approve from admin group + reject from dashboard; verify cooldown enforcement.

### Rollback

- Phase 1: revert one release (env reads still in code as fallback).
- Phase 2: dashboard rollback is independent; bot `/settings` rebuild can be reverted via deploy.
- Phase 3: feature-flagged via `hub_enabled`; flipping false restores prior behavior immediately.
- Phase 4: feature-flagged via `appeal_enabled`; flipping false hides command and dashboard page.

### Risks / known gotchas

- **Federation drift on hub setting** — operators must coordinate `hub_group_chat_id` across peers. Mismatched values produce confusing UX where joining one bot's hub doesn't unlock another. Documented in the operator guide; auto-sync deferred.
- **`/appeal` bypass placement** — putting the bypass inside `checkBannedMiddleware` is the least invasive, but mistakes here let banned users send arbitrary commands. The bypass MUST match `/appeal` (and only `/appeal`) at the very start of the message text.
- **`chat_member` events require admin OR membership** — for private hub groups with strict privacy, the bot may need admin to receive `chat_member`. Documented.
- **Restart-apply settings can be edited but won't take effect** until the next bot restart. The yellow pill is the only signal — a confused operator could think nothing is happening. Mitigated by tooltip and audit log entry "edited (requires restart)".

### Open questions / follow-ups

- **Federation auto-sync of `scope=federation` settings** — design a federation-push API in a follow-up spec.
- **Backup group rename** — none. Backup group keeps its existing meaning (rep-reward invite). Hub group is a separate setting.
- **Per-feature topic IDs** — once `appeals_topic_id` is added, consider whether other admin notifications deserve their own topics (out of scope here).
