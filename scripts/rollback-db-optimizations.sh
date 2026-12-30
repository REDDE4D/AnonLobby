#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

#
# Rollback script for database optimization fixes
# Reverts to previous configurations if issues occur
#
# Usage: ./rollback-db-optimizations.sh
#

set -e

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

DB_SERVER="root@31.97.125.131"
APP_SERVER="redde4d@10.25.25.245"
APP_DIR="/home/redde4d/lobbybot"

echo -e "${YELLOW}========================================${NC}"
echo -e "${YELLOW}Rolling back database optimizations${NC}"
echo -e "${YELLOW}========================================${NC}\n"

# Find latest backups
echo -e "${BLUE}[INFO]${NC} Finding latest backups..."

PGBOUNCER_BACKUP=$(ssh $DB_SERVER "ls -t /etc/pgbouncer/pgbouncer.ini.backup.* 2>/dev/null | head -1")
ENV_BACKUP=$(ssh $APP_SERVER "ls -t $APP_DIR/.env.backup.* 2>/dev/null | head -1")

if [ -z "$PGBOUNCER_BACKUP" ]; then
    echo -e "${RED}[ERROR]${NC} No PgBouncer backup found!"
    exit 1
fi

if [ -z "$ENV_BACKUP" ]; then
    echo -e "${RED}[ERROR]${NC} No .env backup found!"
    exit 1
fi

echo -e "${GREEN}[SUCCESS]${NC} Found backups:"
echo "  PgBouncer: $PGBOUNCER_BACKUP"
echo "  App .env: $ENV_BACKUP"

# Restore PgBouncer config
echo -e "\n${BLUE}[INFO]${NC} Restoring PgBouncer configuration..."
ssh $DB_SERVER "cp $PGBOUNCER_BACKUP /etc/pgbouncer/pgbouncer.ini"
ssh $DB_SERVER "systemctl restart pgbouncer"
sleep 2

if ssh $DB_SERVER "systemctl is-active --quiet pgbouncer"; then
    echo -e "${GREEN}[SUCCESS]${NC} PgBouncer restored"
else
    echo -e "${RED}[ERROR]${NC} PgBouncer failed to start!"
    exit 1
fi

# Restore app .env
echo -e "${BLUE}[INFO]${NC} Restoring application configuration..."
ssh $APP_SERVER "cp $ENV_BACKUP $APP_DIR/.env"
ssh $APP_SERVER "cd $APP_DIR && pm2 restart lobbybot"
sleep 3

if ssh $APP_SERVER "pm2 status lobbybot | grep -q 'online'"; then
    echo -e "${GREEN}[SUCCESS]${NC} Application restored"
else
    echo -e "${RED}[ERROR]${NC} Application failed to start!"
    exit 1
fi

echo -e "\n${GREEN}========================================${NC}"
echo -e "${GREEN}Rollback completed successfully!${NC}"
echo -e "${GREEN}========================================${NC}\n"
