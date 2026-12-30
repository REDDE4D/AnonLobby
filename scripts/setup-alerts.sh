#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

#
# Alert system setup script
# Creates monitoring service that sends alerts to Telegram admin group
#
# Usage: ./setup-alerts.sh
#

set -e

# Color codes
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m'

APP_SERVER="redde4d@10.25.25.245"
APP_DIR="/home/redde4d/lobbybot"

echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}Setting up Alert System${NC}"
echo -e "${BLUE}========================================${NC}\n"

# Create alerting script on app server
echo -e "${BLUE}[INFO]${NC} Creating alert monitoring script..."

ssh $APP_SERVER 'bash -s' << 'ENDSSH'
mkdir -p ~/monitoring

cat > ~/monitoring/check-health.sh << 'EOF'
#!/bin/bash
#
# Health check and alerting script
# Monitors bot health and sends alerts via Telegram
#

set -e

APP_DIR="/home/redde4d/lobbybot"
LOG_FILE="$HOME/monitoring/health-check.log"
STATE_FILE="$HOME/monitoring/alert-state.json"

# Initialize state file if it doesn't exist
if [ ! -f "$STATE_FILE" ]; then
    echo '{"last_alert_time": 0, "consecutive_failures": 0, "alert_cooldown": 300}' > "$STATE_FILE"
fi

# Load environment variables from bot
if [ -f "$APP_DIR/.env" ]; then
    export $(grep -E '^(BOT_TOKEN|ADMIN_GROUP_CHAT_ID|BOT_LOG_TOPIC_ID)=' "$APP_DIR/.env" | xargs)
fi

# Check if we have required variables
if [ -z "$BOT_TOKEN" ] || [ -z "$ADMIN_GROUP_CHAT_ID" ]; then
    echo "ERROR: Missing BOT_TOKEN or ADMIN_GROUP_CHAT_ID in .env" >> "$LOG_FILE"
    exit 1
fi

# Function to send Telegram alert
send_alert() {
    local message="$1"
    local priority="$2"  # "warning" or "critical"

    # Add emoji based on priority
    if [ "$priority" = "critical" ]; then
        message="🚨 <b>CRITICAL ALERT</b> 🚨\n\n$message"
    else
        message="⚠️ <b>WARNING</b>\n\n$message"
    fi

    # Add timestamp
    message="$message\n\n⏰ $(date '+%Y-%m-%d %H:%M:%S UTC')"

    # Construct URL
    local url="https://api.telegram.org/bot${BOT_TOKEN}/sendMessage"

    # Add topic ID if available
    local extra_params=""
    if [ -n "$BOT_LOG_TOPIC_ID" ]; then
        extra_params="&message_thread_id=$BOT_LOG_TOPIC_ID"
    fi

    # Send message
    curl -s -X POST "$url" \
        -d "chat_id=$ADMIN_GROUP_CHAT_ID" \
        -d "parse_mode=HTML" \
        -d "text=$(echo -e "$message" | jq -sRr @uri)" \
        $extra_params \
        > /dev/null 2>&1

    echo "$(date '+%Y-%m-%d %H:%M:%S') - Alert sent: $priority" >> "$LOG_FILE"
}

# Check if enough time has passed since last alert (cooldown)
should_send_alert() {
    local current_time=$(date +%s)
    local last_alert_time=$(jq -r '.last_alert_time' "$STATE_FILE")
    local cooldown=$(jq -r '.alert_cooldown' "$STATE_FILE")

    if [ $((current_time - last_alert_time)) -gt $cooldown ]; then
        return 0  # Should send
    else
        return 1  # Still in cooldown
    fi
}

# Update alert state
update_alert_state() {
    local current_time=$(date +%s)
    local consecutive=$(jq -r '.consecutive_failures' "$STATE_FILE")

    if [ "$1" = "success" ]; then
        consecutive=0
    else
        consecutive=$((consecutive + 1))
    fi

    jq --arg time "$current_time" --arg consec "$consecutive" \
        '.last_alert_time = ($time | tonumber) | .consecutive_failures = ($consec | tonumber)' \
        "$STATE_FILE" > "$STATE_FILE.tmp" && mv "$STATE_FILE.tmp" "$STATE_FILE"
}

# Check 1: PM2 process status
check_pm2_status() {
    local status=$(pm2 jlist 2>/dev/null | jq -r '.[0].pm2_env.status' 2>/dev/null)

    if [ "$status" != "online" ]; then
        send_alert "Bot process is <b>$status</b>!\n\nThe bot may be down or experiencing issues." "critical"
        update_alert_state "failure"
        return 1
    fi

    # Check restart count
    local restarts=$(pm2 jlist 2>/dev/null | jq -r '.[0].pm2_env.restart_time' 2>/dev/null)
    if [ "$restarts" -gt 10 ]; then
        if should_send_alert; then
            send_alert "Bot has restarted <b>$restarts times</b>!\n\nThere may be stability issues." "warning"
            update_alert_state "failure"
        fi
    fi
}

# Check 2: Recent errors in logs
check_error_logs() {
    if [ ! -f "$APP_DIR/logs/error.log" ]; then
        return 0
    fi

    # Count errors in last 5 minutes
    local recent_errors=$(find "$APP_DIR/logs/error.log" -mmin -5 -exec wc -l {} \; 2>/dev/null | awk '{sum+=$1} END {print sum}')

    if [ -n "$recent_errors" ] && [ "$recent_errors" -gt 50 ]; then
        if should_send_alert; then
            send_alert "High error rate detected!\n\n<b>$recent_errors errors</b> in the last 5 minutes." "critical"
            update_alert_state "failure"
        fi
    fi
}

# Check 3: Timeout and circuit breaker errors
check_timeouts() {
    if [ ! -f "$APP_DIR/logs/combined.log" ]; then
        return 0
    fi

    # Count timeout errors in last 10 minutes
    local timeout_count=$(tail -2000 "$APP_DIR/logs/combined.log" 2>/dev/null | grep -c "Promise timed out\|circuit breaker open" || echo 0)

    if [ "$timeout_count" -gt 5 ]; then
        if should_send_alert; then
            send_alert "Multiple timeout/circuit breaker errors detected!\n\n<b>$timeout_count occurrences</b> in recent logs.\n\nDatabase connectivity may be degraded." "critical"
            update_alert_state "failure"
        fi
    fi
}

# Check 4: Memory usage
check_memory() {
    local mem_usage=$(pm2 jlist 2>/dev/null | jq -r '.[0].monit.memory' 2>/dev/null)

    if [ -n "$mem_usage" ] && [ "$mem_usage" -gt 524288000 ]; then  # 500MB
        local mem_mb=$((mem_usage / 1024 / 1024))
        if should_send_alert; then
            send_alert "High memory usage detected!\n\n<b>${mem_mb}MB</b> used by bot process.\n\nMemory leak possible." "warning"
            update_alert_state "failure"
        fi
    fi
}

# Check 5: Database connectivity
check_database() {
    # Try to connect via health check endpoint
    local health_response=$(curl -s http://localhost:3333/health 2>/dev/null)

    if [ -z "$health_response" ] || echo "$health_response" | grep -q "unhealthy"; then
        if should_send_alert; then
            send_alert "Database health check failed!\n\nBot cannot connect to database." "critical"
            update_alert_state "failure"
        fi
    fi
}

# Run all checks
echo "$(date '+%Y-%m-%d %H:%M:%S') - Running health checks..." >> "$LOG_FILE"

CHECKS_PASSED=0
CHECKS_FAILED=0

check_pm2_status || CHECKS_FAILED=$((CHECKS_FAILED + 1))
check_error_logs || CHECKS_FAILED=$((CHECKS_FAILED + 1))
check_timeouts || CHECKS_FAILED=$((CHECKS_FAILED + 1))
check_memory || CHECKS_FAILED=$((CHECKS_FAILED + 1))
check_database || CHECKS_FAILED=$((CHECKS_FAILED + 1))

if [ "$CHECKS_FAILED" -eq 0 ]; then
    update_alert_state "success"
    echo "$(date '+%Y-%m-%d %H:%M:%S') - All checks passed" >> "$LOG_FILE"
else
    echo "$(date '+%Y-%m-%d %H:%M:%S') - $CHECKS_FAILED checks failed" >> "$LOG_FILE"
fi
EOF

chmod +x ~/monitoring/check-health.sh

echo "Health check script created"
ENDSSH

echo -e "${GREEN}[SUCCESS]${NC} Alert script created\n"

# Set up cron job
echo -e "${BLUE}[INFO]${NC} Setting up cron job (runs every 5 minutes)..."

ssh $APP_SERVER 'bash -s' << 'ENDSSH'
# Add cron job if it doesn't exist
CRON_JOB="*/5 * * * * $HOME/monitoring/check-health.sh >> $HOME/monitoring/health-check.log 2>&1"

# Check if cron job already exists
if ! crontab -l 2>/dev/null | grep -F "check-health.sh" > /dev/null; then
    # Add new cron job
    (crontab -l 2>/dev/null; echo "$CRON_JOB") | crontab -
    echo "Cron job added"
else
    echo "Cron job already exists"
fi

# Show current cron jobs
echo "Current cron jobs:"
crontab -l 2>/dev/null | grep -v "^#"
ENDSSH

echo -e "${GREEN}[SUCCESS]${NC} Cron job configured\n"

# Create manual alert test script
echo -e "${BLUE}[INFO]${NC} Creating test alert script..."

ssh $APP_SERVER 'bash -s' << 'ENDSSH'
cat > ~/monitoring/test-alert.sh << 'EOF'
#!/bin/bash
# Test alert script

APP_DIR="/home/redde4d/lobbybot"

if [ -f "$APP_DIR/.env" ]; then
    export $(grep -E '^(BOT_TOKEN|ADMIN_GROUP_CHAT_ID|BOT_LOG_TOPIC_ID)=' "$APP_DIR/.env" | xargs)
fi

message="✅ <b>Alert System Test</b>\n\nThis is a test alert from the monitoring system.\n\nIf you receive this message, alerts are working correctly!\n\n⏰ $(date '+%Y-%m-%d %H:%M:%S UTC')"

url="https://api.telegram.org/bot${BOT_TOKEN}/sendMessage"

extra_params=""
if [ -n "$BOT_LOG_TOPIC_ID" ]; then
    extra_params="&message_thread_id=$BOT_LOG_TOPIC_ID"
fi

curl -s -X POST "$url" \
    -d "chat_id=$ADMIN_GROUP_CHAT_ID" \
    -d "parse_mode=HTML" \
    -d "text=$(echo -e "$message" | jq -sRr @uri)" \
    $extra_params

echo -e "\nTest alert sent!"
EOF

chmod +x ~/monitoring/test-alert.sh
ENDSSH

echo -e "${GREEN}[SUCCESS]${NC} Test alert script created\n"

# Send initial test alert
echo -e "${BLUE}[INFO]${NC} Sending test alert..."
ssh $APP_SERVER "~/monitoring/test-alert.sh"

echo -e "\n${GREEN}========================================${NC}"
echo -e "${GREEN}Alert System Setup Complete!${NC}"
echo -e "${GREEN}========================================${NC}\n"

echo -e "${YELLOW}Alert system is now monitoring:${NC}"
echo "  • Bot process status (PM2)"
echo "  • Error log rates"
echo "  • Timeout and circuit breaker failures"
echo "  • Memory usage"
echo "  • Database connectivity"
echo ""
echo -e "${YELLOW}Alerts are sent to:${NC}"
echo "  • Telegram admin group"
echo "  • Bot Log topic (if configured)"
echo ""
echo -e "${YELLOW}Check frequency:${NC} Every 5 minutes"
echo ""
echo -e "${YELLOW}Useful commands:${NC}"
echo "  Test alert:        ssh $APP_SERVER '~/monitoring/test-alert.sh'"
echo "  Manual health check: ssh $APP_SERVER '~/monitoring/check-health.sh'"
echo "  View alert logs:   ssh $APP_SERVER 'tail -f ~/monitoring/health-check.log'"
echo "  Edit cron:         ssh $APP_SERVER 'crontab -e'"
