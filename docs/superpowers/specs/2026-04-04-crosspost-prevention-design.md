# Cross-Bot Crosspost Prevention

## Context

A user posted illegal media across 3 bot instances simultaneously, causing all 3 bots to be deleted by Telegram within seconds. The current system has no mechanism to detect when the same media is posted across multiple bot instances. This feature adds a shared media registry on the dashboard that bots check before relaying, enabling automatic detection and blocking of crossposted content.

## Architecture Overview

**Model:** Pre-relay check via dashboard shared registry. Each bot's relay worker checks the dashboard before relaying media. If the same `file_unique_id` has been seen on a different bot within a configurable time window, the media is blocked and the sender is banned across all participating bots.

```
User sends media to Bot A
  -> Bot A enqueues relay job (BullMQ)
  -> Worker picks up job
  -> Worker extracts file_unique_id
  -> Worker calls Dashboard: POST /api/crosspost/check
  -> Dashboard checks MongoDB media_registry:
     * No match -> upsert record, return { safe: true }
     * Match on different bot -> return { safe: false }
       -> Async: block media on ALL bots
       -> Async: ban sender on ALL bots
       -> Async: alert admins
  -> Worker:
     * safe -> proceed with normal relay
     * not safe -> skip relay, block media locally
```

Zero user-perceived latency since the check happens in the async BullMQ worker pipeline. The first bot's relay proceeds normally (only the 2nd+ bot is blocked).

## Design Decisions

- **Per-bot opt-in:** Each bot can enable/disable crosspost detection independently
- **Action on detection:** Auto-block media + auto-ban sender across all bots, plus admin alerts
- **Time window:** 5 minutes (configurable) -- same media on different bots within this window = crosspost
- **Checked media types:** Photos, videos, documents, animations. Stickers excluded (common sticker packs cause false positives). Voice messages and video notes excluded (low risk).
- **Detection key:** Telegram's `file_unique_id` -- globally stable, identical across all bot instances for the same file
- **Fail mode:** Configurable per-bot. `"open"` (relay anyway if dashboard unreachable) or `"closed"` (reject if unreachable)

## Dashboard: Shared Media Registry

### MongoDB Collection: `media_registry`

```typescript
interface IMediaRegistryEntry {
  file_unique_id: string;     // Telegram's globally stable file ID
  bot_id: string;             // Which bot reported this
  sender_telegram_id: number; // Who sent it
  message_type: string;       // "photo" | "video" | "document" | "animation"
  reported_at: Date;          // TTL anchor
}
```

**Indexes:**
- `{ file_unique_id: 1, bot_id: 1 }` -- unique compound (one entry per file per bot)
- `{ reported_at: 1 }` -- TTL index, expires after 1 hour (generous cleanup; actual time-window filtering is per-bot and done in the query)
- `{ file_unique_id: 1 }` -- fast lookup for crosspost check

**Model file:** `dashboard/server/db/models.ts` (add to existing models)

### Per-Bot Settings

Stored as a subdocument on the existing `bots` MongoDB collection (IBot interface):

```typescript
interface ICrosspostSettings {
  enabled: boolean;                    // default: false (opt-in)
  timeWindowSeconds: number;           // default: 300 (5 min)
  action: 'block_and_ban' | 'block_only' | 'alert_only';  // default: 'block_and_ban'
  failMode: 'open' | 'closed';        // default: 'open'
  checkedTypes: string[];             // default: ['photo', 'video', 'document', 'animation']
}
```

Added to `IBot` interface in `dashboard/server/db/models.ts` as `crosspostSettings?: ICrosspostSettings`.

## Dashboard: API Endpoints

### New route file: `dashboard/server/routes/crosspostRoutes.ts`

#### `POST /api/crosspost/check` (Bot-facing, API key auth)

Called by bot relay workers. Authenticated via `X-Dashboard-API-Key` header (same as all other bot->dashboard calls).

**Request:**
```json
{
  "file_unique_id": "AgADxyz123",
  "bot_id": "abc-def",
  "sender_telegram_id": 123456789,
  "message_type": "photo"
}
```

**Response (safe):**
```json
{ "safe": true }
```

**Response (crosspost detected):**
```json
{
  "safe": false,
  "matched_bots": [
    { "bot_id": "other-bot-id", "sender_telegram_id": 987654321, "bot_name": "Lobby2" }
  ]
}
```

**Logic:**
1. Validate request fields
2. Look up requesting bot's `crosspostSettings.timeWindowSeconds` (default 300)
3. Query `media_registry` where `file_unique_id = $1 AND bot_id != requesting_bot_id AND reported_at >= now - timeWindow`
4. If no match: upsert record (atomic), return `{ safe: true }`
4. If match found: return `{ safe: false, matched_bots }`, then async:
   a. Block `file_unique_id` on ALL matched bots via `POST /api/moderation/block-media`
   b. Ban sender(s) on ALL matched bots via existing cross-bot ban (`POST /api/moderation/ban-by-identifier` / `POST /api/moderation/preban`)
   c. Emit dashboard WebSocket event for real-time UI notification
   d. Send Telegram alert to admin/mod groups of affected bots

#### `GET /api/crosspost/settings/:botId` (Bot-facing, API key auth)

Bot fetches its crosspost configuration on startup/periodically.

**Response:**
```json
{
  "enabled": true,
  "timeWindowSeconds": 300,
  "action": "block_and_ban",
  "failMode": "open",
  "checkedTypes": ["photo", "video", "document", "animation"]
}
```

#### `PUT /api/crosspost/settings/:botId` (Dashboard admin, session auth)

Dashboard admin configures per-bot crosspost settings.

**Request:** `ICrosspostSettings` object (partial update supported)

**Auth:** `requireAuth` + `requirePermission('crosspost.manage')` (new permission)

#### `GET /api/crosspost/log` (Dashboard admin, session auth)

Returns recent crosspost detection events for the dashboard UI.

**Query params:** `?limit=50&offset=0&botId=optional`

**Response:** Array of detection events with timestamps, matched bots, senders, actions taken.

### Route registration in `dashboard/server/index.ts`

```typescript
app.use('/api/crosspost', apiRateLimiter, crosspostRoutes);
```

## Dashboard: Enforcement Service

### New service: `dashboard/server/services/crosspostEnforcementService.ts`

Handles the async enforcement when a crosspost is detected:

```typescript
async function enforceCrosspostBlock(
  fileUniqueId: string,
  matchedEntries: IMediaRegistryEntry[],
  triggeringBotId: string,
  triggeringSenderTelegramId: number
): Promise<void>
```

**Steps:**
1. Collect all unique bot IDs involved (triggering + matched)
2. Collect all unique sender Telegram IDs
3. For each bot: call `POST /api/moderation/block-media` with `file_unique_id` and reason "Crosspost detected"
4. For each sender on each bot: call `POST /api/moderation/ban-by-identifier` (reuses existing cross-bot ban logic from `crossBotModerationRoutes.ts`)
5. Log the crosspost event to a new `crosspost_events` MongoDB collection for audit/dashboard display
6. Emit WebSocket event `crosspost:detected` with details
7. For each affected bot: call `POST /api/system/announce` (or dedicated alert endpoint) to notify admin/mod groups

Uses `Promise.allSettled()` for error isolation (same pattern as existing cross-bot moderation).

### MongoDB Collection: `crosspost_events` (Audit log)

```typescript
interface ICrosspostEvent {
  _id: string;
  file_unique_id: string;
  detected_at: Date;
  bots_involved: Array<{
    bot_id: string;
    bot_name: string;
    sender_telegram_id: number;
  }>;
  action_taken: 'block_and_ban' | 'block_only' | 'alert_only';
  enforcement_results: Array<{
    bot_id: string;
    media_blocked: boolean;
    user_banned: boolean;
    error?: string;
  }>;
}
```

## Bot-Side: Crosspost Service

### New service: `src/bot/services/crosspostService.ts`

Handles communication with the dashboard's crosspost API:

```typescript
const CHECKED_TYPES = new Set(['photo', 'video', 'document', 'animation']);
const CHECK_TIMEOUT_MS = 2000; // 2-second timeout

interface CrosspostCheckResult {
  safe: boolean;
  matchedBots?: Array<{ bot_id: string; sender_telegram_id: number }>;
}

interface CrosspostSettings {
  enabled: boolean;
  timeWindowSeconds: number;
  action: string;
  failMode: 'open' | 'closed';
  checkedTypes: string[];
}

// Settings cached locally, refreshed every 5 minutes
let cachedSettings: CrosspostSettings | null = null;
let lastSettingsFetch = 0;
const SETTINGS_CACHE_TTL = 5 * 60 * 1000;

export async function checkCrosspost(
  fileUniqueId: string,
  messageType: string,
  senderTelegramId: number
): Promise<CrosspostCheckResult>

export async function refreshSettings(): Promise<CrosspostSettings | null>
export function isCrosspostEnabled(): boolean
export function isCheckedType(messageType: string): boolean
```

**Timeout handling:**
- 2-second timeout on the dashboard HTTP call
- If timeout or network error, behavior depends on `failMode`:
  - `"open"`: return `{ safe: true }` (don't block legitimate messages)
  - `"closed"`: return `{ safe: false }` (reject on uncertainty)
- All errors are logged

**Dashboard URL/credentials:** Uses existing `dashboard_url` and `dashboard_api_key` from `settingsManager` (same credentials used by `dashboardService.ts`).

## Bot-Side: Relay Worker Integration

### Modified file: `src/workers/processors/relayJobProcessor.ts`

Insert crosspost check after message validation, before relay execution. Specifically after the "Check if message is marked as deleted" block (line ~128) and before acquiring the Redis lock (line ~133):

```typescript
// NEW: Crosspost detection check (only for opted-in bots with media)
if (crosspostService.isCrosspostEnabled() && dbMessage.type) {
  const fileData = await getFileDataForMessage(data.dbMessageId);
  const fileUniqueId = fileData?.file_unique_id;

  if (fileUniqueId && crosspostService.isCheckedType(dbMessage.type)) {
    const crosspostResult = await crosspostService.checkCrosspost(
      fileUniqueId,
      dbMessage.type,
      user.telegram_id
    );

    if (!crosspostResult.safe) {
      logger.warn(
        `[WORKER] Crosspost detected for file ${fileUniqueId} by user ${user.alias} - ` +
        `matched on ${crosspostResult.matchedBots?.length} other bot(s), skipping relay`
      );
      // Block media locally using existing blockedMediaService
      await blockMedia(fileUniqueId, user.id, 'Crosspost detected - auto-blocked');
      return; // Skip relay
    }
  }
}
```

### Initialization

In `src/workers/relayWorker.ts`, add crosspost settings refresh on worker startup:

```typescript
import { refreshSettings } from '../bot/services/crosspostService';

// On startup, fetch crosspost settings from dashboard
await refreshSettings();
```

Also refresh periodically (every 5 min) alongside existing settings refresh.

## Bot-Side: API Endpoint for Media Blocking

The existing `POST /api/moderation/block-media` endpoint in `src/api/routes/moderation/mediaRoutes.ts` already accepts `file_unique_id` and calls `blockedMediaService.blockMedia()`. The dashboard will call this endpoint to push media blocks to bots.

No changes needed to this endpoint -- it already supports the exact operation required.

## Dashboard UI

### Bot Settings Page Addition

Add a "Crosspost Protection" section to the bot settings/detail page:

- Toggle: Enable/disable crosspost detection
- Time window: Number input (seconds), default 300
- Action: Dropdown (Block & Ban / Block Only / Alert Only)
- Fail mode: Toggle (Open / Closed) with explanation tooltip
- Media types: Multi-select checkboxes

### Crosspost Events Log

New section on the cross-bot moderation page or a dedicated tab:

- Table of recent crosspost detection events
- Columns: Time, File ID (truncated), Bots involved, Senders, Action taken, Status
- Click to expand for full details and enforcement results
- Auto-refresh via WebSocket `crosspost:detected` events

### Permission

New permission: `crosspost.manage` -- added to the dashboard permissions system. Required for changing crosspost settings. Super admins always have access.

## Files to Create

| File | Purpose |
|------|---------|
| `dashboard/server/routes/crosspostRoutes.ts` | Dashboard API for check + settings + log |
| `dashboard/server/services/crosspostEnforcementService.ts` | Async enforcement (block + ban + alert) |
| `src/bot/services/crosspostService.ts` | Bot-side check + settings cache |

## Files to Modify

| File | Change |
|------|--------|
| `dashboard/server/db/models.ts` | Add `IMediaRegistryEntry`, `ICrosspostEvent` models, `crosspostSettings` to `IBot` |
| `dashboard/server/index.ts` | Register crosspost routes |
| `dashboard/server/middleware/permissions.ts` | Add `crosspost.manage` permission |
| `src/workers/processors/relayJobProcessor.ts` | Add crosspost check before relay |
| `src/workers/relayWorker.ts` | Init crosspost settings on startup |

## Existing Code Reused

- `blockedMediaService.ts:blockMedia()` -- block media locally on each bot
- `crossBotModerationRoutes.ts` ban logic -- same pattern for cross-bot ban enforcement
- `botRegistry.ts:getAllBots()` + `getDecryptedApiKey()` -- fetch bot connections
- `dashboardService.ts` pattern -- bot->dashboard HTTP communication
- `extractFileData()` from `mediaService.ts` -- extract file_unique_id from messages
- `settingsManager.getDashboardUrl()` + `getDashboardApiKey()` -- dashboard connection credentials

## Edge Cases

- **Same user, same bot:** Not a crosspost (handled by existing duplicate detection)
- **Different users, same file, different bots:** IS a crosspost (forwarded content or coordinated attack)
- **Dashboard unreachable:** Configurable fail mode (open/closed)
- **Race condition (simultaneous posts):** MongoDB upsert is atomic. First insert wins, second finds the match.
- **Bot not connected to dashboard:** Crosspost check is skipped entirely (no dashboard URL configured)
- **Media group (album):** Each file in the album has its own `file_unique_id`. If any file in the album triggers crosspost, the entire album relay is blocked.
- **Stickers:** Excluded from checked types by default to avoid false positives from public sticker packs

## Verification

1. **Unit test the check logic:** Mock dashboard API responses, verify safe/unsafe handling
2. **Integration test:**
   - Set up 2 bot entries in dashboard
   - Send same photo to both bots within 5 min window
   - Verify: first bot relays, second bot blocks, media blocked on both, sender banned on both
3. **Fail mode test:** Disconnect dashboard, verify fail-open relays and fail-closed blocks
4. **Timeout test:** Simulate slow dashboard response, verify 2-second timeout is respected
5. **Dashboard UI test:** Toggle settings, verify they persist and are fetched by bot
6. **Alert test:** Verify admin notifications arrive in Telegram groups when crosspost detected
