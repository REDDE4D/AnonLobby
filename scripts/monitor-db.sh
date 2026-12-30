#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

#
# Database and application monitoring script
# Provides real-time stats on connection pools, performance, and health
#
# Usage: ./monitor-db.sh [--watch]
#

# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

DB_SERVER="root@31.97.125.131"
APP_SERVER="redde4d@10.25.25.245"
APP_DIR="/home/redde4d/lobbybot"

show_stats() {
    clear
    echo -e "${BLUE}╔════════════════════════════════════════════════════════════════╗${NC}"
    echo -e "${BLUE}║           Lobby Bot - Database Monitoring Dashboard           ║${NC}"
    echo -e "${BLUE}║                    $(date '+%Y-%m-%d %H:%M:%S')                     ║${NC}"
    echo -e "${BLUE}╚════════════════════════════════════════════════════════════════╝${NC}\n"

    # Application Server Status
    echo -e "${CYAN}┌─ Application Server (94.101.114.241) ──────────────────────────┐${NC}"

    # PM2 Status
    PM2_STATUS=$(ssh $APP_SERVER "pm2 jlist" 2>/dev/null | jq -r '.[0] | "\(.pm2_env.status) | Uptime: \(.pm2_env.pm_uptime | tonumber | . / 1000 | floor)s | Restarts: \(.pm2_env.restart_time) | CPU: \(.monit.cpu)% | Mem: \(.monit.memory / 1024 / 1024 | floor)MB"' 2>/dev/null)

    if [ -n "$PM2_STATUS" ]; then
        echo -e "  Status: ${GREEN}$PM2_STATUS${NC}"
    else
        echo -e "  Status: ${RED}OFFLINE or PM2 not responding${NC}"
    fi

    # Pool statistics from logs (if available)
    echo -e "\n  ${YELLOW}Connection Pool:${NC}"
    POOL_STATS=$(ssh $APP_SERVER "cd $APP_DIR && tail -100 logs/combined.log 2>/dev/null | grep 'Database pool statistics' | tail -1 | grep -oP '\"totalConnections\":\K[0-9]+|\"idleConnections\":\K[0-9]+|\"waitingClients\":\K[0-9]+|\"utilization\":\"[^\"]+' | paste -sd '|'" 2>/dev/null)

    if [ -n "$POOL_STATS" ]; then
        echo -e "  $POOL_STATS"
    else
        echo -e "  ${YELLOW}No recent pool stats in logs${NC}"
    fi

    # Recent errors
    ERROR_COUNT=$(ssh $APP_SERVER "cd $APP_DIR && tail -200 logs/error.log 2>/dev/null | wc -l" 2>/dev/null || echo "0")
    TIMEOUT_COUNT=$(ssh $APP_SERVER "cd $APP_DIR && tail -1000 logs/combined.log 2>/dev/null | grep -c 'timeout\|circuit breaker' || echo 0" 2>/dev/null || echo "0")

    echo -e "\n  ${YELLOW}Recent Issues:${NC}"
    if [ "$ERROR_COUNT" -gt 0 ]; then
        echo -e "  Errors (last 200 lines): ${RED}$ERROR_COUNT${NC}"
    else
        echo -e "  Errors (last 200 lines): ${GREEN}0${NC}"
    fi

    if [ "$TIMEOUT_COUNT" -gt 0 ]; then
        echo -e "  Timeouts/Circuit breaker (last 1000 lines): ${RED}$TIMEOUT_COUNT${NC}"
    else
        echo -e "  Timeouts/Circuit breaker (last 1000 lines): ${GREEN}0${NC}"
    fi

    echo -e "${CYAN}└─────────────────────────────────────────────────────────────────┘${NC}\n"

    # Database Server Status
    echo -e "${CYAN}┌─ Database Server (31.97.125.131) ──────────────────────────────┐${NC}"

    # Network latency
    LATENCY=$(ping -c 3 31.97.125.131 2>/dev/null | tail -1 | awk -F'/' '{print $5}' || echo "N/A")
    if (( $(echo "$LATENCY < 50" | bc -l 2>/dev/null || echo 0) )); then
        echo -e "  Network Latency: ${GREEN}${LATENCY}ms (avg)${NC}"
    elif (( $(echo "$LATENCY < 100" | bc -l 2>/dev/null || echo 0) )); then
        echo -e "  Network Latency: ${YELLOW}${LATENCY}ms (avg)${NC}"
    else
        echo -e "  Network Latency: ${RED}${LATENCY}ms (avg)${NC}"
    fi

    # PostgreSQL connections
    echo -e "\n  ${YELLOW}PostgreSQL Connections:${NC}"
    PG_STATS=$(ssh $DB_SERVER "sudo -u postgres psql -d lobbybot -t -c \"
        SELECT
            count(*) FILTER (WHERE state = 'active') as active,
            count(*) FILTER (WHERE state = 'idle') as idle,
            count(*) FILTER (WHERE state = 'idle in transaction') as idle_tx,
            count(*) as total
        FROM pg_stat_activity
        WHERE datname = 'lobbybot';
    \"" 2>/dev/null | xargs)

    if [ -n "$PG_STATS" ]; then
        read ACTIVE IDLE IDLE_TX TOTAL <<< "$PG_STATS"
        echo -e "  Active: ${GREEN}$ACTIVE${NC} | Idle: ${BLUE}$IDLE${NC} | Idle in TX: ${YELLOW}$IDLE_TX${NC} | Total: $TOTAL"
    else
        echo -e "  ${RED}Unable to query PostgreSQL${NC}"
    fi

    # PgBouncer status
    echo -e "\n  ${YELLOW}PgBouncer Status:${NC}"
    PGBOUNCER_RUNNING=$(ssh $DB_SERVER "systemctl is-active pgbouncer" 2>/dev/null)
    if [ "$PGBOUNCER_RUNNING" = "active" ]; then
        echo -e "  Service: ${GREEN}RUNNING${NC}"

        # Get pool stats
        POOL_INFO=$(ssh $DB_SERVER "echo 'SHOW POOLS;' | psql -h 127.0.0.1 -p 6432 -U lobby pgbouncer -t 2>/dev/null | grep lobbybot | head -1" | xargs)
        if [ -n "$POOL_INFO" ]; then
            echo -e "  Pool: $POOL_INFO"
        fi

        # Get stats
        STATS_INFO=$(ssh $DB_SERVER "echo 'SHOW STATS;' | psql -h 127.0.0.1 -p 6432 -U lobby pgbouncer -t 2>/dev/null | grep lobbybot | head -1" | xargs)
        if [ -n "$STATS_INFO" ]; then
            echo -e "  Stats: $STATS_INFO"
        fi
    else
        echo -e "  Service: ${RED}NOT RUNNING${NC}"
    fi

    echo -e "${CYAN}└─────────────────────────────────────────────────────────────────┘${NC}\n"

    # System Resources (App Server)
    echo -e "${CYAN}┌─ System Resources (App Server) ────────────────────────────────┐${NC}"

    SYS_STATS=$(ssh $APP_SERVER "
        echo -n 'CPU: '
        top -bn1 | grep 'Cpu(s)' | sed 's/.*, *\([0-9.]*\)%* id.*/\1/' | awk '{print 100 - \$1\"%\"}'
        echo -n 'Memory: '
        free -h | awk '/^Mem:/ {printf \"%s / %s (%.1f%%)\\n\", \$3, \$2, (\$3/\$2)*100}'
        echo -n 'Disk: '
        df -h / | awk 'NR==2 {print \$3 \" / \" \$2 \" (\" \$5 \")\"}'
    " 2>/dev/null)

    echo -e "  $SYS_STATS" | sed 's/^/  /'

    echo -e "${CYAN}└─────────────────────────────────────────────────────────────────┘${NC}\n"

    # Quick actions
    echo -e "${YELLOW}Quick Actions:${NC}"
    echo -e "  ${BLUE}[L]${NC} View live logs     ${BLUE}[R]${NC} Restart bot     ${BLUE}[Q]${NC} Quit"
}

# Main script
if [ "$1" = "--watch" ]; then
    # Watch mode - refresh every 5 seconds
    while true; do
        show_stats
        read -t 5 -n 1 key
        case $key in
            l|L)
                ssh $APP_SERVER "cd $APP_DIR && pm2 logs lobbybot --lines 50"
                ;;
            r|R)
                echo -e "\n${YELLOW}Restarting bot...${NC}"
                ssh $APP_SERVER "cd $APP_DIR && pm2 restart lobbybot"
                sleep 2
                ;;
            q|Q)
                echo -e "\n${GREEN}Exiting...${NC}"
                exit 0
                ;;
        esac
    done
else
    # Single run
    show_stats
    echo -e "${BLUE}Tip: Run with --watch to enable live monitoring${NC}\n"
fi
