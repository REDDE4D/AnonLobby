# Database Pool Exhaustion Fix

## Problem

Error: `Database pool queue exhaustion`

```
Details:
• totalConnections: 1
• idleConnections: 0
• waitingClients: 60
• maxQueueSize: 50
```

## Root Cause

Your PostgreSQL database is **limiting concurrent connections to a very low number** (likely 1-5), but the application pool is configured for 10+ connections. This creates a queue of waiting clients that never get connections.

## Common Causes

1. **Free tier database** - Services like Neon, Supabase, Render free tier limit connections to 1-5
2. **Low `max_connections` setting** - Database configured with insufficient connections
3. **Connection pooler misconfiguration** - If using PgBouncer, it may be limiting connections

## Immediate Fixes

### 1. Diagnose Your Database Limits

Run the diagnostic script:

```bash
node scripts/check_db_limits.js
```

This will show:

- Your database's max connection limit
- Current connections in use
- Recommended pool size

### 2. Adjust Pool Configuration

Based on the diagnostic output, update `src/db/index.ts`:

**For databases with 1-5 connections (free tier):**

```typescript
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 3, // Use 3 connections max
  idleTimeoutMillis: 5000, // Close idle connections after 5s
  connectionTimeoutMillis: 3000, // Fast timeout
  allowExitOnIdle: true,
});
```

**For databases with 6-20 connections:**

```typescript
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 8, // Use 80% of available connections
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000,
  allowExitOnIdle: true,
});
```

**For databases with 20+ connections:**

```typescript
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 15, // Conservative limit
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  allowExitOnIdle: true,
});
```

### 3. Update Pool Monitoring Thresholds

In `src/db/index.ts`, adjust these based on your new max:

```typescript
const MAX_QUEUE_SIZE = <your pool max>; // Match or slightly exceed pool max
const POOL_WARNING_THRESHOLD = 0.7;
const POOL_CRITICAL_THRESHOLD = 0.85;

// In getPoolStats()
const maxConnections = <your pool max>; // Match pool config
const utilization = pool.totalCount / maxConnections;
```

## Long-term Solutions

### Option 1: Upgrade Database Plan

Most managed PostgreSQL providers offer higher connection limits on paid tiers:

- **Neon**: Free tier = 1 connection, Pro = 100+
- **Supabase**: Free tier = 5 connections, Pro = 15+, Team = 60+
- **Render**: Free tier = 1 connection, Starter = 10+
- **Railway**: Depends on plan

### Option 2: Use Connection Pooling

If your provider supports it, use PgBouncer:

1. Enable PgBouncer in your database provider
2. Update `DATABASE_URL` to use the pooler endpoint
3. Configure PgBouncer pool size appropriately

### Option 3: Optimize Connection Usage

Ensure connections are released quickly:

1. **Avoid long-running transactions**
2. **Use query timeouts** (already implemented)
3. **Monitor for connection leaks** (check `idle in transaction`)

## Verification

After making changes:

1. **Restart the bot**
2. **Monitor logs** for pool statistics
3. **Run diagnostic** again to confirm:

   ```bash
   node scripts/check_db_limits.js
   ```

4. **Check for warnings**:
   - No more "queue exhaustion" errors
   - Pool utilization stays below 80%
   - No "idle in transaction" connections

## Emergency Recovery

If the bot is completely stuck:

1. **Stop the bot** (Ctrl+C or kill process)
2. **Check stuck connections**:

   ```sql
   SELECT pid, state, query_start, state_change
   FROM pg_stat_activity
   WHERE datname = current_database()
   ORDER BY query_start;
   ```

3. **Kill stuck connections** (if needed):

   ```sql
   SELECT pg_terminate_backend(pid)
   FROM pg_stat_activity
   WHERE datname = current_database()
   AND state = 'idle in transaction'
   AND state_change < now() - interval '5 minutes';
   ```

4. **Apply the fixes above**
5. **Restart the bot**

## Monitoring

The bot now includes:

- **Connection test on startup** - Warns if limits are too low
- **Pool monitoring every 5 minutes** - Logs health status
- **Queue alerts** - Warns at 70%, critical at 85%
- **Automatic connection recycling** - Prevents leaks with `maxUses`

Check logs for:

```
Database connection test successful
Pool statistics: status=healthy
```

## Configuration Changes Made

### `src/db/index.ts`

- ✅ Reduced `max` from 100 to 10
- ✅ Reduced `idleTimeoutMillis` from 30s to 10s
- ✅ Reduced `connectionTimeoutMillis` from 10s to 5s
- ✅ Added `allowExitOnIdle: true`
- ✅ Added `maxUses: 7500` to recycle connections
- ✅ Updated pool monitoring thresholds
- ✅ Added `testConnection()` function

### `src/bot/index.ts`

- ✅ Added database connection test on startup
- ✅ Warnings for low connection limits

### New Files

- ✅ `scripts/check_db_limits.js` - Diagnostic tool

## Further Reading

- [node-postgres Pool Configuration](https://node-postgres.com/apis/pool)
- [PostgreSQL max_connections](https://www.postgresql.org/docs/current/runtime-config-connection.html)
- [Connection Pooling Best Practices](https://wiki.postgresql.org/wiki/Number_Of_Database_Connections)
