# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Development

- `npm run dev` - Run bot in development mode with ts-node and auto-reload
- `npm run build` - Compile TypeScript to JavaScript in `dist/` directory
- `npm start` - Start the compiled bot in production mode
- `npm run lint` - Run ESLint on the TypeScript source files

### Database

- `npm run migrate` - Run database migrations (creates/updates PostgreSQL schema)
- Database migrations are located in `db/migrations/` and executed in order

### Testing

- No test suite is currently configured (test script exits with error)

### Scaling (Production)

For production deployment with 1000+ users:
- PgBouncer connection pooling (see `docker-compose.pgbouncer.yml`)
- Migration 011+ adds performance indexes for high-scale operations
- Message relay uses batching (50 users per batch) to prevent rate limiting
- LRU caching with automatic cleanup to prevent memory leaks
- Self-hosted Bot API on localhost:8081 for improved performance

### Queue-Based Message Relay (Production)

The bot uses BullMQ for asynchronous message relay processing:
- **Main bot process** - Handles incoming messages, enqueues relay jobs
- **Worker processes** - Process relay jobs in background (3 workers for load balancing)

**Architecture**: Multiple workers provide load balancing and faster processing. BullMQ handles job locking automatically to prevent duplicates.

**Deployment**:
```bash
# Use PM2 ecosystem file (configures 3 baseline workers + auto-scaler)
pm2 start ecosystem.config.js

# Or manual start
pm2 start dist/workers/relayWorker.js --name NutHouse-worker --instances 3
pm2 start dist/workers/autoScaler.js --name NutHouse-autoscaler

# Check workers are running
pm2 list  # Should show NutHouse-worker (3 baseline) + NutHouse-autoscaler (1)
```

### Auto-Scaling Workers (Production)

The bot includes a dynamic worker auto-scaling system that automatically adjusts the number of worker processes based on queue load:

**How it works:**
- **Auto-scaler process** - Monitors queue metrics every 10 seconds
- **Scales UP** when ANY condition is met:
  - Total waiting jobs ≥ 50 across all queues
  - Oldest job wait time ≥ 30 seconds
  - Worker utilization ≥ 80%
- **Scales DOWN** when ALL conditions are met:
  - Total waiting jobs ≤ 5 across all queues
  - Worker utilization ≤ 30%
  - Idle for ≥ 2 minutes
- **Worker limits**: 1-5 workers (baseline: 3)
- **Scaling behavior**: Add 2 workers per scale-up, remove 1 per scale-down
- **Safety features**: Cooldown periods, oscillation detection, error handling

**Configuration** (`.env`):
```bash
AUTOSCALER_ENABLED=true
AUTOSCALER_MIN_WORKERS=1
AUTOSCALER_MAX_WORKERS=5
AUTOSCALER_BASELINE_WORKERS=3
AUTOSCALER_SCALE_UP_WAITING_JOBS=50
AUTOSCALER_SCALE_UP_MAX_WAIT_SECONDS=30
AUTOSCALER_SCALE_UP_UTILIZATION=0.8
AUTOSCALER_SCALE_DOWN_WAITING_JOBS=5
AUTOSCALER_SCALE_DOWN_UTILIZATION=0.3
AUTOSCALER_SCALE_DOWN_IDLE_SECONDS=120
```

**Monitoring:**
- Scaling decisions are logged to console and admin group
- Check logs: `pm2 logs NutHouse-autoscaler`
- View worker count: `pm2 list | grep NutHouse-worker`

**Troubleshooting:**
- **Disable auto-scaling**: Set `AUTOSCALER_ENABLED=false` in `.env` and restart
- **Manual scaling**: `pm2 scale NutHouse-worker 3` (sets to 3 workers)
- **Pause auto-scaler**: `pm2 stop NutHouse-autoscaler`
- **Check status**: `pm2 logs NutHouse-autoscaler --lines 50`

**Architecture:**
- Auto-scaler uses PM2's programmatic API for scaling operations
- Safety manager prevents oscillation (ping-pong patterns)
- Cooldown periods: 30s after scale-up, 3 minutes after scale-down
- Auto-pauses for 30 minutes if oscillation detected
- Auto-pauses for 1 hour after 5 consecutive errors

## Architecture Overview

### Core Message Flow

The bot operates as an **anonymous relay system** where users interact 1:1 with the bot in private chats, and messages are relayed to all active lobby members with aliases instead of real names.

**Key relay logic (src/bot/middleware/relay/):**

- Messages from users are intercepted by `relayMiddleware`
- Original messages are deleted from sender's chat
- Messages are relayed to all active users (except those who have blocked the sender)
- Relayed messages include rank emoji + alias instead of real identity
- Message is also relayed back to sender so they see what others see
- Media groups (albums) are buffered for 1 second before relaying to handle Telegram's async delivery
- Message mappings are stored in database + LRU cache for reply chain tracking
- **Batched relay** - Messages are relayed in batches of 50 users with 100ms delays between batches for scalability

### Approval System

New users must complete an **initial onboarding requirement** (default: 5 media items in 30 minutes). When met, their submission triggers an approval workflow:

- `approvalService.ts` creates a pending approval record
- Admin group receives notification with approve/reject buttons
- User cannot send messages to lobby until approved
- This system was added after initial implementation (migration 002)

### Middleware Chain (src/bot/index.ts)

The Telegraf middleware executes in this order. **CRITICAL**: The order is carefully designed to prioritize commands and callbacks over message relaying, ensuring the bot stays responsive to admin commands even during high message volume.

1. `privateOnlyMiddleware` - Ensures bot only works in private chats
2. `authMiddleware` - Loads or creates user from database into `ctx.dbUser`
3. `checkBannedMiddleware` - Blocks banned users
4. `commandsHandler` - **PRIORITY**: User commands (/start, /help, /stats, etc.) processed BEFORE relay
5. `moderationHandler` - **PRIORITY**: Mod/admin commands processed BEFORE relay (role checks inside)
6. `callbacksHandler` - **PRIORITY**: Inline keyboard button clicks processed BEFORE relay
7. `settingsTextHandler` - **PRIORITY**: Admin setting text input processed BEFORE relay
8. `moderationTextHandler` - **PRIORITY**: Moderation text input processed BEFORE relay
9. `requireAliasMiddleware` - Ensures user has set an alias before relaying
10. `relayMiddleware` - **LAST**: Core message relay logic (only reached if no earlier handler matched)

**Key Design Principle**: Commands and callbacks are terminal handlers (they don't call `next()`), so they prevent execution from reaching the relay middleware. This ensures that admin commands receive instant responses and are never blocked by relay processing, even when relaying to hundreds of users.

### Database Layer (src/db/index.ts)

- Direct PostgreSQL queries using `pg` library (no ORM)
- Helper functions: `query()`, `queryOne()`, `queryMany()`
- Pool connection with graceful shutdown via `closePool()`
- Schema defined in SQL migrations, not code

### Service Architecture

Services are stateless modules that encapsulate business logic:

- **userService**: User CRUD, role management, banning
- **mediaService**: Message storage, type detection, media counting
- **quotaService**: Weekly/initial quota tracking and enforcement
- **rankService**: Reputation-to-rank emoji calculation (Bronze → Diamond)
- **blockService**: User blocking relationships
- **moderationService**: Warnings, kicks, bans with history
- **statsService**: Aggregated user statistics
- **flagService**: Content reporting system
- **approvalService**: New user approval workflow
- **rulesService**: Lobby rules management (added in migration 003)

### Scheduled Jobs

Multiple cron jobs run automatically (src/bot/jobs.ts):

1. **Daily quota enforcement** (midnight): Bans users who failed weekly/initial quotas
2. **Hourly quota reset**: Resets weekly counters for users after 7 days
3. **Message mapping cleanup** (every 6 hours): Removes old relayed_messages records older than `MESSAGE_MAPPING_RETENTION_DAYS` to prevent unbounded table growth

### State Management

- **Database**: Persistent state (users, messages, blocks, moderation records)
  - `relayed_messages` table - Stores message mappings for reply tracking and reactions
  - Cleaned up periodically (every 6 hours) to remove records older than `MESSAGE_MAPPING_RETENTION_DAYS` (default: 30 days)
  - This cleanup balances database size with reaction functionality (reactions only work while mappings exist)
- **In-memory**:
  - `mediaGroupBuffer` (Map) - Buffers album messages for 1 second
  - `messageMapping` (Map) - LRU cache of recent message mappings for faster lookups
  - These are ephemeral and lost on restart (acceptable trade-off)

## File Organization Guidelines

### Large Files Should Be Split

Files exceeding these thresholds should be refactored:
- **500 lines**: Consider splitting if logical separation exists
- **1000 lines**: Mandatory split into logical modules

### Directory Structure Best Practices

**Handlers**: Group by feature domain
```
src/bot/handlers/
├── commands/          (user-facing commands)
├── moderation/        (mod/admin commands)
├── callbacks/         (inline keyboard callbacks)
│   ├── admin/        (admin-only callbacks)
│   ├── moderation/   (mod callbacks)
│   ├── approval/     (approval workflow)
│   ├── user/         (user-facing callbacks)
│   └── shared/       (helpers)
└── textInput/         (text input sessions)
```

**Services**: Group by business domain
```
src/bot/services/
├── user/              (user management)
├── media/             (media handling)
├── moderation/        (moderation actions)
├── polls/             (poll system)
└── messaging/         (tickets, reactions)
```

### Code Duplication

- Extract common patterns into shared utilities
- Use helper functions for repeated database query patterns
- Consider middleware/decorators for cross-cutting concerns (error handling, logging)

## Important Implementation Details

### Alias System

- Aliases must be 3-24 characters (enforced by DB constraint and validation)
- Must be unique across all users
- Displayed with rank emoji prefix in all relayed messages
- Users set alias during `/start` onboarding

### Quota System

Two separate quota requirements:

1. **Initial (onboarding)**: 5 media in 30 minutes → triggers approval request
2. **Weekly**: 25 media per rolling 7-day period → auto-ban if not met

- Whitelisted users bypass all quota requirements
- `initial_window_expires_at` and `weekly_period_start` track time windows

### Rank System

Reputation points earned by sending media translate to ranks:

- 🥉 Bronze (0-49 points)
- 🥈 Silver (50-199 points)
- 🥇 Gold (200-499 points)
- 🏆 Platinum (500-999 points)
- 💎 Diamond (1000+ points)

Rank emoji is calculated on-the-fly from reputation, not stored.

### Role-Based Access

Three roles (enum in DB):

- `user` - Default role, can use basic commands
- `mod` - Can warn/kick/ban users, view member list
- `admin` - All mod permissions + promote users, whitelist, announcements
- Mods cannot moderate other mods/admins (only admins can)

### Spam Detection

The bot includes a multi-factor spam detection system that scores messages based on multiple indicators:

**Configuration** (admin settings menu - `/settings` → Relay Settings):
- `Spam Detection Enabled` - Toggle spam detection on/off (default: enabled)
- `Spam Reject Threshold` - Score threshold for rejection, 0-100 (default: 70)
- `Spam Warn Threshold` - Score threshold for logging, 0-100 (default: 40)
- `Max Repeated Chars` - Max consecutive repeated characters (default: 15)
- `Max Repeated Chars Percent` - Max percent of repeated chars, 0.0-1.0 (default: 0.6)

Admins can change these settings in real-time via the `/settings` command without restarting the bot.

**Spam Indicators** (weighted scoring):
- Obvious spam patterns (80 points): "make $5000 per day", "guaranteed profit"
- Commercial patterns (50 points): Multi-word commercial phrases
- Urgency patterns (30 points): "act now", "limited time"
- Excessive caps (40 points): >80% uppercase
- Phone numbers (50 points): Except emergency context
- Crypto addresses (60 points): BTC/ETH wallet addresses
- Excessive emoji (35 points): >30% of message

**Allowlist**: Messages containing allowlisted phrases bypass all spam checks:
- "telegram translate", "download telegram", "visit telegram", etc.

Messages scoring 71+ are rejected. Messages scoring 41-70 are logged but allowed.

**Implementation**: `src/bot/services/contentValidationService.ts` contains the scoring logic.

### Audit Logging (src/utils/auditLog.ts)

- System events and moderation actions logged to admin group
- Uses bot instance set via `setAuditBotInstance()`
- Provides audit trail for administrative actions

### Timezone Handling

- **All timestamps are stored in UTC** using PostgreSQL's `TIMESTAMP WITH TIME ZONE` type
- The database automatically converts timestamps to UTC for storage and from UTC for retrieval
- JavaScript Date objects are timezone-aware and work correctly with UTC timestamps
- When comparing dates or calculating time differences, use JavaScript's built-in Date methods which handle UTC conversion
- **Important**: Never use `TIMESTAMP` without `WITH TIME ZONE` in migrations - always use `TIMESTAMP WITH TIME ZONE`
- Cron jobs are scheduled in server local time but operate on UTC timestamps from the database

## Configuration

Environment variables (see .env.example):

- `BOT_TOKEN` - Required: Telegram bot token from @BotFather
- `DATABASE_URL` - Required: PostgreSQL connection string
- `ADMIN_GROUP_CHAT_ID` - Required: Chat ID for admin notifications
- `MOD_GROUP_CHAT_ID` - Required: Chat ID for mod notifications (can be same as admin)
- `LOBBY_NAME` - Required: Display name for the lobby
- `NODE_ENV` - Optional: "development" | "production" (affects logging)
- `WEEKLY_MEDIA_REQUIREMENT` - Optional: Default 25
- `INITIAL_MEDIA_REQUIREMENT` - Optional: Default 5
- `INITIAL_MEDIA_WINDOW_MINUTES` - Optional: Default 30
- `INITIAL_ADMIN_TELEGRAM_ID` - Optional: Auto-promote first admin
- `SKIP_PENDING_UPDATES_ON_RESTART` - Optional: When "true", ignores all pending updates after restart (default: false)
- `CLEAR_QUEUES_ON_RESTART` - Optional: When "true", clears all message queues and resets bot state on restart (default: false)
- `MAINTENANCE_MODE` - Optional: When "true", blocks media processing and only accepts text messages (default: false)
- `MESSAGE_MAPPING_RETENTION_DAYS` - Optional: Days to keep relayed_messages records before cleanup (default: 30). Longer retention allows reactions on older messages but increases DB size. Cleanup runs every 6 hours.

Configuration is parsed and validated in `src/utils/config.ts` - missing required vars throw errors on startup.

## Documentation Structure

This repository contains comprehensive documentation:

- **README.md** - User-facing project overview and setup
- **QUICKSTART.md** - Quick start guide for developers
- **CLAUDE.md** - This file: Guide for Claude Code
- **PRODUCTION.md** - Production deployment credentials (gitignored)
- **docs/architecture/** - Detailed architecture documentation
- **docs/reports/** - Project completion reports and reviews

## Production Deployment

Production deployment details including server specifications, SSH access, and deployment procedures are documented in `PRODUCTION.md`.

**Note**: `PRODUCTION.md` contains sensitive credentials and is gitignored. See `.env.example` for configuration template.

### Deployment Best Practices

- Always clean the local `dist/` folder before building to prevent old/renamed files from being deployed
- Use the `--delete` flag with rsync to ensure old files are removed from the server
- Leftover old files can cause conflicts with new code and prevent commands from working correctly

## Development Patterns

### Error Handling

- All handlers wrapped in try/catch
- Errors logged via Winston with context (user ID, action, etc.)
- Users receive generic error messages on failure
- Non-critical errors (like message deletion failures) are silently ignored

#### Error Handling Best Practices

**Telegram API Errors**: Always check error codes for acceptable failures
```typescript
try {
  await ctx.telegram.deleteMessage(chatId, messageId);
} catch (error) {
  const errorCode = (error as any)?.response?.error_code;

  // Message already deleted is acceptable
  if (errorCode === 400 && (error as any)?.response?.description?.includes('message to delete not found')) {
    return; // Not an error
  }

  // Other errors should be logged
  logger.error('Failed to delete message', { error, messageId });
}
```

**Database Operations**: Use transactions for multi-step operations
```typescript
import { withTransaction } from '../db/transactions';

await withTransaction(async (client) => {
  await client.query('UPDATE users SET...');
  await client.query('INSERT INTO audit_log...');
  // Both succeed or both rollback
});
```

**Fail-Safe Defaults**: Security-critical operations should fail closed
```typescript
// BAD: Returns permissive default on timeout
if (timeout) return { allowed: true };

// GOOD: Returns restrictive default on timeout
if (timeout) return { allowed: false, reason: 'timeout' };
```

### Logging

Winston logger configured in `src/utils/logger.ts`:

- Development: Pretty console output at debug level
- Production: File logging (`logs/error.log`, `logs/combined.log`) + console
- Use `logger.info()`, `logger.error()`, `logger.warn()`, `logError()` helper

### Message Formatting

Telegram HTML formatting helpers in `src/utils/telegram.ts`:

- `formatTextMessage()` - Formats text with rank + alias header
- `formatMediaCaption()` - Formats media captions
- `createApprovalKeyboard()` - Inline keyboards for approvals
- All relayed messages use HTML parse mode

### Type Safety

- TypeScript strict mode enabled
- Custom `BotContext` extends Telegraf context with `dbUser` property
- Database rows typed as `any` (could be improved with proper interfaces)

### Version Management

- **IMPORTANT**: Whenever any fix or update to the code is made, the version number in `package.json` must be bumped accordingly
- Follow semantic versioning (semver):
  - Patch version (x.x.1): Bug fixes and minor changes
  - Minor version (x.1.x): New features that are backwards compatible
  - Major version (1.x.x): Breaking changes
- Always update the version before deploying to production

## Known Issues & Gotchas

### Race Conditions

- **Recipient Cache Invalidation**: Cache in `recipientFilter.ts` has 60s TTL. If a user blocks someone or changes alias, cache must be explicitly invalidated via `invalidateRecipientCache()`. Ensure all user state-changing operations call this function. Mute/unmute operations and mute expiry checks now automatically invalidate the cache.

- **Mute Expiry Checks**: Always use SQL-based expiry checks (`WHERE muted_until > NOW()`) instead of JavaScript date comparisons to avoid race conditions. The `getUserActiveMute()` function implements this correctly. A scheduled job runs every 5 minutes to invalidate cache when mutes expire.

- **Warning Expiry Checks**: Always use SQL-based expiry checks (`WHERE unblock_at IS NULL OR unblock_at > NOW()`) instead of JavaScript date comparisons. The `getUserPendingWarning()` function and recipient filter both check expiry in SQL to prevent race conditions where users remain blocked after their warning timeout expires.

### Performance Considerations

- **Poll Search**: Uses ILIKE which is slow without pg_trgm extension. Consider adding `CREATE EXTENSION pg_trgm` for production deployments with heavy poll usage.

- **Large File Operations**: Files >500 lines should be split for maintainability. Migration 054 adds performance indexes for high-traffic queries.

### Security

- **Spam Detection Timeout**: Regex timeout protection returns fail-safe high score (80) to prevent ReDoS bypass attacks. This ensures malicious inputs that cause timeouts are rejected rather than allowed through.

- **Deep Link Validation**: All deep link parameters are validated for length, format, and value ranges before processing to prevent injection attacks.

### Database

- **Migration Order**: Migrations must be run in numerical order. Never edit existing migrations - create new ones. Migration 054 adds performance indexes, migration 055 adds data integrity constraints.

- **Timestamp Handling**: All timestamps use `TIMESTAMP WITH TIME ZONE` stored in UTC. JavaScript Date objects handle conversion automatically.

- **Connection Pooling**: Production uses PgBouncer for connection pooling. Direct connections bypass the pool.

- **Unique Constraints**: The `blockUser()` function uses INSERT...ON CONFLICT to prevent race conditions from concurrent block attempts. This pattern should be used for other user-initiated duplicate-prevention scenarios.

## Common Tasks

### Adding a new command

1. Add command handler in `src/bot/handlers/commands.ts` or `moderation.ts`
2. Register with `bot.command('name', handler)` pattern
3. Add role checks if needed (see existing mod/admin commands)
4. Update help text in `/help` command

### Adding a new service

1. Create file in `src/bot/services/`
2. Export functions that take primitives (user ID, alias, etc.)
3. Use `query()`, `queryOne()`, `queryMany()` for DB access
4. Import and use in handlers or middleware

### Adding database columns

1. Create new migration file in `db/migrations/` with incrementing number
2. Write SQL ALTER TABLE statements
3. Run `npm run migrate` to apply
4. Update relevant services to use new columns

### Testing changes locally

1. Set up PostgreSQL database
2. Copy `.env.example` to `.env` and configure
3. Run `npm run migrate` to create schema
4. Run `npm run dev` for development mode with auto-reload
5. Test with real Telegram bot (no mock framework exists)
