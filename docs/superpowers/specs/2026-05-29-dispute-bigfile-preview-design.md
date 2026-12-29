# Dispute big-file preview via Dashboard Account (MTProto)

**Date:** 2026-05-29
**Status:** Approved design — pending implementation plan
**Related:** [2026-05-25-dedupe-disputes-system-design.md](2026-05-25-dedupe-disputes-system-design.md), [2026-05-21-approval-media-download-design.md](2026-05-21-approval-media-download-design.md), [2026-05-08-synced-relay-federation-design.md](2026-05-08-synced-relay-federation-design.md)

## Problem

The dashboard's dedupe-dispute review UI ([DisputesTab.tsx](../../../dashboard/src/components/moderation/DisputesTab.tsx)) shows two media panes (original vs. disputed). Media is fetched through the bot media proxy ([mediaRoutes.ts](../../../src/api/routes/moderation/mediaRoutes.ts)), which downloads via the Bot API `getFile`. **`getFile` is hard-capped at 20MB** on `api.telegram.org`, and the self-hosted Bot API (which raised this) was removed. Disputed content is mostly video; production data shows files of 25–101MB. Those panes can never render — `getFile` returns an error and there is no download path.

Files **are** on Telegram's cloud, but the Bot API will not let the bot download anything over 20MB. The only way to pull those bytes is an **MTProto user account**, which has no such download limit.

### Why a `file_id` can't be handed straight to MTProto

1. **Different addressing.** A Bot API `file_id` is opaque; MTProto downloads need an `InputDocumentFileLocation`/`InputPhotoFileLocation` (id + access_hash + `file_reference`). The `file_reference` embedded in a stored `file_id` **expires** (hours/days) → `FILE_REFERENCE_EXPIRED` for old disputes (exactly the ones we care about).
2. **`file_id`s are bot-specific.** Only the bot that captured a `file_id` can re-use it; a user account cannot.

Therefore an MTProto account can only reliably download media it sees in a **fresh message**. Re-sending by `file_id` (via the owning bot) produces such a fresh message at any size — that is the bridge between the two worlds.

## Existing building blocks (reused, not rebuilt)

- **Telethon user-account sessions** already exist for @BotFather automation: encrypted sessions in MongoDB (`telegram_accounts`: `apiId`, `apiHashEncrypted`, `sessionEncrypted`), see [telegramAccountService.ts](../../../dashboard/server/services/telegramAccountService.ts).
- **Node→Python bridge** [`runPyScript()`](../../../dashboard/server/services/pythonBridge.ts) runs scripts in `dashboard/server/scripts/tg/` (JSON in via `--input`, single JSON object out on stdout).
- **Dashboard→bot HTTP API** via `getBotApi()` ([apiBase.ts](../../../dashboard/src/api/apiBase.ts)); disputes are already served at `GET /moderation/disputes` and resolved at `/moderation/disputes/:id/{confirm,whitelist,dismiss}`.

## Decisions (locked)

| Decision | Choice |
|---|---|
| Routing | **Hybrid** — ≤20MB renders via the existing proxy (unchanged); only **>20MB** triggers the MTProto path. |
| Where the bot drops media | **Dashboard Account's DM** (bot → user private chat). No channel to provision. |
| Cleanup | Telethon account **deletes the DM messages on dispute resolve**; temp files removed; TTL sweeper for unresolved leftovers. |
| Loading UX | Button shows **"Downloading media…"** while materializing. |
| Admin-group "view media" button | **Dropped** — superseded by this dashboard approach. |

## Architecture

### Components & responsibilities

1. **Dashboard UI — `DisputesTab` FilePane (>20MB branch)**
   - When `file_size > 20MB`, replace the "too large" placeholder with a **"View dispute case"** button.
   - On click → `POST /api/disputes/:id/materialize`; pane shows **"Downloading media…"**.
   - On success, render both media from the temp-file streaming route; on failure, show the error reason.
   - Tier-1 collapsed pair (`previous_file_id === new_file_id`) → single pane labeled "Both sides — identical file" (consistent with the already-shipped whitelist guard).

2. **Dashboard server — materialize endpoint** `POST /api/disputes/:id/materialize`
   - Fetch the dispute (file_ids, media types, `origin_bot_id`) from the bot API.
   - For each side that is >20MB and not already materialized: ask the **owning bot** to send the media by `file_id` into the Dashboard Account's DM (new bot endpoint, below), capturing the returned `message_id`.
   - Invoke `download_messages.py` with the account session + the DM `message_id`s → downloads to a per-dispute temp dir; returns local paths + detected content types.
   - Record `{ side, botMessageId, tempPath, contentType }` per dispute (Mongo `dispute_materializations` keyed by `disputeId`).
   - Return a manifest the UI can stream from. Idempotent: a second call returns the existing manifest.

3. **Bot — send-by-file_id endpoint** (bot HTTP API, internal/authenticated)
   - `POST /internal/dispute-media/send` `{ fileId, mediaType, targetTelegramUserId }` → bot does `sendVideo`/`sendDocument`/`sendPhoto` by `file_id` to the account's user id, returns `{ messageId }`.
   - Must run on the **originating bot** (file_ids are bot-specific). Single-bot deployments: the one bot. Federation: routed by `origin_bot_id`.
   - Precondition: the Dashboard Account has an open chat with the bot (see "Account /start", below).

4. **Telethon scripts** (`dashboard/server/scripts/tg/`)
   - `download_messages.py` — input `{ apiId, apiHash, sessionString, botUserId, messageIds: [...], destDir }`; resolves the DM peer by `botUserId` (the bot whose DM holds the freshly-sent media), fetches those `messageIds`, `download_media` each to `destDir`, emits `{ ok, files: [{messageId, path, mimeType, size}] }`.
   - `delete_messages.py` — input `{ apiId, apiHash, sessionString, botUserId, messageIds }`; `delete_messages(revoke=True)` on that bot DM; emits `{ ok, deleted }`.
   - `start_bot.py` (or fold into bot-creation) — account sends `/start` to a freshly created bot so the bot may later DM it.

5. **Temp-file streaming route** (dashboard server)
   - `GET /api/disputes/:id/media/:side` → streams the downloaded temp file with **HTTP Range support** (206/Accept-Ranges) so `<video>` seeks/plays. Auth-gated like other dashboard media.

6. **Cleanup**
   - On `POST /moderation/disputes/:id/{confirm,whitelist,dismiss}` succeeding, the dashboard server (or a hook on resolve) runs `delete_messages.py` for that dispute's recorded `botMessageId`s, deletes the temp dir, and clears the `dispute_materializations` record.
   - **TTL sweeper** (cron in dashboard server): any materialization older than N hours (default 6) with no resolve → delete DM messages + temp files. Guards against disputes that are viewed but never resolved.

### Data flow (large file)

```
[View dispute case] click
  → POST /api/disputes/:id/materialize
      → GET bot /moderation/disputes/:id        (file_ids, origin_bot_id)
      → POST owning-bot /internal/dispute-media/send (file_id → account DM) ×{sides}
      → runPyScript download_messages.py        (account downloads DM msgs → temp)
      ← manifest { previous: {...}, new: {...} }
  → panes stream GET /api/disputes/:id/media/{previous,new}   (Range-enabled)

[Confirm/Whitelist/Dismiss]
  → resolve dispute (existing)
  → runPyScript delete_messages.py + rm temp dir + clear materialization
```

### New persistence

- **Mongo `dispute_materializations`** (dashboard side): `{ disputeId, botId, sides: [{ side: 'previous'|'new', botMessageId, tempPath, contentType, size }], createdAt }`. Chosen over the bot's Postgres because the temp paths, account, and DM message ids are dashboard-server concerns.
- **Postgres `dedupe_disputes.origin_bot_id`** — required for federation routing. Synced-relay already records `origin_bot_id` on `relayed_messages`; disputes need their own column (single-bot: nullable / defaults to the sole bot).

## Companion fix (independent, included here)

The dispute action buttons in the **admin group** reject everyone: [`modGate`](../../../src/bot/handlers/callbacks/dedupeCallbacks.ts) uses `(user.role_id ?? 0) < 50`, comparing a roles-table PK (~1–3) against a `hierarchy_level` (50/100) → always true → "Mods only." for mods *and* admins. Fix: use the canonical `hasModerationPermission(user)` from [shared/helpers.ts](../../../src/bot/handlers/callbacks/shared/helpers.ts). This is unrelated to preview but is the other half of "disputes don't work for admins."

## Error handling

- Bot `getFile`/send failures, expired/invalid `file_id` → materialize returns a structured error; pane shows "Couldn't load this side (file unavailable)".
- Account logged out / session invalid → surface "Dashboard Account not authorized" (same state the BotFather flow already handles).
- `download_messages.py` timeout (large videos) → bump `runPyScript` timeout for this path (e.g. 180s); pane shows retry.
- Deletion failures (message already gone, >48h) → ignored; Telethon `delete_messages` has no 48h limit, so this is rare.
- Materialize is idempotent; double-clicks reuse the existing manifest.

## Security / risk

- **ToS / ban risk:** automating a user account is already accepted for BotFather; this adds download + DM traffic to it. A limited/banned account breaks bot creation *and* preview. Mitigate: rate-limit materialize, treat the account as disposable, keep it >20MB-only.
- **Privacy:** disputed media transits the account's DM and a dashboard temp dir; both are deleted on resolve / TTL. Temp dir perms `0o600`, outside web root, streamed only through the auth-gated route.
- **Auth:** materialize + streaming routes gated by existing dashboard moderation auth; the bot's `/internal/dispute-media/send` requires the internal API credential the dashboard already uses.

## Testing

- **Bot:** `modGate` permission matrix (user/mod/admin) ; `/internal/dispute-media/send` picks the right send method and returns `messageId` (mocked telegram).
- **Dashboard server:** materialize orchestration with mocked bot API + mocked `runPyScript` (happy path, >20MB gating, idempotent re-call, partial failure of one side); resolve triggers `delete_messages.py` + temp cleanup; TTL sweeper deletes stale materializations.
- **Streaming route:** honors `Range` (206 + Content-Range) for a temp video file.
- **Python scripts:** smoke-tested against the existing Telethon harness (manual; no unit harness for the `tg/` scripts today).
- Follow the repo's testable-handler pattern (extract `handleX(req,res)`, unit-test with mocked req/res); do not gate on `npm run lint`.

## Out of scope

- Inline dashboard preview of >20MB **without** the account (impossible via Bot API).
- Re-introducing a self-hosted Bot API.
- Reworking the ≤20MB proxy path (already fixed: Range support, source `file_id`, honest placeholder, whitelist same-file guard).

## Prerequisite work already shipped (context)

In this same session, four dashboard-side dispute fixes were implemented and typecheck-clean (not part of this spec, but they bound the ≤20MB path this design relies on):
1. tier-1 `previousFileId` threaded through so the source pane has a `file_id`.
2. Range support added to the bot media proxy (fixes <20MB video rendering).
3. Honest placeholder text + `file_size` exposed in the dispute query/types.
4. "Whitelist pair" disabled for same-file tier-1 disputes.
