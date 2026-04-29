# Lobby Federation Design Spec

## Context

The lobby struggles with 1000+ users — the relay system takes ~17 seconds to deliver a single message to all recipients (60 msgs/batch, 2 parallel batches, 100ms delays). Telegram API rate limits are the hard constraint.

Rather than trying to push more throughput through a single bot, we split the user base across multiple bot instances that act as **separate lobbies with shared administration**. Users are locked to one bot; admins manage all of them together.

## Design Decisions

| Decision | Choice |
|----------|--------|
| Relay model | Separate lobbies — each bot has its own conversation |
| User assignment | Auto-balance to bot with fewest active users |
| User exclusivity | Users locked to one bot; redirected if wrong bot |
| Approvals | Go to shared admin group (or dashboard-only) |
| Bans | Auto-sync across all federation bots |
| Warnings | Per-bot only, no sync |
| Aliases | Globally unique across the federation |
| Settings | Per-bot with admin "push to federation" sync option |
| Data store | Dashboard MongoDB (source of truth) + bot-local Redis cache |
| Architecture | Dashboard-centric — dashboard coordinates federation |

## 1. Federation Groups

A **federation group** is a set of linked bots that share admin operations.

### MongoDB Model: `FederationGroup`

```typescript
interface IFederationGroup {
  _id: string;            // UUID
  name: string;           // "Main Lobby Federation"
  botIds: string[];       // References to existing bot registry entries
  adminGroupChatId?: string; // Shared Telegram admin group (optional)
  settings: {
    autoSyncBans: boolean;    // default: true
    globalAliases: boolean;   // default: true
    autoBalance: boolean;     // default: true
    sharedAdminGroup: boolean; // whether bots should use federation admin group
  };
  createdAt: Date;
  updatedAt: Date;
}
```

**Rules:**
- A bot can belong to at most **one** federation group
- Bots must be registered in the dashboard bot registry before being added
- Creating/editing federation groups is super-admin only
- Each bot fetches its federation info from `GET /api/federation/info` at startup and caches it locally (refresh on health check interval)
- Removing a bot from a federation: its users stay and the bot continues operating independently as a standalone lobby

## 2. User Assignment & Auto-Balancing

### Flow: New User `/start`

1. User sends `/start` to any federation bot
2. Bot calls dashboard: `POST /api/federation/check-user`
   - Request: `{ telegramId, botId, federationId }`
3. Dashboard checks:
   - **Already assigned?** → Return assigned bot ID
   - **Banned in any federation bot?** → Return banned status
   - **New user?** → Find bot with fewest active users → Return assignment
4. Bot acts:
   - Assigned to **this** bot → Normal onboarding
   - Assigned to **other** bot → "This lobby is full! Please join @OtherBotUsername instead"
   - Banned → Show ban notice

### MongoDB Model: `FederationUserAssignment`

```typescript
interface IFederationUserAssignment {
  telegramId: number;
  federationId: string;
  assignedBotId: string;
  assignedAt: Date;
  transferredFrom?: string;   // Previous bot ID (set during transfers)
  transferredAt?: Date;
}
```

### Caching

Each bot maintains a Redis SET of known user telegram IDs (`federation:known_users`) with 5-minute TTL. Existing users skip the dashboard check entirely — only new `/start` triggers the API call.

### Admin Transfers (Dashboard)

Admins can transfer users between bots via dashboard:

1. Dashboard updates the assignment record
2. Dashboard calls source bot: `POST /api/federation/notify-transfer` → Bot sends user a message: "You've been transferred to @BotB. Please start that bot."
3. Source bot marks user as `transferred` (stops relaying to them)
4. When user `/start`s the target bot, they skip approval (already approved in federation)

## 3. Global Alias Uniqueness

When a user sets or changes their alias:

1. Bot calls dashboard: `POST /api/federation/check-alias`
   - Request: `{ alias, telegramId, federationId }`
2. Dashboard queries all peer bots: `GET /api/users/check-alias?alias=<alias>` (parallel, 5s timeout)
3. Dashboard acquires Redis lock on alias (`federation:alias:<alias>`, 5s TTL) to prevent race conditions
4. If available → Bot sets alias locally
5. If taken → Bot tells user "Alias already taken"

This only runs during onboarding and alias changes — not on every message relay.

## 4. Auto-Sync Bans

When a user is banned in any federation bot:

1. Bot bans user locally (existing flow)
2. Bot calls dashboard: `POST /api/federation/ban-sync`
   - Request: `{ telegramId, federationId, reason, bannedBy, sourceBotId }`
3. Dashboard fans out to all peer bots: `POST /api/moderation/ban-by-identifier` (existing endpoint)
4. Dashboard logs results in audit trail
5. If a peer bot is down, dashboard retries on next health check cycle

This is **fire-and-forget** from the banning bot's perspective. The local ban happens immediately.

Warnings stay per-bot — no sync.

## 5. Shared Admin Group

### Standard Mode
All federation bots point to the same `ADMIN_GROUP_CHAT_ID`. Messages are prefixed with bot identity:

```
[LobbyBot-1] 🆕 New user pending approval: @username
[LobbyBot-2] ⚠️ User warned: alias (reason)
```

### Topic-Mode Bots
When the shared admin group is a Telegram forum:
- Each bot creates **its own topics** in the forum (e.g., "LobbyBot-1 Approvals", "LobbyBot-1 Flags")
- Topic creation happens automatically when a bot joins a federation and detects a forum group
- Bot name prefix in topic names distinguishes which bot the thread belongs to

### Dashboard-Only Bots
Bots without `ADMIN_GROUP_CHAT_ID`:
- Still participate in all federation features via dashboard API
- Approvals handled through dashboard UI only
- Ban sync works — dashboard calls bot API directly
- No Telegram notifications sent

**Mixed mode is supported**: Some bots use the shared admin group, others are dashboard-only. The federation sync layer operates through dashboard API regardless.

## 6. Cross-Bot Admin Commands

Admin commands that work across the federation when invoked from any bot:

| Command | Federation Behavior |
|---------|-------------------|
| `/announce <text>` | Sends to all users across all federation bots (via existing cross-bot announcements) |
| `/ban <alias>` | Bans locally + auto-syncs to all federation peers |
| `/stats` | Shows aggregate stats from all federation bots |
| `/federationstatus` | Shows federation bots, user counts per bot, health status |

Commands that stay **local** to the issuing bot:
`/warn`, `/kick`, `/mute`, `/setrole`, `/whitelist`

## 7. Settings Sync

Per-bot settings with dashboard "Push to Federation" capability.

### Dashboard Flow
1. Admin opens any bot's settings page
2. Clicks "Push to Federation" button
3. Selects categories to sync (relay, quotas, moderation, spam, aliases, etc.)
4. Dashboard reads settings from source bot
5. Pushes to all peer bots via `POST /api/settings` (existing endpoint)
6. Shows per-bot success/failure results

Builds on existing cross-bot rules copy pattern (`crossBotRulesRoutes.ts`).

## 8. API Additions

### Dashboard API (New Endpoints)

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/federation` | GET | List all federation groups |
| `/api/federation` | POST | Create federation group |
| `/api/federation/:id` | GET | Get federation group details |
| `/api/federation/:id` | PUT | Update federation group |
| `/api/federation/:id` | DELETE | Delete federation group |
| `/api/federation/:id/bots` | POST | Add bot to federation |
| `/api/federation/:id/bots/:botId` | DELETE | Remove bot from federation |
| `/api/federation/check-user` | POST | Check/assign user to bot |
| `/api/federation/check-alias` | POST | Check alias availability across federation |
| `/api/federation/ban-sync` | POST | Fan out ban to federation peers |
| `/api/federation/:id/transfers` | POST | Transfer user between bots |
| `/api/federation/:id/stats` | GET | Aggregate stats across federation |
| `/api/federation/:id/settings-sync` | POST | Push settings from one bot to all peers |

### Bot API (New Endpoints)

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/federation/info` | GET | Returns federation membership info for this bot |
| `/api/users/check-alias` | GET | Check if alias is taken locally |
| `/api/federation/notify-transfer` | POST | Notify user of transfer, stop relaying |
| `/api/federation/user-count` | GET | Active user count for load balancing |

Most of these are thin wrappers around existing service functions.

## 9. Dashboard UI

### New "Federation" Page (Super-Admin)
- Create/edit/delete federation groups
- Add/remove bots from a federation
- User distribution view (users per bot, balance indicator)
- User transfer interface (search by alias/telegram ID, select target bot)
- Federation health overview (bot status, last sync times)

### Enhanced Existing Pages
- **Users page**: Shows which federation bot a user belongs to; search across federation
- **Moderation page**: Ban action shows "Auto-synced to federation" indicator
- **Bot detail page**: Shows federation membership, user count relative to peers
- **Stats page**: Aggregate view toggle for federation-wide stats
- **Settings page**: "Push to Federation" button on settings categories

## 10. Data Flow Diagrams

### New User Join
```
User → /start → Bot A
  Bot A → POST /api/federation/check-user → Dashboard
    Dashboard: check assignments, check bans, find least-loaded bot
    Dashboard → responds: { assignedBot: "B", botUsername: "@BotB" }
  Bot A → "Please join @BotB instead"
```

### Ban Sync
```
Admin → /ban alias → Bot A
  Bot A: ban locally (immediate)
  Bot A → POST /api/federation/ban-sync → Dashboard
    Dashboard → POST /api/moderation/ban-by-identifier → Bot B
    Dashboard → POST /api/moderation/ban-by-identifier → Bot C
    Dashboard: log results
```

### Alias Check
```
User → sets alias "CoolName" → Bot A
  Bot A → POST /api/federation/check-alias → Dashboard
    Dashboard: acquire Redis lock "federation:alias:coolname"
    Dashboard → GET /api/users/check-alias?alias=coolname → Bot B (parallel)
    Dashboard → GET /api/users/check-alias?alias=coolname → Bot C (parallel)
    Dashboard → responds: { available: true }
    Dashboard: release lock
  Bot A: set alias locally
```

## 11. Verification Plan

1. **Unit**: Test federation group CRUD, user assignment logic, alias check with mocked bot APIs
2. **Integration**: Create 2 test bots, federate them, verify:
   - New user gets redirected to less-loaded bot
   - Alias taken in Bot A is rejected in Bot B
   - Ban in Bot A propagates to Bot B
   - Admin transfer moves user between bots
   - Announcements reach users in all bots
3. **Dashboard**: Verify federation page renders, bot management works, transfer UI functions
4. **Edge cases**:
   - Dashboard down during `/start` → fail-open (allow user to join current bot)
   - Peer bot down during ban sync → dashboard retries on next health check
   - Alias race condition → Redis lock prevents double-assignment
   - Bot removed from federation → its users stay, no more sync
