# Repoint a managed bot to a different existing bot (paste-token mode)

**Date:** 2026-06-02
**Status:** Approved design — ready for implementation plan

## Problem

The dashboard's "Paste token" (`manual`) token-replacement mode hard-blocks any
token whose `getMe` username differs from the managed bot's stored
`telegramBotUsername`:

```
Pasted token belongs to @PulseBoyBot but this bot is @PulseBoysBot.
Use mode="newbot" to change identity.
```

The suggested escape hatch (`mode="newbot"`) does **not** fit the operator's
need: `newbot` talks to BotFather to *create a brand-new bot from scratch* — it
cannot accept a pasted token for a *different bot that already exists*. So there
is no path today to repoint a managed-bot record at an existing different bot by
pasting that bot's token.

## Goal

Let an admin deliberately **repoint** a managed-bot record to a different,
already-existing Telegram bot by pasting its token — keeping the same dashboard
record (history, settings, federation links) and swapping only the Telegram
identity — while still catching an *accidental* wrong-token paste.

## Why this is safe (data-integrity)

- Federation, `federation_inbox_dedup`, and `relayed_messages.origin_bot_id` all
  key off the dashboard's stable internal `_id` (botId), **not** the numeric
  Telegram bot id. Repointing the Telegram identity does not orphan any of them.
- The numeric Telegram bot id is never persisted on the managed-bot record, so
  there is no stale id field to update.
- The only fields tied to the actual Telegram identity are `botTokenEncrypted`,
  `telegramBotUsername`, and the `.env` `BOT_TOKEN` — all already updated by the
  existing persist path.

The one real consequence is purely Telegram-side and unfixable in the DB:
`@PulseBoyBot` has its own separate set of users who have `/start`ed it, so the
old lobby members of `@PulseBoysBot` do not carry over. This is inherent to
repointing; the operator accepts it.

## Override UX: confirm-on-mismatch (chosen)

Default still blocks. On an identity mismatch the server returns the
`username_mismatch` error enriched with structured details; the modal catches it
and shows an explicit confirmation with a danger-styled **Repoint anyway**
button that resubmits with `allowIdentityChange: true`. This preserves the
accidental-paste guardrail (you must explicitly confirm) while making the
deliberate repoint a one-extra-click action, with no dangerous option visible in
the common case.

## Changes

### 1. Server — `dashboard/server/routes/bots/lifecycleRoutes.ts`

Extract the inline `POST /:id/replace-token` handler into an exported named
function `replaceBotTokenHandler(req, res)` (registered via
`router.post('/:id/replace-token', requireAdmin, requireManagedBot, replaceBotTokenHandler)`)
so the new branch is unit-testable per the repo's testable-handlers pattern.

In the `manual` branch:

- Destructure a new optional body field `allowIdentityChange` (default `false`).
- At the identity-mismatch check (current line ~340), block **only when
  `!allowIdentityChange`**. Enrich the `username_mismatch` 400 response with:
  - `pastedUsername` (string)
  - `oldUsername` (string)
  - `newBotId` (`getMeData.result?.id`)
  (existing `error` string and `code: 'username_mismatch'` retained).
- When `allowIdentityChange === true` and the identity differs: skip the block,
  log a distinct `repoint` console line, and fall through. The existing persist
  logic already writes `telegramBotUsername` whenever `newUsername !== oldUsername`,
  so the username swap is automatic.
- Audit log: keep the existing event name `bot.token_replaced_manual` (no new
  event), but add `identityChanged: true` to `data` when a repoint actually
  changed the identity (false/omitted otherwise). Severity stays `warning`.

Unchanged: `token_invalid`, `telegram_unreachable`, `env_write_failed`, the
empty-`oldUsername` case (no block today, none after), and restart-default-on.

### 2. Frontend API — `dashboard/src/api/telegramAccountApi.ts`

- Add `allowIdentityChange?: boolean` to `ReplaceTokenArgs`.
- Include `body.allowIdentityChange` in the request body for `manual` mode only.
- (Response type already exposes `code`; no shape change needed — the modal
  reads `err.response?.data` for the structured mismatch fields.)

### 3. Frontend modal — `dashboard/src/components/ReplaceTokenModal.tsx`

- Add state `repointConfirm: { pastedUsername: string; oldUsername: string } | null`.
- In the mutation's `onError`, when `err.response?.data?.code === 'username_mismatch'`,
  set `repointConfirm` from the structured fields instead of setting the raw
  `error` string.
- Render a confirmation panel when `repointConfirm` is set:
  > This token belongs to **@{pastedUsername}**, not **@{oldUsername}**.
  > Repointing changes this bot's Telegram identity — @{oldUsername}'s lobby
  > members won't carry over, since they haven't started @{pastedUsername}.
  > The bot will restart on the new token.

  with **Repoint anyway** (danger-styled) and **Cancel** (clears `repointConfirm`).
- **Repoint anyway** re-runs the mutation with `allowIdentityChange: true` (passed
  as a mutate variable so it takes effect immediately, not via async state).
- Reset `repointConfirm` whenever the token field value or the mode changes, so a
  fresh paste re-arms the guardrail.
- Update the manual-mode helper note: instead of "Must belong to `@X`", say a
  token for a different bot will prompt a repoint confirmation.

## Testing

Vitest (dashboard's runner) unit test against the extracted
`replaceBotTokenHandler`, mocking `global.fetch` (getMe), `BotModel`,
`updateBotEnvConfig`, `encryptToString`, `restartBot`, and `logAuditEvent`:

1. **Mismatch, no flag** → 400, `code: 'username_mismatch'`, body includes
   `pastedUsername`/`oldUsername`/`newBotId`; no DB/env write.
2. **Mismatch, `allowIdentityChange: true`** → 200 success; `updateBotEnvConfig`
   called with the new token; `BotModel.updateOne` `$set` includes the new
   `telegramBotUsername`; audit `data.identityChanged === true`.
3. **Matching identity** → 200 success; behavior unchanged; audit
   `identityChanged` falsy.

Plus a modal test (testing-library + QueryClientProvider) covering the
confirm-on-mismatch flow: a `username_mismatch` rejection surfaces the panel, and
"Repoint anyway" resubmits with `allowIdentityChange: true`.

## Out of scope / non-goals

- No upfront "allow identity change" checkbox (rejected in favor of
  confirm-on-mismatch).
- No removal of the guardrail / blanket acceptance of any token.
- No migration of `@PulseBoysBot`'s lobby members to the new bot (impossible
  Telegram-side).
- No new persisted Telegram-id field.

## Version

Patch bump in `package.json` per repo policy (bug-fix/UX gap in dashboard flow).
