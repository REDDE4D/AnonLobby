# Bot Deactivation Feature

## Overview

Add a way to deactivate bots so they won't start, and if somehow started, the process terminates itself. Deactivation is fully reversible (activate to restore).

## Data Layer

### MongoDB (Bot Model)

Add three fields to the `IBot` interface and Mongoose schema:

- `deactivated: boolean` (default: `false`)
- `deactivatedAt: Date | null` (default: `null`)
- `deactivatedBy: string | null` (default: `null`) — stores the dashboard user ID

### Bot `.env` File

The dashboard writes/updates `BOT_DEACTIVATED=true` or removes it when toggling. This is the flag the bot process checks at startup.

## Bot Side

### Main Process (`src/bot/index.ts`)

At the very top of the startup sequence, before any database connection or service initialization:

```typescript
if (process.env.BOT_DEACTIVATED === 'true') {
  console.error('Bot is deactivated. Remove BOT_DEACTIVATED from .env or activate via dashboard to start.');
  process.exit(0);
}
```

### Relay Worker (`src/workers/relayWorker.ts`)

Same check at the top of the worker entry point, so workers also refuse to start when deactivated.

## Dashboard Side

### API Endpoints (Lifecycle Routes)

Two new endpoints in `lifecycleRoutes.ts`, both requiring `system.manage` permission and `requireManagedBot` middleware:

#### `POST /api/bots/:id/deactivate`

1. Set `BOT_DEACTIVATED=true` in the bot's `.env` file
2. Stop PM2 processes (bot + workers) if running
3. Update MongoDB: `deactivated: true`, `deactivatedAt: now`, `deactivatedBy: user`
4. Log audit event

#### `POST /api/bots/:id/activate`

1. Remove `BOT_DEACTIVATED` from the bot's `.env` file (or set to `false`)
2. Update MongoDB: `deactivated: false`, `deactivatedAt: null`, `deactivatedBy: null`
3. Log audit event
4. Does NOT auto-start the bot — user must explicitly start it

### Guards

- `POST /api/bots/:id/start` — Return 400 error if `deactivated === true` with message: "Bot is deactivated. Activate it before starting."
- Health monitor skips bots where `deactivated === true`

### Frontend

- Add deactivate/activate button on the bot management page
- Show a visual indicator (badge/status) when a bot is deactivated
- Confirmation dialog before deactivating: "This will stop the bot and prevent it from starting. Are you sure?"
- When deactivated, the Start button should be disabled with a tooltip explaining why

### Audit Logging

Log events using existing `logAuditEvent()`:

- Event: `bot.deactivated` / `bot.activated`
- Severity: `warning`
- Resource type: `bot`
- Data: bot name, lobby name, performed by

## What This Does NOT Do

- No deletion — fully reversible
- No federation changes — deactivated bot simply goes offline
- No changes to the bot's PostgreSQL database
- No impact on unmanaged bots (they don't have `.env` management)
