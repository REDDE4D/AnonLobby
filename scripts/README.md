<!--
SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
SPDX-License-Identifier: ISC
-->

# Production Scripts

This directory contains deployment scripts and automated fix scripts for the Lobbybot.

## 🚀 Deployment Scripts

### Quick Deploy (Recommended for Regular Updates)

```bash
./scripts/quick-deploy.sh
```

**What it does:**
- Cleans and rebuilds the TypeScript code
- Syncs files to production server (with --delete to remove old files)
- Offers to run database migrations if needed
- Restarts the bot
- Shows recent logs to verify deployment

This is the recommended way to deploy code changes, bug fixes, or new features.

### Full Deployment Script (Advanced Options)

```bash
# Standard deployment
./scripts/deploy.sh

# Skip build (deploy existing dist/)
./scripts/deploy.sh --skip-build

# Deploy without restarting bot
./scripts/deploy.sh --no-restart

# Dry run (see what would be deployed)
./scripts/deploy.sh --dry-run

# Show help
./scripts/deploy.sh --help
```

**Features:**
- Automatic dist/ cleanup before build
- SSH connection verification
- Intelligent migration detection and prompts
- Color-coded output for easy reading
- Post-deployment log viewing
- Multiple deployment modes (dry-run, no-restart, skip-build)

---

## 🚨 Critical Fixes Applied

### Root Causes Identified

1. **File Descriptor Exhaustion** (Causes server crashes/freezes)
   - Limit: 1024 (too low)
   - Actual usage: 2687 open files
   - **Fix**: Increase to 65536

2. **Remote Database Latency** (Causes timeouts)
   - Network latency: 32ms per query
   - Compounds with scale (50 users = 1.6s+ just for latency)
   - **Fix**: Optimize PgBouncer and connection pools

3. **Inefficient PgBouncer Configuration**
   - Using session pooling (inefficient)
   - Pool size mismatch (App: 50, DB: 20)
   - **Fix**: Transaction pooling + increased pool size

## 📦 Available Scripts

### Quick Deployment (Recommended)

```bash
# Apply ALL fixes at once (file limits + database + monitoring)
./scripts/deploy-all-fixes.sh
```

### Individual Scripts

#### 1. Fix File Descriptor Limits
```bash
./scripts/fix-file-limits.sh
```
**What it does:**
- Increases system file descriptor limit to 65536
- Updates /etc/security/limits.conf
- Configures systemd limits
- Updates kernel parameters (fs.file-max)
- Restarts PM2 with new limits

**Impact:** Prevents "too many open files" errors and server crashes

---

#### 2. Deploy Database Optimizations
```bash
./scripts/deploy-db-optimizations.sh
```
**What it does:**
- Updates PgBouncer config on database server (31.97.125.131)
  - pool_mode: session → transaction
  - default_pool_size: 20 → 60
  - query_timeout: none → 30s
  - TCP keepalive enabled
- Updates application .env
  - DB_POOL_MAX_CONNECTIONS: 50 → 30
  - MESSAGE_RELAY_TIMEOUT_MS: 420000 → 600000
  - NODE_ENV: development → production
- Restarts both PgBouncer and application

**Impact:** Eliminates timeout errors and circuit breaker failures

---

#### 3. Set Up Automated Alerting
```bash
./scripts/setup-alerts.sh
```
**What it does:**
- Creates health check script that monitors:
  - Bot process status
  - Error log rates
  - Timeout/circuit breaker occurrences
  - Memory usage
  - Database connectivity
- Sets up cron job (runs every 5 minutes)
- Sends alerts to Telegram admin group

**Impact:** Get notified immediately when issues occur

---

#### 4. Monitor Database & Application
```bash
# Single run
./scripts/monitor-db.sh

# Live monitoring (refreshes every 5s)
./scripts/monitor-db.sh --watch
```
**What it shows:**
- Application server status (PM2, CPU, memory)
- Database server stats (PostgreSQL, PgBouncer)
- Network latency
- Recent errors and timeouts
- System resources

---

#### 5. Diagnose Server Issues
```bash
./scripts/diagnose-server.sh
```
**What it checks:**
- System information and uptime
- Hardware resources (CPU, RAM, disk)
- OOM kills and kernel panics
- Memory pressure and swap usage
- CPU load and top consumers
- Disk I/O performance
- Network connectivity
- File descriptor limits
- Recent system errors

---

#### 6. Rollback Changes
```bash
./scripts/rollback-db-optimizations.sh
```
**What it does:**
- Restores previous PgBouncer configuration
- Restores previous application .env
- Restarts services

**Use if:** Deployment causes unexpected issues

---

## 🎯 Deployment Workflow

### First Time Setup

1. **Apply all fixes:**
   ```bash
   cd /Users/sebastiankuprat/Documents/GitHub/AnonLobby
   ./scripts/deploy-all-fixes.sh
   ```

2. **Monitor for 1 hour:**
   ```bash
   ./scripts/monitor-db.sh --watch
   ```

3. **Check logs:**
   ```bash
   ssh redde4d@10.25.25.245 'pm2 logs lobbybot --lines 100'
   ```

4. **Test alert system:**
   ```bash
   ssh redde4d@10.25.25.245 '~/monitoring/test-alert.sh'
   ```

### Ongoing Monitoring

**View health check logs:**
```bash
ssh redde4d@10.25.25.245 'tail -f ~/monitoring/health-check.log'
```

**Manual health check:**
```bash
ssh redde4d@10.25.25.245 '~/monitoring/check-health.sh'
```

**Check database pool stats:**
```bash
ssh root@31.97.125.131 "echo 'SHOW POOLS;' | psql -h 127.0.0.1 -p 6432 -U lobby pgbouncer"
```

---

## 📊 Expected Results

After deployment, you should see:

| Metric | Before | After |
|--------|--------|-------|
| **File descriptor limit** | 1024 | 65536 |
| **Open files** | 2687 (exceeds limit!) | < 10000 (safe) |
| **8-minute timeouts** | Frequent | Rare/None |
| **Circuit breaker opens** | Frequent | Only on real issues |
| **Message relay time** | 30+ seconds | < 5 seconds |
| **Database queries** | 32ms+ network latency | Optimized with pooling |
| **Server crashes** | Frequent | None |
| **Pool mode** | Session (inefficient) | Transaction (optimal) |
| **Connection reuse** | Low | High (3-5× better) |

---

## 🔧 Configuration Files Modified

### Application Server (94.101.114.241)
- `/etc/security/limits.conf` - File descriptor limits
- `/etc/systemd/system.conf.d/limits.conf` - Systemd limits
- `/etc/sysctl.conf` - Kernel parameters
- `/home/redde4d/lobbybot/.env` - Application environment
- `/home/redde4d/monitoring/check-health.sh` - Health monitoring
- Crontab - Automated health checks

### Database Server (31.97.125.131)
- `/etc/pgbouncer/pgbouncer.ini` - PgBouncer configuration

---

## 🚑 Troubleshooting

### Bot is offline after deployment
```bash
ssh redde4d@10.25.25.245
pm2 logs lobbybot --err --lines 50
pm2 restart lobbybot
```

### Still seeing timeouts
```bash
# Check database connectivity
./scripts/monitor-db.sh

# Increase timeouts further if needed
ssh redde4d@10.25.25.245
nano /home/redde4d/lobbybot/.env
# Set MESSAGE_RELAY_TIMEOUT_MS=900000 (15 minutes)
pm2 restart lobbybot
```

### PgBouncer not starting
```bash
ssh root@31.97.125.131
systemctl status pgbouncer
journalctl -u pgbouncer -n 50
# Check config syntax:
pgbouncer -v /etc/pgbouncer/pgbouncer.ini
```

### Alerts not working
```bash
ssh redde4d@10.25.25.245
# Test alert manually:
~/monitoring/test-alert.sh

# Check cron job:
crontab -l

# View alert logs:
tail -f ~/monitoring/health-check.log
```

### Need to rollback
```bash
./scripts/rollback-db-optimizations.sh
```

---

## 📝 Backup Locations

All configurations are backed up before changes:

**PgBouncer:**
```
/etc/pgbouncer/pgbouncer.ini.backup.YYYYMMDD_HHMMSS
```

**Application .env:**
```
/home/redde4d/lobbybot/.env.backup.YYYYMMDD_HHMMSS
```

---

## 🔐 Security Notes

- Scripts contain sudo password for automation
- Keep scripts directory private (not in public repo)
- Review changes before deployment
- All SSH connections use key-based auth where possible

---

## 📞 Support

If issues persist after deployment:

1. Check health monitoring alerts in Telegram
2. Run diagnostics: `./scripts/diagnose-server.sh`
3. View full logs: `ssh redde4d@10.25.25.245 'pm2 logs lobbybot'`
4. Contact system administrator

---

## 🎓 Learn More

- [PgBouncer Documentation](https://www.pgbouncer.org/usage.html)
- [PostgreSQL Connection Pooling](https://www.postgresql.org/docs/current/runtime-config-connection.html)
- [Linux File Descriptor Limits](https://www.kernel.org/doc/Documentation/sysctl/fs.txt)
- [PM2 Process Management](https://pm2.keymetrics.io/docs/usage/quick-start/)

---

**Last Updated:** 2025-12-11
**Scripts Version:** 1.0.0
