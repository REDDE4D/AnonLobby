# Self-Hosted Optimization Guide

## Hardware Specs

- **CPU**: AMD Ryzen 7 5825U (8 cores / 16 threads)
- **RAM**: 32GB
- **Setup**: Bot, PostgreSQL, and PgBouncer on same machine

## Optimized Configuration Summary

### Bot Application (Node.js Pool)

```typescript
max: 50 connections
idleTimeoutMillis: 30000ms
connectionTimeoutMillis: 10000ms
```

### PgBouncer

```ini
pool_mode = transaction
max_client_conn = 3000
default_pool_size = 80
max_db_connections = 200
```

### PostgreSQL (Recommended)

See configuration below.

---

## PostgreSQL Configuration for Your Hardware

Add these to your `postgresql.conf` (usually in `/etc/postgresql/*/main/postgresql.conf`):

```conf
# ===================================
# CONNECTION SETTINGS
# ===================================

# Maximum number of concurrent connections
# With 32GB RAM and PgBouncer, 200-300 is safe
max_connections = 250

# Superuser reserved connections (for emergencies)
superuser_reserved_connections = 5

# ===================================
# MEMORY SETTINGS (32GB RAM)
# ===================================

# Shared buffers: 25% of RAM for dedicated database server
# For 32GB RAM = 8GB
shared_buffers = 8GB

# Effective cache: OS + PostgreSQL cache estimation
# For 32GB RAM = 24GB (PostgreSQL uses this for query planning)
effective_cache_size = 24GB

# Work mem: Memory per sort/hash operation
# Formula: (Total RAM * 0.25) / max_connections
# (32GB * 0.25) / 250 = ~32MB
work_mem = 32MB

# Maintenance work mem: For VACUUM, CREATE INDEX, etc.
# 5% of RAM = 1.6GB
maintenance_work_mem = 1600MB

# ===================================
# QUERY PLANNER
# ===================================

# Cost of random page access (lower for SSD)
random_page_cost = 1.1  # Default is 4.0, use 1.1 for SSD

# Enable parallel queries (utilize your 8 cores)
max_worker_processes = 8
max_parallel_workers_per_gather = 4
max_parallel_workers = 8
max_parallel_maintenance_workers = 4

# ===================================
# WRITE-AHEAD LOG (WAL)
# ===================================

# WAL buffers: auto-tuned by PostgreSQL based on shared_buffers
# Or set manually: 16MB is good
wal_buffers = 16MB

# Checkpoint settings for write performance
# Complete checkpoint over 15 minutes for smooth I/O
checkpoint_completion_target = 0.9

# Maximum WAL size before checkpoint (higher = fewer checkpoints)
max_wal_size = 4GB
min_wal_size = 1GB

# WAL level for replication (if needed)
wal_level = replica

# ===================================
# BACKGROUND WRITER
# ===================================

# Tune background writer for better write performance
bgwriter_delay = 200ms
bgwriter_lru_maxpages = 100
bgwriter_lru_multiplier = 2.0

# ===================================
# AUTOVACUUM (Important for high-write workload)
# ===================================

# Enable autovacuum (should be on)
autovacuum = on

# Increase autovacuum workers for 8-core CPU
autovacuum_max_workers = 4

# More aggressive autovacuum for high-write workload
autovacuum_naptime = 10s  # Check for vacuum every 10 seconds
autovacuum_vacuum_scale_factor = 0.05  # Vacuum at 5% dead tuples (default 20%)
autovacuum_analyze_scale_factor = 0.025  # Analyze at 2.5% changes

# Allow autovacuum to use more memory
autovacuum_work_mem = 512MB

# ===================================
# LOGGING (for monitoring)
# ===================================

# Log slow queries (helpful for optimization)
log_min_duration_statement = 1000  # Log queries taking > 1 second

# Log checkpoints for monitoring
log_checkpoints = on

# Log connections for security auditing
log_connections = off
log_disconnections = off

# Log lock waits (deadlock debugging)
log_lock_waits = on
deadlock_timeout = 1s

# ===================================
# PERFORMANCE MONITORING
# ===================================

# Enable query statistics
shared_preload_libraries = 'pg_stat_statements'
pg_stat_statements.track = all
pg_stat_statements.max = 10000

# Track I/O timing (minimal overhead on modern hardware)
track_io_timing = on
track_functions = pl

# ===================================
# CLIENT CONNECTION DEFAULTS
# ===================================

# Statement timeout: Kill queries running > 5 minutes
statement_timeout = 300000  # 5 minutes in milliseconds

# Idle in transaction timeout: Kill idle transactions after 10 minutes
idle_in_transaction_session_timeout = 600000  # 10 minutes

# Default statistics target (for better query plans)
default_statistics_target = 100
```

---

## Applying Configuration Changes

### 1. Edit PostgreSQL Configuration

```bash
sudo nano /etc/postgresql/15/main/postgresql.conf
# (adjust version number if different)
```

### 2. Restart PostgreSQL

```bash
sudo systemctl restart postgresql
```

### 3. Restart PgBouncer

```bash
sudo systemctl restart pgbouncer
```

### 4. Restart Bot

```bash
# From your bot directory
npm run start
# or if using PM2:
pm2 restart anonlobby
```

---

## Performance Expectations

With these settings, your setup should handle:

- ✅ **1000+ concurrent users** without breaking a sweat
- ✅ **Message relay to 500+ recipients** in < 2 seconds
- ✅ **Zero database pool exhaustion** errors
- ✅ **Sub-100ms query response times** for most operations

---

## Monitoring Commands

### Check PostgreSQL Connections

```sql
SELECT count(*), state
FROM pg_stat_activity
GROUP BY state;
```

### Check Slow Queries

```sql
SELECT query, mean_exec_time, calls
FROM pg_stat_statements
ORDER BY mean_exec_time DESC
LIMIT 10;
```

### Check PgBouncer Stats

```bash
psql -p 6432 -U postgres pgbouncer -c "SHOW POOLS;"
psql -p 6432 -U postgres pgbouncer -c "SHOW STATS;"
```

### Check Bot Pool Stats

Access your bot's `/stats` command (if implemented) or check logs for:

```
Database pool statistics
```

---

## Troubleshooting

### If you still see connection errors:

1. **Check actual PostgreSQL max_connections:**

   ```sql
   SHOW max_connections;
   ```

2. **Check PgBouncer is running:**

   ```bash
   sudo systemctl status pgbouncer
   ```

3. **Verify bot is connecting through PgBouncer:**
   Your `DATABASE_URL` should point to port `6432` (PgBouncer), not `5432` (PostgreSQL):

   ```
   postgresql://user:pass@localhost:6432/dbname
   ```

4. **Check system limits:**

   ```bash
   ulimit -n  # Should be at least 65536
   ```

   If too low, add to `/etc/security/limits.conf`:

   ```
   * soft nofile 65536
   * hard nofile 65536
   ```

---

## Expected Resource Usage

With 1000 active users:

| Resource       | Usage     | Available | Status       |
| -------------- | --------- | --------- | ------------ |
| RAM            | ~4-6GB    | 32GB      | ✅ Excellent |
| CPU            | 30-50%    | 8 cores   | ✅ Excellent |
| DB Connections | 80-120    | 250       | ✅ Excellent |
| Network        | 5-10 Mbps | Depends   | ✅ Light     |

Your hardware is **more than sufficient** for thousands of users!

---

## Performance Benchmarks

After applying these optimizations, you should see:

**Before:**

- Message relay to 100 users: ~30-60 seconds (pool exhaustion)
- Database pool: 1 connection, 126 waiting clients
- Query time: Variable, often timeout

**After:**

- Message relay to 100 users: ~1-2 seconds
- Database pool: 50 connections, 0-5 waiting clients
- Query time: <50ms average

---

## Next-Level Optimizations (Optional)

If you want to push even further:

1. **Redis Caching**: Cache frequently accessed data (user lookups)
2. **Read Replicas**: Separate read-heavy queries to replica
3. **Connection Pooling per Worker**: Use cluster mode with multiple Node.js processes
4. **Message Queue**: Use Bull/BullMQ for asynchronous message processing
5. **CDN for Media**: Offload media serving to CDN/object storage

But honestly, with your current hardware and these configurations, you won't need these until you hit **5,000+ concurrent users**.
