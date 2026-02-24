# Docker Infrastructure Setup

This guide covers setting up PostgreSQL, PgBouncer, and Redis using Docker for the AnonLobby dashboard and bots.

## Quick Start

### 1. Create Environment File

```bash
cp .env.docker.example .env.docker
```

Edit `.env.docker` and set secure passwords:
- `POSTGRES_PASSWORD` - PostgreSQL superuser password
- `REDIS_PASSWORD` - Redis authentication password

### 2. Start Services

```bash
docker-compose up -d
```

This starts:
- **PostgreSQL** (port 5432) - Main database server
- **PgBouncer** (port 6432) - Connection pooler
- **Redis** (port 6379) - Queue system for BullMQ

### 3. Verify Services

```bash
# Check all services are healthy
docker-compose ps

# Check PostgreSQL
docker-compose exec postgres psql -U postgres -c "SELECT version();"

# Check PgBouncer
docker-compose exec pgbouncer psql -h localhost -U postgres -c "SELECT 1;"

# Check Redis
docker-compose exec redis redis-cli -a your-redis-password ping
```

### 4. Configure Dashboard

Update `dashboard/.env` with provisioning configuration:

```bash
cd dashboard
cp .env.example .env
```

Edit `dashboard/.env`:

```env
# Bot Provisioning Configuration
POSTGRES_SUPERUSER_URL=postgresql://postgres:your-password@localhost:5432/postgres
BOT_CODE_SOURCE_DIR=/path/to/AnonLobby
BOTS_BASE_DIR=/path/to/bots
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=your-redis-password
REDIS_DB=0
```

**Important**:
- `BOT_CODE_SOURCE_DIR` should point to the root of this repository
- `BOTS_BASE_DIR` is where managed bot instances will be created (default: parent directory)

### 5. Start Dashboard

```bash
cd dashboard
npm install
npm run build
npm start
```

## Architecture

### PostgreSQL (Port 5432)

- **Image**: `postgres:16-alpine`
- **Max Connections**: 500 (configured for multiple bots)
- **Data Persistence**: `postgres_data` volume
- **Use Cases**:
  - Dashboard database creation (via superuser)
  - Direct bot database access
  - Database migrations

**Connection String Format**:
```
postgresql://postgres:password@localhost:5432/database_name
```

### PgBouncer (Port 6432)

- **Image**: `edoburu/pgbouncer:1.21.0`
- **Pool Mode**: Transaction pooling
- **Max Client Connections**: 1000
- **Default Pool Size**: 25 per database
- **Use Cases**:
  - Bot runtime connections (recommended)
  - High-concurrency workloads
  - Connection pooling for workers

**Connection String Format**:
```
postgresql://postgres:password@localhost:6432/database_name
```

### Redis (Port 6379)

- **Image**: `redis:7-alpine`
- **Max Memory**: 512MB with LRU eviction
- **Data Persistence**: `redis_data` volume
- **Use Cases**:
  - BullMQ job queues (message relay)
  - Session storage
  - Caching

**Connection String Format**:
```
redis://:password@localhost:6379/0
```

## Bot Provisioning Flow

When you create a new bot via the dashboard:

1. **Database Creation** (PostgreSQL direct connection)
   - Dashboard connects as superuser to port 5432
   - Creates new database: `bot_lobbyname`
   - Creates new user: `bot_lobbyname_user`
   - Grants permissions

2. **Bot Setup**
   - Copies bot code to `{BOTS_BASE_DIR}/bot-{lobbyName}/`
   - Generates `.env` with:
     - `DATABASE_URL`: PgBouncer connection (port 6432) for runtime
     - `REDIS_*`: Redis configuration
   - Runs migrations (direct PostgreSQL on port 5432)
   - Starts PM2 processes

3. **Runtime**
   - Bot processes connect via **PgBouncer (6432)** for connection pooling
   - Workers share the same pool
   - Redis handles message queues

## Production Best Practices

### Security

1. **Change Default Passwords**
   ```bash
   # Generate secure passwords
   openssl rand -hex 32
   ```

2. **Restrict Port Access**
   - Only expose ports to localhost in production
   - Use firewall rules to restrict access
   - Consider using Docker networks instead of host ports

3. **Regular Backups**
   ```bash
   # PostgreSQL backup
   docker-compose exec postgres pg_dumpall -U postgres > backup.sql

   # Restore
   docker-compose exec -T postgres psql -U postgres < backup.sql
   ```

### Performance Tuning

**PostgreSQL** (`docker-compose.yml`):
- Adjust `POSTGRES_SHARED_BUFFERS` based on available RAM
- Tune `POSTGRES_EFFECTIVE_CACHE_SIZE` (typically 50% of total RAM)
- Increase `POSTGRES_MAX_CONNECTIONS` if managing many bots

**PgBouncer** (`docker-compose.yml`):
- `DEFAULT_POOL_SIZE`: Connections per database (default: 25)
- `MAX_CLIENT_CONN`: Total client connections (default: 1000)
- `POOL_MODE`: `transaction` (recommended) or `session`

**Redis** (`docker-compose.yml`):
- `maxmemory`: Adjust based on queue size
- `maxmemory-policy`: `allkeys-lru` (default) for automatic eviction

### Monitoring

```bash
# View logs
docker-compose logs -f postgres
docker-compose logs -f pgbouncer
docker-compose logs -f redis

# PostgreSQL active connections
docker-compose exec postgres psql -U postgres -c "SELECT count(*) FROM pg_stat_activity;"

# PgBouncer stats
docker-compose exec pgbouncer psql -h localhost -U postgres -p 5432 pgbouncer -c "SHOW POOLS;"

# Redis info
docker-compose exec redis redis-cli -a your-password INFO stats
```

### Scaling

For high-traffic deployments:

1. **Vertical Scaling**
   - Increase container resources in `docker-compose.yml`
   - Add resource limits/reservations

2. **Horizontal Scaling**
   - Run PostgreSQL on dedicated server
   - Use Redis Cluster for distributed queues
   - Load balance PgBouncer instances

## Troubleshooting

### PostgreSQL Connection Issues

```bash
# Check if PostgreSQL is accepting connections
docker-compose exec postgres pg_isready -U postgres

# View connection errors
docker-compose logs postgres | grep -i error
```

### PgBouncer Pool Exhaustion

```bash
# Check pool status
docker-compose exec pgbouncer psql -h localhost -U postgres pgbouncer -c "SHOW POOLS;"

# Increase pool size in docker-compose.yml
# DEFAULT_POOL_SIZE: 50  # was 25
```

### Redis Memory Issues

```bash
# Check memory usage
docker-compose exec redis redis-cli -a your-password INFO memory

# Clear all queues (CAUTION: destroys data)
docker-compose exec redis redis-cli -a your-password FLUSHALL
```

## Maintenance

### Updating Services

```bash
# Pull latest images
docker-compose pull

# Restart with new images
docker-compose up -d

# Remove old images
docker image prune
```

### Database Maintenance

```bash
# Vacuum all databases
docker-compose exec postgres vacuumdb -U postgres --all --analyze

# Reindex
docker-compose exec postgres reindexdb -U postgres --all
```

### Backup and Restore

**Automated Backups** (add to crontab):
```bash
#!/bin/bash
BACKUP_DIR=/path/to/backups
DATE=$(date +%Y%m%d_%H%M%S)

# PostgreSQL backup
docker-compose exec -T postgres pg_dumpall -U postgres | gzip > "$BACKUP_DIR/postgres_$DATE.sql.gz"

# Redis backup
docker-compose exec redis redis-cli -a your-password SAVE
docker cp anonlobby-redis:/data/dump.rdb "$BACKUP_DIR/redis_$DATE.rdb"

# Keep only last 7 days
find "$BACKUP_DIR" -mtime +7 -delete
```

## Stopping Services

```bash
# Stop all services
docker-compose stop

# Stop and remove containers (data persists in volumes)
docker-compose down

# Stop, remove containers, and DELETE ALL DATA
docker-compose down -v  # CAUTION: Destroys all data!
```

## Advanced Configuration

### Custom PostgreSQL Settings

Create `postgresql.conf` and mount it:

```yaml
# docker-compose.yml
services:
  postgres:
    volumes:
      - ./postgresql.conf:/etc/postgresql/postgresql.conf
    command: postgres -c config_file=/etc/postgresql/postgresql.conf
```

### PgBouncer Authentication

For more complex setups, create `userlist.txt`:

```txt
"user1" "md5..."
"user2" "md5..."
```

Mount in `docker-compose.yml`:
```yaml
services:
  pgbouncer:
    volumes:
      - ./userlist.txt:/etc/pgbouncer/userlist.txt
```

### Redis Persistence

Redis is configured with RDB snapshots. For additional safety, enable AOF:

```yaml
# docker-compose.yml
services:
  redis:
    command: redis-server --appendonly yes --requirepass your-password
```

## Support

For issues related to:
- **Dashboard/Bot Code**: Open GitHub issue
- **Docker Setup**: Check Docker documentation
- **PostgreSQL/PgBouncer/Redis**: Refer to official documentation
