# Cross-Bot Copy Features — Design

**Date:** 2026-06-07
**Status:** Approved (pending spec review)

Two dashboard features that copy data across independent bot instances:

1. **Copy a user** from one bot to another (federation-independent) — identity + role + approval, no stats.
2. **Copy settings** from an existing bot when provisioning a new one — operator-selected categories.

Both run through the dashboard's orchestration layer and the bots' canonical HTTP APIs. Neither writes Postgres directly.

---

## Background / Architecture Context

- Each bot is a **separate PostgreSQL instance**; users and `bot_settings` are local to a bot's DB. Bots are coordinated by the dashboard (MongoDB registry in `dashboard/server/services/botRegistry.ts`).
- A federation **transfer** already exists: `GET /api/federation/transfer-data/:telegramId` (read source) → `POST /api/federation/receive-transfer` (apply on target), with the dashboard updating the federation assignment and archiving the source. We reuse the read endpoint and extend the apply endpoint, but **do not** touch federation assignment or the source.
- Settings are managed via the bot's own API: `GET /api/settings`, `PUT /api/settings/:key`, `PUT /api/settings/batch`. Never direct Postgres (preserves audit + side-effect blocks).

Key files:
- Bot API: `src/api/routes/federationRoutes.ts`, `src/api/routes/settingsRoutes.ts`
- Dashboard server: `dashboard/server/routes/federation/*`, `dashboard/server/routes/provisioningRoutes.ts`, `dashboard/server/services/provisioningService.ts`, `dashboard/server/services/botRegistry.ts`
- Dashboard frontend: user-detail drawer, provisioning/deploy wizard.

---

## Feature 1 — Copy User to Another Bot (Federation-Independent)

> **Discovered during planning:** This feature is **already implemented end-to-end** and is federation-independent. The only gap versus this spec is that it **copies stats**, which violates the "no stats" requirement. Feature 1 is therefore a *surgical correction* to one bot-side endpoint, not a new build.

### What already exists (do not rebuild)
- **UI:** `dashboard/src/components/userDetail/DashboardActions.tsx:130` renders a "Copy to Bot" button (shown when `isMultiBot`, i.e. >1 registered bot — not federation-gated). It opens `dashboard/src/components/userDetail/CopyToBotModal.tsx` with an all-bots target picker and Overwrite/Skip conflict handling.
- **Client:** `copyUserToBot()` in `dashboard/src/api/crossBotApi.ts:224` → `POST /api/cross-bot-users/copy`.
- **Dashboard route:** `dashboard/server/routes/crossBotUserManagementRoutes.ts:34` — fetches the profile from the source bot via `GET /api/users/by-telegram-id/:telegramId`, posts it to the target bot via `POST /api/users/import-profile`, passes through `user_exists`/`alias_taken` conflicts, and audit-logs `cross_bot.user_copy`. Uses `getAllBots()` → federation-independent. ✓
- **Bot endpoints:** `src/api/routes/users/userTransferRoutes.ts` — `GET /by-telegram-id/:telegramId` (read) and `POST /import-profile` (create-or-overwrite).

### The gap (the only thing to change)
`import-profile` (`src/api/routes/users/userTransferRoutes.ts:53`) currently writes `reputation`, `weekly_media_count`, and `initial_media_count` onto the target user (lines 117-118, 121, 134, 143). Per decision: **copies must carry no stats.**

### Required change (decisions: strip stats; keep current field set)
In `POST /api/users/import-profile`:
- **New-user INSERT:** hard-default `reputation = 0`, `weekly_media_count = 0`, `initial_media_count = 0`. Ignore any incoming stat values from the request body.
- **Overwrite UPDATE:** remove `reputation`, `weekly_media_count`, and `initial_media_count` from the `SET` clause entirely, so an overwrite leaves the existing target user's stats untouched (neither copied from source nor zeroed).
- Identity/role/approval handling is unchanged: `alias`, `role`/`role_id` (resolved by name on target), `is_whitelisted`, `first_name`/`last_name`/`username`, and `is_approved = TRUE` on insert.
- **Out of scope (keep current field set):** do not add `profile_bio`, `custom_reactions`, or `language_code`.

The dashboard route, modal, picker, conflict flow, audit log, and federation-independence need **no changes**. `GET /by-telegram-id` may keep returning stats (it's a read used elsewhere); `import-profile` simply stops persisting them.

### Error Handling
Unchanged — existing behavior already surfaces fetch/import failures and the `user_exists`/`alias_taken` conflict responses.

### Out of Scope
Bulk copy, a standalone copy tool page, copying stats or ban status, copying bio/reactions/language, syncing future changes (point-in-time copy).

---

## Feature 2 — Copy Settings When Provisioning a New Bot

### Intent
When creating a managed (dashboard-provisioned) bot, optionally seed its `bot_settings` from an existing template bot, so a new bot inherits tuned quotas/moderation/relay config instead of bare defaults.

### Entry Point (UI)
- A new optional step in the **managed provisioning (deploy) wizard**: **"Copy settings from existing bot"**.
- Operator picks a **template bot** and checks which **categories** to copy.

### Categories Offered (copy-safe allowlist, default-checked)
`quotas`, `moderation`, `relay`, `aliases`, `rate_limits`, `appeals`.

### Categories Excluded From the Picker (never offered)
`groups`, `topics`, `system`, `dashboard`, `cache`, `queue`, `lifecycle`, `hub`. These carry per-bot identity/secret/infra values (group & topic chat IDs, bot token, `telegram_api_root`/`telegram_files_root`, `lobby_name`) that must not point a new bot at the template's Telegram resources. As a backstop, any `is_secret = true` key is hard-excluded even if its category were somehow selected.

### Flow
Provisioning runs exactly as today: create DB → run migrations (which seed default settings) → start bot → health check. A new step is appended inside the existing `provisionBot` pipeline, after the new bot's API is confirmed healthy:

1. `GET /api/settings` on the **template** bot.
2. Filter to the operator-selected categories; drop any `is_secret` key and any excluded-category key as a backstop.
3. Apply to the new bot via `PUT /api/settings/batch` (atomic; goes through the canonical settings API to preserve audit + side-effects).

The step appears as a labeled progress step in the provisioning job, and uses the pipeline's existing rollback. If `templateBotId` is omitted, the step is a no-op and provisioning is unchanged.

### Provisioning Config Additions
`ProvisioningConfig` gains optional `templateBotId?: string` and `settingsCategories?: string[]`. `POST /api/provisioning/deploy` accepts and forwards them; `provisionBot` performs the copy step.

### Error Handling
- Template bot unreachable / `GET /api/settings` fails → log a warning and continue provisioning with default settings (do **not** fail the whole deploy over an optional copy). Surface the warning in the job status.
- Individual setting rejected by the target's validation → batch endpoint reports it; log and continue (defaults remain for that key).

### Out of Scope
Copying settings to already-running unmanaged/registered bots, copying group/topic/secret config, ongoing settings sync.

---

## Testing

Following the repo's testable-handler pattern (extract `handleX(req, res)` and unit-test with mocked req/res; no supertest):

**Feature 1 (`import-profile` stat-stripping):**
- New user via `import-profile` — `reputation`, `weekly_media_count`, `initial_media_count` are all 0 even when the request body supplies non-zero values; alias/role/whitelist/approval applied.
- Overwrite via `import-profile` (`overwrite: true`) — the existing target user's `reputation`/media counts are left exactly as they were; alias/role/whitelist updated.
- Conflict path unchanged — existing user with `overwrite: false` returns `{ success: false, error: "user_exists" }`; alias collision returns `alias_taken` (regression guard).

**Feature 2:**
- Settings copy step — only selected categories applied; secret/excluded keys dropped; `templateBotId` omitted → no-op.
- Template-unreachable → provisioning continues, warning recorded.

Verify the dashboard build with `npm run build` (tsc build mode), not just `tsc --noEmit`. Do not gate on `npm run lint` (repo lint config is broken).

---

## Version

Bump `package.json` minor version (new backwards-compatible features) before deploy.
