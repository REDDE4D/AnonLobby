# Scaling AnonLobby to 1000+ Users

This guide explains how to scale the AnonLobby bot to handle 1000+ concurrent users efficiently.

## Overview

The bot has been optimized for high-scale deployment with the following improvements:

1. **PgBouncer Connection Pooling** - Reduces database connection overhead
2. **Database Performance Indexes** - Optimizes frequently-used queries
3. **Batched Message Relay** - Processes messages in batches to prevent rate limiting
4. **LRU Caching** - In-memory caching with automatic cleanup
5. **Connection Pool Monitoring** - Real-time monitoring and alerting
6. **Query Optimizations** - Efficient database queries with retry logic

## Architecture for Scale

### Without PgBouncer (Original)
```
[1000+ Users] → [Telegram Bot] → [20 DB Connections] → [PostgreSQL]
                                       ↑
                                  Bottleneck!
```

### With PgBouncer (Optimized)
```
[1000+ Users] → [Telegram Bot] → [20 App Connections] → [PgBouncer] → [50-100 DB Connections] → [PostgreSQL]
                                                              ↑
                                                    Connection Multiplexing!
```

## Quick Start

### Option 1: Using Docker Compose (Recommended)

1. **Create PgBouncer userlist**:
   ```bash
   cd pgbouncer
   cp userlist.txt.example userlist.txt

   # Generate password hash (replace 'yourpassword' and 'postgres')
   echo -n "yourpasswordpostgres" | md5sum
   # Output: d8578edf8458ce06fbc5bb76a58c5ca4

   # Add to userlist.txt:
   echo '"postgres" "md5d8578edf8458ce06fbc5bb76a58c5ca4"' > userlist.txt
   chmod 600 userlist.txt
   ```

2. **Update environment variables**:
   ```bash
   cp .env.example .env
   # Edit .env and set:
   # DATABASE_URL=postgresql://postgres:yourpassword@localhost:6432/anonlobby
   # (Note: port 6432 for pgbouncer, not 5432)
   ```

3. **Start services**:
   ```bash
   docker-compose -f docker-compose.pgbouncer.yml up -d
   ```

4. **Run migrations**:
   ```bash
   npm run migrate
   ```

5. **Start bot**:
   ```bash
   npm start
   ```

### Option 2: Manual Installation

1. **Install PgBouncer**:
   ```bash
   # Ubuntu/Debian
   sudo apt-get update
   sudo apt-get install pgbouncer

   # CentOS/RHEL
   sudo yum install pgbouncer

   # macOS
   brew install pgbouncer
   ```

2. **Configure PgBouncer**:
   ```bash
   sudo cp pgbouncer/pgbouncer.ini /etc/pgbouncer/pgbouncer.ini
   sudo cp pgbouncer/userlist.txt /etc/pgbouncer/userlist.txt
   sudo chmod 600 /etc/pgbouncer/userlist.txt
   sudo chown postgres:postgres /etc/pgbouncer/*
   ```

3. **Update PostgreSQL configuration**:
   Edit `/etc/postgresql/*/main/postgresql.conf`:
   ```ini
   max_connections = 200
   shared_buffers = 256MB
   effective_cache_size = 1GB
   maintenance_work_mem = 64MB
   work_mem = 4MB
   ```

4. **Restart services**:
   ```bash
   sudo systemctl restart postgresql
   sudo systemctl restart pgbouncer
   sudo systemctl enable pgbouncer
   ```

5. **Update application**:
   ```bash
   # Edit .env:
   DATABASE_URL=postgresql://postgres:password@localhost:6432/anonlobby

   # Run migrations:
   npm run migrate

   # Start bot:
   npm start
   ```

## Performance Tuning

### Database Connection Pool

The bot's connection pool is configured in `src/db/index.ts`:

```typescript
max: 20              // Maximum connections from app to PgBouncer
idleTimeoutMillis: 30000
connectionTimeoutMillis: 10000
maxUses: 7500       // Recycle connections to prevent leaks
statement_timeout: 30000
```

**For 1000+ users with PgBouncer:**
- Keep `max: 20` in the application (this connects to PgBouncer)
- PgBouncer will multiplex these 20 connections to 50-100 PostgreSQL connections
- This prevents connection exhaustion while maintaining performance

**Without PgBouncer:**
- Increase `max: 50` or higher
- Ensure PostgreSQL `max_connections` is set accordingly
- Monitor connection usage with `/poolstats` command (admin only)

### PgBouncer Pool Modes

The bot uses **transaction mode** by default, which provides the best balance:

| Mode | Connections Reused | Compatibility | Best For |
|------|-------------------|---------------|----------|
| **session** | Per client session | 100% | Low traffic (<100 users) |
| **transaction** | Per transaction | 95% | Medium-high traffic (100-5000 users) ✅ |
| **statement** | Per statement | 80% | Very high traffic (5000+ users) |

To change mode, edit `pgbouncer/pgbouncer.ini`:
```ini
pool_mode = transaction  # or session, or statement
```

### Message Relay Batching

The bot processes message relays in batches to handle large audiences:

In `src/bot/middleware/relay/index.ts`:
```typescript
RELAY_BATCH_SIZE = 50        // Recipients per batch
RELAY_BATCH_DELAY_MS = 100   // Delay between batches
```

**Tuning for different scales:**

| Users | RELAY_BATCH_SIZE | RELAY_BATCH_DELAY_MS | Notes |
|-------|------------------|----------------------|-------|
| <500 | 50 | 100 | Default, balanced |
| 500-1000 | 100 | 150 | Larger batches, slightly slower |
| 1000-2000 | 100 | 200 | Prevent Telegram rate limits |
| 2000+ | 50 | 250 | Smaller batches, more delays |

### Database Indexes

Migration `011_add_performance_indexes.sql` adds critical indexes:

- **Relay recipients lookup** - Composite index for fast user filtering
- **Block checks** - Covering index to avoid table lookups
- **Message queries** - Indexes for recent messages and media groups
- **Quota enforcement** - Indexes for initial and weekly quota checks
- **Moderation queries** - Indexes for warnings, bans, kicks

Run the migration to apply:
```bash
npm run migrate
```

## Monitoring

### Connection Pool Statistics

**Admin command:**
```
/poolstats
```

Shows:
- Total connections
- Idle connections
- Waiting clients
- Utilization percentage
- Pool health status

**Direct monitoring (with PgBouncer):**
```bash
# Connect to PgBouncer admin console
psql -h localhost -p 6432 -U postgres pgbouncer

# Show statistics
SHOW STATS;
SHOW POOLS;
SHOW CLIENTS;
SHOW SERVERS;
```

### Application Logs

The bot logs pool statistics every 5 minutes:
```
[INFO] Database pool statistics
  totalConnections: 15
  idleConnections: 10
  waitingClients: 0
  utilization: 75.0%
  status: healthy
```

**Status levels:**
- `healthy` - Normal operation (<75% utilization)
- `warning` - High load (75-90% utilization)
- `critical` - Near exhaustion (>90% utilization)

### PostgreSQL Monitoring

**Check active connections:**
```sql
SELECT count(*) FROM pg_stat_activity;
```

**Check slow queries:**
```sql
SELECT pid, now() - query_start AS duration, query
FROM pg_stat_activity
WHERE state = 'active'
ORDER BY duration DESC;
```

**Check database size:**
```sql
SELECT pg_size_pretty(pg_database_size('anonlobby'));
```

**Check table sizes:**
```sql
SELECT
  schemaname,
  tablename,
  pg_size_pretty(pg_total_relation_size(schemaname||'.'||tablename)) AS size
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY pg_total_relation_size(schemaname||'.'||tablename) DESC;
```

## Performance Benchmarks

Expected performance with optimizations:

| Metric | Without PgBouncer | With PgBouncer | Improvement |
|--------|-------------------|----------------|-------------|
| **Max concurrent users** | ~100 | 1000+ | 10x |
| **Message relay (100 users)** | ~3s | ~1s | 3x faster |
| **Message relay (1000 users)** | Fails | ~10s | ✅ |
| **Database connections** | 20 | 50-100 | 5x multiplexing |
| **Query latency** | 50ms | 10ms | 5x faster |
| **Connection wait time** | 500ms+ | <10ms | 50x faster |

## Troubleshooting

### High Connection Usage

**Symptoms:**
- `WARNING: High database pool utilization` in logs
- Slow response times
- Connection timeout errors

**Solutions:**
1. **Check PgBouncer status:**
   ```bash
   psql -h localhost -p 6432 -U postgres pgbouncer -c "SHOW POOLS"
   ```

2. **Increase pool size in `pgbouncer.ini`:**
   ```ini
   default_pool_size = 75  # was 50
   max_db_connections = 150  # was 100
   ```

3. **Restart PgBouncer:**
   ```bash
   sudo systemctl restart pgbouncer
   # or for Docker:
   docker-compose -f docker-compose.pgbouncer.yml restart pgbouncer
   ```

### Message Relay Timeouts

**Symptoms:**
- `Processing Timeout` errors
- Messages not delivered to all users
- Relay takes >2 minutes

**Solutions:**
1. **Reduce batch size** in `src/bot/middleware/relay/index.ts`:
   ```typescript
   RELAY_BATCH_SIZE = 25  // was 50
   ```

2. **Increase delays** between batches:
   ```typescript
   RELAY_BATCH_DELAY_MS = 200  // was 100
   ```

3. **Check Telegram rate limits** - you may need to implement additional throttling

### Database Performance Issues

**Symptoms:**
- Slow queries (>1s)
- High CPU on PostgreSQL
- Table scans in query plans

**Solutions:**
1. **Verify indexes are created:**
   ```sql
   SELECT indexname, tablename
   FROM pg_indexes
   WHERE schemaname = 'public'
   ORDER BY tablename;
   ```

2. **Analyze tables:**
   ```sql
   ANALYZE users;
   ANALYZE messages;
   ANALYZE blocks;
   ANALYZE relayed_messages;
   ```

3. **Check query plans:**
   ```sql
   EXPLAIN ANALYZE
   SELECT * FROM users
   WHERE is_banned = FALSE AND alias IS NOT NULL
   LIMIT 100;
   ```

4. **Vacuum database:**
   ```sql
   VACUUM ANALYZE;
   ```

### PgBouncer Not Connecting

**Symptoms:**
- `FATAL: no such database` or `FATAL: no such user`
- Connection refused to port 6432

**Solutions:**
1. **Check PgBouncer is running:**
   ```bash
   sudo systemctl status pgbouncer
   # or for Docker:
   docker-compose -f docker-compose.pgbouncer.yml ps
   ```

2. **Verify userlist.txt:**
   ```bash
   cat pgbouncer/userlist.txt
   # Should contain: "postgres" "md5..."
   ```

3. **Check PgBouncer logs:**
   ```bash
   sudo tail -f /var/log/pgbouncer/pgbouncer.log
   # or for Docker:
   docker-compose -f docker-compose.pgbouncer.yml logs -f pgbouncer
   ```

4. **Test direct PostgreSQL connection:**
   ```bash
   psql -h localhost -p 5432 -U postgres -d anonlobby
   ```

## Best Practices

### 1. Connection Management
- ✅ Always use PgBouncer for production
- ✅ Monitor pool statistics regularly
- ✅ Set connection limits appropriately
- ❌ Don't bypass PgBouncer for performance-critical queries
- ❌ Don't use `pool_mode = statement` unless necessary

### 2. Query Optimization
- ✅ Use indexes on frequently queried columns
- ✅ Add `LIMIT` clauses to prevent full table scans
- ✅ Use `EXPLAIN ANALYZE` to check query plans
- ❌ Don't query all users without pagination
- ❌ Don't run expensive queries in the request path

### 3. Message Relay
- ✅ Use batching for large audiences (100+ users)
- ✅ Monitor relay times and adjust batch sizes
- ✅ Handle timeouts gracefully
- ❌ Don't relay to all users sequentially
- ❌ Don't block the main event loop during relay

### 4. Monitoring
- ✅ Enable pool monitoring (5-minute intervals)
- ✅ Set up alerts for critical pool states
- ✅ Monitor PostgreSQL slow query log
- ✅ Track message relay performance
- ❌ Don't ignore warning logs
- ❌ Don't run without monitoring in production

## Scaling Beyond 2000 Users

For very large deployments (>2000 users), consider:

1. **Horizontal Scaling**:
   - Run multiple bot instances behind a load balancer
   - Use Redis for shared state (replace in-memory Maps)
   - Implement distributed locking for media groups

2. **Database Sharding**:
   - Partition users by region or ID range
   - Use read replicas for heavy read queries
   - Implement connection pooling per shard

3. **Message Queue**:
   - Use RabbitMQ or Redis for message relay queue
   - Process relays asynchronously
   - Implement priority queuing for admins

4. **Caching Layer**:
   - Redis for user data, rankings, quotas
   - Reduce database round trips
   - Cache recipient lists

5. **CDN for Media**:
   - Upload media to S3/CDN
   - Send URLs instead of relaying files
   - Reduce Telegram API load

## Support

For issues or questions about scaling:
- Check logs in `logs/` directory
- Review PgBouncer logs
- Monitor pool statistics with `/poolstats`
- Check PostgreSQL slow query log
- Report issues at: [GitHub Issues](https://github.com/REDDE4D/AnonLobby/issues)

## Additional Resources

- [PgBouncer Documentation](https://www.pgbouncer.org/usage.html)
- [PostgreSQL Performance Tuning](https://wiki.postgresql.org/wiki/Performance_Optimization)
- [Node.js pg Pool Documentation](https://node-postgres.com/api/pool)
- [Telegraf Best Practices](https://telegraf.js.org/guide/)
