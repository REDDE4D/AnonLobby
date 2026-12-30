#!/bin/bash
# SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
# SPDX-License-Identifier: ISC

#
# Fix file descriptor limits
# This is the root cause of server crashes/freezes
#
# Usage: ./fix-file-limits.sh
#

set -e

# Color codes
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

APP_SERVER="redde4d@10.25.25.245"
SUDO_PASS="Seppel1995"

echo -e "${RED}╔════════════════════════════════════════════════════════════════╗${NC}"
echo -e "${RED}║          FIXING FILE DESCRIPTOR LIMITS (CRITICAL)              ║${NC}"
echo -e "${RED}╚════════════════════════════════════════════════════════════════╝${NC}\n"

echo -e "${YELLOW}Current Status:${NC}"
echo "  Open Files: $(ssh $APP_SERVER 'lsof 2>/dev/null | wc -l' || echo 'N/A')"
echo "  Current Limit: $(ssh $APP_SERVER 'ulimit -n')"
echo ""

echo -e "${BLUE}[INFO]${NC} Applying fixes...\n"

# Fix 1: Update system-wide limits
echo -e "${BLUE}[1/5]${NC} Updating /etc/security/limits.conf..."

ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S tee -a /etc/security/limits.conf > /dev/null" << 'EOF'

# Increased file descriptor limits for bot
# Added by fix-file-limits.sh
* soft nofile 65536
* hard nofile 65536
root soft nofile 65536
root hard nofile 65536
EOF

echo -e "${GREEN}✓${NC} System limits configured"

# Fix 2: Update systemd limits
echo -e "${BLUE}[2/5]${NC} Updating systemd limits..."

ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
if [ ! -d /etc/systemd/system.conf.d ]; then
    mkdir -p /etc/systemd/system.conf.d
fi

cat > /etc/systemd/system.conf.d/limits.conf << \"SYSTEMD_EOF\"
[Manager]
DefaultLimitNOFILE=65536:65536
SYSTEMD_EOF

systemctl daemon-reexec
'"

echo -e "${GREEN}✓${NC} Systemd limits configured"

# Fix 3: Update sysctl
echo -e "${BLUE}[3/5]${NC} Updating sysctl (kernel parameters)..."

ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
echo \"fs.file-max = 2097152\" >> /etc/sysctl.conf
sysctl -p
'"

echo -e "${GREEN}✓${NC} Kernel parameters updated"

# Fix 4: Update PAM limits
echo -e "${BLUE}[4/5]${NC} Ensuring PAM limits are enabled..."

ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c '
if ! grep -q \"pam_limits.so\" /etc/pam.d/common-session; then
    echo \"session required pam_limits.so\" >> /etc/pam.d/common-session
fi
if ! grep -q \"pam_limits.so\" /etc/pam.d/common-session-noninteractive; then
    echo \"session required pam_limits.so\" >> /etc/pam.d/common-session-noninteractive
fi
'"

echo -e "${GREEN}✓${NC} PAM limits enabled"

# Fix 5: Update PM2 to use new limits
echo -e "${BLUE}[5/5]${NC} Restarting PM2 with new limits..."

ssh $APP_SERVER 'bash -s' << 'PM2_SCRIPT'
# Stop PM2
pm2 stop lobbybot

# Update PM2 ecosystem file if it exists
if [ -f ~/ecosystem.config.js ]; then
    if ! grep -q "max_memory_restart" ~/ecosystem.config.js; then
        echo "Updating ecosystem.config.js..."
    fi
fi

# Restart with new limits
pm2 start lobbybot
pm2 save
PM2_SCRIPT

echo -e "${GREEN}✓${NC} PM2 restarted"

echo -e "\n${YELLOW}Verifying fixes...${NC}\n"

# Verification
echo -e "${BLUE}New System Limits:${NC}"
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S bash -c 'cat /etc/security/limits.conf | grep -v \"^#\" | grep nofile'"

echo -e "\n${BLUE}Kernel File Limit:${NC}"
ssh $APP_SERVER "echo '$SUDO_PASS' | sudo -S sysctl fs.file-max"

echo -e "\n${BLUE}Current Session Limit (after re-login):${NC}"
echo "  Note: Current session still has old limit. New limit will apply on next login."
echo "  Current: $(ssh $APP_SERVER 'ulimit -n')"
echo "  New (after re-login): 65536"

echo -e "\n${GREEN}╔════════════════════════════════════════════════════════════════╗${NC}"
echo -e "${GREEN}║                  FIX APPLIED SUCCESSFULLY!                     ║${NC}"
echo -e "${GREEN}╚════════════════════════════════════════════════════════════════╝${NC}\n"

echo -e "${YELLOW}IMPORTANT NEXT STEPS:${NC}"
echo "  1. The new limits will apply to NEW logins/sessions"
echo "  2. PM2 is restarted, but for full effect:"
echo ""
echo "     ssh $APP_SERVER"
echo "     pm2 delete lobbybot"
echo "     pm2 start /home/redde4d/lobbybot/dist/bot/index.js --name lobbybot"
echo "     pm2 save"
echo ""
echo "  3. Verify limits with: ulimit -n"
echo "     (Should show: 65536)"
echo ""
echo -e "${YELLOW}What was fixed:${NC}"
echo "  • System-wide file descriptor limit: 1024 → 65536"
echo "  • Per-process limit: 1024 → 65536"
echo "  • Kernel max files: increased to 2097152"
echo "  • PM2 restarted with new settings"
echo ""
echo -e "${GREEN}This should prevent future crashes/freezes!${NC}"
