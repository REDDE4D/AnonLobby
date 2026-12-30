#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

#
# Deployment script for database optimization fixes
# Applies optimizations to both database server and application server
#
# Usage: ./deploy-db-optimizations.sh
#

set -e  # Exit on error

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Server configuration
DB_SERVER="root@31.97.125.131"
APP_SERVER="redde4d@10.25.25.245"
APP_DIR="/home/redde4d/lobbybot"

echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}Database Optimization Deployment${NC}"
echo -e "${BLUE}========================================${NC}\n"

# Function to print colored messages
info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Step 1: Backup current configurations
info "Step 1/6: Backing up current configurations..."

ssh $DB_SERVER "cp /etc/pgbouncer/pgbouncer.ini /etc/pgbouncer/pgbouncer.ini.backup.$(date +%Y%m%d_%H%M%S)"
success "PgBouncer config backed up"

ssh $APP_SERVER "cp $APP_DIR/.env $APP_DIR/.env.backup.$(date +%Y%m%d_%H%M%S)"
success "Application .env backed up"

# Step 2: Update PgBouncer configuration on database server
info "Step 2/6: Updating PgBouncer configuration on database server..."

ssh $DB_SERVER 'cat > /tmp/pgbouncer_update.txt << "EOF"
# Optimized settings for remote database connection
pool_mode = transaction
default_pool_size = 60
max_client_conn = 200
server_idle_timeout = 120
server_lifetime = 1800
query_timeout = 30
query_wait_timeout = 60
client_idle_timeout = 300
tcp_keepalive = 1
tcp_keepidle = 60
tcp_keepintvl = 10
tcp_keepcnt = 3
EOF'

ssh $DB_SERVER "
# Read the current config and update it
CONFIG_FILE=/etc/pgbouncer/pgbouncer.ini

# Function to update or add a setting
update_setting() {
    local key=\$1
    local value=\$2

    # Check if setting exists (commented or not)
    if grep -q \"^[;#]*\s*\$key\" \$CONFIG_FILE; then
        # Replace existing line (remove comment if present)
        sed -i \"s|^[;#]*\s*\$key\s*=.*|\$key = \$value|\" \$CONFIG_FILE
    else
        # Add new setting after [pgbouncer] section
        sed -i \"/^\[pgbouncer\]/a \$key = \$value\" \$CONFIG_FILE
    fi
}

# Apply all updates
while IFS='=' read -r key value; do
    # Skip empty lines and comments
    [[ -z \"\$key\" || \"\$key\" =~ ^[[:space:]]*# ]] && continue

    # Trim whitespace
    key=\$(echo \$key | xargs)
    value=\$(echo \$value | xargs)

    echo \"Setting \$key = \$value\"
    update_setting \"\$key\" \"\$value\"
done < /tmp/pgbouncer_update.txt

rm /tmp/pgbouncer_update.txt
"

success "PgBouncer configuration updated"

# Step 3: Restart PgBouncer
info "Step 3/6: Restarting PgBouncer..."

ssh $DB_SERVER "systemctl restart pgbouncer"
sleep 2

# Verify PgBouncer is running
if ssh $DB_SERVER "systemctl is-active --quiet pgbouncer"; then
    success "PgBouncer restarted successfully"
else
    error "PgBouncer failed to start! Rolling back..."
    ssh $DB_SERVER "cp /etc/pgbouncer/pgbouncer.ini.backup.$(date +%Y%m%d)* /etc/pgbouncer/pgbouncer.ini && systemctl restart pgbouncer"
    exit 1
fi

# Step 4: Update application .env
info "Step 4/6: Updating application configuration..."

ssh $APP_SERVER "
cd $APP_DIR

# Function to update or add env variable
update_env() {
    local key=\$1
    local value=\$2

    if grep -q \"^\$key=\" .env; then
        # Update existing
        sed -i \"s|^\$key=.*|\$key=\$value|\" .env
    else
        # Add new
        echo \"\$key=\$value\" >> .env
    fi
}

# Apply optimizations
update_env 'DB_POOL_MAX_CONNECTIONS' '30'
update_env 'MESSAGE_RELAY_TIMEOUT_MS' '600000'
update_env 'DB_TRANSACTION_TIMEOUT_MS' '60000'
update_env 'DB_RETRY_MAX_DELAY_MS' '10000'
update_env 'DB_RETRY_MAX_RETRIES' '5'
update_env 'DB_RETRY_INITIAL_DELAY_MS' '200'
update_env 'NODE_ENV' 'production'

echo 'Application .env updated'
"

success "Application configuration updated"

# Step 5: Restart application
info "Step 5/6: Restarting application..."

ssh $APP_SERVER "cd $APP_DIR && pm2 restart lobbybot"
sleep 3

# Verify application is running
if ssh $APP_SERVER "pm2 status lobbybot | grep -q 'online'"; then
    success "Application restarted successfully"
else
    error "Application failed to start! Check logs with: pm2 logs lobbybot"
    exit 1
fi

# Step 6: Verify deployment
info "Step 6/6: Verifying deployment..."

echo -e "\n${BLUE}=== Database Server PgBouncer Stats ===${NC}"
ssh $DB_SERVER "echo 'SHOW CONFIG;' | psql -h 127.0.0.1 -p 6432 -U lobby pgbouncer | grep -E 'pool_mode|default_pool_size|query_timeout'"

echo -e "\n${BLUE}=== Application Server Status ===${NC}"
ssh $APP_SERVER "pm2 status lobbybot"

echo -e "\n${BLUE}=== Application Configuration ===${NC}"
ssh $APP_SERVER "cd $APP_DIR && grep -E '^(DB_POOL_MAX_CONNECTIONS|MESSAGE_RELAY_TIMEOUT_MS|NODE_ENV)=' .env"

echo -e "\n${GREEN}========================================${NC}"
echo -e "${GREEN}Deployment completed successfully!${NC}"
echo -e "${GREEN}========================================${NC}\n"

info "Monitor logs with: ssh $APP_SERVER 'pm2 logs lobbybot'"
info "Check database stats with: ./scripts/monitor-db.sh"

echo -e "\n${YELLOW}Next steps:${NC}"
echo "1. Monitor application logs for the next hour"
echo "2. Check for timeout errors"
echo "3. Verify message relay performance"
echo "4. If issues occur, rollback with: ./scripts/rollback-db-optimizations.sh"
